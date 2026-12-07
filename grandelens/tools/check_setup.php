<?php
/* Setup check for the person who installs the server. Works only from the command line:
     C:\xampp\php\php.exe C:\xampp\htdocs\grandelens\tools\check_setup.php
   It looks at PHP, the database, the mail settings and the approved IT computers, and says what to fix. */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/devices.php';

$bad = 0;
function line(string $tag, string $text): void { echo str_pad($tag, 6) . $text . "\n"; }
function good(string $t): void { line('OK', $t); }
function warn(string $t): void { line('NOTE', $t); }
function fix(string $t): void { global $bad; $bad++; line('FIX', $t); }

echo "GrandeLens setup check\n----------------------\n";
version_compare(PHP_VERSION, '8.0.0', '>=') ? good('PHP ' . PHP_VERSION) : fix('PHP ' . PHP_VERSION . ' is too old. Install XAMPP with PHP 8.0 or newer.');
foreach ([['pdo_mysql', true, 'Open xampp\php\php.ini and remove the ; in front of extension=pdo_mysql.'], ['mbstring', true, 'Remove the ; in front of extension=mbstring in php.ini.'],
          ['openssl', false, 'Needed to send email through Gmail. Remove the ; in front of extension=openssl in php.ini.'], ['sodium', false, 'Needed for "See password" on the IT page. Remove the ; in front of extension=sodium in php.ini (or that button stays off).'],
          ['intl', false, 'Optional: lets names with accents match correctly. Remove the ; in front of extension=intl in php.ini.']] as [$ext, $must, $how]) {
    extension_loaded($ext) ? good("PHP extension $ext") : ($must ? fix("PHP extension $ext is missing. $how") : warn("PHP extension $ext is not on. $how"));
}
exec_ok() ? good('The server can look up network cards (needed only when you save a MAC address for an IT computer).') : warn('exec() is switched off in php.ini, so a saved MAC address cannot be checked. IT computers are then recognised by IP address only.');
$tz = (string)cfg('timezone'); in_array($tz, timezone_identifiers_list(), true) ? good("Time zone $tz (now " . date('Y-m-d H:i') . ')') : fix("The time zone \"$tz\" in config.php is not a real name. Use, for example, Asia/Manila.");
$sp = session_save_path() ?: sys_get_temp_dir(); is_writable($sp) ? good("Session folder is writable ($sp)") : fix("PHP cannot write sessions to $sp, so nobody could stay signed in.");

try {
    db();
    good('Connected to the database');
    $need = ['it_staff', 'teachers', 'classes', 'students', 'grading_schemes', 'sections', 'attendance', 'final_grades', 'tasks', 'task_recipients', 'task_scores', 'recitation_tallies', 'task_groups', 'task_group_members', 'student_done', 'tickets', 'it_log', 'it_devices', 'recovery_codes', 'login_attempts', 'mail_outbox', 'app_settings'];
    $missing = []; foreach ($need as $t) { try { val("SELECT COUNT(*) FROM $t"); } catch (Throwable $e) { $missing[] = $t; } }
    if ($missing) fix('These tables are missing: ' . implode(', ', $missing) . '. Import sql/grandelens.sql again in phpMyAdmin.');
    else {
        good('All ' . count($need) . ' tables are there');
        $it = row('SELECT * FROM it_staff ORDER BY id LIMIT 1');
        if (!$it) fix('There is no IT account. Import sql/grandelens.sql again.');
        elseif (!empty($it['must_change_pw'])) warn("The IT account {$it['id']} still has the first password. The first sign-in will ask for a new one: do that before anyone else uses the site.");
        else good("The IT account {$it['id']} has its own password");
        $n = (int)val('SELECT COUNT(*) FROM it_devices WHERE enabled=1');
        $n ? good("$n approved IT computer(s)") : fix('No IT computer is approved, so nobody can open the IT page. Run: php tools\\it_admin.php add-device "Office PC" 192.168.1.20');
        echo "      Teachers: " . val('SELECT COUNT(*) FROM teachers') . ", students with accounts: " . val('SELECT COUNT(*) FROM students WHERE has_account=1') . "\n";
    }
} catch (Throwable $e) {
    $m = $e->getMessage();
    $hint = stripos($m, 'could not find driver') !== false ? 'Enable extension=pdo_mysql in php.ini.' :
            (stripos($m, 'Unknown database') !== false ? 'Create the database: open http://localhost/phpmyadmin, choose Import, pick sql/grandelens.sql.' :
            (stripos($m, 'Access denied') !== false ? 'The user name or password in config.php is wrong. XAMPP starts with user "root" and an empty password.' :
            (stripos($m, 'refused') !== false || stripos($m, 'No connection') !== false ? 'MySQL is not running. Start it in the XAMPP Control Panel.' : '')));
    fix("Cannot use the database: $m. $hint");
}

$mail = (array)cfg('mail'); $mode = $mail['mode'] ?? 'log';
if ($mode === 'smtp') {
    (empty($mail['host']) || empty($mail['user']) || empty($mail['pass']) || stripos((string)$mail['pass'], 'app password') !== false) ? fix('Email is set to "smtp" but host, user or pass in config.php is empty. For Gmail use an App Password.') : good("Email goes through {$mail['host']}:{$mail['port']} ({$mail['secure']}) as {$mail['user']}");
} else warn('Email is in test mode ("log"): messages are only written to the Mail log on the IT page. Set mail.mode to "smtp" in config.php to really send them.');
if ((string)cfg('cron_token') === '') warn('No cron_token: the scheduled task must run php api\\cron.php from the command line (see README). Deadline emails also go out whenever someone opens the site.');
if (!isset($_SERVER['HTTPS'])) warn('If this site is opened by other computers, use https:// or keep it on a trusted school network: passwords travel in every sign-in.');

echo "\n" . ($bad ? "$bad thing(s) to fix before using the site.\n" : "Everything needed is in place.\n");
exit($bad ? 1 : 0);
