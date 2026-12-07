<?php
/* Turns database rows into the data each person's browser works with, and only the part that person may see:
   a teacher gets their own sections, their students and every score; a student gets their own class, work and results
   (never before they are released); IT gets accounts, requests and computers. */
declare(strict_types=1);

const CAT_KEYS = ['quiz', 'act', 'assign', 'perf', 'recit', 'attend', 'exam'];
const SKIN_IDS = ['classic', 'paper', 'sage', 'sky', 'lilac', 'rose', 'dusk', 'forest', 'lamp'];
const TASK_TYPES = ['exam', 'longquiz', 'performance', 'quiz', 'assignment', 'activity', 'recitation'];

function obj(array $a): stdClass { return (object)$a; }   // maps must stay JSON objects even when empty
function fnum($v): ?float { return $v === null ? null : (float)$v; }

function weights_of(array $r, string $prefix = 'w_'): ?array {
    $w = []; $any = false;
    foreach (CAT_KEYS as $k) { $v = $r[$prefix . $k] ?? null; if ($v !== null) $any = true; $w[$k] = $v === null ? 0.0 : (float)$v; }
    return $any ? $w : null;
}
function sem_of(array $r): ?array {
    if ($r['sem_name'] === null && $r['sem_start'] === null && $r['sem_end'] === null && $r['sem_days'] === null && empty($r['closed_at'])) return null;
    return ['name' => (string)($r['sem_name'] ?? ''), 'start' => (string)($r['sem_start'] ?? ''), 'end' => (string)($r['sem_end'] ?? ''), 'days' => $r['sem_days'] === null ? null : (int)$r['sem_days'], 'closed' => dt_ms($r['closed_at'] ?? null)];
}

/* ---------- sections ---------- */
function sections_json(array $rows, ?string $onlyStudent = null): array {
    if (!$rows) return [];
    $ids = array_column($rows, 'id'); $in = in_list($ids);
    $absent = []; $final = [];
    $ap = $ids; $aw = "section_id IN ($in)";
    if ($onlyStudent !== null) { $aw .= ' AND student_id=?'; $ap[] = $onlyStudent; }
    foreach (rows("SELECT section_id, student_id, absences FROM attendance WHERE $aw", $ap) as $a) $absent[$a['section_id']][$a['student_id']] = (int)$a['absences'];
    foreach (rows("SELECT * FROM final_grades WHERE $aw", $ap) as $f) {
        $final[$f['section_id']][$f['student_id']] = ['grade' => fnum($f['grade']), 'exam' => fnum($f['exam_pct']), 'rows' => json_decode((string)$f['breakdown'], true) ?: [], 'absent' => $f['absences'] === null ? null : (int)$f['absences'], 'days' => $f['class_days'] === null ? null : (int)$f['class_days']];
    }
    $out = [];
    foreach ($rows as $r) {
        $s = ['id' => $r['id'], 'name' => $r['class_name'], 'branch' => $r['branch'], 'subject' => $r['subject'], 'teacherId' => $r['teacher_id'], 'weights' => weights_of($r), 'sem' => sem_of($r), 'absent' => obj($absent[$r['id']] ?? [])];
        if ($r['final_at'] !== null) $s['final'] = ['at' => dt_ms($r['final_at']), 'by' => $r['final_by'], 'grades' => obj(array_map(fn($g) => $g, $final[$r['id']] ?? []))];
        $out[] = $s;
    }
    return $out;
}
const SEC_SELECT = 'SELECT s.*, c.branch AS branch, c.name AS class_name FROM sections s JOIN classes c ON c.id=s.class_id';

/* ---------- tasks and grades ---------- */
function task_json(array $r, array $recipients): array {
    $sent = $r['sent_at'] !== null;
    $t = ['id' => $r['id'], 'sectionId' => $r['section_id'], 'teacherId' => $r['teacher_id'], 'type' => $r['type'], 'title' => $r['title'], 'max' => (float)$r['max_score'], 'date' => $r['work_date'],
        'deadline' => dt_ms($r['deadline']), 'created' => dt_ms($r['created_at']), 'notified' => (bool)$r['notified'], 'policy' => $r['release_policy'], 'policyAt' => dt_ms($r['policy_at']),
        'sentAt' => dt_ms($r['sent_at']), 'sentTo' => !$sent ? null : ($r['sent_to_all'] ? 'all' : array_values($recipients[$r['id']] ?? []))];
    if ($r['batch'] !== null) $t['batch'] = $r['batch'];
    if ($r['period'] !== null) $t['period'] = $r['period'];
    if ($r['imported']) $t['imported'] = true;
    return $t;
}
function recipients_of(array $taskIds): array {
    $out = [];
    if ($taskIds) foreach (rows('SELECT task_id, student_id FROM task_recipients WHERE task_id IN (' . in_list($taskIds) . ')', $taskIds) as $r) $out[$r['task_id']][] = $r['student_id'];
    return $out;
}
/* $only limits everything to one student (and hides group-mates). */
function grades_json(array $taskRows, ?string $only = null): array {
    if (!$taskRows) return [];
    $ids = array_column($taskRows, 'id'); $in = in_list($ids);
    $g = []; foreach ($taskRows as $t) $g[$t['id']] = ['mode' => $t['grade_mode'], 'scores' => [], 'groups' => [], 'recit' => []];
    $w = $only !== null ? ' AND student_id=?' : ''; $p = $only !== null ? array_merge($ids, [$only]) : $ids;
    foreach (rows("SELECT task_id, student_id, score FROM task_scores WHERE task_id IN ($in)$w", $p) as $r) $g[$r['task_id']]['scores'][$r['student_id']] = (float)$r['score'];
    foreach (rows("SELECT task_id, student_id, correct, missed FROM recitation_tallies WHERE task_id IN ($in)$w", $p) as $r) $g[$r['task_id']]['recit'][$r['student_id']] = ['p' => (int)$r['correct'], 'm' => (int)$r['missed']];
    $groups = [];
    foreach (rows("SELECT * FROM task_groups WHERE task_id IN ($in) ORDER BY id", $ids) as $gr) $groups[$gr['id']] = ['id' => $gr['id'], 'name' => $gr['name'], 'members' => [], 'score' => fnum($gr['score']), '_t' => $gr['task_id']];
    if ($groups) foreach (rows('SELECT group_id, student_id FROM task_group_members WHERE group_id IN (' . in_list(array_keys($groups)) . ')', array_keys($groups)) as $m) $groups[$m['group_id']]['members'][] = $m['student_id'];
    foreach ($groups as $gr) {
        if ($only !== null && !in_array($only, $gr['members'], true)) continue;
        $t = $gr['_t']; unset($gr['_t']);
        if ($only !== null) $gr['members'] = [$only];
        $g[$t]['groups'][] = $gr;
    }
    foreach ($g as $id => $x) { $g[$id]['scores'] = obj($x['scores']); $g[$id]['recit'] = obj($x['recit']); }
    return $g;
}

/* ---------- students ---------- */
const STU_SELECT = 'SELECT st.*, c.branch AS branch, c.name AS class_name FROM students st JOIN classes c ON c.id=st.class_id';
function student_json(array $r, array $done = [], bool $own = false): array {
    $s = ['id' => $r['id'], 'sid' => (string)($r['student_no'] ?? ''), 'name' => $r['name'], 'branch' => $r['branch'], 'section' => $r['class_name'], 'email' => $r['email'], 'hasAccount' => (bool)$r['has_account'], 'done' => obj($done)];
    if ($own) $s['skin'] = $r['skin'];
    return $s;
}

/* ---------- the three states ---------- */
function teacher_json(array $t): array {
    $o = ['id' => $t['id'], 'name' => $t['name'], 'username' => $t['username'], 'email' => $t['email'], 'status' => $t['status'], 'setupAt' => dt_ms($t['setup_at']), 'skin' => $t['skin']];
    $sc = row('SELECT * FROM grading_schemes WHERE teacher_id=?', [$t['id']]);
    if ($sc) $o['scheme'] = ['w' => weights_of($sc), 'sem' => ['name' => (string)($sc['sem_name'] ?? ''), 'start' => (string)($sc['sem_start'] ?? ''), 'end' => (string)($sc['sem_end'] ?? ''), 'days' => $sc['sem_days'] === null ? null : (int)$sc['sem_days']]];
    return $o;
}
function empty_db(): array { return ['v' => 1, 'v3' => true, 'sections' => [], 'teachers' => [], 'students' => [], 'tasks' => [], 'grades' => obj([]), 'tickets' => [], 'log' => [], 'it' => [], 'mails' => [], 'devices' => [], 'meta' => obj([])]; }

function state_teacher(array $me): array {
    $db = empty_db(); $id = $me['id'];
    $db['teachers'] = [teacher_json($me)];
    $db['meta'] = obj(['branches' => array_column(rows('SELECT DISTINCT branch FROM classes ORDER BY branch'), 'branch')]);
    $db['sections'] = sections_json(rows(SEC_SELECT . ' WHERE s.teacher_id=? ORDER BY s.created_at, s.id', [$id]));
    $tasks = rows('SELECT * FROM tasks WHERE teacher_id=? ORDER BY created_at, id', [$id]);
    $rcp = recipients_of(array_column($tasks, 'id'));
    $db['tasks'] = array_map(fn($t) => task_json($t, $rcp), $tasks);
    $db['grades'] = obj(grades_json($tasks));
    $done = [];
    foreach (rows('SELECT d.student_id, d.task_id FROM student_done d JOIN tasks t ON t.id=d.task_id WHERE t.teacher_id=?', [$id]) as $d) $done[$d['student_id']][$d['task_id']] = true;
    foreach (rows(STU_SELECT . ' WHERE st.class_id IN (SELECT class_id FROM sections WHERE teacher_id=?) ORDER BY st.name', [$id]) as $s) $db['students'][] = student_json($s, $done[$s['id']] ?? []);
    return $db;
}
function visible_to_student(array $t, array $recipients, string $sid): bool {
    return $t['sent_at'] !== null && ($t['sent_to_all'] || in_array($sid, $recipients[$t['id']] ?? [], true));
}
function state_student(array $me): array {
    $db = empty_db(); $sid = $me['id'];
    $cls = row('SELECT branch, name FROM classes WHERE id=?', [$me['class_id']]);
    $me['branch'] = $cls['branch']; $me['class_name'] = $cls['name'];
    $done = []; foreach (rows('SELECT task_id FROM student_done WHERE student_id=?', [$sid]) as $d) $done[$d['task_id']] = true;
    $db['students'] = [student_json($me, $done, true)];
    $secRows = rows(SEC_SELECT . ' WHERE s.class_id=? ORDER BY s.created_at, s.id', [$me['class_id']]);
    $db['sections'] = sections_json($secRows, $sid);
    if ($secRows) {
        $tIds = array_unique(array_column($secRows, 'teacher_id'));
        foreach (rows('SELECT id, name FROM teachers WHERE id IN (' . in_list($tIds) . ')', array_values($tIds)) as $t) $db['teachers'][] = ['id' => $t['id'], 'name' => $t['name']];
        $tasks = rows('SELECT * FROM tasks WHERE section_id IN (' . in_list(array_column($secRows, 'id')) . ') ORDER BY created_at, id', array_column($secRows, 'id'));
        $rcp = recipients_of(array_column($tasks, 'id'));
        // A student never receives another student's data, and never a result that has not been released to them.
        $db['tasks'] = array_map(function ($t) use ($rcp, $sid) {
            $j = task_json($t, $rcp);
            if (!visible_to_student($t, $rcp, $sid)) { $j['sentTo'] = $t['sent_at'] === null ? null : []; }
            else if ($j['sentTo'] !== 'all') $j['sentTo'] = [$sid];
            return $j;
        }, $tasks);
        $vis = array_values(array_filter($tasks, fn($t) => visible_to_student($t, $rcp, $sid)));
        $db['grades'] = obj(grades_json($vis, $sid));
    }
    return $db;
}
function state_it(array $me): array {
    $db = empty_db();
    $db['it'] = [['id' => $me['id'], 'name' => $me['name'], 'username' => $me['username'], 'skin' => $me['skin'], 'esc' => !empty($me['esc_pub']), 'mustChange' => (bool)$me['must_change_pw']]];
    foreach (rows('SELECT t.*, (SELECT COUNT(*) FROM sections s WHERE s.teacher_id=t.id) AS n FROM teachers t ORDER BY t.id') as $t)
        $db['teachers'][] = ['id' => $t['id'], 'name' => $t['name'], 'username' => $t['username'], 'email' => $t['email'], 'status' => $t['status'], 'vault' => !empty($t['vault']), 'sections' => (int)$t['n']];
    foreach (rows('SELECT * FROM tickets ORDER BY id DESC LIMIT 300') as $k) $db['tickets'][] = ['id' => (int)$k['id'], 'teacherId' => $k['teacher_no'], 'name' => $k['name'], 'reason' => $k['reason'], 'note' => (string)$k['note'], 'contact' => $k['contact'], 'status' => $k['status'], 'at' => dt_ms($k['created_at'])];
    foreach (rows('SELECT * FROM it_log ORDER BY id DESC LIMIT 200') as $l) $db['log'][] = ['text' => $l['action'], 'at' => dt_ms($l['at']), 'ip' => $l['ip']];
    foreach (rows('SELECT * FROM it_devices ORDER BY id') as $d) $db['devices'][] = ['id' => (int)$d['id'], 'label' => $d['label'], 'ip' => $d['ip'], 'mac' => $d['mac'], 'enabled' => (bool)$d['enabled'], 'by' => $d['added_by'], 'addedAt' => dt_ms($d['added_at']), 'lastSeen' => dt_ms($d['last_seen_at'])];
    foreach (rows('SELECT id, to_email, subject, kind, status, error, created_at FROM mail_outbox ORDER BY id DESC LIMIT 50') as $m) $db['mails'][] = ['id' => (int)$m['id'], 'to' => $m['to_email'], 'subject' => $m['subject'], 'kind' => $m['kind'], 'status' => $m['status'], 'error' => $m['error'], 'at' => dt_ms($m['created_at'])];
    $db['meta'] = obj(['yourIp' => client_ip(), 'macCheck' => exec_ok(), 'vault' => vault_ready(), 'mailMode' => cfg('mail.mode')]);
    return $db;
}
function state_for(string $role, array $me): array {
    $db = $role === 'teacher' ? state_teacher($me) : ($role === 'student' ? state_student($me) : state_it($me));
    return ['ok' => true, 'role' => $role, 'id' => $me['id'], 'db' => $db, 'now' => now_ms()];
}

/* ---------- the roster of a section: the students of its class ---------- */
function roster_ids(string $sectionId): array {
    return array_column(rows('SELECT st.id FROM students st JOIN sections s ON s.class_id=st.class_id WHERE s.id=?', [$sectionId]), 'id');
}
