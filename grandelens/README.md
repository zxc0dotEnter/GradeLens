# GrandeLens – XAMPP + MySQL version

GrandeLens is a grading website for schools. This version runs on a server with **XAMPP** (Apache + PHP + MySQL/MariaDB). Everything is stored in the MySQL database `grandelens`; the browser keeps nothing.

There is **no demo mode and no sample data**. Each kind of user has its **own page and its own sign-in**:

| Who | Link (replace `SERVER` with the server's name or IP) | How the account is made |
|---|---|---|
| Teacher | `http://SERVER/grandelens/teacher/` | IT creates it (IT page → *Add teacher*) |
| Student | `http://SERVER/grandelens/student/` | The student signs up with a Gmail, once a teacher has added the subject for that class; the account is matched to the class list by Student ID or name |
| IT department | `http://SERVER/grandelens/it/` | Created by the install file; opens **only on computers the IT team approved** |

The front page `http://SERVER/grandelens/` lists only the teacher and student links. The IT link is never shown there.

---

## 1. Install (about 10 minutes)

1. Install **XAMPP 8.x** for Windows. Open the XAMPP Control Panel and **Start** *Apache* and *MySQL*.
2. Copy the folder `grandelens` (this folder) into `C:\xampp\htdocs\`, so that `C:\xampp\htdocs\grandelens\index.php` exists.
3. Open `http://localhost/phpmyadmin` → **Import** → *Choose file* → `C:\xampp\htdocs\grandelens\sql\grandelens.sql` → **Go**.
   This creates the database, all 22 tables, the first IT account and the server PC as the first approved IT computer.
4. Check the setup (shows what to fix, in plain words):
   ```
   C:\xampp\php\php.exe C:\xampp\htdocs\grandelens\tools\check_setup.php
   ```
   If it says an extension is missing, open `C:\xampp\php\php.ini`, remove the `;` in front of the line (`extension=pdo_mysql`, `extension=mbstring`, `extension=openssl`, `extension=sodium`, `extension=intl`), save, and restart Apache.
5. **On the server PC**, open `http://localhost/grandelens/it/` and sign in with
   **IT ID `IT-001`** (or username `ithelp`) and password **`ChangeMe#2026`**.
   GrandeLens makes you choose your own password before anything else.
6. IT page → **Add teacher** for every teacher (ID number, name, email, username, first password). Give each teacher the teacher link and their login.
7. Teachers sign in, set up their grading (category weights, semester), add their sections and import the class list from Excel. Students can then sign up on the student page.

> Open the IT page on the server PC with `http://localhost/...`, not with the PC's own network address. The server then sees `127.0.0.1` / `::1`, which are already approved.

---

## 2. IT department: only the approved computers

The IT page and every IT action are checked on the server before anything is shown or done:

* The computer's address must match an entry on **IT page → Computers** (one address such as `192.168.1.20`, or a range such as `192.168.1.0/28`).
* Optional **MAC address**: when filled in, the computer must also have that network card. The server reads it from the network (ARP), which works for computers on the **same network as the server**.
* Any other computer gets a plain refusal page with no sign-in form, and the attempt is written to the **Activity log**.
* IT can add, turn off and remove computers on the Computers tab. It will not let IT remove the entry that lets the current computer in.
* Give the IT computers fixed addresses (a static IP, or a DHCP reservation in the router), otherwise their address changes and they are refused.

If everyone is locked out (for example the IT PC got a new address), do it on the server PC:

```
C:\xampp\php\php.exe C:\xampp\htdocs\grandelens\tools\it_admin.php list-devices
C:\xampp\php\php.exe C:\xampp\htdocs\grandelens\tools\it_admin.php add-device "IT desk 1" 192.168.1.20 AA:BB:CC:DD:EE:FF
C:\xampp\php\php.exe C:\xampp\htdocs\grandelens\tools\it_admin.php reset-it-password IT-001 "NewPassword1"
```

(The MAC address is optional. After a password reset the IT user must choose another password at the next sign-in, and the saved teacher passwords for *See password* are re-filled as teachers sign in.)

What this protects, honestly: it keeps the IT sign-in away from every computer that is not on the list, and the IT password, the lock-out after 5 wrong tries and the activity log still apply on top. It is a network-location lock, not a physical key: someone who controls an approved computer, or who can copy its address and MAC on the same network segment, is "that computer". For a stronger lock, also restrict the IT files in Apache (see section 8).

---

## 3. Let other computers reach the server

1. On the server PC run `ipconfig` and note the **IPv4 address** (for example `192.168.1.10`). Give the server a fixed address.
2. Allow Apache through Windows Defender Firewall (private network, port 80). Do **not** open MySQL's port 3306 to the network.
3. Teachers and students use `http://192.168.1.10/grandelens/teacher/` and `.../student/`.
4. Passwords travel on every sign-in. Use this only on a trusted school network, or switch to HTTPS (XAMPP includes `https://localhost`; for other computers install a proper certificate).

## 4. Database account (recommended)

XAMPP's MySQL starts with user `root` and **no password**. Before real use, create an account just for GrandeLens. In phpMyAdmin → **SQL**:

```sql
CREATE USER 'grandelens'@'localhost' IDENTIFIED BY 'choose-a-long-password';
GRANT ALL PRIVILEGES ON grandelens.* TO 'grandelens'@'localhost';
FLUSH PRIVILEGES;
```

Then edit `config.php`: `'user' => 'grandelens', 'pass' => 'choose-a-long-password'`.

## 5. Email (deadline notices, posted results, recovery codes)

`config.php` starts in **test mode** (`'mode' => 'log'`): messages are only recorded and can be read on the IT page → **Mail log**. To send real email with Gmail:

1. Turn on 2-Step Verification for the Gmail account, then create an **App password** (Google Account → Security → App passwords).
2. In `config.php` set `'mode' => 'smtp'`, `'user'` = the Gmail address, `'pass'` = the 16-letter app password, `'from'` = the same Gmail address.
   (`smtp.gmail.com`, port `587`, `'secure' => 'tls'` are already filled in. Port `465` with `'ssl'` also works.)

Every message is saved in the database first and sent after, so nothing is lost when the internet is down: GrandeLens stops trying for about 90 seconds (so pages stay fast), then tries again. The Mail log shows each message's status and the reason when something fails. A recovery code that could not be delivered within 15 minutes is dropped instead of being sent late.

## 6. Scheduled task (deadlines even when nobody is online)

The server also does its jobs whenever somebody loads their page (at most once a minute). To send deadline emails and release results automatically at night or on weekends, add a Windows Task Scheduler job that runs every 5 minutes. In a Command Prompt run as administrator:

```
schtasks /Create /SC MINUTE /MO 5 /TN "GrandeLens jobs" /TR "C:\xampp\php\php.exe C:\xampp\htdocs\grandelens\api\cron.php"
```

## 7. Backup and updating

* **Backup**: phpMyAdmin → select `grandelens` → **Export** (Quick, SQL), or
  `C:\xampp\mysql\bin\mysqldump.exe -u root grandelens > grandelens-backup.sql`. Keep copies off the server.
* **Restore**: drop the database in phpMyAdmin, then **Import** the backup file.
* **Start over with an empty system**: drop the database `grandelens` in phpMyAdmin, then import `sql/grandelens.sql` again.
* **Update the program**: replace every file except `config.php`.
* **Class lists from Excel** use the SheetJS library. By default the teacher's browser loads it from the internet. For a school network without internet, download `xlsx.full.min.js` (SheetJS 0.18.5) once and save it as `assets/vendor/xlsx.full.min.js`; GrandeLens then uses that copy.

## 8. Security notes

* Passwords are stored as bcrypt hashes (maximum 72 characters). Five wrong passwords lock the account for five minutes, and the same computer's address after thirty.
* Teachers, students and IT use separate session cookies and the server checks the role on every call. A student's browser only ever receives that student's own released scores and final grades. Scores cannot be changed after they are released.
* The IT **See password** button shows a teacher's password only after IT types its own password again; every look is written to the Activity log. The saved copy is locked with libsodium so that neither the database nor a backup file shows it.
* `config.php`, `lib/`, `sql/`, `tools/` and `.sql`/`.md` files are blocked from browsers by `.htaccess` (XAMPP allows this by default). Keep `config.php` private; it holds the database password.
* Optional extra lock for the IT files at the Apache level: in `it/.htaccess` and `api/.htaccess` (inside `<Files "it.php">`) add `Require ip 127.0.0.1 ::1 192.168.1.20`.
* Student names, Student IDs and Gmail addresses are personal data. Follow your school's privacy policy (in the Philippines: Data Privacy Act of 2012).
* After setup, keep `'debug' => false` in `config.php`.

## 9. Troubleshooting

| What you see | What to do |
|---|---|
| Blank page or "Something went wrong on the server" | Set `'debug' => true` in `config.php` for a moment to see the reason, and look at `C:\xampp\apache\logs\error.log`. |
| "Cannot use the database" in the check | Start MySQL in XAMPP; import `sql/grandelens.sql`; check user and password in `config.php`. |
| "This computer is not approved for the IT department" | Read the address shown on that page and add it with `tools\it_admin.php add-device` on the server PC (section 2). |
| Teacher forgot the password | The teacher uses *Forgot or compromised login? Contact IT* on the teacher page; IT confirms the person and starts a recovery on the Requests tab. |
| Student forgot the password | *Forgot password?* on the student page sends a code to the student's Gmail (needs email set to `smtp`). |
| Emails do not arrive | IT page → Mail log shows each message and its error. Check the app password and that `'from'` is the Gmail address. |
| Times are off by hours | Set `'timezone'` in `config.php`. (The database keeps everything in UTC.) |

## 10. What is in the folder

```
grandelens/
  index.php            front page: Teacher and Student links
  teacher/ student/ it/   the three separate pages (each only loads its own sign-in)
  api/                 what the pages talk to (auth, state, save, account, it, cron)
  lib/                 program code (not reachable from a browser)
  assets/              the page program (app.js), styles, logo
  sql/grandelens.sql   the database: import this in phpMyAdmin
  tools/               command-line helpers: check_setup.php, it_admin.php
  config.php           database, email, time zone, lock-out settings
  README.md            this file
```

Tested with PHP 8.3 on the PHP built-in server (SQLite standing in for MySQL, with the same table definitions and strict-mode checks), real Chromium for the pages, and a fake mail server for plain, STARTTLS and SSL email. Run `tools\check_setup.php` after installing to confirm your XAMPP.
