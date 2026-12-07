<?php
/* IT department computers. The IT page and every IT API call work only from a computer on this list.
   A computer is recognised by its address on the school network (one address or a range). If a MAC address is saved
   for it too, the server also looks up the network card behind that address (ARP) and both must match. */
declare(strict_types=1);

function ip_pack(string $ip): ?string {
    if (stripos($ip, '::ffff:') === 0 && strpos($ip, '.') !== false) $ip = substr($ip, 7);   // IPv4 inside IPv6
    $p = @inet_pton($ip);
    return $p === false ? null : $p;
}
/* $rule is one address ("192.168.1.20") or a range ("192.168.1.0/28", "fd00::/8"). */
function ip_matches(string $ip, string $rule): bool {
    $a = ip_pack($ip); if ($a === null) return false;
    $rule = trim($rule);
    if (strpos($rule, '/') === false) { $b = ip_pack($rule); return $b !== null && $a === $b; }
    [$net, $bits] = explode('/', $rule, 2);
    $b = ip_pack($net); if ($b === null || strlen($a) !== strlen($b) || !ctype_digit($bits)) return false;
    $bits = (int)$bits; $max = strlen($b) * 8; if ($bits > $max) return false;
    $full = intdiv($bits, 8); $rest = $bits % 8;
    if ($full && substr($a, 0, $full) !== substr($b, 0, $full)) return false;
    if ($rest) { $mask = (0xFF << (8 - $rest)) & 0xFF; if ((ord($a[$full]) & $mask) !== (ord($b[$full]) & $mask)) return false; }
    return true;
}
function rule_valid(string $rule): bool {
    $rule = trim($rule);
    if (strpos($rule, '/') === false) return ip_pack($rule) !== null;
    [$net, $bits] = explode('/', $rule, 2);
    $p = ip_pack($net);
    return $p !== null && ctype_digit($bits) && (int)$bits <= strlen($p) * 8;
}
function mac_norm(?string $m): ?string {
    if ($m === null) return null;
    $h = strtoupper(preg_replace('/[^0-9A-Fa-f]/', '', $m));
    return strlen($h) === 12 ? implode(':', str_split($h, 2)) : null;
}
function exec_ok(): bool { return function_exists('exec') && !in_array('exec', array_map('trim', explode(',', (string)ini_get('disable_functions'))), true); }

/* The MAC address behind an address on the same network as the server. Returns null for other networks or when it cannot be read. */
function mac_of(string $ip): ?string {
    if (!exec_ok() || !filter_var($ip, FILTER_VALIDATE_IP)) return null;
    if (stripos($ip, '::ffff:') === 0) $ip = substr($ip, 7);
    $arg = escapeshellarg($ip); $lines = [];
    if (stripos(PHP_OS, 'WIN') === 0) @exec('arp -a ' . $arg . ' 2>NUL', $lines);
    else { @exec('ip neigh show ' . $arg . ' 2>/dev/null', $lines); if (!$lines) @exec('arp -n ' . $arg . ' 2>/dev/null', $lines); }
    return mac_from_arp(implode("\n", $lines), $ip);
}
/* Reads the MAC out of the output of "arp -a", "arp -n" or "ip neigh". Separate so it can be tested. */
function mac_from_arp(string $text, string $ip): ?string {
    $find = '/(?<![0-9A-Fa-f:.])' . preg_quote($ip, '/') . '(?![0-9A-Fa-f:.])/';   // the whole address: 192.168.1.2 must not match 192.168.1.20
    foreach (preg_split('/\R/', $text) as $line) {
        if (!preg_match($find, $line, $at, PREG_OFFSET_CAPTURE)) continue;
        $rest = substr($line, $at[0][1] + strlen($ip));                                   // only what comes after the address
        if (preg_match('/(?<![0-9A-Fa-f:-])([0-9A-Fa-f]{2}([:-])(?:[0-9A-Fa-f]{2}\2){4}[0-9A-Fa-f]{2})(?![0-9A-Fa-f:-])/', $rest, $m)) {
            $mac = mac_norm($m[1]);
            if ($mac && $mac !== '00:00:00:00:00:00' && $mac !== 'FF:FF:FF:FF:FF:FF') return $mac;
        }
    }
    return null;
}

/* The approved-computer row that matches this request, or null. */
function device_for(string $ip): ?array {
    static $macCache = [];
    foreach (rows('SELECT * FROM it_devices WHERE enabled=1 ORDER BY id') as $d) {
        if (!ip_matches($ip, $d['ip'])) continue;
        if (!empty($d['mac'])) {
            $mac = $macCache[$ip] ??= mac_of($ip);
            if ($mac === null || $mac !== mac_norm($d['mac'])) continue;
        }
        return $d;
    }
    return null;
}

/* Why a computer was refused, for the log (not shown to the visitor beyond "not approved"). */
function note_blocked(string $ip, string $what): void {
    $recent = val("SELECT COUNT(*) FROM it_log WHERE ip=? AND actor IS NULL AND at>?", [$ip, ago_dt(600)]);
    if ((int)$recent === 0) ins('it_log', ['at' => now_dt(), 'actor' => null, 'action' => 'Refused IT page request from an unapproved computer (' . $what . ').', 'ip' => $ip]);
}

/* For API calls: stop with 403 unless the computer is approved. */
function it_gate_api(): void {
    $ip = client_ip();
    $d = device_for($ip);
    if (!$d) { note_blocked($ip, 'API'); fail('This computer is not approved for the IT department.', 403, ['blocked' => true]); }
    if (empty($d['last_seen_at']) || strtotime($d['last_seen_at'] . ' UTC') < time() - 300) upd('it_devices', ['last_seen_at' => now_dt()], 'id=?', [$d['id']]);
}
