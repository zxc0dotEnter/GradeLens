<?php
/* POST: a signed-in person changes their own sign-in details. The current password is always required. */
declare(strict_types=1);
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/model.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/apply.php';

api_run(function () {
    $ctx = api_start(true);
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('Use POST.', 405);
    $b = body(); $me = $ctx['me']; $role = $ctx['role'];
    $keys = lock_keys('acct', $role . $me['id']);
    if ($left = lock_left($keys)) fail(lock_msg($left), 429);
    $cur = bs($b, 'current');
    if (!check_pw($cur, $me['pass_hash'])) { lock_fail($keys); fail('Your current password is not correct.', 401); }
    lock_clear($keys);
    $new = bs($b, 'password');
    if ($new !== '' && ($p = pw_problem($new))) fail($p);

    if ($role === 'teacher') {
        $u = S($b['username'] ?? $me['username'], 40, true, 'The username');
        if (mb_strlen($u) < 3) fail('Choose a username with at least 3 characters.');
        if (val('SELECT COUNT(*) FROM teachers WHERE LOWER(username)=LOWER(?) AND id<>?', [$u, $me['id']])) fail('That username is taken.');
        $d = ['username' => $u];
        if ($new !== '') $d['pass_hash'] = hash_pw($new);
        upd('teachers', $d, 'id=?', [$me['id']]);
        vault_store_teacher($me['id'], $new !== '' ? $new : $cur);
        out(['ok' => true]);
    }
    if ($role === 'student') {
        if ($new === '') fail('Enter a new password.');
        upd('students', ['pass_hash' => hash_pw($new)], 'id=?', [$me['id']]);
        out(['ok' => true]);
    }
    // IT staff
    if ($new === '') fail('Enter a new password.');
    if ($new === $cur) fail('Choose a password different from the current one.');
    if ($new === 'ChangeMe#2026') fail('Choose your own password, not the one that came with the install.');
    tx(function () use ($me, $cur, $new) {
        vault_rewrap($me, $cur, $new);
        upd('it_staff', ['pass_hash' => hash_pw($new), 'must_change_pw' => 0], 'id=?', [$me['id']]);
        it_log($me['id'], $me['name'] . ' changed the IT password.');
    });
    out(['ok' => true]);
});
