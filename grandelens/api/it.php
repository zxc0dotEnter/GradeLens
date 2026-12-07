<?php
/* POST: IT department actions. Only reachable from an approved computer (checked in api_start) and after IT has signed in. */
declare(strict_types=1);
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/model.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/apply.php';
require_once __DIR__ . '/../lib/mail.php';
require_once __DIR__ . '/../lib/devices.php';

function teacher_or_fail(string $id): array { $t = row('SELECT * FROM teachers WHERE id=?', [$id]); if (!$t) fail('There is no teacher with that ID number.', 404); return $t; }

api_run(function () {
    $ctx = api_start(true);
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('Use POST.', 405);
    $me = $ctx['me']; $b = body(); $a = (string)($_GET['action'] ?? ''); $who = $me['name'];
    if ($ctx['role'] !== 'it') fail('Not available.', 403);
    if ($me['must_change_pw'] && $a !== 'skin') fail('Choose your own password first.', 403, ['mustChange' => true]);

    if ($a === 'disable') {
        $t = teacher_or_fail(bs($b, 'teacherId'));
        tx(function () use ($t, $who, $me) {
            upd('teachers', ['status' => 'disabled'], 'id=?', [$t['id']]);
            ex("UPDATE tickets SET status='confirmed' WHERE LOWER(teacher_no)=LOWER(?) AND status='open'", [$t['id']]);
            it_log($me['id'], "$who disabled {$t['name']} ({$t['id']}) after confirming identity.");
        });
        out(['ok' => true]);
    }
    if ($a === 'enable') {
        $t = teacher_or_fail(bs($b, 'teacherId'));
        if ($t['status'] !== 'disabled') fail('That account is not disabled.');
        if (empty($t['pass_hash'])) fail('That account has no password. Start a recovery instead.');
        upd('teachers', ['status' => 'active'], 'id=?', [$t['id']]); it_log($me['id'], "$who re-enabled {$t['name']} ({$t['id']}).");
        out(['ok' => true]);
    }
    if ($a === 'recover') {
        $t = teacher_or_fail(bs($b, 'teacherId'));
        $key = rec_key();
        tx(function () use ($t, $key, $who, $me) {
            upd('teachers', ['rec_hash' => hash_pw($key), 'rec_until' => gmdate('Y-m-d H:i:s', time() + 86400), 'pass_hash' => null, 'vault' => null, 'status' => 'recovery'], 'id=?', [$t['id']]);
            it_log($me['id'], "$who started recovery for {$t['name']} ({$t['id']}). The old password no longer works.");
            mail_queue($t['email'], 'Your GrandeLens recovery key', "Hello {$t['name']},\n\nIT confirmed your identity. Your one-time recovery key is $key.\nOpen the GrandeLens teacher page and choose \"I have a recovery key\", then set a new username and password.\nThe key works for 24 hours.", 'key');
        });
        mail_flush(5);
        out(['ok' => true, 'key' => $key]);       // shown once on IT's screen; the server keeps only a hash
    }
    if ($a === 'cancel_recovery') {
        $t = teacher_or_fail(bs($b, 'teacherId'));
        upd('teachers', ['status' => 'disabled', 'rec_hash' => null, 'rec_until' => null], 'id=?', [$t['id']]); it_log($me['id'], "$who cancelled recovery for {$t['name']} ({$t['id']}).");
        out(['ok' => true]);
    }
    if ($a === 'see_password') {
        $t = teacher_or_fail(bs($b, 'teacherId'));
        $keys = lock_keys('itsee', $me['id']); if ($left = lock_left($keys)) fail(lock_msg($left), 429);
        if (!check_pw(bs($b, 'password'), $me['pass_hash'])) { lock_fail($keys); fail('That IT password is not correct.', 401); }
        lock_clear($keys);
        if (!vault_ready()) fail('Passwords cannot be shown here: the server has no libsodium extension.');
        if (empty($t['vault'])) fail("No password is on file for {$t['name']} yet. It is saved the next time they sign in. If they cannot sign in, issue a recovery key instead.");
        $plain = vault_open($me, bs($b, 'password'), $t['vault']);
        if ($plain === null) fail('This password could not be read. Issue a recovery key instead.');
        it_log($me['id'], "$who viewed the password of {$t['name']} ({$t['id']}).");
        out(['ok' => true, 'password' => $plain]);
    }
    if ($a === 'create_teacher') {
        $id = S($b['id'] ?? null, 20, true, 'The ID number'); $name = S($b['name'] ?? null, 120, true, 'The full name'); $mail = S($b['email'] ?? null, 160, true, 'The email'); $u = S($b['username'] ?? null, 40, true, 'The username'); $pw = bs($b, 'password');
        if (!preg_match('/^[A-Za-z0-9-]{2,20}$/', $id)) fail('The ID number may use letters, numbers and dashes.');
        if (!filter_var($mail, FILTER_VALIDATE_EMAIL)) fail('Enter a valid email address.');
        if (mb_strlen($u) < 3) fail('The username needs 3 or more characters.');
        if ($p = pw_problem($pw)) fail($p);
        if (val('SELECT COUNT(*) FROM teachers WHERE LOWER(id)=LOWER(?)', [$id])) fail('That ID number already exists.');
        if (val('SELECT COUNT(*) FROM teachers WHERE LOWER(username)=LOWER(?)', [$u])) fail('That username is taken.');
        tx(function () use ($id, $name, $mail, $u, $pw, $who, $me) {
            ins('teachers', ['id' => $id, 'name' => $name, 'username' => $u, 'email' => $mail, 'pass_hash' => hash_pw($pw), 'status' => 'active', 'created_at' => now_dt()]);
            it_log($me['id'], "$who created teacher account $id.");
        });
        vault_store_teacher($id, $pw);
        out(['ok' => true]);
    }
    if ($a === 'ticket_close') { ex("UPDATE tickets SET status='closed' WHERE id=?", [(int)($b['id'] ?? 0)]); out(['ok' => true]); }
    if ($a === 'skin') { upd('it_staff', ['skin' => skin_ok($b['skin'] ?? null)], 'id=?', [$me['id']]); out(['ok' => true]); }

    /* ---------- the IT team's approved computers ---------- */
    if (in_array($a, ['device_add', 'device_set', 'device_remove'], true)) {
        tx(function () use ($a, $b, $me, $who) {
            if ($a === 'device_add') {
                $label = S($b['label'] ?? null, 80, true, 'A name for the computer'); $ip = trim(bs($b, 'ip'));
                if (!rule_valid($ip)) fail('Enter one IP address (192.168.1.20) or a range (192.168.1.0/28).');
                $mac = trim(bs($b, 'mac')); if ($mac !== '' && mac_norm($mac) === null) fail('A MAC address looks like AA:BB:CC:DD:EE:FF.');
                ins('it_devices', ['label' => $label, 'ip' => $ip, 'mac' => $mac === '' ? null : mac_norm($mac), 'enabled' => 1, 'added_by' => $me['id'], 'added_at' => now_dt()]);
                it_log($me['id'], "$who approved the computer \"$label\" ($ip" . ($mac !== '' ? ', ' . mac_norm($mac) : '') . ').');
            } else {
                $d = row('SELECT * FROM it_devices WHERE id=?', [(int)($b['id'] ?? 0)]); if (!$d) fail('That computer is not on the list.', 404);
                if ($a === 'device_set') { upd('it_devices', ['enabled' => !empty($b['enabled']) ? 1 : 0], 'id=?', [$d['id']]); it_log($me['id'], $who . (!empty($b['enabled']) ? ' turned on' : ' turned off') . " the computer \"{$d['label']}\"."); }
                else { ex('DELETE FROM it_devices WHERE id=?', [$d['id']]); it_log($me['id'], "$who removed the computer \"{$d['label']}\" ({$d['ip']})."); }
            }
            if (!device_for(client_ip())) fail('That change would lock this computer out of the IT page. Keep an entry that matches this computer.', 409);
        });
        out(['ok' => true]);
    }
    fail('Unknown request.', 404);
});
