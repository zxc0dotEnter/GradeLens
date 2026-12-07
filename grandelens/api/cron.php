<?php
/* Run by Windows Task Scheduler (or cron) every few minutes:  php C:\xampp\htdocs\grandelens\api\cron.php
   It also answers over HTTP when cron_token is set in config.php:  /api/cron.php?token=...  */
declare(strict_types=1);
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/model.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/apply.php';
require_once __DIR__ . '/../lib/mail.php';
require_once __DIR__ . '/../lib/jobs.php';

if (PHP_SAPI !== 'cli') {
    $tok = (string)cfg('cron_token');
    if ($tok === '' || !hash_equals($tok, (string)($_GET['token'] ?? ''))) { http_response_code(403); header('Content-Type: text/plain'); echo "Forbidden\n"; exit; }
    header('Content-Type: text/plain');
}
try { echo json_encode(jobs_run(true)), "\n"; } catch (Throwable $e) { error_log('GrandeLens cron: ' . $e->getMessage()); http_response_code(500); echo "Failed\n"; }
