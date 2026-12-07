<?php
/* POST: the changes a teacher or student made. The server checks each one before writing it. */
declare(strict_types=1);
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/model.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/apply.php';
require_once __DIR__ . '/../lib/mail.php';
require_once __DIR__ . '/../lib/jobs.php';

api_run(function () {
    $ctx = api_start(true);
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('Use POST.', 405);
    $p = body();
    if ($ctx['role'] === 'teacher') out(apply_teacher($ctx['me'], $p));
    if ($ctx['role'] === 'student') out(apply_student($ctx['me'], $p));
    fail('Nothing to save here.', 403);
});
