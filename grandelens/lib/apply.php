<?php
/* Saving: the browser sends what changed, the server checks every item against who is allowed to change it,
   then writes it. Nothing the browser says about ownership, release state or other people is trusted. */
declare(strict_types=1);

function skin_ok($v): ?string { return ($v === null || $v === '' || $v === 'classic') ? null : (in_array($v, SKIN_IDS, true) ? $v : fail('That colour preset does not exist.')); }
function class_id(string $branch, string $name): int {
    $r = row('SELECT id FROM classes WHERE branch=? AND name=?', [$branch, $name]);
    if ($r) return (int)$r['id'];
    ins('classes', ['branch' => $branch, 'name' => $name]);
    return last_id();
}

/* A student the teacher "adds" may already be on the class list (another teacher teaches the same class, or the list was imported
   before). Those are matched, not duplicated: the browser's temporary id is mapped to the existing student's id. */
function mapid($id) { return $GLOBALS['GL_IDMAP'][(string)$id] ?? (string)$id; }
function find_same_student(int $classId, string $name, ?string $sid): ?array {
    if ($sid !== null) { $r = row('SELECT * FROM students WHERE LOWER(student_no)=LOWER(?)', [$sid]); if ($r) return (int)$r['class_id'] === $classId ? $r : null; }
    foreach (rows('SELECT * FROM students WHERE class_id=?', [$classId]) as $r) if (name_key($r['name']) === name_key($name)) return $r;
    return null;
}

/* ---------- checks ---------- */
function v_weights($w): ?array {
    if ($w === null) return null;
    if (!is_array($w)) fail('The grading weights are not valid.');
    $out = []; $sum = 0.0;
    foreach (CAT_KEYS as $k) { $x = NUM($w[$k] ?? 0, 0, 100, 'A weight'); $out[$k] = $x; $sum += $x; }
    if (abs($sum - 100) > 0.01) fail('The category weights must add up to 100.');
    return $out;
}
function v_sem($s): ?array {
    if ($s === null) return null;
    if (!is_array($s)) fail('The semester is not valid.');
    $start = ISODATE($s['start'] ?? null, 'The semester start'); $end = ISODATE($s['end'] ?? null, 'The semester end');
    if ($start && $end && $end < $start) fail('The semester cannot end before it starts.');
    $days = ($s['days'] ?? null) === null || $s['days'] === '' ? null : (int)NUM($s['days'], 0, 400, 'The number of class days');
    $closed = isset($s['closed']) && is_numeric($s['closed']) ? (int)$s['closed'] : null;
    return ['name' => S($s['name'] ?? null, 80, false), 'start' => $start, 'end' => $end, 'days' => $days ?: null, 'closed' => $closed];
}
function weights_cols(?array $w, string $prefix = 'w_'): array {
    $o = []; foreach (CAT_KEYS as $k) $o[$prefix . $k] = $w === null ? null : $w[$k]; return $o;
}

/* ---------- teacher: themselves ---------- */
function save_teacher_self(array $me, array $t): void {
    $u = [];
    if (array_key_exists('skin', $t)) $u['skin'] = skin_ok($t['skin']);
    if (!empty($t['scheme']) && is_array($t['scheme'])) {
        $w = v_weights($t['scheme']['w'] ?? null); $sem = v_sem($t['scheme']['sem'] ?? null);
        if ($w === null) fail('Choose how grades are calculated.');
        $row = weights_cols($w) + ['sem_name' => $sem['name'] ?? null, 'sem_start' => $sem['start'] ?? null, 'sem_end' => $sem['end'] ?? null, 'sem_days' => $sem['days'] ?? null];
        if (val('SELECT COUNT(*) FROM grading_schemes WHERE teacher_id=?', [$me['id']])) upd('grading_schemes', $row, 'teacher_id=?', [$me['id']]);
        else ins('grading_schemes', ['teacher_id' => $me['id']] + $row);
        if ($me['setup_at'] === null) $u['setup_at'] = now_dt();
    }
    upd('teachers', $u, 'id=?', [$me['id']]);
}

/* ---------- teacher: sections, attendance, final grades ---------- */
function save_section(array $me, array $s, array &$mails): void {
    $id = $s['id'] ?? null; if (!valid_id($id)) fail('A section has no valid id.');
    $cur = row('SELECT * FROM sections WHERE id=?', [$id]);
    if ($cur && $cur['teacher_id'] !== $me['id']) fail('That section belongs to another teacher.', 403);
    $branch = S($s['branch'] ?? null, 80, true, 'The campus'); $cls = S($s['name'] ?? null, 60, true, 'The class name'); $subject = S($s['subject'] ?? null, 120, true, 'The subject');
    $locked = $cur && $cur['final_at'] !== null;      // after the final grades are sent, grading and absences are locked
    $sem = v_sem($s['sem'] ?? null);
    $d = ['class_id' => class_id($branch, $cls), 'subject' => $subject, 'closed_at' => $sem && $sem['closed'] ? ms_dt($sem['closed']) : null];
    if (!$locked) $d += weights_cols(v_weights($s['weights'] ?? null)) + ['sem_name' => $sem['name'] ?? null, 'sem_start' => $sem['start'] ?? null, 'sem_end' => $sem['end'] ?? null, 'sem_days' => $sem['days'] ?? null];
    if ($cur) upd('sections', $d, 'id=?', [$id]);
    else { ins('sections', ['id' => $id, 'teacher_id' => $me['id'], 'created_at' => now_dt()] + $d); $cur = row('SELECT * FROM sections WHERE id=?', [$id]); $GLOBALS['GL_NEWSEC'] = true; }
    $roster = array_flip(roster_ids($id));
    if (!$locked && isset($s['absent']) && is_array($s['absent'])) {
        ex('DELETE FROM attendance WHERE section_id=?', [$id]);
        foreach ($s['absent'] as $sid => $n) { $sid = mapid($sid); if (isset($roster[$sid]) && (int)$n > 0) ins('attendance', ['section_id' => $id, 'student_id' => $sid, 'absences' => (int)NUM($n, 0, 400, 'Absences')]); }
    }
    if (!$locked && !empty($s['final']['grades']) && is_array($s['final']['grades'])) {
        ex('DELETE FROM final_grades WHERE section_id=?', [$id]);
        foreach ($s['final']['grades'] as $sid => $g) {
            $sid = mapid($sid);
            if (!isset($roster[$sid]) || !is_array($g)) continue;
            $rowsJ = []; foreach (($g['rows'] ?? []) as $r) if (is_array($r)) $rowsJ[] = ['cat' => (string)($r['cat'] ?? ''), 'label' => (string)($r['label'] ?? ''), 'weight' => (float)($r['weight'] ?? 0), 'pct' => isset($r['pct']) && is_numeric($r['pct']) ? (float)$r['pct'] : null];
            ins('final_grades', ['section_id' => $id, 'student_id' => $sid, 'grade' => isset($g['grade']) && is_numeric($g['grade']) ? round((float)$g['grade'], 2) : null,
                'exam_pct' => isset($g['exam']) && is_numeric($g['exam']) ? round((float)$g['exam'], 2) : null, 'absences' => isset($g['absent']) && is_numeric($g['absent']) ? (int)$g['absent'] : null,
                'class_days' => isset($g['days']) && is_numeric($g['days']) ? (int)$g['days'] : null, 'breakdown' => json_encode($rowsJ)]);
        }
        upd('sections', ['final_at' => now_dt(), 'final_by' => $me['id']], 'id=?', [$id]);
        foreach (rows('SELECT name, email FROM students WHERE class_id=? AND email IS NOT NULL', [$cur['class_id']]) as $st)
            $mails[] = [$st['email'], "Final grade posted: $subject", 'Hi ' . first_name($st['name']) . ",\n\nYour teacher sent the final grades for $subject ($cls). Open GrandeLens to see your overall grade and exam grade.", 'final', null];
    }
}
function first_name(string $n): string { $p = preg_split('/\s+/', trim($n)); return $p[0] ?? $n; }

/* ---------- teacher: students (the class list) ---------- */
function save_student_by_teacher(array $me, array $s): void {
    $id = $s['id'] ?? null; if (!valid_id($id)) fail('A student has no valid id.');
    $cur = row('SELECT * FROM students WHERE id=?', [$id]);
    $sid = SID($s['sid'] ?? null);
    if ($sid !== null && !preg_match('/^[A-Za-z0-9-]{3,20}$/', $sid)) fail('A Student ID may use letters, numbers and dashes only.');
    if ($cur) {
        if (!val('SELECT COUNT(*) FROM sections WHERE teacher_id=? AND class_id=?', [$me['id'], $cur['class_id']])) fail('That student is not in one of your classes.', 403);
        if ($sid !== null && empty($cur['student_no'])) {
            if (val('SELECT COUNT(*) FROM students WHERE student_no=? AND id<>?', [$sid, $id])) fail("The Student ID $sid already belongs to another student.");
            upd('students', ['student_no' => $sid], 'id=?', [$id]);
        }
        return;
    }
    $name = S($s['name'] ?? null, 120, true, 'The student name'); $branch = S($s['branch'] ?? null, 80, true, 'The campus'); $cls = S($s['section'] ?? null, 60, true, 'The class');
    $c = row('SELECT id FROM classes WHERE branch=? AND name=?', [$branch, $cls]);
    if (!$c || !val('SELECT COUNT(*) FROM sections WHERE teacher_id=? AND class_id=?', [$me['id'], $c['id']])) fail('You can only add students to your own classes.', 403);
    if ($sid !== null && val('SELECT COUNT(*) FROM students WHERE LOWER(student_no)=LOWER(?) AND class_id<>?', [$sid, $c['id']])) fail("The Student ID $sid already belongs to another student.");
    if ($dup = find_same_student((int)$c['id'], $name, $sid)) {
        $GLOBALS['GL_IDMAP'][$id] = $dup['id'];
        if ($sid !== null && empty($dup['student_no'])) upd('students', ['student_no' => $sid], 'id=?', [$dup['id']]);
        return;
    }
    ins('students', ['id' => $id, 'student_no' => $sid, 'name' => $name, 'class_id' => (int)$c['id'], 'email' => null, 'pass_hash' => null, 'has_account' => 0, 'created_at' => now_dt()]);
}

/* ---------- teacher: work ---------- */
function save_task(array $me, array $t): void {
    $id = $t['id'] ?? null; if (!valid_id($id)) fail('A piece of work has no valid id.');
    $sec = row('SELECT * FROM sections WHERE id=?', [$t['sectionId'] ?? '']);
    if (!$sec || $sec['teacher_id'] !== $me['id']) fail('That section is not yours.', 403);
    $cur = row('SELECT * FROM tasks WHERE id=?', [$id]);
    if ($cur && $cur['teacher_id'] !== $me['id']) fail('That work belongs to another teacher.', 403);
    $type = $t['type'] ?? ''; if (!in_array($type, TASK_TYPES, true)) fail('Unknown type of work.');
    $title = S($t['title'] ?? null, 200, true, 'The title');
    $max = NUM($t['max'] ?? null, 0.01, 1000, 'The highest score');
    $date = ISODATE($t['date'] ?? null, 'The date'); if (!$date) fail('The date is required.');
    $dl = $t['deadline'] ?? null; if (!is_numeric($dl)) fail('The deadline is required.');
    $period = $type === 'exam' && in_array($t['period'] ?? null, ['prelim', 'midterm', 'finals'], true) ? $t['period'] : null;
    $policy = in_array($t['policy'] ?? null, ['auto', 'manual'], true) ? $t['policy'] : null;
    if ($cur) {
        $d = [];
        if ($cur['sent_at'] === null) $d = ['section_id' => $sec['id'], 'type' => $type, 'title' => $title, 'max_score' => $max, 'work_date' => $date, 'deadline' => ms_dt((int)$dl), 'period' => $period];
        if ($cur['release_policy'] === null && $policy !== null) $d += ['release_policy' => $policy, 'policy_at' => now_dt()];   // chosen once
        upd('tasks', $d, 'id=?', [$id]);
    } else {
        $imp = !empty($t['imported']) ? 1 : 0;
        ins('tasks', ['id' => $id, 'section_id' => $sec['id'], 'teacher_id' => $me['id'], 'type' => $type, 'title' => $title, 'max_score' => $max, 'work_date' => $date, 'deadline' => ms_dt((int)$dl),
            'period' => $period, 'batch' => S($t['batch'] ?? null, 24, false), 'grade_mode' => 'individual', 'imported' => $imp, 'notified' => $imp, 'release_policy' => $policy, 'policy_at' => $policy ? now_dt() : null, 'created_at' => now_dt()]);
    }
}
function save_grades(array $me, string $taskId, array $g, array $lockedBefore): void {
    $task = row('SELECT * FROM tasks WHERE id=?', [$taskId]);
    if (!$task || $task['teacher_id'] !== $me['id']) fail('That work is not yours.', 403);
    if (isset($lockedBefore[$taskId])) return;       // results were already sent: scores are locked
    $roster = array_flip(roster_ids($task['section_id'])); $max = (float)$task['max_score'];
    $mode = ($g['mode'] ?? '') === 'group' ? 'group' : 'individual';
    ex('DELETE FROM task_scores WHERE task_id=?', [$taskId]); ex('DELETE FROM recitation_tallies WHERE task_id=?', [$taskId]); ex('DELETE FROM task_groups WHERE task_id=?', [$taskId]);
    foreach (($g['scores'] ?? []) as $sid => $v) { $sid = mapid($sid); if ($v === null || !isset($roster[$sid])) continue; ins('task_scores', ['task_id' => $taskId, 'student_id' => $sid, 'score' => NUM($v, 0, $max, 'A score')]); }
    foreach (($g['recit'] ?? []) as $sid => $r) { $sid = mapid($sid); if (!is_array($r) || !isset($roster[$sid])) continue; $p = (int)NUM($r['p'] ?? 0, 0, 100000, 'A tally'); $m = (int)NUM($r['m'] ?? 0, 0, 100000, 'A tally'); if ($p || $m) ins('recitation_tallies', ['task_id' => $taskId, 'student_id' => $sid, 'correct' => $p, 'missed' => $m]); }
    foreach (($g['groups'] ?? []) as $gr) {
        if (!is_array($gr) || !valid_id($gr['id'] ?? null)) continue;
        ins('task_groups', ['id' => $gr['id'], 'task_id' => $taskId, 'name' => S($gr['name'] ?? 'Group', 80, false) ?? 'Group', 'score' => isset($gr['score']) && $gr['score'] !== null ? NUM($gr['score'], 0, $max, 'A group score') : null]);
        foreach (array_unique(array_map('mapid', (array)($gr['members'] ?? []))) as $sid) if (isset($roster[$sid])) ins('task_group_members', ['group_id' => $gr['id'], 'student_id' => $sid]);
    }
    upd('tasks', ['grade_mode' => $mode], 'id=?', [$taskId]);
}

/* Release results to students: once, for the whole section or a list. $collect gathers who to email. */
function do_release(array $task, $to, array &$collect): void {
    if ($task['sent_at'] !== null) return;
    $roster = roster_ids($task['section_id']);
    $all = ($to === 'all');
    $ids = $all ? $roster : array_values(array_intersect((array)$to, $roster));
    upd('tasks', ['sent_at' => now_dt(), 'sent_to_all' => $all ? 1 : 0, 'release_policy' => $task['release_policy'] ?? 'manual', 'policy_at' => $task['policy_at'] ?? now_dt()], 'id=?', [$task['id']]);
    if (!$all) foreach ($ids as $sid) ins('task_recipients', ['task_id' => $task['id'], 'student_id' => $sid]);
    foreach ($ids as $sid) $collect[$task['section_id']][$sid][] = [$task['title'], $task['type'], $task['id']];
}
const TYPE_LABEL = ['exam' => 'Exam', 'longquiz' => 'Long Quiz', 'performance' => 'Performance Task', 'quiz' => 'Quiz', 'assignment' => 'Assignment', 'activity' => 'Activity', 'recitation' => 'Recitation'];
/* One email per student per subject, however many pieces of work were released together. */
function queue_release_mails(array $collect): void {
    foreach ($collect as $secId => $byStudent) {
        $sec = row('SELECT s.subject, c.name AS cls FROM sections s JOIN classes c ON c.id=s.class_id WHERE s.id=?', [$secId]); if (!$sec) continue;
        foreach ($byStudent as $sid => $items) {
            $st = row('SELECT name, email FROM students WHERE id=?', [$sid]); if (!$st || empty($st['email'])) continue;
            $hi = 'Hi ' . first_name($st['name']) . ",\n\n";
            if (count($items) === 1) mail_queue($st['email'], 'Result posted: ' . $items[0][0], $hi . 'Your result for ' . TYPE_LABEL[$items[0][1]] . ' "' . $items[0][0] . '" (' . $sec['subject'] . ') is now in your GrandeLens account.', 'result', $items[0][2]);
            else mail_queue($st['email'], 'Grades posted: ' . $sec['subject'], $hi . 'Your teacher posted grades for ' . $sec['subject'] . ' (' . $sec['cls'] . '). Open GrandeLens to see your scores.', 'result');
        }
    }
}

/* ---------- one save from a teacher ---------- */
function apply_teacher(array $me, array $p): array {
    $mails = []; $collect = []; $locked = []; $GLOBALS['GL_IDMAP'] = []; $GLOBALS['GL_NEWSEC'] = false;
    tx(function () use ($me, $p, &$mails, &$collect, &$locked) {
        foreach (($p['tasks']['up'] ?? []) as $t) if (valid_id($t['id'] ?? null) && ($c = row('SELECT sent_at FROM tasks WHERE id=? AND teacher_id=?', [$t['id'], $me['id']])) && $c['sent_at'] !== null) $locked[$t['id']] = true;
        foreach (array_keys((array)($p['grades']['up'] ?? [])) as $tid) if (($c = row('SELECT sent_at FROM tasks WHERE id=? AND teacher_id=?', [$tid, $me['id']])) && $c['sent_at'] !== null) $locked[$tid] = true;
        if (isset($p['teacher']) && is_array($p['teacher'])) save_teacher_self($me, $p['teacher']);
        foreach (($p['sections']['up'] ?? []) as $s) save_section($me, (array)$s, $mails);
        foreach (($p['students']['up'] ?? []) as $s) save_student_by_teacher($me, (array)$s);
        foreach (($p['tasks']['up'] ?? []) as $t) save_task($me, (array)$t);
        foreach ((array)($p['grades']['up'] ?? []) as $tid => $g) save_grades($me, (string)$tid, (array)$g, $locked);
        foreach (($p['tasks']['up'] ?? []) as $t) {            // release last, so the scores saved above are already in place
            if (empty($t['sentAt'])) continue;
            $task = row('SELECT * FROM tasks WHERE id=? AND teacher_id=?', [$t['id'], $me['id']]);
            if ($task) do_release($task, ($t['sentTo'] ?? 'all') === 'all' ? 'all' : array_map('mapid', (array)$t['sentTo']), $collect);
        }
        foreach (($p['tasks']['del'] ?? []) as $id) ex('DELETE FROM tasks WHERE id=? AND teacher_id=?', [(string)$id, $me['id']]);
        foreach (($p['sections']['del'] ?? []) as $id) ex('DELETE FROM sections WHERE id=? AND teacher_id=?', [(string)$id, $me['id']]);
    });
    foreach ($mails as $m) mail_queue($m[0], $m[1], $m[2], $m[3], $m[4]);
    queue_release_mails($collect);
    $released = jobs_auto_release($me['id']);       // "send automatically" work whose last score has just been entered
    mail_flush();
    return ['ok' => true, 'locked' => array_keys($locked), 'released' => $released, 'refresh' => !empty($GLOBALS['GL_IDMAP']) || !empty($GLOBALS['GL_NEWSEC'])];
}

/* ---------- one save from a student: only their own "marked done" ticks and colour preset ---------- */
function apply_student(array $me, array $p): array {
    tx(function () use ($me, $p) {
        if (array_key_exists('skin', $p)) upd('students', ['skin' => skin_ok($p['skin'])], 'id=?', [$me['id']]);
        $mine = fn(string $tid) => (bool)val('SELECT COUNT(*) FROM tasks t JOIN sections s ON s.id=t.section_id WHERE t.id=? AND s.class_id=?', [$tid, $me['class_id']]);
        foreach ((array)($p['done']['set'] ?? []) as $tid) if (is_string($tid) && $mine($tid) && !val('SELECT COUNT(*) FROM student_done WHERE student_id=? AND task_id=?', [$me['id'], $tid])) ins('student_done', ['student_id' => $me['id'], 'task_id' => $tid, 'marked_at' => now_dt()]);
        foreach ((array)($p['done']['unset'] ?? []) as $tid) if (is_string($tid)) ex('DELETE FROM student_done WHERE student_id=? AND task_id=?', [$me['id'], $tid]);
    });
    return ['ok' => true];
}
