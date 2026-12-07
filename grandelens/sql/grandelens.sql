-- ======================================================================
--  GrandeLens database  (MySQL 5.7+ / MariaDB 10.3+, the database that ships with XAMPP)
--
--  How to install: open phpMyAdmin (http://localhost/phpmyadmin), click "Import",
--  choose this file and press "Go". It creates the database "grandelens", every
--  table, the first IT account and the first approved IT computer (the server itself).
--
--  First IT sign-in:  IT ID  IT-001  (or username  ithelp )   password  ChangeMe#2026
--  GrandeLens makes you choose a new password the first time you sign in.
-- ======================================================================

CREATE DATABASE IF NOT EXISTS grandelens CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE grandelens;

-- ---------- people ----------------------------------------------------

-- IT department staff. Their sign-in only works from a computer listed in it_devices.
CREATE TABLE it_staff (
  id             VARCHAR(20)  NOT NULL PRIMARY KEY,
  name           VARCHAR(120) NOT NULL,
  username       VARCHAR(40)  NOT NULL,
  pass_hash      VARCHAR(255) NOT NULL,
  must_change_pw TINYINT(1)   NOT NULL DEFAULT 1,
  esc_pub        VARCHAR(120) NULL,      -- public key that teacher passwords are sealed with (libsodium)
  esc_salt       VARCHAR(64)  NULL,      -- the matching secret key is locked with a key made from the IT password
  esc_nonce      VARCHAR(64)  NULL,
  esc_secret     VARCHAR(200) NULL,
  skin           VARCHAR(20)  NULL,
  created_at     DATETIME     NOT NULL,
  last_login_at  DATETIME     NULL,
  CONSTRAINT uq_it_username UNIQUE (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE teachers (
  id             VARCHAR(20)  NOT NULL PRIMARY KEY,
  name           VARCHAR(120) NOT NULL,
  username       VARCHAR(40)  NOT NULL,
  email          VARCHAR(160) NOT NULL,
  pass_hash      VARCHAR(255) NULL,      -- NULL while IT has a recovery in progress
  vault          VARCHAR(600) NULL,      -- the password sealed for IT ("See password"), never readable without the IT password
  status         VARCHAR(10)  NOT NULL DEFAULT 'active',   -- active | disabled | recovery
  rec_hash       VARCHAR(255) NULL,      -- one-time recovery key (hashed)
  rec_until      DATETIME     NULL,
  setup_at       DATETIME     NULL,      -- NULL until the teacher has chosen how grades are calculated
  skin           VARCHAR(20)  NULL,
  created_at     DATETIME     NOT NULL,
  last_login_at  DATETIME     NULL,
  CONSTRAINT uq_teacher_username UNIQUE (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Campus + class, e.g. "Main Campus" / "BSIT 2-A". Sections and students both point to a class.
CREATE TABLE classes (
  id     INT         NOT NULL AUTO_INCREMENT PRIMARY KEY,
  branch VARCHAR(80) NOT NULL,
  name   VARCHAR(60) NOT NULL,
  CONSTRAINT uq_class UNIQUE (branch, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE students (
  id            VARCHAR(24)  NOT NULL PRIMARY KEY,
  student_no    VARCHAR(20)  NULL,       -- the school's Student ID, e.g. 2026-0123
  name          VARCHAR(120) NOT NULL,
  class_id      INT          NOT NULL,
  email         VARCHAR(160) NULL,       -- Gmail, set when the student creates the account
  pass_hash     VARCHAR(255) NULL,
  has_account   TINYINT(1)   NOT NULL DEFAULT 0,
  skin          VARCHAR(20)  NULL,
  created_at    DATETIME     NOT NULL,
  last_login_at DATETIME     NULL,
  CONSTRAINT uq_student_no UNIQUE (student_no),
  CONSTRAINT uq_student_email UNIQUE (email),
  CONSTRAINT fk_student_class FOREIGN KEY (class_id) REFERENCES classes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- grading setup, sections, work, scores ----------------------

-- How one teacher's grades are calculated (category weights add up to 100) and the default semester.
CREATE TABLE grading_schemes (
  teacher_id VARCHAR(20)   NOT NULL PRIMARY KEY,
  w_quiz     DECIMAL(5,2)  NOT NULL DEFAULT 0,
  w_act      DECIMAL(5,2)  NOT NULL DEFAULT 0,
  w_assign   DECIMAL(5,2)  NOT NULL DEFAULT 0,
  w_perf     DECIMAL(5,2)  NOT NULL DEFAULT 0,
  w_recit    DECIMAL(5,2)  NOT NULL DEFAULT 0,
  w_attend   DECIMAL(5,2)  NOT NULL DEFAULT 0,
  w_exam     DECIMAL(5,2)  NOT NULL DEFAULT 0,
  sem_name   VARCHAR(80)   NULL,
  sem_start  DATE          NULL,
  sem_end    DATE          NULL,
  sem_days   INT           NULL,
  CONSTRAINT fk_scheme_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A subject taught to one class by one teacher. Keeps its own copy of the weights and semester.
CREATE TABLE sections (
  id          VARCHAR(24)  NOT NULL PRIMARY KEY,
  teacher_id  VARCHAR(20)  NOT NULL,
  class_id    INT          NOT NULL,
  subject     VARCHAR(120) NOT NULL,
  w_quiz      DECIMAL(5,2) NULL,         -- all seven NULL = grading not set up yet
  w_act       DECIMAL(5,2) NULL,
  w_assign    DECIMAL(5,2) NULL,
  w_perf      DECIMAL(5,2) NULL,
  w_recit     DECIMAL(5,2) NULL,
  w_attend    DECIMAL(5,2) NULL,
  w_exam      DECIMAL(5,2) NULL,
  sem_name    VARCHAR(80)  NULL,
  sem_start   DATE         NULL,
  sem_end     DATE         NULL,
  sem_days    INT          NULL,         -- class days in the semester (used for attendance)
  closed_at   DATETIME     NULL,         -- set when the teacher ends the semester
  final_at    DATETIME     NULL,         -- set when final grades are sent to students
  final_by    VARCHAR(20)  NULL,
  created_at  DATETIME     NOT NULL,
  CONSTRAINT fk_section_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id),
  CONSTRAINT fk_section_class FOREIGN KEY (class_id) REFERENCES classes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX ix_sections_teacher ON sections (teacher_id);
CREATE INDEX ix_sections_class ON sections (class_id);

CREATE TABLE attendance (
  section_id VARCHAR(24) NOT NULL,
  student_id VARCHAR(24) NOT NULL,
  absences   INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (section_id, student_id),
  CONSTRAINT fk_att_section FOREIGN KEY (section_id) REFERENCES sections (id) ON DELETE CASCADE,
  CONSTRAINT fk_att_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The grade each student was shown when the teacher pressed "Send final grades".
CREATE TABLE final_grades (
  section_id VARCHAR(24)  NOT NULL,
  student_id VARCHAR(24)  NOT NULL,
  grade      DECIMAL(6,2) NULL,
  exam_pct   DECIMAL(6,2) NULL,
  absences   INT          NULL,
  class_days INT          NULL,
  breakdown  TEXT         NULL,          -- JSON: percentage and weight of each category at that moment
  PRIMARY KEY (section_id, student_id),
  CONSTRAINT fk_fg_section FOREIGN KEY (section_id) REFERENCES sections (id) ON DELETE CASCADE,
  CONSTRAINT fk_fg_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One piece of work (quiz, exam, activity ...) given to one section.
CREATE TABLE tasks (
  id             VARCHAR(24)  NOT NULL PRIMARY KEY,
  section_id     VARCHAR(24)  NOT NULL,
  teacher_id     VARCHAR(20)  NOT NULL,
  type           VARCHAR(12)  NOT NULL,  -- exam | longquiz | performance | quiz | assignment | activity | recitation
  title          VARCHAR(200) NOT NULL,
  max_score      DECIMAL(8,2) NOT NULL,
  work_date      DATE         NOT NULL,
  deadline       DATETIME     NOT NULL,  -- stored in UTC
  period         VARCHAR(8)   NULL,      -- prelim | midterm | finals (exams only)
  batch          VARCHAR(24)  NULL,      -- the same work given to several sections at once
  grade_mode     VARCHAR(10)  NOT NULL DEFAULT 'individual',   -- individual | group
  imported       TINYINT(1)   NOT NULL DEFAULT 0,
  notified       TINYINT(1)   NOT NULL DEFAULT 0,   -- deadline email already sent to the teacher
  release_policy VARCHAR(6)   NULL,      -- auto | manual (chosen once, cannot be undone)
  policy_at      DATETIME     NULL,
  sent_at        DATETIME     NULL,      -- results released to students
  sent_to_all    TINYINT(1)   NULL,      -- 1 = whole section; 0 = only the students in task_recipients
  created_at     DATETIME     NOT NULL,
  CONSTRAINT fk_task_section FOREIGN KEY (section_id) REFERENCES sections (id) ON DELETE CASCADE,
  CONSTRAINT fk_task_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX ix_tasks_section ON tasks (section_id);
CREATE INDEX ix_tasks_deadline ON tasks (deadline);

CREATE TABLE task_recipients (
  task_id    VARCHAR(24) NOT NULL,
  student_id VARCHAR(24) NOT NULL,
  PRIMARY KEY (task_id, student_id),
  CONSTRAINT fk_rcp_task FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_rcp_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE task_scores (
  task_id    VARCHAR(24)  NOT NULL,
  student_id VARCHAR(24)  NOT NULL,
  score      DECIMAL(8,2) NOT NULL,
  PRIMARY KEY (task_id, student_id),
  CONSTRAINT fk_sc_task FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_sc_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Recitation: correct and missed answers counted per student (the score is the correct count).
CREATE TABLE recitation_tallies (
  task_id    VARCHAR(24) NOT NULL,
  student_id VARCHAR(24) NOT NULL,
  correct    INT         NOT NULL DEFAULT 0,
  missed     INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (task_id, student_id),
  CONSTRAINT fk_rt_task FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_rt_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Group work: one score shared by every member of the group.
CREATE TABLE task_groups (
  id      VARCHAR(24)  NOT NULL PRIMARY KEY,
  task_id VARCHAR(24)  NOT NULL,
  name    VARCHAR(80)  NOT NULL,
  score   DECIMAL(8,2) NULL,
  CONSTRAINT fk_grp_task FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE task_group_members (
  group_id   VARCHAR(24) NOT NULL,
  student_id VARCHAR(24) NOT NULL,
  PRIMARY KEY (group_id, student_id),
  CONSTRAINT fk_gm_group FOREIGN KEY (group_id) REFERENCES task_groups (id) ON DELETE CASCADE,
  CONSTRAINT fk_gm_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A student pressing "Mark as done" on a piece of work.
CREATE TABLE student_done (
  student_id VARCHAR(24) NOT NULL,
  task_id    VARCHAR(24) NOT NULL,
  marked_at  DATETIME    NOT NULL,
  PRIMARY KEY (student_id, task_id),
  CONSTRAINT fk_done_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE,
  CONSTRAINT fk_done_task FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- support, security and mail ---------------------------------

-- "Contact IT" requests sent from the teacher sign-in page. teacher_no is what the person typed, so it is not a foreign key.
CREATE TABLE tickets (
  id         INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  teacher_no VARCHAR(20)  NOT NULL,
  name       VARCHAR(120) NOT NULL,
  reason     VARCHAR(12)  NOT NULL,      -- forgot | compromised | other
  note       TEXT         NULL,
  contact    VARCHAR(160) NOT NULL,
  status     VARCHAR(10)  NOT NULL DEFAULT 'open',   -- open | confirmed | closed
  created_at DATETIME     NOT NULL,
  ip         VARCHAR(45)  NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- What IT did, and every refused IT sign-in from an unapproved computer.
CREATE TABLE it_log (
  id      INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  at      DATETIME     NOT NULL,
  actor   VARCHAR(20)  NULL,
  action  VARCHAR(400) NOT NULL,
  ip      VARCHAR(45)  NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The computers allowed to open the IT sign-in page. ip may be one address or a range such as 192.168.1.0/28.
-- When mac is filled in, the server also checks the network card (MAC address) of that computer.
CREATE TABLE it_devices (
  id           INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  label        VARCHAR(80)  NOT NULL,
  ip           VARCHAR(64)  NOT NULL,
  mac          VARCHAR(17)  NULL,
  enabled      TINYINT(1)   NOT NULL DEFAULT 1,
  added_by     VARCHAR(20)  NULL,
  added_at     DATETIME     NOT NULL,
  last_seen_at DATETIME     NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Student password recovery codes (hashed, valid 10 minutes, 5 tries).
CREATE TABLE recovery_codes (
  email      VARCHAR(160) NOT NULL PRIMARY KEY,
  code_hash  VARCHAR(255) NOT NULL,
  expires_at DATETIME     NOT NULL,
  tries      INT          NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Failed sign-ins per account and per address: 5 failures lock the sign-in for a few minutes.
CREATE TABLE login_attempts (
  k            VARCHAR(120) NOT NULL PRIMARY KEY,
  fails        INT          NOT NULL DEFAULT 0,
  locked_until DATETIME     NULL,
  updated_at   DATETIME     NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every email the system wants to send. mail_mode "log" only records them; "smtp" sends them.
CREATE TABLE mail_outbox (
  id         INT          NOT NULL AUTO_INCREMENT PRIMARY KEY,
  to_email   VARCHAR(160) NOT NULL,
  subject    VARCHAR(200) NOT NULL,
  body       TEXT         NOT NULL,
  kind       VARCHAR(12)  NOT NULL,      -- deadline | result | final | code | key
  status     VARCHAR(8)   NOT NULL DEFAULT 'queued',   -- queued | sent | failed | logged
  tries      INT          NOT NULL DEFAULT 0,
  error      VARCHAR(255) NULL,
  task_id    VARCHAR(24)  NULL,
  created_at DATETIME     NOT NULL,
  sent_at    DATETIME     NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE INDEX ix_mail_status ON mail_outbox (status);

CREATE TABLE app_settings (
  k VARCHAR(40) NOT NULL PRIMARY KEY,
  v TEXT        NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- first data ---------------------------------------------------

-- The first IT account. Password: ChangeMe#2026 (you must replace it at the first sign-in).
INSERT INTO it_staff (id, name, username, pass_hash, must_change_pw, created_at)
VALUES ('IT-001', 'IT Help Desk', 'ithelp', '$2y$10$NgpCqQodoXmNLRuRWlJYAuc5oMjQOsneADqgQXGHle49mfvfijcBq', 1, UTC_TIMESTAMP());

-- The server computer itself may open the IT page. Add the IT team's own computers from the IT console (Computers tab).
INSERT INTO it_devices (label, ip, mac, enabled, added_by, added_at)
VALUES ('Server computer (this PC)', '127.0.0.1', NULL, 1, 'setup', UTC_TIMESTAMP());
INSERT INTO it_devices (label, ip, mac, enabled, added_by, added_at)
VALUES ('Server computer (this PC, IPv6)', '::1', NULL, 1, 'setup', UTC_TIMESTAMP());
