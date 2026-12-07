<?php
/* Emergency tool for the person who runs the server. Works only from the command line (it cannot be opened in a browser).
     php tools/it_admin.php add-device "Office PC" 192.168.1.20 [AA:BB:CC:DD:EE:FF]
     php tools/it_admin.php list-devices
     php tools/it_admin.php reset-it-password IT-001 "NewPassword1"       (the user must choose another password at the next sign-in)
*/
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/../lib/bootstrap.php';
require_once __DIR__ . '/../lib/security.php';
require_once __DIR__ . '/../lib/devices.php';
$c = $argv[1] ?? '';
if ($c === 'list-devices') { foreach (rows('SELECT * FROM it_devices ORDER BY id') as $d) echo "{$d['id']}\t" . ($d['enabled'] ? 'on ' : 'off') . "\t{$d['ip']}\t" . ($d['mac'] ?: '-') . "\t{$d['label']}\n"; exit; }
if ($c === 'add-device') {
    [$label, $ip] = [$argv[2] ?? '', $argv[3] ?? ''];
    if ($label === '' || !rule_valid($ip)) { fwrite(STDERR, "Usage: add-device \"Label\" IP-or-range [MAC]\n"); exit(1); }
    $mac = isset($argv[4]) ? mac_norm($argv[4]) : null;
    ins('it_devices', ['label' => $label, 'ip' => $ip, 'mac' => $mac, 'enabled' => 1, 'added_by' => 'cli', 'added_at' => now_dt()]);
    echo "Approved $label ($ip)\n"; exit;
}
if ($c === 'reset-it-password') {
    [$id, $pw] = [$argv[2] ?? '', $argv[3] ?? ''];
    $u = row('SELECT * FROM it_staff WHERE LOWER(id)=LOWER(?) OR LOWER(username)=LOWER(?)', [$id, $id]);
    if (!$u || ($p = pw_problem($pw))) { fwrite(STDERR, $u ? "$p\n" : "No such IT account.\n"); exit(1); }
    // The sealed teacher passwords can only be opened with the old password, so the vault starts over: teachers' copies are refilled as they sign in.
    upd('it_staff', ['pass_hash' => hash_pw($pw), 'must_change_pw' => 1, 'esc_pub' => null, 'esc_salt' => null, 'esc_nonce' => null, 'esc_secret' => null], 'id=?', [$u['id']]);
    ex('UPDATE teachers SET vault=NULL');
    echo "Password reset for {$u['id']}. They must choose a new one at the next sign-in.\n"; exit;
}
fwrite(STDERR, "Commands: list-devices | add-device | reset-it-password\n"); exit(1);
