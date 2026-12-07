<?php
/* The three entrance pages (teacher, student, IT) share one shell. The IT page only opens from an approved computer. */
declare(strict_types=1);
require_once __DIR__ . '/bootstrap.php';

function esc(string $s): string { return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }
function asset(string $name): string {
    $f = GL_ROOT . '/assets/' . $name;
    return ($GLOBALS['GL_ASSET_PREFIX'] ?? '../') . 'assets/' . $name . (is_file($f) ? '?v=' . filemtime($f) : '');
}
const PAGE_TITLE = ['teacher' => 'Teacher', 'student' => 'Student', 'it' => 'IT department'];

function page_head(string $title): void {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Frame-Options: DENY');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header("Content-Security-Policy: frame-ancestors 'none'");
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
        . '<meta name="robots" content="noindex"><title>' . esc($title) . '</title><link rel="icon" type="image/png" href="' . asset('favicon.png') . '">'
        . '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500..800&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500;600&display=swap">'
        . '<link rel="stylesheet" href="' . asset('app.css') . '">';
}

function render_shell(string $role): void {
    session_open($role);
    page_head('GrandeLens · ' . PAGE_TITLE[$role]);
    $vendor = is_file(GL_ROOT . '/assets/vendor/xlsx.full.min.js') ? asset('vendor/xlsx.full.min.js') : 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    $gl = ['role' => $role, 'csrf' => csrf_token(), 'api' => '../api/', 'home' => '../'];
    echo '</head><body><div id="root"></div><div id="modal-root"></div><div id="drawer-root"></div><div class="toasts" id="toasts" aria-live="polite"></div>'
        . '<noscript><p style="padding:24px;font-family:sans-serif">GrandeLens needs JavaScript. Turn it on in your browser and reload.</p></noscript>'
        . '<script>window.GL=' . json_encode($gl, JSON_UNESCAPED_SLASHES) . ';</script>'
        . ($role === 'teacher' ? '<script src="' . esc($vendor) . '"></script>' : '')
        . '<script src="' . asset('app.js') . '"></script></body></html>';
}

/* The IT entrance: a computer that is not on the approved list gets a plain refusal, with no sign-in form at all. */
function render_it_shell(): void {
    require_once __DIR__ . '/devices.php';
    $ip = client_ip();
    $d = null;
    try { $d = device_for($ip); } catch (Throwable $e) { error_log('GrandeLens IT gate: ' . $e->getMessage()); }
    if (!$d) {
        try { note_blocked($ip, 'page'); } catch (Throwable $e) { }
        http_response_code(403);
        page_head('GrandeLens · Not available');
        echo '<style>body{display:grid;place-items:center;min-height:100vh;margin:0}.nb{max-width:460px;margin:24px;padding:28px}</style></head><body><main class="card nb">'
            . '<h1 style="margin:0 0 8px">This page is not available on this computer</h1>'
            . '<p class="muted">The IT department sign-in only opens on the computers the IT team has approved. If this is an IT computer, ask the IT administrator to add it.</p>'
            . '<p class="small muted mono">Address seen by the server: ' . esc($ip) . '</p>'
            . '<p><a class="btn" href="../">Back to GrandeLens</a></p></main></body></html>';
        return;
    }
    render_shell('it');
}
