<?php
/* Sign in, sign out, student sign-up, password recovery, "contact IT" and the public class list. */
declare(strict_types=1);
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/mail.php';

const DUMMY_HASH = '$2y$10$KkYmIsUy36QSNVrhL8fAy.bj3mIY4UgbMfn5s7UCG8pWAMLE9Q0TO';   // keeps "unknown account" as slow as "wrong password"

function is_gmail(string $s): bool { return (bool)preg_match('/^[^\s@]+@gmail\.com$/i', trim($s)); }
function done_login(string $role, string $id): void { sign_in_session($role, $id); }

api_run(function () {
    $a = $_GET['action'] ?? '';
    $ctx = api_start(false);
    $role = $ctx['role']; $b = $_SERVER['REQUEST_METHOD'] === 'POST' ? body() : [];

    if ($a === 'classes') {          // for the student sign-up lists: only classes that already have a subject
        $out = [];
        foreach (rows('SELECT DISTINCT c.branch, c.name FROM classes c JOIN sections s ON s.class_id=c.id ORDER BY c.branch, c.name') as $r) $out[$r['branch']][] = $r['name'];
        $list = []; foreach ($out as $br => $names) $list[] = ['branch' => (string)$br, 'classes' => $names];
        out(['ok' => true, 'branches' => $list]);
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('Use POST.', 405);

    if ($a === 'logout') { sign_out_session(); out(['ok' => true, 'csrf' => csrf_token()]); }

    /* ---------- sign in ---------- */
    if ($a === 'login') {
        $id = trim(bs($b, 'id')); $pw = bs($b, 'password');
        if ($id === '' || $pw === '') fail('Enter your details and your password.');
        $keys = lock_keys($role, $id); $left = lock_left($keys);
        if ($left) fail(lock_msg($left), 429);
        if ($role === 'teacher') {
            $user = trim(bs($b, 'user'));
            $t = row('SELECT * FROM teachers WHERE LOWER(id)=LOWER(?)', [$id]);
            $ok = check_pw($pw, $t['pass_hash'] ?? DUMMY_HASH) && $t && mb_strtolower($t['username']) === mb_strtolower($user);
            if (!$ok) { lock_fail($keys); fail('The ID number, username or password is not correct.', 401); }
            if ($t['status'] === 'disabled') fail('This account has been disabled by the IT department. Contact IT to recover it.', 403);
            lock_clear($keys);
            $u = ['last_login_at' => now_dt()];
            if (password_needs_rehash($t['pass_hash'], PASSWORD_DEFAULT)) $u['pass_hash'] = hash_pw($pw);
            upd('teachers', $u, 'id=?', [$t['id']]);
            if (empty($t['vault'])) vault_store_teacher($t['id'], $pw);        // keep IT's sealed copy current
            done_login('teacher', $t['id']);
            out(['ok' => true, 'csrf' => csrf_token()]);
        }
        if ($role === 'student') {
            $s = row('SELECT * FROM students WHERE has_account=1 AND (LOWER(student_no)=LOWER(?) OR LOWER(email)=LOWER(?))', [$id, $id]);
            if (!($s && check_pw($pw, $s['pass_hash'])) ) { if (!$s) check_pw($pw, DUMMY_HASH); lock_fail($keys); fail('The Student ID, Gmail or password is not correct.', 401); }
            lock_clear($keys);
            upd('students', ['last_login_at' => now_dt()], 'id=?', [$s['id']]);
            done_login('student', $s['id']);
            out(['ok' => true, 'csrf' => csrf_token()]);
        }
        if ($role === 'it') {
            $u = row('SELECT * FROM it_staff WHERE LOWER(id)=LOWER(?) OR LOWER(username)=LOWER(?)', [$id, $id]);
            if (!($u && check_pw($pw, $u['pass_hash']))) { if (!$u) check_pw($pw, DUMMY_HASH); lock_fail($keys); it_log(null, 'Failed IT sign-in for "' . mb_substr($id, 0, 40) . '".'); fail('The IT ID or password is not correct.', 401); }
            lock_clear($keys);
            if (empty($u['esc_pub'])) { vault_make($u['id'], $pw); }
            upd('it_staff', ['last_login_at' => now_dt()], 'id=?', [$u['id']]);
            it_log($u['id'], $u['name'] . ' signed in.');
            done_login('it', $u['id']);
            out(['ok' => true, 'csrf' => csrf_token()]);
        }
        fail('Unknown page.');
    }
    if ($role === 'it') fail('Not available.', 403);

    /* ---------- students: create an account ---------- */
    if ($a === 'signup' && $role === 'student') {
        $branch = S($b['branch'] ?? null, 80, true, 'Your branch'); $cls = S($b['section'] ?? null, 60, true, 'Your section');
        $name = S($b['name'] ?? null, 120, true, 'Your name'); $sid = SID($b['sid'] ?? null, true); $email = mb_strtolower(S($b['email'] ?? null, 160, true, 'Your Gmail'));
        $pw = bs($b, 'password');
        if (!preg_match('/\S+\s+\S+/u', $name)) fail('Enter your complete name (first and last).');
        if (!preg_match('/^[A-Za-z0-9-]{4,20}$/', $sid)) fail('Student ID should be 4 to 20 letters, numbers or dashes.');
        if (!is_gmail($email)) fail('Use a Gmail address ending in @gmail.com.');
        if ($p = pw_problem($pw)) fail($p);
        $keys = ['ip:' . client_ip()]; if ($left = lock_left($keys)) fail(lock_msg($left), 429);
        $c = row('SELECT id FROM classes WHERE branch=? AND name=?', [$branch, $cls]);
        if (!$c || !val('SELECT COUNT(*) FROM sections WHERE class_id=?', [$c['id']])) fail('Choose your branch and section from the lists.');
        if (val('SELECT COUNT(*) FROM students WHERE has_account=1 AND LOWER(student_no)=LOWER(?)', [$sid])) fail('That Student ID already has an account.');
        if (val('SELECT COUNT(*) FROM students WHERE has_account=1 AND LOWER(email)=LOWER(?)', [$email])) fail('That Gmail already has an account.');
        $open = rows('SELECT * FROM students WHERE has_account=0 AND class_id=?', [$c['id']]);
        $bySid = null; $byName = null;
        foreach ($open as $o) { if (!empty($o['student_no']) && mb_strtolower($o['student_no']) === mb_strtolower($sid)) $bySid = $o; if ($byName === null && name_key($o['name']) === name_key($name)) $byName = $o; }
        if (!$bySid && $byName && !empty($byName['student_no'])) fail('This name is already on the class list with a different Student ID. Check your ID number.');
        if (!$bySid && val('SELECT COUNT(*) FROM students WHERE LOWER(student_no)=LOWER(?)', [$sid])) fail('That Student ID is already on another class list. Ask your teacher.');
        $rec = $bySid ?: $byName;
        $id = $rec ? $rec['id'] : new_id('u');
        tx(function () use ($rec, $id, $name, $c, $sid, $email, $pw) {
            $f = ['student_no' => $sid, 'email' => $email, 'pass_hash' => hash_pw($pw), 'has_account' => 1, 'last_login_at' => now_dt()];
            if ($rec) upd('students', $f, 'id=?', [$id]);
            else ins('students', $f + ['id' => $id, 'name' => $name, 'class_id' => (int)$c['id'], 'created_at' => now_dt()]);
        });
        done_login('student', $id);
        out(['ok' => true, 'csrf' => csrf_token(), 'name' => $rec ? $rec['name'] : $name]);
    }

    /* ---------- students: recover the password with a code sent to the Gmail ---------- */
    if ($a === 'forgot_send' && $role === 'student') {
        $em = mb_strtolower(trim(bs($b, 'email'))); if (!is_gmail($em)) fail('Enter the Gmail you signed up with.');
        $keys = ['a:fp:' . lock_ident($em), 'ip:' . client_ip()]; if ($left = lock_left($keys)) fail(lock_msg($left), 429);
        lock_fail(['a:fp:' . lock_ident($em)]);                                   // every request counts, so nobody can flood an inbox
        $s = row('SELECT * FROM students WHERE has_account=1 AND LOWER(email)=LOWER(?)', [$em]);
        if ($s) {
            $code = code6();
            ex('DELETE FROM recovery_codes WHERE email=?', [$em]);
            ins('recovery_codes', ['email' => $em, 'code_hash' => hash_pw($code), 'expires_at' => gmdate('Y-m-d H:i:s', time() + 600), 'tries' => 0]);
            mail_queue($em, 'Your GrandeLens recovery code', 'Hi ' . first_name_of($s['name']) . ",\n\nYour recovery code is $code.\nIt works for 10 minutes. If you did not ask for it, ignore this email.", 'code');
            mail_flush(5);
        }
        out(['ok' => true]);                                           // the same answer whether or not the Gmail has an account
    }
    if ($a === 'forgot_verify' && $role === 'student') {
        $em = mb_strtolower(trim(bs($b, 'email'))); $code = trim(bs($b, 'code')); $pw = bs($b, 'password');
        $r = row('SELECT * FROM recovery_codes WHERE email=?', [$em]);
        if (!$r || $r['expires_at'] < now_dt()) { if ($r) ex('DELETE FROM recovery_codes WHERE email=?', [$em]); fail('That code has expired. Go back and ask for a new one.'); }
        if (!check_pw($code, $r['code_hash'])) {
            $n = (int)$r['tries'] + 1;
            if ($n >= 5) ex('DELETE FROM recovery_codes WHERE email=?', [$em]); else upd('recovery_codes', ['tries' => $n], 'email=?', [$em]);
            fail('That code is not right.');
        }
        if ($p = pw_problem($pw)) fail($p);
        $s = row('SELECT * FROM students WHERE has_account=1 AND LOWER(email)=LOWER(?)', [$em]); if (!$s) fail('That code has expired. Go back and ask for a new one.');
        upd('students', ['pass_hash' => hash_pw($pw)], 'id=?', [$s['id']]);
        ex('DELETE FROM recovery_codes WHERE email=?', [$em]);
        lock_clear(['a:student:' . lock_ident($em), 'a:student:' . lock_ident((string)$s['student_no']), 'a:fp:' . lock_ident($em)]);
        out(['ok' => true]);
    }

    /* ---------- teachers: ask IT for help, or finish a recovery with the key IT gave ---------- */
    if ($a === 'contact_it' && $role === 'teacher') {
        $no = S($b['id'] ?? null, 20, true, 'Your ID number'); $name = S($b['name'] ?? null, 120, true, 'Your full name'); $contact = S($b['contact'] ?? null, 160, true, 'How IT can reach you');
        $why = in_array($b['reason'] ?? '', ['forgot', 'compromised', 'other'], true) ? $b['reason'] : 'forgot';
        $note = S($b['note'] ?? null, 1500, false);
        if ($why === 'other' && mb_strlen((string)$note) < 15) fail('Please explain what happened in at least 15 characters.');
        if ((int)val('SELECT COUNT(*) FROM tickets WHERE ip=? AND created_at>?', [client_ip(), ago_dt(3600)]) >= 5) fail('Too many requests from this computer. Try again later.', 429);
        ins('tickets', ['teacher_no' => $no, 'name' => $name, 'reason' => $why, 'note' => $note, 'contact' => $contact, 'status' => 'open', 'created_at' => now_dt(), 'ip' => client_ip()]);
        out(['ok' => true]);
    }
    if ($a === 'teacher_recover' && $role === 'teacher') {
        $id = trim(bs($b, 'id')); $key = strtoupper(trim(bs($b, 'key'))); $user = trim(bs($b, 'username')); $pw = bs($b, 'password');
        $keys = lock_keys('rk', $id); if ($left = lock_left($keys)) fail(lock_msg($left), 429);
        $t = row('SELECT * FROM teachers WHERE LOWER(id)=LOWER(?)', [$id]);
        $ok = $t && $t['status'] === 'recovery' && $t['rec_hash'] && $t['rec_until'] > now_dt() && check_pw($key, $t['rec_hash']);
        if (!$ok) { lock_fail($keys); fail('The ID number or recovery key is not valid. Keys expire after 24 hours.', 401); }
        if (mb_strlen($user) < 3 || mb_strlen($user) > 40) fail('Choose a username with 3 to 40 characters.');
        if ($p = pw_problem($pw)) fail($p);
        if (val('SELECT COUNT(*) FROM teachers WHERE LOWER(username)=LOWER(?) AND id<>?', [$user, $t['id']])) fail('That username is taken.');
        tx(function () use ($t, $user, $pw) {
            upd('teachers', ['username' => $user, 'pass_hash' => hash_pw($pw), 'status' => 'active', 'rec_hash' => null, 'rec_until' => null], 'id=?', [$t['id']]);
            ex("UPDATE tickets SET status='closed' WHERE LOWER(teacher_no)=LOWER(?) AND status<>'closed'", [$t['id']]);
            it_log(null, $t['name'] . ' (' . $t['id'] . ') finished recovery and set new credentials.');
        });
        vault_store_teacher($t['id'], $pw);
        lock_clear($keys);
        out(['ok' => true, 'id' => $t['id'], 'username' => $user]);
    }
    fail('Unknown request.', 404);
});

function first_name_of(string $n): string { $p = preg_split('/\s+/', trim($n)); return $p[0] ?? $n; }
