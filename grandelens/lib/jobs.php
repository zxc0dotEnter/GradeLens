<?php
/* Work the server does by itself, whether or not anybody has the site open:
   1. email the teacher when a deadline is reached, 2. release results automatically when the teacher chose "auto" and every student has a grade,
   3. send waiting emails, 4. tidy old rows. It runs from cron.php (Windows Task Scheduler) and, at most once a minute, whenever someone loads their data. */
declare(strict_types=1);

function jobs_run(bool $force = false): array {
    if (!$force && time() - (int)setting_get('last_job') < 60) return ['skipped' => true];
    setting_put('last_job', (string)time());
    $r = ['deadlines' => 0, 'released' => 0];

    // 1. deadline notices
    foreach (rows('SELECT t.*, s.subject, c.name AS cls, c.branch AS branch FROM tasks t JOIN sections s ON s.id=t.section_id JOIN classes c ON c.id=s.class_id WHERE t.notified=0 AND t.deadline<=?', [now_dt()]) as $t) {
        $tc = row('SELECT name, email FROM teachers WHERE id=?', [$t['teacher_id']]);
        upd('tasks', ['notified' => 1], 'id=?', [$t['id']]);
        if (!$tc) continue;
        mail_queue($tc['email'], "Deadline reached: {$t['title']} ({$t['cls']})",
            "Hello {$tc['name']},\n\n" . TYPE_LABEL[$t['type']] . " \"{$t['title']}\" for {$t['cls']} ({$t['branch']}) closed on " . date('M j, Y g:i A T', strtotime($t['deadline'] . ' UTC')) . ".\n\nOpen GrandeLens and choose how the results reach the section:\n  1. Send automatically once every student has a grade, or\n  2. Release them yourself when you are ready.\n\nThis choice cannot be undone.", 'deadline', $t['id']);
        $r['deadlines']++;
    }

    // 2. automatic release
    $r['released'] = count(jobs_auto_release());

    // 3. mail: a code or key that could not be sent in time is no use any more, so it is dropped instead of being sent late
    ex("UPDATE mail_outbox SET status='failed', error=?, body=? WHERE status='queued' AND kind='code' AND created_at<?", ['Expired before it could be sent.', '(expired)', ago_dt(900)]);
    ex("UPDATE mail_outbox SET status='failed', error=?, body=? WHERE status='queued' AND kind='key' AND created_at<?", ['Expired before it could be sent.', '(expired)', ago_dt(86400)]);
    mail_flush(30);

    // 4. tidy up
    ex('DELETE FROM recovery_codes WHERE expires_at<?', [now_dt()]);
    ex('DELETE FROM login_attempts WHERE updated_at<?', [ago_dt(86400)]);
    ex("DELETE FROM mail_outbox WHERE status<>'queued' AND created_at<?", [ago_dt(90 * 86400)]);
    return $r;
}

/* Release results automatically for work whose teacher chose "auto", once the deadline has passed and every student has a score.
   Optionally limited to one teacher (used right after that teacher saves). Returns the ids that were released. */
function jobs_auto_release(?string $teacherId = null): array {
    $collect = []; $done = [];
    $sql = 'SELECT * FROM tasks WHERE release_policy=? AND sent_at IS NULL AND deadline<=?'; $p = ['auto', now_dt()];
    if ($teacherId !== null) { $sql .= ' AND teacher_id=?'; $p[] = $teacherId; }
    foreach (rows($sql, $p) as $t) {
        $roster = roster_ids($t['section_id']);
        if (!$roster) continue;
        if ($t['grade_mode'] === 'group') $scored = array_column(rows('SELECT m.student_id FROM task_group_members m JOIN task_groups g ON g.id=m.group_id WHERE g.task_id=? AND g.score IS NOT NULL', [$t['id']]), 'student_id');
        else $scored = array_column(rows('SELECT student_id FROM task_scores WHERE task_id=?', [$t['id']]), 'student_id');
        if (count(array_diff($roster, $scored)) === 0) { do_release($t, 'all', $collect); $done[] = $t['id']; }
    }
    if ($collect) { queue_release_mails($collect); mail_flush(30); }
    return $done;
}
