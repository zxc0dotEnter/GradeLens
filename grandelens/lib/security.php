<?php
/* Passwords, sign-in lockout, recovery keys and the IT "See password" vault. */
declare(strict_types=1);

function hash_pw(string $pw): string { return password_hash($pw, PASSWORD_DEFAULT); }
function check_pw(string $pw, ?string $hash): bool { return $hash !== null && $hash !== '' && password_verify($pw, $hash); }
function pw_problem(string $pw): string {
    if (mb_strlen($pw) < 8) return 'Use at least 8 characters.';
    if (strlen($pw) > 72) return 'Use at most 72 characters.';   // the hashing method only reads the first 72 bytes, so more would be ignored silently
    if (!preg_match('/[A-Za-z]/', $pw) || !preg_match('/\d/', $pw)) return 'Mix letters and numbers.';
    return '';
}
function code6(): string { return (string)random_int(100000, 999999); }
function rec_key(): string {
    $c = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; $p = function () use ($c) { $s = ''; for ($i = 0; $i < 4; $i++) $s .= $c[random_int(0, strlen($c) - 1)]; return $s; };
    return $p() . '-' . $p();
}

/* ---------- lockout: too many wrong passwords and the account (and the address) is locked for a while ---------- */
function lock_ident(string $s): string { $s = mb_strtolower(trim($s)); return strlen($s) > 64 ? 'h' . sha1($s) : $s; }   // whatever was typed, the key stays short
function lock_keys(string $role, string $ident): array { return ['a:' . $role . ':' . lock_ident($ident), 'ip:' . client_ip()]; }
function lock_left(array $keys): int {
    $left = 0;
    foreach ($keys as $k) {
        $r = row('SELECT locked_until FROM login_attempts WHERE k=?', [$k]);
        if ($r && $r['locked_until'] && $r['locked_until'] > now_dt()) $left = max($left, (int)ceil(strtotime($r['locked_until'] . ' UTC') - time()));
    }
    return $left;
}
function lock_fail(array $keys): void {
    $max = (int)cfg('lock.max_fails'); $secs = (int)cfg('lock.seconds');
    foreach ($keys as $k) {
        $isIp = strpos($k, 'ip:') === 0; $limit = $isIp ? $max * 6 : $max;   // one address may serve a whole computer lab
        $r = row('SELECT fails FROM login_attempts WHERE k=?', [$k]);
        $n = ($r ? (int)$r['fails'] : 0) + 1; $until = null;
        if ($n >= $limit) { $until = gmdate('Y-m-d H:i:s', time() + $secs); $n = 0; }
        if ($r) upd('login_attempts', ['fails' => $n, 'locked_until' => $until, 'updated_at' => now_dt()], 'k=?', [$k]);
        else ins('login_attempts', ['k' => $k, 'fails' => $n, 'locked_until' => $until, 'updated_at' => now_dt()]);
    }
}
function lock_clear(array $keys): void { foreach ($keys as $k) if (strpos($k, 'ip:') !== 0) ex('DELETE FROM login_attempts WHERE k=?', [$k]); }
function lock_msg(int $s): string { return "Too many attempts. Try again in " . ($s >= 120 ? ceil($s / 60) . ' minutes' : $s . ' seconds') . '.'; }

/* ---------- the IT vault ----------
   Every teacher password is also sealed with a public key that belongs to the IT account (libsodium sealed box).
   The matching secret key is stored only in a form locked with the IT password (Argon2id + secretbox), so reading a teacher
   password needs the IT password typed again. Without libsodium, "See password" is simply unavailable. */
function vault_ready(): bool { return function_exists('sodium_crypto_box_seal') && function_exists('sodium_crypto_pwhash'); }
function vault_key(string $pw, string $salt): string {
    return sodium_crypto_pwhash(SODIUM_CRYPTO_SECRETBOX_KEYBYTES, $pw, $salt, SODIUM_CRYPTO_PWHASH_OPSLIMIT_INTERACTIVE, SODIUM_CRYPTO_PWHASH_MEMLIMIT_INTERACTIVE, SODIUM_CRYPTO_PWHASH_ALG_ARGON2ID13);
}
function vault_make(string $itId, string $itPw): void {
    if (!vault_ready()) return;
    $kp = sodium_crypto_box_keypair();
    $salt = random_bytes(SODIUM_CRYPTO_PWHASH_SALTBYTES); $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    $box = sodium_crypto_secretbox(sodium_crypto_box_secretkey($kp), $nonce, vault_key($itPw, $salt));
    upd('it_staff', ['esc_pub' => base64_encode(sodium_crypto_box_publickey($kp)), 'esc_salt' => base64_encode($salt), 'esc_nonce' => base64_encode($nonce), 'esc_secret' => base64_encode($box)], 'id=?', [$itId]);
}
function vault_owner(): ?array { return row('SELECT * FROM it_staff WHERE esc_pub IS NOT NULL ORDER BY id LIMIT 1'); }
function vault_seal(string $plain): ?string {
    if (!vault_ready()) return null;
    $o = vault_owner(); if (!$o) return null;
    return base64_encode(sodium_crypto_box_seal($plain, base64_decode($o['esc_pub'])));
}
function vault_open(array $it, string $itPw, string $sealed): ?string {
    if (!vault_ready() || empty($it['esc_secret'])) return null;
    try {
        $sk = sodium_crypto_secretbox_open(base64_decode($it['esc_secret']), base64_decode($it['esc_nonce']), vault_key($itPw, base64_decode($it['esc_salt'])));
        if ($sk === false) return null;
        $kp = sodium_crypto_box_keypair_from_secretkey_and_publickey($sk, base64_decode($it['esc_pub']));
        $plain = sodium_crypto_box_seal_open(base64_decode($sealed), $kp);
        return $plain === false ? null : $plain;
    } catch (Throwable $e) { return null; }
}
/* The IT password changed: lock the same secret key with the new password. */
function vault_rewrap(array $it, string $oldPw, string $newPw): void {
    if (!vault_ready() || empty($it['esc_secret'])) { vault_make($it['id'], $newPw); return; }
    $sk = sodium_crypto_secretbox_open(base64_decode($it['esc_secret']), base64_decode($it['esc_nonce']), vault_key($oldPw, base64_decode($it['esc_salt'])));
    if ($sk === false) { return; }
    $salt = random_bytes(SODIUM_CRYPTO_PWHASH_SALTBYTES); $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    upd('it_staff', ['esc_salt' => base64_encode($salt), 'esc_nonce' => base64_encode($nonce), 'esc_secret' => base64_encode(sodium_crypto_secretbox($sk, $nonce, vault_key($newPw, $salt)))], 'id=?', [$it['id']]);
}
/* Keep IT's sealed copy of a teacher's password current. Called whenever the server sees the plain password (create, sign-in, change). */
function vault_store_teacher(string $teacherId, string $plain): void {
    $v = vault_seal($plain);
    if ($v !== null) upd('teachers', ['vault' => $v], 'id=?', [$teacherId]);
}

function it_log(?string $actor, string $text): void { ins('it_log', ['at' => now_dt(), 'actor' => $actor, 'action' => mb_substr($text, 0, 400), 'ip' => client_ip()]); }
