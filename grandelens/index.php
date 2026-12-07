<?php
/* Front door: two separate sign-in links. The IT department page is deliberately not listed here. */
require_once __DIR__ . '/lib/page.php';
$GLOBALS['GL_ASSET_PREFIX'] = '';
page_head('GrandeLens');
echo '<style>.home{min-height:100vh;display:grid;place-items:center;padding:24px}.home .card{max-width:560px;width:100%;gap:18px}.home .pick{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:520px){.home .pick{grid-template-columns:1fr}}.home .pick a{display:flex;flex-direction:column;gap:4px;padding:18px;border:1px solid var(--line);border-radius:12px;text-decoration:none;color:inherit;background:var(--surface)}.home .pick a:hover,.home .pick a:focus-visible{border-color:var(--accent)}.home .pick b{font:600 18px "Bricolage Grotesque",system-ui,sans-serif}</style>';
echo '</head><body><main class="home"><div class="card col"><div class="brand"><img class="logo" src="assets/logo.png" alt="" width="30" height="30"><span>GrandeLens</span></div>'
   . '<h1>Choose how you sign in</h1><p class="muted">Teachers and students use separate pages, each with its own sign-in.</p>'
   . '<div class="pick"><a href="teacher/"><b>Teacher</b><span class="small muted">Assign work, record scores, send results.</span></a>'
   . '<a href="student/"><b>Student</b><span class="small muted">See your work, results and final grades.</span></a></div></div></main></body></html>';
