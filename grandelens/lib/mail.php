<?php
/* Email: every message goes into the mail_outbox table first, then is sent through SMTP (for example Gmail) or only recorded ("log" mode). */
declare(strict_types=1);

function mail_queue(string $to, string $subject, string $body, string $kind, ?string $taskId = null): void {
    if (!filter_var($to, FILTER_VALIDATE_EMAIL)) return;
    ins('mail_outbox', ['to_email' => mb_substr($to, 0, 160), 'subject' => mb_substr($subject, 0, 200), 'body' => $body, 'kind' => $kind, 'status' => 'queued', 'tries' => 0, 'task_id' => $taskId, 'created_at' => now_dt()]);
}

/* The mail server as a whole cannot be used right now (not reachable, sign-in refused, sender not allowed): not the fault of one message. */
class SmtpDown extends RuntimeException {}

/* Send what is waiting. Safe to call often: it takes at most $limit messages and gives each at most a few tries.
   When the mail server itself cannot be used (the school has no internet, a wrong app password), it stops at once and leaves the rest
   waiting for a minute and a half, so nobody who loads a page has to wait for a mail server that is not answering. */
function mail_flush(int $limit = 20): void {
    $c = cfg('mail'); $smtp = ($c['mode'] ?? 'log') === 'smtp';
    if ($smtp && time() < (int)setting_get('mail_pause')) return;
    foreach (rows('SELECT * FROM mail_outbox WHERE status=? ORDER BY id LIMIT ' . (int)$limit, ['queued']) as $m) {
        if (!$smtp) { upd('mail_outbox', ['status' => 'logged', 'sent_at' => now_dt()], 'id=?', [$m['id']]); continue; }
        try {
            smtp_send($c, $m['to_email'], $m['subject'], $m['body']);
            // Codes and keys are not kept once they have been delivered.
            $keep = in_array($m['kind'], ['code', 'key'], true) ? '(not kept: it holds a one-time code)' : $m['body'];
            upd('mail_outbox', ['status' => 'sent', 'sent_at' => now_dt(), 'error' => null, 'body' => $keep], 'id=?', [$m['id']]);
        } catch (SmtpDown $e) {
            upd('mail_outbox', ['error' => mb_substr($e->getMessage(), 0, 250)], 'id=?', [$m['id']]);
            setting_put('mail_pause', (string)(time() + 90));
            return;
        } catch (Throwable $e) {
            $tries = (int)$m['tries'] + 1;
            upd('mail_outbox', ['tries' => $tries, 'status' => $tries >= 5 ? 'failed' : 'queued', 'error' => mb_substr($e->getMessage(), 0, 250)], 'id=?', [$m['id']]);
        }
    }
}

function smtp_read($fp): array {   // one full reply, which may span several lines ("250-..." then "250 ...")
    $text = ''; $code = 0;
    while (($line = fgets($fp, 1024)) !== false) {
        $text .= $line;
        if (strlen($line) >= 4 && $line[3] === ' ') { $code = (int)substr($line, 0, 3); break; }
        if (strlen($line) < 4) break;
    }
    return [$code, $text];
}
function smtp_cmd($fp, string $cmd, array $ok): string {
    if ($cmd !== '') fwrite($fp, $cmd . "\r\n");
    [$code, $text] = smtp_read($fp);
    if (!in_array($code, $ok, true)) throw new RuntimeException('The mail server said: ' . trim($text));
    return $text;
}
/* Text for a mail header: plain text stays as it is, anything else becomes UTF-8 "encoded words" of at most 75 characters. Line breaks can never get in. */
function mime_header(string $s): string {
    $s = trim(preg_replace('/[\x00-\x1F\x7F]+/', ' ', $s));
    if (!preg_match('/[^\x20-\x7E]/', $s)) return $s;
    $words = []; $cur = '';
    foreach (mb_str_split($s) as $ch) { if (strlen($cur . $ch) > 42) { $words[] = $cur; $cur = ''; } $cur .= $ch; }
    if ($cur !== '') $words[] = $cur;
    return implode("\r\n ", array_map(fn($w) => '=?UTF-8?B?' . base64_encode($w) . '?=', $words));
}
function mime_name(string $s): string {   // a display name to put before <address>
    $s = trim(preg_replace('/[\x00-\x1F\x7F]+/', ' ', $s));
    if ($s === '') return '';
    return preg_match('/[^\x20-\x7E]/', $s) ? mime_header($s) : '"' . addcslashes($s, "\"\\") . '"';
}

function smtp_send(array $c, string $to, string $subject, string $body): void {
    $host = (string)$c['host']; $port = (int)$c['port']; $secure = (string)($c['secure'] ?? 'tls');
    $ctx = stream_context_create(['ssl' => ['verify_peer' => $c['verify_tls'] ?? true, 'verify_peer_name' => $c['verify_tls'] ?? true, 'SNI_enabled' => true, 'peer_name' => $host]]);
    $fp = @stream_socket_client(($secure === 'ssl' ? 'ssl://' : 'tcp://') . $host . ':' . $port, $en, $es, 8, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) throw new SmtpDown("Could not reach the mail server $host:$port ($es)");
    stream_set_timeout($fp, 12);
    try {
        $from = (string)(($c['from'] ?? '') ?: ($c['user'] ?? ''));
        $name = preg_replace('/[^A-Za-z0-9.\-]/', '', $_SERVER['SERVER_NAME'] ?? 'localhost') ?: 'localhost';
        try {   // steps about the mail server itself
            smtp_cmd($fp, '', [220]);
            smtp_cmd($fp, 'EHLO ' . $name, [250]);
            if ($secure === 'tls') {
                smtp_cmd($fp, 'STARTTLS', [220]);
                if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) throw new RuntimeException('Could not start a secure connection to the mail server.');
                smtp_cmd($fp, 'EHLO ' . $name, [250]);
            }
            if (!empty($c['user'])) {
                smtp_cmd($fp, 'AUTH LOGIN', [334]);
                smtp_cmd($fp, base64_encode((string)$c['user']), [334]);
                smtp_cmd($fp, base64_encode((string)$c['pass']), [235]);
            }
            smtp_cmd($fp, 'MAIL FROM:<' . $from . '>', [250]);
        } catch (SmtpDown $e) { throw $e; } catch (RuntimeException $e) { throw new SmtpDown($e->getMessage()); }
        // steps about this one message
        smtp_cmd($fp, 'RCPT TO:<' . $to . '>', [250, 251]);
        smtp_cmd($fp, 'DATA', [354]);
        $domain = strpos($from, '@') !== false ? substr(strrchr($from, '@'), 1) : 'grandelens.local';
        $hdr = 'Date: ' . date('r') . "\r\nFrom: " . trim(mime_name((string)($c['from_name'] ?? 'GrandeLens')) . " <$from>") . "\r\nTo: <$to>\r\nSubject: " . mime_header($subject) .
            "\r\nMessage-ID: <" . bin2hex(random_bytes(8)) . "@$domain>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n";
        $data = $hdr . chunk_split(base64_encode(str_replace(["\r\n", "\r"], "\n", $body)), 76, "\r\n");
        fwrite($fp, $data . "\r\n.\r\n");
        [$code, $text] = smtp_read($fp);
        if ($code !== 250) throw new RuntimeException('The mail server refused the message: ' . trim($text));
        @fwrite($fp, "QUIT\r\n");
    } finally { @fclose($fp); }
}
