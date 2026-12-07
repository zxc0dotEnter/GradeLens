<?php
/* GET: everything the signed-in person is allowed to see, as JSON. */
declare(strict_types=1);
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/model.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/apply.php';
require_once __DIR__ . '/../lib/mail.php';
require_once __DIR__ . '/../lib/jobs.php';

api_run(function () {
    $ctx = api_start(false);
    if (!$ctx['me']) out(['ok' => true, 'role' => $ctx['role'], 'signedIn' => false, 'csrf' => csrf_token()]);
    try { jobs_run(); } catch (Throwable $e) { error_log('GrandeLens jobs: ' . $e->getMessage()); }   // a failing job must never block the page
    $s = state_for($ctx['role'], $ctx['me']);
    $s['signedIn'] = true; $s['csrf'] = csrf_token();
    out($s);
});
