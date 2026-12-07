<?php
/* GrandeLens server: shared start-up code (configuration, database, sessions, JSON helpers). */
declare(strict_types=1);

define('GL_ROOT', dirname(__DIR__));
mb_internal_encoding('UTF-8');
ini_set('display_errors', '0');
ini_set('log_errors', '1');

function cfg(?string $path = null, $default = null) {
    static $c = null;
    if ($c === null) {
        $file = getenv('GL_CONFIG') ?: GL_ROOT . '/config.php';
        $c = is_file($file) ? require $file : [];
        $c += [
            'db' => ['dsn' => 'mysql:host=127.0.0.1;port=3306;dbname=grandelens;charset=utf8mb4', 'user' => 'root', 'pass' => ''],
            'timezone' => 'Asia/Manila',
            'mail' => ['mode' => 'log', 'from' => 'no-reply@example.com', 'from_name' => 'GrandeLens', 'host' => 'smtp.gmail.com', 'port' => 587, 'secure' => 'tls', 'user' => '', 'pass' => '', 'verify_tls' => true],
            'lock' => ['max_fails' => 5, 'seconds' => 300],
            'session_hours' => 8,
            'cron_token' => '',
            'trust_proxy' => false,
            'debug' => false,
        ];
    }
    if ($path === null) return $c;
    $v = $c;
    foreach (explode('.', $path) as $k) { if (!is_array($v) || !array_key_exists($k, $v)) return $default; $v = $v[$k]; }
    return $v;
}
date_default_timezone_set(cfg('timezone', 'UTC'));

/* ---------- database ---------- */
function db(): PDO {
    static $pdo = null;
    if ($pdo) return $pdo;
    $c = cfg('db');
    $pdo = new PDO($c['dsn'], $c['user'] ?? null, $c['pass'] ?? null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    if (strpos($c['dsn'], 'sqlite') === 0) $pdo->exec('PRAGMA foreign_keys = ON');
    else $pdo->exec("SET NAMES utf8mb4");
    return $pdo;
}
function q(string $sql, array $p = []): PDOStatement { $s = db()->prepare($sql); $s->execute($p); return $s; }
function rows(string $sql, array $p = []): array { return q($sql, $p)->fetchAll(); }
function row(string $sql, array $p = []): ?array { $r = q($sql, $p)->fetch(); return $r === false ? null : $r; }
function val(string $sql, array $p = []) { $r = q($sql, $p)->fetch(PDO::FETCH_NUM); return $r === false ? null : $r[0]; }
function ex(string $sql, array $p = []): int { return q($sql, $p)->rowCount(); }
function setting_get(string $k): ?string { $v = val('SELECT v FROM app_settings WHERE k=?', [$k]); return $v === null ? null : (string)$v; }
function setting_put(string $k, string $v): void {
    if (val('SELECT COUNT(*) FROM app_settings WHERE k=?', [$k])) upd('app_settings', ['v' => $v], 'k=?', [$k]);
    else ins('app_settings', ['k' => $k, 'v' => $v]);
}
function ins(string $table, array $data): void {
    $cols = array_keys($data);
    q('INSERT INTO ' . $table . ' (' . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')', array_values($data));
}
function upd(string $table, array $data, string $where, array $wp): void {
    if (!$data) return;
    $set = implode(',', array_map(fn($c) => "$c=?", array_keys($data)));
    q("UPDATE $table SET $set WHERE $where", array_merge(array_values($data), $wp));
}
function last_id(): int { return (int)db()->lastInsertId(); }
function in_list(array $vals): string { return implode(',', array_fill(0, count($vals), '?')); }
function tx(callable $fn) {
    $pdo = db();
    $pdo->beginTransaction();
    try { $r = $fn(); $pdo->commit(); return $r; }
    catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
}

/* ---------- time: the database keeps UTC; the browser works in milliseconds ---------- */
function now_ms(): int { return (int)round(microtime(true) * 1000); }
function ms_dt(?int $ms): ?string { return $ms === null ? null : gmdate('Y-m-d H:i:s', intdiv($ms, 1000)); }
function dt_ms(?string $s): ?int { if ($s === null || $s === '') return null; $t = strtotime($s . ' UTC'); return $t === false ? null : $t * 1000; }
function now_dt(): string { return gmdate('Y-m-d H:i:s'); }
function ago_dt(int $sec): string { return gmdate('Y-m-d H:i:s', time() - $sec); }

/* ---------- JSON in, JSON out ---------- */
class ApiError extends Exception {
    public array $extra;
    public function __construct(string $m, int $code = 400, array $extra = []) { parent::__construct($m, $code); $this->extra = $extra; }
}
function fail(string $m, int $code = 400, array $extra = []): void { throw new ApiError($m, $code, $extra); }
function out(array $data, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR);
    exit;
}
function body(): array {
    static $b = null;
    if ($b !== null) return $b;
    $raw = file_get_contents('php://input');
    if ($raw === '' || $raw === false) return $b = [];
    $j = json_decode($raw, true);
    if (!is_array($j)) fail('The request could not be read.');
    return $b = $j;
}
function client_ip(): string {
    $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
    if (cfg('trust_proxy') && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) { $hops = array_map('trim', explode(',', (string)$_SERVER['HTTP_X_FORWARDED_FOR'])); $ip = (string)end($hops); }   // the LAST entry is the one your own proxy added; earlier ones can be typed by anybody
    return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : '0.0.0.0';
}

/* ---------- sessions: one cookie per role, so a teacher and a student can sign in side by side in one browser ---------- */
const ROLES = ['teacher', 'student', 'it'];
function base_path(): string {
    $dir = str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/'));
    $dir = preg_replace('#/(api|teacher|student|it)$#', '', rtrim($dir, '/'));
    return $dir === '' ? '' : $dir;
}
function session_open(string $role): void {
    if (!in_array($role, ROLES, true)) fail('Unknown page.', 400);
    if (session_status() === PHP_SESSION_ACTIVE) return;
    session_name('GL_' . strtoupper($role));
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['SERVER_PORT'] ?? '') === '443');
    session_set_cookie_params(['lifetime' => 0, 'path' => (base_path() ?: '') . '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
    ini_set('session.use_strict_mode', '1');
    session_start();
    $max = (int)cfg('session_hours') * 3600;
    if (isset($_SESSION['last']) && time() - $_SESSION['last'] > $max) { $_SESSION = []; }
    $_SESSION['last'] = time();
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(16));
}
function csrf_token(): string { return $_SESSION['csrf'] ?? ''; }
function check_csrf(): void {
    $t = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    if (!is_string($t) || !hash_equals(csrf_token(), $t)) fail('Your page expired. Reload it and try again.', 419);
}
function sign_in_session(string $role, string $id): void {
    session_regenerate_id(true);
    $_SESSION['role'] = $role; $_SESSION['uid'] = $id; $_SESSION['csrf'] = bin2hex(random_bytes(16)); $_SESSION['last'] = time();
}
function sign_out_session(): void {
    $keep = $_SESSION['csrf'] ?? '';
    $_SESSION = [];
    if (session_status() === PHP_SESSION_ACTIVE) session_regenerate_id(true);
    $_SESSION['csrf'] = bin2hex(random_bytes(16)); $_SESSION['last'] = time();
}

/* What every API file starts with: pick the role, open its session, check the CSRF token on writes, and (for IT) check the computer. */
function api_start(bool $needLogin = true): array {
    $role = $_SERVER['HTTP_X_GL_ROLE'] ?? ($_GET['role'] ?? '');
    session_open((string)$role);
    if ($role === 'it') { require_once __DIR__ . '/devices.php'; it_gate_api(); }   // an unapproved computer is turned away before anything else
    if ($_SERVER['REQUEST_METHOD'] !== 'GET') check_csrf();
    $me = null;
    if (!empty($_SESSION['role']) && $_SESSION['role'] === $role && !empty($_SESSION['uid'])) $me = account_row($role, (string)$_SESSION['uid']);
    if ($me === null && !empty($_SESSION['uid'])) { sign_out_session(); }
    if ($needLogin && $me === null) fail('Please sign in again.', 401);
    return ['role' => $role, 'me' => $me];
}
/* The signed-in account row, or null when it is gone or the teacher was disabled. */
function account_row(string $role, string $id): ?array {
    if ($role === 'teacher') { $r = row('SELECT * FROM teachers WHERE id=?', [$id]); return ($r && $r['status'] === 'active') ? $r : null; }
    if ($role === 'student') { $r = row('SELECT * FROM students WHERE id=? AND has_account=1', [$id]); return $r ?: null; }
    return row('SELECT * FROM it_staff WHERE id=?', [$id]);
}

/* ---------- small input helpers ---------- */
function name_key(string $n): string {
    if (class_exists('Normalizer')) $n = preg_replace('/\p{Mn}+/u', '', Normalizer::normalize($n, Normalizer::FORM_D));
    $n = mb_strtolower($n); $n = preg_replace('/[^a-z0-9\s]/', ' ', $n);
    $w = array_values(array_filter(preg_split('/\s+/', $n))); sort($w);
    return implode(' ', $w);
}

/* A text value from the request. Anything that is not plain text (a list, an object, nothing) becomes an empty string. */
function bs(array $b, string $k): string { $v = $b[$k] ?? ''; return is_scalar($v) ? (string)$v : ''; }
function S($v, int $max, bool $required = true, string $what = 'A field'): ?string {
    if ($v === null || $v === '') { if ($required) fail("$what is required."); return null; }
    if (!is_scalar($v)) fail("$what is not valid.");
    $s = trim(preg_replace('/\s+/u', ' ', (string)$v));
    if ($s === '' && $required) fail("$what is required.");
    return $s === '' ? null : mb_substr($s, 0, $max);
}
/* A Student ID: refused when it is too long, never shortened (a cut-off ID would belong to somebody else). */
function SID($v, bool $required = false): ?string {
    if ($v === null || $v === '') { if ($required) fail('Your Student ID is required.'); return null; }
    if (!is_scalar($v)) fail('A Student ID is not valid.');
    $s = trim((string)$v);
    if (mb_strlen($s) > 20) fail('A Student ID may have at most 20 characters.');
    if ($s === '') { if ($required) fail('Your Student ID is required.'); return null; }
    return $s;
}
function NUM($v, float $min, float $max, string $what = 'A number') : float {
    if (!is_numeric($v)) fail("$what must be a number.");
    $f = (float)$v;
    if ($f < $min || $f > $max) fail("$what must be between $min and $max.");
    return round($f, 2);
}
function ISODATE($v, string $what = 'A date'): ?string {
    if ($v === null || $v === '') return null;
    if (!is_string($v) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) || !checkdate((int)substr($v, 5, 2), (int)substr($v, 8, 2), (int)substr($v, 0, 4))) fail("$what is not a valid date.");
    return $v;
}
function new_id(string $p): string { return $p . substr(bin2hex(random_bytes(6)), 0, 10); }
function valid_id($v): bool { return is_string($v) && (bool)preg_match('/^[A-Za-z0-9_-]{2,24}$/', $v); }

/* Run an API file's body and turn any exception into a clean JSON answer. */
function api_run(callable $fn): void {
    try { $fn(); }
    catch (ApiError $e) { out(['ok' => false, 'error' => $e->getMessage()] + $e->extra, $e->getCode() ?: 400); }
    catch (Throwable $e) {
        error_log('GrandeLens: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
        out(['ok' => false, 'error' => cfg('debug') ? $e->getMessage() : 'Something went wrong on the server. Please try again.'], 500);
    }
}
