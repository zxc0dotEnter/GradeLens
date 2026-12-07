<?php
/* GrandeLens settings. The values below match a fresh XAMPP install, so most schools only change the mail part. */
return [
    // MySQL / MariaDB (XAMPP: user "root" with an empty password until you set one in phpMyAdmin)
    'db' => [
        'dsn'  => 'mysql:host=127.0.0.1;port=3306;dbname=grandelens;charset=utf8mb4',
        'user' => 'root',
        'pass' => '',
    ],

    // Time zone used for dates in emails.
    'timezone' => 'Asia/Manila',

    // Email. "log" only records messages in the mail_outbox table (nothing is sent), good for testing.
    // "smtp" sends them. For Gmail: host smtp.gmail.com, port 587, secure 'tls', your Gmail address as user,
    // and an App password (Google Account > Security > 2-Step Verification > App passwords) as pass.
    'mail' => [
        'mode'       => 'log',
        'from'       => 'no-reply@example.com',
        'from_name'  => 'GrandeLens',
        'host'       => 'smtp.gmail.com',
        'port'       => 587,
        'secure'     => 'tls',      // 'tls' = STARTTLS (587), 'ssl' = SSL from the start (465), 'none' = no encryption
        'user'       => '',
        'pass'       => '',
        'verify_tls' => true,
    ],

    // Wrong passwords: this many in a row lock that account (and the address) for this many seconds.
    'lock' => ['max_fails' => 5, 'seconds' => 300],

    // Sign out after this many hours without activity.
    'session_hours' => 8,

    // Lets Task Scheduler run  http://your-server/grandelens/api/cron.php?token=THIS  (leave empty to allow only the command line).
    'cron_token' => '',

    // Only turn this on if the site sits behind ONE reverse proxy you control. The IT computer check then uses the address that proxy
    // wrote at the end of X-Forwarded-For. Leave it off for a normal XAMPP install (browsers talk to Apache directly).
    'trust_proxy' => false,

    // Show error details in API answers while setting up. Turn off afterwards.
    'debug' => false,
];
