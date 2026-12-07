/* GrandeLens browser app. Built from the source files in v4/. */
'use strict';
/* ---------- tiny DOM helper ---------- */
const $ = (s, r = document) => r.querySelector(s);
const nn = (...a) => a.flat(Infinity).filter(x => x != null && x !== false);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  let val;
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') val = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') e[k] = true;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) { if (c == null || c === false) continue; e.append(c.nodeType ? c : String(c)); }
  if (val !== undefined) e.value = val;
  return e;
}

/* ---------- constants ---------- */
const TYPES = {
  exam:        { label: 'Exam',             rank: 1, cat: 'exam',   imp: 'high' },
  longquiz:    { label: 'Long Quiz',        rank: 2, cat: 'quiz',   imp: 'high' },
  performance: { label: 'Performance Task', rank: 3, cat: 'perf',   imp: 'mid' },
  quiz:        { label: 'Quiz',             rank: 4, cat: 'quiz',   imp: 'mid' },
  assignment:  { label: 'Assignment',       rank: 5, cat: 'assign', imp: 'low' },
  activity:    { label: 'Activity',         rank: 6, cat: 'act',    imp: 'low' },
  recitation:  { label: 'Recitation',       rank: 7, cat: 'recit',  imp: 'low' },
};
const CATS = { quiz: 'Quizzes', act: 'Activities', assign: 'Assignments', perf: 'Performance tasks', recit: 'Recitation', attend: 'Attendance', exam: 'Exams' };
/* No grading formula is assumed. Every teacher says how grades are calculated the first time they sign in.
   These three are only quick-fill buttons on that screen; nothing is saved until the teacher presses Save. */
const PRESETS = [
  { name: 'Balanced', w: { quiz: 20, act: 10, assign: 10, perf: 20, recit: 10, attend: 10, exam: 20 } },
  { name: 'Exam-heavy', w: { quiz: 15, act: 5, assign: 10, perf: 15, recit: 5, attend: 10, exam: 40 } },
  { name: 'Hands-on', w: { quiz: 15, act: 15, assign: 10, perf: 30, recit: 10, attend: 5, exam: 15 } }
];
const IMP_LABEL = { high: 'High priority', mid: 'Medium', low: 'Regular' };
const imp = t => TYPES[t.type].imp;

/* ---------- formatting ---------- */
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dtLocal = ts => { const d = new Date(ts); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const todayStr = () => ymd(new Date());
const fmtDate = s => new Date(s + 'T00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const fmtDT = ts => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtN = x => (x == null || isNaN(x)) ? '—' : String(Math.round(x * 10) / 10);
const fmtShort = s => new Date(s + 'T00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const fmtRange = (a, b) => {   // "Jun 2 – Oct 30, 2026"
  const A = new Date(a + 'T00:00'), B = new Date(b + 'T00:00'), md = { month: 'short', day: 'numeric' }, mdy = { ...md, year: 'numeric' };
  return `${A.toLocaleDateString(undefined, A.getFullYear() === B.getFullYear() ? md : mdy)} – ${B.toLocaleDateString(undefined, mdy)}`;
};
function rel(ts) {
  const diff = ts - Date.now(), a = Math.abs(diff);
  const s = a < 3600000 ? `${Math.max(1, Math.round(a / 60000))} min` : a < 172800000 ? `${Math.round(a / 3600000)} h` : `${Math.round(a / 86400000)} days`;
  return diff >= 0 ? `in ${s}` : `${s} ago`;
}
const dayHead = d => {
  const diff = Math.round((new Date(d + 'T00:00') - new Date(todayStr() + 'T00:00')) / 86400000);
  return (diff === 0 ? 'Today · ' : diff === 1 ? 'Tomorrow · ' : '') + fmtDate(d);
};
const uid = (p = 'x') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const nameKey = n => String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
const isGmail = s => /^[^\s@]+@gmail\.com$/i.test(String(s).trim());

/* ---------- password rule (the server checks the same rule again) ---------- */
function pwProblem(pw) {
  if (pw.length < 8) return 'Use at least 8 characters.';
  if (new TextEncoder().encode(pw).length > 72) return 'Use at most 72 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Mix letters and numbers.';
  return '';
}

/* ---------- the server: loading and saving ----------
   Every person's data lives in MySQL. The browser asks the server for the part that person may see (state.php) and sends back only
   what changed (save.php). The server checks each change again, so nothing here is trusted. */
const GLX = window.GL || { role: 'teacher', csrf: '', api: '../api/', home: '../' };
const ROLE = GLX.role;
let DB = null, SNAP = null, CSRF = GLX.csrf || '';
class ApiErr extends Error { constructor(m, status, data) { super(m); this.status = status; this.data = data || {}; } }
async function api(path, data, keepalive) {
  const post = data !== undefined;
  let res;
  try {
    res = await fetch(GLX.api + path, { method: post ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', keepalive: !!keepalive,
      headers: { 'X-GL-Role': ROLE, 'X-CSRF-Token': CSRF, ...(post ? { 'Content-Type': 'application/json' } : {}) }, body: post ? JSON.stringify(data) : undefined });
  } catch (e) { throw new ApiErr('Cannot reach the server. Check the connection and try again.', 0); }
  let j = null; try { j = await res.json(); } catch (e) { }
  if (j && j.csrf) CSRF = j.csrf;
  if (!res.ok || !j || j.ok === false) throw new ApiErr((j && j.error) || 'The server could not do that. Please try again.', res.status, j);
  return j;
}
const J = JSON.stringify;
const blankGrade = () => ({ mode: 'individual', scores: {}, groups: [], recit: {} });
function normGrade(g) {   // the same grade always gives the same text, so only real edits count as changes
  g = g || blankGrade();
  const srt = o => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null).sort((a, b) => a[0] < b[0] ? -1 : 1));
  return { mode: g.mode === 'group' ? 'group' : 'individual', scores: srt(g.scores), groups: (g.groups || []).map(x => ({ id: x.id, name: x.name, members: [...x.members].sort(), score: x.score == null ? null : x.score })), recit: srt(g.recit) };
}
function snapshot() {
  const s = { sections: {}, tasks: {}, grades: {}, students: {}, self: null, done: {}, skin: null };
  if (ROLE === 'teacher') {
    for (const x of DB.sections) s.sections[x.id] = J(x);
    for (const x of DB.tasks) s.tasks[x.id] = J({ ...x, notified: 0, policyAt: 0, created: 0 });   // fields the server owns never count as an edit
    for (const k of Object.keys(DB.grades)) s.grades[k] = J(normGrade(DB.grades[k]));
    for (const x of DB.students) s.students[x.id] = J({ id: x.id, sid: x.sid || '', name: x.name, branch: x.branch, section: x.section });
    const me = DB.teachers[0]; s.self = J({ scheme: me.scheme || null, skin: me.skin || null });
  } else if (ROLE === 'student') { const me = DB.students[0]; s.done = { ...me.done }; s.skin = me.skin || null; }
  else s.skin = DB.it[0].skin || null;
  return s;
}
function diffOf(cur) {
  const old = SNAP || {}, out = {}, byId = (list, ids) => list.filter(x => ids.includes(x.id));
  const changed = k => Object.keys(cur[k]).filter(id => cur[k][id] !== (old[k] || {})[id]), gone = k => Object.keys(old[k] || {}).filter(id => !(id in cur[k]));
  if (ROLE === 'teacher') {
    const me = DB.teachers[0];
    if (cur.self !== old.self) out.teacher = { scheme: me.scheme || null, setupAt: me.setupAt || null, skin: me.skin || null };
    const su = changed('sections'), sd = gone('sections'); if (su.length || sd.length) out.sections = { up: byId(DB.sections, su), del: sd };
    const tu = changed('students'); if (tu.length) out.students = { up: byId(DB.students, tu).map(x => ({ id: x.id, sid: x.sid || '', name: x.name, branch: x.branch, section: x.section })) };
    const ku = changed('tasks'), kd = gone('tasks'); if (ku.length || kd.length) out.tasks = { up: byId(DB.tasks, ku), del: kd };
    const gu = changed('grades').filter(id => DB.tasks.some(t => t.id === id)); if (gu.length) out.grades = { up: Object.fromEntries(gu.map(id => [id, normGrade(DB.grades[id])])) };
  } else if (ROLE === 'student') {
    const set = Object.keys(cur.done).filter(id => !(id in (old.done || {}))), unset = Object.keys(old.done || {}).filter(id => !(id in cur.done));
    if (set.length || unset.length) out.done = { set, unset };
    if (cur.skin !== old.skin) out.skin = cur.skin;
  } else if (cur.skin !== old.skin) out.skin = cur.skin;
  return out;
}
const SYNC = { timer: null, busy: false, dirty: false, retry: null, chip: '', needPull: false, released: 0 };
function setChip(state) {
  SYNC.chip = state;
  const txt = { saving: 'Saving…', saved: 'Saved', offline: 'Offline, will retry', error: 'Not saved' }[state] || '';
  document.querySelectorAll('.chip-save').forEach(el => { el.textContent = txt; el.dataset.state = state; });
}
const saveChip = () => h('span', { class: 'chip-save small muted', 'aria-live': 'polite', 'data-state': SYNC.chip }, { saving: 'Saving…', saved: 'Saved', offline: 'Offline, will retry', error: 'Not saved' }[SYNC.chip] || '');
function save() {   // called after every edit; the changes go to the server a moment later, in one request
  if (!DB || !ME) return;
  SYNC.dirty = true; clearTimeout(SYNC.timer); SYNC.timer = setTimeout(() => push(), 150); setChip('saving');
}
async function push(keep) {
  clearTimeout(SYNC.timer); clearTimeout(SYNC.retry); SYNC.retry = null;
  if (SYNC.busy || !DB || !ME) return;
  SYNC.busy = true; SYNC.dirty = false;
  let res = null;
  try {
    const cur = snapshot(), payload = diffOf(cur);
    if (Object.keys(payload).length) res = await api(ROLE === 'it' ? 'it.php?action=skin' : 'save.php', payload, keep);
    SNAP = cur; setChip(SYNC.dirty ? 'saving' : 'saved');
  } catch (e) {
    if (e.status === 0) { SYNC.dirty = true; setChip('offline'); SYNC.retry = setTimeout(() => push(), 5000); }
    else if (e.status === 401) { setChip(''); ME = null; DB = null; SNAP = null; toast('Your session ended. Please sign in again.'); render(); }
    else { SYNC.dirty = false; setChip('error'); toast(e.message); try { await pull(); render(); } catch (x) { } }
  } finally { SYNC.busy = false; }
  if (res && res.refresh) SYNC.needPull = true;                       // new section or matched students: load what the server added
  if (res && res.released && res.released.length) { SYNC.needPull = true; SYNC.released = res.released.length; }
  if (SYNC.dirty && !SYNC.retry) return push();
  if (SYNC.needPull) {
    const n = SYNC.released; SYNC.needPull = false; SYNC.released = 0;
    try { await pull(); if (n) toast(n > 1 ? 'Everyone has a grade. Results were sent.' : 'Everyone has a grade. Results were sent to the section.'); render(); } catch (e) { }
  }
}
async function flush() { clearTimeout(SYNC.timer); while (SYNC.busy) await new Promise(r => setTimeout(r, 40)); await push(); }
function adopt(s) {   // take the server's data as the truth
  const old = DB;
  DB = s.db; ME = { role: ROLE, id: s.id }; SNAP = snapshot();
  if (old && DB.tasks) for (const t of DB.tasks) { const o = (old.tasks || []).find(x => x.id === t.id), sec = secOf(t); if (o && t.notified && !o.notified && sec) noticeHook(t, sec); }
}
async function pull() {
  const s = await api('state.php');
  if (!s.signedIn) { DB = null; SNAP = null; ME = null; return false; }
  adopt(s); return true;
}

/* ---------- lookups ---------- */
const secOf = t => DB.sections.find(s => s.id === t.sectionId);
const branches = () => [...new Set([...DB.sections.map(s => s.branch), ...((DB.meta && DB.meta.branches) || [])])].sort();   // campus names already in use, offered as suggestions
const teacherById = id => DB.teachers.find(t => t.id === id);
const rosterOf = sec => DB.students.filter(s => s.branch === sec.branch && s.section === sec.name).sort((a, b) => a.name.localeCompare(b.name));
const G = id => (DB.grades[id] ||= { mode: 'individual', scores: {}, groups: [], recit: {} });
function scoreOf(t, sid) {
  const g = DB.grades[t.id]; if (!g) return null;
  if (g.mode === 'group') { const gr = g.groups.find(x => x.members.includes(sid)); return gr && gr.score != null ? gr.score : null; }
  const v = g.scores[sid]; return v == null ? null : v;
}
const visibleTo = (t, sid) => !!t.sentAt && (t.sentTo === 'all' || (Array.isArray(t.sentTo) && t.sentTo.includes(sid)));
const isClosed = t => t.deadline <= Date.now();
/* Final grade = weighted average of the categories that have results. att is the student's attendance ({pct}) or null.
   A section whose teacher has not set the weights yet has no grade at all. */
function overall(sec, tasks, fn, att) {
  const w = sec.weights, wt = w || {}, by = {};
  for (const t of tasks) { const s = fn(t); if (s == null) continue; const c = TYPES[t.type].cat; (by[c] ||= { e: 0, m: 0, n: 0 }); by[c].e += s; by[c].m += t.max; by[c].n++; }
  let ws = 0, acc = 0; const rows = [];
  for (const c of Object.keys(CATS)) {
    const b = by[c], pct = c === 'attend' ? (att ? att.pct : null) : (b && b.m ? b.e / b.m * 100 : null);
    rows.push({ cat: c, label: CATS[c], weight: wt[c] || 0, pct, n: c === 'attend' ? (att ? 1 : 0) : (b ? b.n : 0) });
    if (w && pct != null && wt[c] > 0) { ws += wt[c]; acc += pct * wt[c]; }
  }
  const work = !!w && rows.some(r => r.cat !== 'attend' && r.pct != null && r.weight > 0);   // attendance alone is not a grade: at least one scored task is needed
  return { rows, grade: ws && work ? acc / ws : null, complete: !!w && rows.every(r => !(r.weight > 0) || r.pct != null), set: !!w };
}

/* ---------- semesters, attendance, final grades ---------- */
const isDone = sec => !!(sec && sec.sem && sec.sem.closed);
const semName = sec => (sec.sem && sec.sem.name) || 'No semester set';
const semDates = sec => sec.sem && sec.sem.start && sec.sem.end ? fmtRange(sec.sem.start, sec.sem.end) : '';
const secTasks = sec => DB.tasks.filter(t => t.sectionId === sec.id);
function attOf(sec, sid) {   // attendance = days in the semester minus the days the student was absent
  const days = sec.sem && Number(sec.sem.days);
  if (!(days > 0)) return null;
  const absent = Math.min(days, Math.max(0, Number((sec.absent || {})[sid]) || 0));
  return { days, absent, present: days - absent, pct: (days - absent) / days * 100 };
}
const gradeFor = (sec, st) => overall(sec, secTasks(sec), t => scoreOf(t, st.id), attOf(sec, st.id));   // the teacher's view: every recorded score counts
function workStatus(t, st) {   // for the teacher's list: scored, marked done, missing or not due yet
  if (scoreOf(t, st.id) != null) return { k: 'scored', label: 'Scored', cls: 'good' };
  if (isClosed(t)) return { k: 'missing', label: 'Missing', cls: 'crit' };
  if ((st.done || {})[t.id]) return { k: 'done', label: 'Marked done', cls: 'accent' };
  return { k: 'pending', label: 'Not due yet', cls: '' };
}
function buildFinal(sec) {   // the snapshot that students see once the teacher sends the final grades
  const grades = {};
  for (const st of rosterOf(sec)) {
    const r = gradeFor(sec, st), a = attOf(sec, st.id), ex = r.rows.find(x => x.cat === 'exam');
    grades[st.id] = { grade: r.grade, exam: ex ? ex.pct : null, rows: r.rows.map(x => ({ cat: x.cat, label: x.label, weight: x.weight, pct: x.pct })), absent: a ? a.absent : null, days: a ? a.days : null };
  }
  return grades;
}
const releasedFor = (sec, sid) => (sec.final && sec.final.grades && sec.final.grades[sid]) || null;
const weightSum = w => Math.round(Object.keys(CATS).reduce((a, c) => a + (Number(w && w[c]) || 0), 0) * 100) / 100;
function schemeFields(t) {   // what a brand-new section starts with: that teacher's own grading setup. There is no built-in formula.
  const sc = t && t.scheme;
  return { weights: sc ? { ...sc.w } : null, sem: sc ? { ...sc.sem, closed: null } : null, absent: {} };
}
function byCategory(tasks) {   // tasks grouped by grading category, in the order the categories are listed
  const out = [];
  for (const c of Object.keys(CATS)) { const list = tasks.filter(t => TYPES[t.type].cat === c).sort((a, b) => a.date.localeCompare(b.date)); if (list.length) out.push({ cat: c, label: CATS[c], list }); }
  return out;
}

/* ---------- sorting tasks: by date, then importance ---------- */
function cmpDate(a, b) {
  const t = todayStr(), ap = a.date < t, bp = b.date < t;
  if (ap !== bp) return ap ? 1 : -1;
  const r = TYPES[a.type].rank - TYPES[b.type].rank;
  return ap ? (b.date.localeCompare(a.date) || r) : (a.date.localeCompare(b.date) || r || a.deadline - b.deadline);
}
function groupTasks(list, org) {
  const out = [];
  if (org === 'imp') {
    for (const k of ['high', 'mid', 'low']) { const items = list.filter(t => imp(t) === k).sort(cmpDate); if (items.length) out.push({ head: IMP_LABEL[k], items }); }
    return out;
  }
  for (const t of [...list].sort(cmpDate)) {
    const last = out[out.length - 1];
    if (last && last.date === t.date) last.items.push(t);
    else out.push({ date: t.date, head: dayHead(t.date), past: t.date < todayStr(), items: [t] });
  }
  return out;
}

/* ---------- exam periods: Prelim, Midterm, Finals ---------- */
const PERIOD_KEYS = ['prelim', 'midterm', 'finals'];
const PERIOD_LABEL = ['Prelim', 'Midterm', 'Finals', 'After finals'];
function guessPeriod(title) {
  const s = String(title || '').toLowerCase();
  if (/pre-?\s?lim/.test(s)) return 'prelim';
  if (/mid-?\s?term/.test(s)) return 'midterm';
  if (/\bfinals?\b/.test(s)) return 'finals';
  return null;
}
const examPeriod = t => t.period || guessPeriod(t.title);
/* A task belongs to the first exam on or after its date. Work after the last exam belongs to the next period. */
function periodIndexes(sectionId) {
  const mine = DB.tasks.filter(t => t.sectionId === sectionId);
  const exams = mine.filter(t => t.type === 'exam').sort((a, b) => a.date.localeCompare(b.date) || a.deadline - b.deadline);
  let prev = -1;
  const marks = exams.map(e => { let i = PERIOD_KEYS.indexOf(examPeriod(e)); if (i < 0) i = Math.min(prev + 1, 2); prev = i; return { date: e.date, i }; });
  const out = {};
  for (const t of mine) {
    const m = marks.find(x => x.date >= t.date);
    out[t.id] = m ? m.i : marks.length ? Math.min(marks[marks.length - 1].i + 1, 3) : 0;
  }
  return out;
}
/* Groups for the Tasks list: the current period first, then later ones, then finished periods (most recent first). */
function periodGroups(list) {
  const cache = {}, by = new Map(), today = todayStr();
  for (const t of list) {
    const i = (cache[t.sectionId] ||= periodIndexes(t.sectionId))[t.id];
    if (!by.has(i)) by.set(i, []);
    by.get(i).push(t);
  }
  const groups = [...by.entries()].sort((a, b) => a[0] - b[0]).map(([i, items]) => {
    const dates = items.map(t => t.date).sort();
    return {
      i, label: PERIOD_LABEL[i], items, first: dates[0], last: dates[dates.length - 1],
      open: items.filter(t => !isClosed(t)).length,
      decide: items.filter(t => isClosed(t) && !t.policy && !t.sentAt).length,
      sent: items.filter(t => t.sentAt).length
    };
  });
  const k = groups.findIndex(g => g.last >= today), cur = k < 0 ? groups.length : k;
  const ordered = [...groups.slice(cur), ...groups.slice(0, cur).reverse()];
  if (cur < groups.length) ordered[0].current = true;
  return ordered;
}

/* ---------- deadline notices and releasing results ----------
   The server sends the emails, notices deadlines and releases results automatically. Here we only record the teacher's choice. */
let noticeHook = () => { };
function doSend(t, to) { t.sentAt = Date.now(); t.sentTo = to; save(); }

/* ---------- modal, confirm, toast ---------- */
function toast(msg) { const t = h('div', { class: 'toast' }, msg), box = $('#toasts'); while (box.children.length >= 3) box.firstChild.remove(); box.append(t); setTimeout(() => t.remove(), 3800); }
function closeModal() { $('#modal-root').replaceChildren(); }
function openModal(title, body, actions) {
  closeModal();
  const m = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), body, actions && h('div', { class: 'row', style: 'justify-content:flex-end' }, actions));
  const back = h('div', { class: 'back', onmousedown: e => { if (e.target === back) closeModal(); } }, m);
  $('#modal-root').append(back);
  const f = m.querySelector('input:not([type=checkbox]),select,textarea'); if (f) f.focus();
  return m;
}
function ask({ title, body, ok = 'Confirm', danger = false, check = null }) {
  return new Promise(res => {
    const okB = h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), disabled: !!check, onclick: () => { closeModal(); res(true); } }, ok);
    const kids = [typeof body === 'string' ? h('p', null, body) : body];
    if (check) { const cb = h('input', { type: 'checkbox', id: 'ask-check', onchange: () => { okB.disabled = !cb.checked; } }); kids.push(h('label', { class: 'row', style: 'flex-wrap:nowrap;align-items:flex-start;cursor:pointer' }, cb, h('span', { class: 'small' }, check))); }
    openModal(title, h('div', { class: 'col' }, kids), [h('button', { class: 'btn', onclick: () => { closeModal(); res(false); } }, 'Cancel'), okB]);
  });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); $('#drawer-root').replaceChildren(); } });

/* ---------- colour presets (Account > Customization) ----------
   Each preset sets three things the client asked for: the page background (--bg), the border colour of tabs and cards (--line) and the
   colour inside the border (--surface). The rest of each set is matched to them so text stays comfortable to read: no pure white or
   pure black, soft contrast, no neon. The status colours are the standard light or dark ones. */
const STATUS_LIGHT = { '--mark': '#C2410C', '--mark-soft': '#FDEBDD', '--good': '#177A45', '--good-soft': '#DFF3E7', '--warn': '#8A5A00', '--warn-soft': '#FFF1CC', '--crit': '#B42318', '--crit-soft': '#FDE7E4' };
const STATUS_DARK = { '--mark': '#FF9A62', '--mark-soft': '#3A2316', '--good': '#5CD08A', '--good-soft': '#153325', '--warn': '#F2C055', '--warn-soft': '#3A2E0E', '--crit': '#FF8A7D', '--crit-soft': '#3D1A17' };
const SKINS = [
  { id: 'classic', name: 'Classic', note: 'Follows your device: light by day, dark at night.' },
  { id: 'paper', name: 'Soft paper', note: 'Warm cream paper with calm blue accents.', dark: false, v: { '--bg': '#F4EFE4', '--surface': '#FFFBF1', '--surface-2': '#ECE5D4', '--line': '#D6CDB8', '--ink': '#2A2822', '--ink-2': '#5A5546', '--accent': '#2F5D8A', '--accent-soft': '#E0E9F1', '--on-accent': '#FFFFFF' } },
  { id: 'sage', name: 'Sage mist', note: 'Pale green-grey. Restful for long sessions.', dark: false, v: { '--bg': '#EDF2EC', '--surface': '#F9FCF8', '--surface-2': '#E0E9DF', '--line': '#C5D3C4', '--ink': '#1F2A22', '--ink-2': '#4B5B4F', '--accent': '#2C6A4D', '--accent-soft': '#DAEADF', '--on-accent': '#FFFFFF' } },
  { id: 'sky', name: 'Sky haze', note: 'Light blue-grey with a steady blue accent.', dark: false, v: { '--bg': '#EAF0F7', '--surface': '#F8FBFE', '--surface-2': '#DCE6F2', '--line': '#C0D0E3', '--ink': '#18253A', '--ink-2': '#45566F', '--accent': '#2A5BB5', '--accent-soft': '#DAE6F7', '--on-accent': '#FFFFFF' } },
  { id: 'lilac', name: 'Lavender hush', note: 'Soft lilac, low glare.', dark: false, v: { '--bg': '#F0EEF6', '--surface': '#FBFAFE', '--surface-2': '#E5E1EF', '--line': '#CCC6DE', '--ink': '#251F3A', '--ink-2': '#544D6F', '--accent': '#5944AB', '--accent-soft': '#E5DFF5', '--on-accent': '#FFFFFF' } },
  { id: 'rose', name: 'Rose quartz', note: 'Pale blush with a muted berry accent.', dark: false, v: { '--bg': '#F7EDEE', '--surface': '#FFF9F9', '--surface-2': '#EFDFE1', '--line': '#E0C8CC', '--ink': '#32212A', '--ink-2': '#5F4750', '--accent': '#9B3A58', '--accent-soft': '#F3DFE5', '--on-accent': '#FFFFFF' } },
  { id: 'dusk', name: 'Slate dusk', note: 'Dark blue-grey for the evening.', dark: true, v: { '--bg': '#1A1F27', '--surface': '#232A34', '--surface-2': '#2C3541', '--line': '#3A4553', '--ink': '#E3E8EE', '--ink-2': '#A8B3C2', '--accent': '#8EB3E6', '--accent-soft': '#26364D', '--on-accent': '#0E1A2B' } },
  { id: 'forest', name: 'Forest night', note: 'Dark green-grey, gentle on tired eyes.', dark: true, v: { '--bg': '#131B17', '--surface': '#1B2520', '--surface-2': '#243029', '--line': '#33443A', '--ink': '#E1E9E3', '--ink-2': '#A2B3A8', '--accent': '#7DC79E', '--accent-soft': '#1E3A2B', '--on-accent': '#0A1E14' } },
  { id: 'lamp', name: 'Warm lamp', note: 'Dark brown with amber, low blue light.', dark: true, v: { '--bg': '#1D1915', '--surface': '#27211B', '--surface-2': '#322A22', '--line': '#453B30', '--ink': '#EDE3D4', '--ink-2': '#B7AA97', '--accent': '#E0A96D', '--accent-soft': '#3B2D1D', '--on-accent': '#2A1A07' } }
];
SKINS.forEach(s => { if (s.v) s.v = { ...s.v, ...(s.dark ? STATUS_DARK : STATUS_LIGHT) }; });
const skinOf = id => SKINS.find(s => s.id === id) || SKINS[0];
function applySkin(id) {   // inline custom properties beat the stylesheet, so a preset wins over the device's light or dark setting
  const root = document.documentElement, s = skinOf(id);
  for (const k of Object.keys(STATUS_LIGHT).concat(['--bg', '--surface', '--surface-2', '--line', '--ink', '--ink-2', '--accent', '--accent-soft', '--on-accent'])) root.style.removeProperty(k);
  root.style.removeProperty('color-scheme');
  if (!s.v) return;
  for (const [k, v] of Object.entries(s.v)) root.style.setProperty(k, v);
  root.style.setProperty('color-scheme', s.dark ? 'dark' : 'light');
}
/* ---------- the client's logo (background removed): a file served next to the page ---------- */
const LOGO = (GLX.home || '../') + 'assets/logo.png';
/* ---------- session + shell ---------- */
let ME = null;
const AUTH = { prefill: null };   // what to put back in the sign-in form after a recovery
const NAV = { tab: 'overview', taskId: null, sec: 'all', status: 'all', org: 'date', picked: [], type: 'quiz', ssub: null, itTab: 'teachers', assignOnly: null, openGroups: {}, stuSec: 'all', stuOpen: {}, scoreSec: null, acTab: 'login' };
const meRec = () => !ME || !DB ? null : ME.role === 'teacher' ? DB.teachers.find(x => x.id === ME.id) : ME.role === 'student' ? DB.students.find(x => x.id === ME.id) : DB.it.find(x => x.id === ME.id);
async function startSession() {   // the server accepted the sign-in: load this person's data and open their pages
  await pull();
  NAV.tab = ROLE === 'it' ? 'teachers' : ROLE === 'student' ? 'home' : 'overview'; NAV.taskId = null; render(); window.scrollTo(0, 0);
}
async function logout() {
  try { await flush(); await api('auth.php?action=logout', {}); } catch (e) { }
  ME = null; DB = null; SNAP = null; AUTH.prefill = null; $('#drawer-root').replaceChildren(); closeModal(); render(); window.scrollTo(0, 0);
}
function go(tab, extra) {
  Object.assign(NAV, { tab, taskId: null }, extra || {});
  if (tab === 'assign' && !(extra && 'assignOnly' in extra)) { NAV.assignOnly = null; NAV.picked = []; }   // the top-bar Assign work always shows every section, nothing ticked
  render(); window.scrollTo(0, 0);
}
let LAST_RENDER = Date.now();
function render() {
  const keep = window.scrollY;
  const view = !ME || !DB || !meRec() ? authView() : ME.role === 'teacher' ? teacherApp() : ME.role === 'student' ? studentApp() : itApp();
  applySkin(ME && DB && meRec() ? meRec().skin : null);   // each person's own colour preset; the sign-in screen always uses the default look
  $('#root').replaceChildren(h('div', { class: 'app' }, view));
  LAST_RENDER = Date.now();
  window.scrollTo(0, keep);
}

/* ---------- signing in: the server checks everything, this page only asks and shows the answer ---------- */
async function loginTeacher(id, user, pw) { try { await api('auth.php?action=login', { id, user, password: pw }); await startSession(); return ''; } catch (e) { return e.message; } }
async function loginStudent(id, pw) { try { await api('auth.php?action=login', { id, password: pw }); await startSession(); return ''; } catch (e) { return e.message; } }
async function loginIT(id, pw) { try { await api('auth.php?action=login', { id, password: pw }); await startSession(); return ''; } catch (e) { return e.message; } }

/* ---------- form helpers ---------- */
/* Password box: the input plus an eye button. The icon shows the state: an open eye while the password is visible,
   a closed eye (lid and lashes) while it is hidden. Click it to switch. Every password input in the app is made
   here (inp with type 'password'), so none is left without the button. */
const SVG_EYE = inner => '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + inner + '</svg>';
const EYE_OPEN = SVG_EYE('<path d="M2.5 12C4.6 7.8 8 5.5 12 5.5s7.4 2.3 9.5 6.5c-2.1 4.2-5.5 6.5-9.5 6.5S4.6 16.2 2.5 12z"/><circle cx="12" cy="12" r="3"/>');
const EYE_SHUT = SVG_EYE('<path d="M3 9.5c2.2 3.4 5.4 5.2 9 5.2s6.8-1.8 9-5.2"/><path d="M5.6 13.2l-1.7 2.4M12 14.8v3M18.4 13.2l1.7 2.4"/>');
function pwBox(id, a = {}) {
  const input = h('input', { id, type: 'password', ...a }), btn = h('button', { type: 'button', class: 'eye' }), wrap = h('div', { class: 'pw' }, input, btn);
  let noun = 'password';
  const set = on => {
    input.type = on ? 'text' : 'password'; btn.innerHTML = on ? EYE_OPEN : EYE_SHUT; btn.classList.toggle('on', on);   // open eye = you can see it, closed eye = hidden
    const t = (on ? 'Hide ' : 'Show ') + noun; btn.setAttribute('aria-label', t); btn.title = t;
  };
  btn.addEventListener('mousedown', e => e.preventDefault());   // a mouse click leaves the cursor where it was in the box
  btn.addEventListener('click', () => {
    const inBox = document.activeElement === input, from = input.selectionStart, to = input.selectionEnd;
    set(input.type === 'password');
    if (inBox) {   // Chrome moves the cursor to the start when the type changes, so put it back now and again once the browser has finished
      const back = () => { if (document.activeElement === input) try { input.setSelectionRange(from, to); } catch (x) { } };
      back(); requestAnimationFrame(back);
    }
  });
  wrap.hide = () => set(false);
  wrap.rename = n => { noun = n; set(input.type === 'text'); };   // field() names the button after its label, so no two eyes on a page share a name
  set(false); return wrap;
}
const hidePw = root => root.querySelectorAll('.pw').forEach(w => w.hide && w.hide());
const field = (label, input, hint) => {
  const name = h('span', null, label), note = hint && h('span', { class: 'hint' }, hint);
  const box = input.classList && input.classList.contains('pw') ? input.querySelector('input') : null;
  if (box) {   // the eye button sits inside the label, so name the box from the label text only and keep the hint as its description
    name.id = box.id + '-lbl'; box.setAttribute('aria-labelledby', name.id);
    input.rename(/^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label);   // "Your IT password" -> "Show your IT password"
    if (note) { note.id = box.id + '-hint'; box.setAttribute('aria-describedby', note.id); }
  }
  return h('label', { class: 'field' }, name, input, note);
};
const inp = (id, type = 'text', a = {}) => type === 'password' ? pwBox(id, a) : h('input', { id, type, ...a });
const errBox = () => h('p', { class: 'err', role: 'alert', 'aria-live': 'polite' });
function formWrap(children, onSubmit, errEl, submitLabel) {
  const btn = h('button', { class: 'btn primary', type: 'submit' }, submitLabel);
  return h('form', {
    class: 'col', novalidate: true,
    onsubmit: async e => { e.preventDefault(); const form = e.target; btn.disabled = true; errEl.textContent = ''; try { const m = await onSubmit(); if (m) errEl.textContent = m; else hidePw(form); } finally { btn.disabled = false; } }   // after a successful save the eye goes back to hidden
  }, children, errEl, btn);
}

/* ---------- sign-in screen ---------- */
const brandEl = () => h('div', { class: 'brand' }, h('img', { class: 'logo', src: LOGO, alt: '', width: '30', height: '30' }), h('span', null, 'GrandeLens'));
/* The login-screen animation: school supplies circling the lens. Each supply rides two nested ease-in-out slides (side to side, up and
   down, a quarter of a cycle apart), which together trace an ellipse; a negative delay spreads them around it. Pure CSS, decorative only. */
const FACE = (x, y, k = 1) => {
  const e = 4 * k, r = 3 * k, p = 1.3 * k, ink = '#1d2433';
  return `<g><circle cx="${x - e}" cy="${y}" r="${r}" fill="#fff" stroke="${ink}" stroke-width=".8"/><circle cx="${x + e}" cy="${y}" r="${r}" fill="#fff" stroke="${ink}" stroke-width=".8"/>` +
    `<circle class="pup" cx="${x - e}" cy="${y}" r="${p}" fill="${ink}"/><circle class="pup" cx="${x + e}" cy="${y}" r="${p}" fill="${ink}"/>` +
    `<path d="M${x - 3 * k} ${y + 5.5 * k}q${3 * k} ${3.4 * k} ${6 * k} 0" fill="none" stroke="${ink}" stroke-width="1.3" stroke-linecap="round"/></g>`;
};
const SK = 'stroke="#1d2433" stroke-width="1.4" stroke-linejoin="round"';
const SUPPLIES = [
  `<rect x="16" y="9" width="16" height="26" rx="1" fill="#F6C945" ${SK}/><path d="M16 35h16l-8 11z" fill="#F3D2A2" ${SK}/><path d="M21.4 42.7h5.2L24 46z" fill="#333"/><rect x="16" y="4" width="16" height="6" rx="2" fill="#EF7B7B" ${SK}/><rect x="16" y="9" width="16" height="3.4" fill="#B7C2CC" stroke="#1d2433" stroke-width="1.1"/>${FACE(24, 21)}`,
  `<rect x="3" y="14" width="42" height="20" rx="2.5" fill="#7CC4F0" ${SK}/><path d="M9 14v5M15 14v3M21 14v5M27 14v3M33 14v5M39 14v3" stroke="#1d2433" stroke-width="1.2"/>${FACE(24, 25, .9)}`,
  `<rect x="10" y="4" width="30" height="40" rx="3" fill="#9A89F2" ${SK}/><path d="M6 11h8M6 18h8M6 25h8M6 32h8M6 39h8" stroke="#1d2433" stroke-width="2.2" stroke-linecap="round"/><rect x="18" y="9" width="17" height="6" rx="1.5" fill="#fff" opacity=".9"/>${FACE(27, 27)}`,
  `<rect x="9" y="3" width="30" height="42" rx="4" fill="#FF8A65" ${SK}/><rect x="13" y="7" width="22" height="13" rx="2" fill="#E8F5E9" stroke="#1d2433" stroke-width="1.2"/><g fill="#FFF3E0" stroke="#1d2433" stroke-width="1">${[27, 33, 39].map(y => [16.5, 24, 31.5].map(x => `<circle cx="${x}" cy="${y}" r="2.3"/>`).join('')).join('')}</g>${FACE(24, 11.4, .6)}`,
  `<rect x="4" y="13" width="40" height="22" rx="4" fill="#F7A6C1" ${SK}/><path d="M28 13h12a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H28z" fill="#5C8DEF" ${SK}/>${FACE(16, 23, .9)}`,
  `<path d="M19 10a5 5 0 0 1 10 0" fill="none" stroke="#1d2433" stroke-width="2.4" stroke-linecap="round"/><rect x="9" y="9" width="30" height="35" rx="10" fill="#4DB6AC" ${SK}/><rect x="15" y="31" width="18" height="10" rx="3" fill="#80CBC4" stroke="#1d2433" stroke-width="1.2"/>${FACE(24, 20)}`
];
function orbitStage() {
  const N = SUPPLIES.length, T = 12, stage = h('div', { class: 'orbit', 'aria-hidden': 'true' }, h('img', { class: 'lens', src: LOGO, alt: '' }));
  SUPPLIES.forEach((svg, i) => {
    const o = h('div', { class: 'orb', style: `--dx:${-(i * T / N)}s;--dy:${-(i * T / N) - T / 4}s` });
    o.innerHTML = `<div class="y"><div class="it" style="animation-delay:${(-i * 0.37).toFixed(2)}s"><svg viewBox="0 0 48 48" focusable="false">${svg}</svg></div></div>`;
    stage.append(o);
  });
  return stage;
}

/* ---------- sign-in screen: one page per role ---------- */
const AUTH_TEXT = {
  teacher: ['Teacher sign-in', 'Every section, every score, one gradebook.', 'Assign work to one section or all of them, record scores, groups and recitation, and choose when results reach students.'],
  student: ['Student sign-in', 'See where you stand in every subject.', 'Your work, what is coming up and the grades your teachers have released, all in one place.'],
  it: ['IT department sign-in', 'IT department', 'Teacher accounts, support requests and the computers approved for this page. This sign-in only works on the IT team\'s own computers.']
};
function authView() {
  const [title, head, blurb] = AUTH_TEXT[ROLE];
  const form = ROLE === 'teacher' ? teacherForm() : ROLE === 'student' ? studentForm() : itForm();
  return h('div', { class: 'auth' },
    h('section', { class: 'paper col a-intro', style: 'gap:18px' },
      brandEl(), h('h1', null, head), h('p', { class: 'muted' }, blurb),
      h('div', { 'aria-hidden': 'true' }, h('span', { class: 'stamp' }, '92 / 100'))),
    h('div', { class: 'col a-form' },
      h('div', { class: 'card col' }, h('h2', null, title), form),
      ROLE === 'it' ? null : h('p', { class: 'small muted' }, h('a', { href: GLX.home }, 'All sign-in pages'))),
    h('div', { class: 'col a-fun', style: 'gap:8px' }, orbitStage(), h('p', { class: 'small muted', style: 'text-align:center' }, 'Every pencil accounted for.')));
}
function teacherForm() {
  const p = AUTH.prefill || {}, err = errBox();
  const f = formWrap([
    h('div', { class: 'fgrid' }, field('ID number', inp('t-id', 'text', { autocomplete: 'off', value: p.id || '', placeholder: 'T-1001' })), field('Username', inp('t-user', 'text', { autocomplete: 'username', value: p.user || '' }))),
    field('Password', inp('t-pass', 'password', { autocomplete: 'current-password' }))],
    () => { const v = i => $('#' + i).value; if (!v('t-id') || !v('t-user') || !v('t-pass')) return 'Enter your ID number, username and password.'; return loginTeacher(v('t-id'), v('t-user'), v('t-pass')); }, err, 'Sign in');
  return h('div', { class: 'col' }, f,
    h('div', { class: 'row small' },
      h('button', { class: 'btn ghost sm', onclick: contactITModal }, 'Forgot or compromised login? Contact IT'),
      h('button', { class: 'btn ghost sm', onclick: teacherRecoverModal }, 'I have a recovery key')));
}
function studentForm() {
  const p = AUTH.prefill || {}, err = errBox();
  const f = formWrap([
    field('Student ID or Gmail', inp('s-id', 'text', { autocomplete: 'username', value: p.id || '' })),
    field('Password', inp('s-pass', 'password', { autocomplete: 'current-password' }))],
    () => { if (!$('#s-id').value || !$('#s-pass').value) return 'Enter your Student ID or Gmail and your password.'; return loginStudent($('#s-id').value, $('#s-pass').value); }, err, 'Sign in');
  return h('div', { class: 'col' }, f,
    h('div', { class: 'row small' },
      h('button', { class: 'btn sm', onclick: signUpModal }, 'Create student account'),
      h('button', { class: 'btn ghost sm', onclick: forgotModal }, 'Forgot password?')));
}
function itForm() {
  const err = errBox();
  return formWrap([
    field('IT ID or username', inp('i-id', 'text', { autocomplete: 'username' })),
    field('Password', inp('i-pass', 'password', { autocomplete: 'current-password' }))],
    () => { if (!$('#i-id').value || !$('#i-pass').value) return 'Enter your IT ID and password.'; return loginIT($('#i-id').value, $('#i-pass').value); }, err, 'Sign in');
}

/* ---------- student sign-up ---------- */
async function signUpModal() {
  let lists;
  try { lists = (await api('auth.php?action=classes')).branches; } catch (e) { toast(e.message); return; }
  if (!lists.length) { openModal('Create your student account', h('p', { class: 'muted' }, 'No class is open for sign-up yet. Your teacher needs to set up the class in GrandeLens first.'), [h('button', { class: 'btn primary', onclick: closeModal }, 'Close')]); return; }
  const err = errBox();
  const br = h('select', { id: 'su-branch' }, h('option', { value: '' }, 'Choose branch'), lists.map(b => h('option', { value: b.branch }, b.branch)));
  const sc = h('select', { id: 'su-section' }, h('option', { value: '' }, 'Choose branch first'));
  br.onchange = () => sc.replaceChildren(h('option', { value: '' }, 'Choose section'), ...((lists.find(b => b.branch === br.value) || { classes: [] }).classes).map(n => h('option', { value: n }, n)));
  const form = formWrap([
    h('div', { class: 'fgrid' }, field('University / school branch', br), field('Section', sc)),
    field('Complete name', inp('su-name', 'text', { autocomplete: 'name', placeholder: 'First and last name' })),
    h('div', { class: 'fgrid' }, field('Student ID', inp('su-sid', 'text', { autocomplete: 'off', placeholder: '2026-0123' })), field('Gmail', inp('su-mail', 'email', { autocomplete: 'email', placeholder: 'you@gmail.com' }))),
    h('div', { class: 'fgrid' }, field('Password', inp('su-pw', 'password', { autocomplete: 'new-password' }), '8+ characters with letters and numbers'), field('Confirm password', inp('su-pw2', 'password', { autocomplete: 'new-password' })))],
    async () => {
      const v = i => $('#' + i).value.trim(), pw = $('#su-pw').value;
      const f = { branch: v('su-branch'), section: v('su-section'), name: v('su-name').replace(/\s+/g, ' '), sid: v('su-sid'), email: v('su-mail').toLowerCase() };
      if (!f.branch || !f.section) return 'Choose your branch and section.';
      if (!/\S+\s+\S+/.test(f.name)) return 'Enter your complete name (first and last).';
      if (!/^[A-Za-z0-9-]{4,20}$/.test(f.sid)) return 'Student ID should be 4 to 20 letters, numbers or dashes.';
      if (!isGmail(f.email)) return 'Use a Gmail address ending in @gmail.com.';
      const pp = pwProblem(pw); if (pp) return pp;
      if (pw !== $('#su-pw2').value) return 'The two passwords do not match.';
      let r; try { r = await api('auth.php?action=signup', { ...f, password: pw }); } catch (e) { return e.message; }
      closeModal(); await startSession(); toast('Account created. Welcome, ' + String(r.name || f.name).split(' ')[0] + '.'); return '';
    }, err, 'Create account');
  openModal('Create your student account', h('div', { class: 'col' }, h('p', { class: 'muted small' }, 'Your teacher sees you on the section list once you join. If your teacher already imported the class list, you are matched to your name.'), form));
}

/* ---------- student password recovery by Gmail code ---------- */
function forgotModal() {
  const body = h('div', { class: 'col' });
  const step1 = () => {
    const err = errBox();
    body.replaceChildren(h('p', { class: 'muted small' }, 'Enter the Gmail on your account. We send a 6-digit code to it.'),
      formWrap([field('Gmail', inp('fp-mail', 'email', { autocomplete: 'email' }))], async () => {
        const em = $('#fp-mail').value.trim().toLowerCase(); if (!isGmail(em)) return 'Enter the Gmail you signed up with.';
        try { await api('auth.php?action=forgot_send', { email: em }); } catch (e) { return e.message; }
        step2(em); return '';
      }, err, 'Send code'));
  };
  const step2 = em => {
    const err = errBox();
    body.replaceChildren(h('div', { class: 'banner' }, 'If that Gmail has an account, a code is on its way to it. It works for 10 minutes.'),
      formWrap([field('6-digit code', inp('fp-code', 'text', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6' })),
      h('div', { class: 'fgrid' }, field('New password', inp('fp-pw', 'password', { autocomplete: 'new-password' })), field('Confirm password', inp('fp-pw2', 'password', { autocomplete: 'new-password' })))],
        async () => {
          const code = $('#fp-code').value.trim(), pw = $('#fp-pw').value;
          const pp = pwProblem(pw); if (pp) return pp; if (pw !== $('#fp-pw2').value) return 'The two passwords do not match.';
          try { await api('auth.php?action=forgot_verify', { email: em, code, password: pw }); } catch (e) { return e.message; }
          closeModal(); AUTH.prefill = { id: em }; render(); toast('Password changed. Sign in with the new one.'); return '';
        }, err, 'Set new password'),
      h('button', { class: 'btn ghost sm', onclick: step1 }, 'Back'));
  };
  step1(); openModal('Recover your account', body);
}

/* ---------- teachers: contact IT, and recovery key ---------- */
function contactITModal() {
  const err = errBox();
  const why = h('select', { id: 'ci-why' }, h('option', { value: 'forgot' }, 'I forgot my login details'), h('option', { value: 'compromised' }, 'I think someone else used my account'), h('option', { value: 'other' }, 'Other'));
  const noteLabel = h('span', null, 'Details (optional)'), noteHint = h('span', { class: 'hint' });
  const note = h('textarea', { id: 'ci-note', rows: '3', maxlength: '1500' });
  why.onchange = () => {   // "Other" turns the details box into a required written explanation
    const other = why.value === 'other';
    noteLabel.textContent = other ? 'Explain what happened (required)' : 'Details (optional)';
    noteHint.textContent = other ? 'Write a few sentences: what you need and when it started. At least 15 characters.' : '';
    note.rows = other ? 6 : 3; note.placeholder = other ? 'Describe the problem in your own words.' : '';
  };
  const form = formWrap([
    h('div', { class: 'fgrid' }, field('ID number', inp('ci-id', 'text', { placeholder: 'T-1001' })), field('Full name', inp('ci-name', 'text', { autocomplete: 'name' }))),
    field('What happened?', why),
    field('Where can IT reach you?', inp('ci-contact', 'text', { placeholder: 'School email or phone' })),
    h('label', { class: 'field' }, noteLabel, note, noteHint)],
    async () => {
      const v = i => $('#' + i).value.trim(); if (!v('ci-id') || !v('ci-name') || !v('ci-contact')) return 'Fill in your ID number, full name and contact.';
      if (v('ci-why') === 'other' && v('ci-note').length < 15) return 'Please explain what happened in at least 15 characters.';
      try { await api('auth.php?action=contact_it', { id: v('ci-id'), name: v('ci-name'), reason: v('ci-why'), note: v('ci-note'), contact: v('ci-contact') }); } catch (e) { return e.message; }
      closeModal(); toast('Request sent. IT will confirm your identity before changing anything.'); return '';
    }, err, 'Send to IT');
  openModal('Contact the IT department', h('div', { class: 'col' }, h('p', { class: 'muted small' }, 'IT confirms who you are, disables the account so nobody can use it, then issues a one-time recovery key. Nothing changes until they confirm.'), form));
}
function teacherRecoverModal() {
  const err = errBox();
  const form = formWrap([
    h('div', { class: 'fgrid' }, field('ID number', inp('rk-id', 'text')), field('Recovery key', inp('rk-key', 'text', { placeholder: 'XXXX-XXXX', autocomplete: 'off' }))),
    h('div', { class: 'fgrid' }, field('New username', inp('rk-user', 'text', { autocomplete: 'username' })), field('New password', inp('rk-pw', 'password', { autocomplete: 'new-password' }), '8+ characters with letters and numbers'))],
    async () => {
      const v = i => $('#' + i).value.trim(), u = v('rk-user'), pp = pwProblem($('#rk-pw').value);
      if (!v('rk-id') || !v('rk-key')) return 'Enter your ID number and the recovery key.';
      if (u.length < 3) return 'Choose a username with at least 3 characters.'; if (pp) return pp;
      let r; try { r = await api('auth.php?action=teacher_recover', { id: v('rk-id'), key: v('rk-key'), username: u, password: $('#rk-pw').value }); } catch (e) { return e.message; }
      closeModal(); AUTH.prefill = { id: r.id, user: r.username }; render(); toast('Account recovered. Sign in with your new login.'); return '';
    }, err, 'Recover account');
  openModal('Recover with a key from IT', h('div', { class: 'col' }, h('p', { class: 'muted small' }, 'IT gives you a one-time key after confirming your identity. Choose a new username and password here.'), form));
}
/* ---------- shared top bar (the Tasks tab always starts from every section) ---------- */
function topbar(me, tabs) {
  return h('header', { class: 'top' },
    brandEl(),
    h('nav', { class: 'nav', 'aria-label': 'Main' }, tabs.map(([k, l]) => h('button', { 'aria-current': NAV.tab === k ? 'page' : null, onclick: () => go(k, k === 'tasks' ? { sec: 'all', status: 'all' } : k === 'scores' ? { scoreSec: null } : k === 'students' ? { stuSec: 'all' } : undefined) }, l))),
    h('div', { class: 'row end' }, saveChip(), h('span', { class: 'small muted' }, me.name), h('button', { class: 'btn sm', onclick: logout }, 'Sign out')));
}
const allMine = () => DB.sections.filter(s => s.teacherId === ME.id);
const mySections = () => allMine().filter(s => !isDone(s));   // running semesters. Finished ones sit under "Finished semesters".
const myFinished = () => allMine().filter(isDone);
const myTasks = () => DB.tasks.filter(t => t.teacherId === ME.id && !isDone(secOf(t)));
const gradedCount = t => rosterOf(secOf(t)).filter(s => scoreOf(t, s.id) != null).length;
function taskState(t) {
  if (t.sentAt) return { label: 'Results sent', cls: 'good' };
  if (isClosed(t) && !t.policy) return { label: 'Needs your decision', cls: 'warn' };
  if (isClosed(t)) return { label: t.policy === 'auto' ? 'Auto-send on' : 'Ready to release', cls: 'accent' };
  return { label: 'Open · closes ' + rel(t.deadline), cls: '' };
}
function teacherApp() {
  const me = meRec();
  if (!me.setupAt) return setupView(me);   // a teacher's first sign-in: nothing else opens until they say how grades are calculated
  const tabs = [['overview', 'Sections'], ['assign', 'Assign work'], ['tasks', 'Tasks'], ['students', 'Students'], ['import', 'Import Excel'], ['account', 'Account']];
  const v = NAV.tab === 'overview' ? overviewView() : NAV.tab === 'assign' ? assignView() : NAV.tab === 'tasks' ? (NAV.taskId ? taskDetail() : tasksView()) : NAV.tab === 'students' ? studentsView() : NAV.tab === 'import' ? importView() : accountView();
  return h('div', null, topbar(me, tabs), h('main', { class: 'page' }, v));
}

/* a folding block that only builds its body when it is opened; the open state survives a redraw */
function foldEl(key, head, body) {
  const det = h('details', { class: 'fold', open: !!NAV.openGroups[key] });
  const build = () => { if (!det.dataset.built) { det.dataset.built = '1'; det.append(body()); } };
  det.append(h('summary', { onclick: e => { e.preventDefault(); det.open = !det.open; NAV.openGroups[key] = det.open; if (det.open) build(); } }, head));
  if (det.open) build();
  return det;
}
/* a finished semester, as the teacher sees it: subject, semester and dates up front, the report card of every student inside */
function finishedFold(s) {
  const head = [h('b', { style: 'font:650 16px var(--f-display)' }, s.subject), h('span', { class: 'small muted' }, `${s.name} · ${s.branch}`), h('span', { class: 'small' }, `${semName(s)}${semDates(s) ? ' · ' + semDates(s) : ''}`), s.final ? h('span', { class: 'pill good' }, 'Final grades sent') : null];
  return foldEl('fin|' + s.id, head, () => h('div', { class: 'col', style: 'gap:0' },
    h('div', { class: 'row between', style: 'padding:10px 16px' }, h('span', { class: 'small muted' }, `${rosterOf(s).length} students · ended ${fmtDT(s.sem.closed)}. Open a student to see the report card.`),
      h('button', { class: 'btn sm', onclick: () => reopenSemester(s) }, 'Reopen semester')),
    h('div', { class: 'sheet', style: 'border-radius:0;border-inline:0;border-bottom:0' }, rosterOf(s).map(st => studentRow(s, st, true)))));
}

/* ---------- sections overview ---------- */
function overviewView() {
  const secs = mySections(), done = myFinished(), need = myTasks().filter(t => isClosed(t) && !t.policy && !t.sentAt);
  const bs = [...new Set(secs.map(s => s.branch))].sort();
  return h('div', { class: 'page', style: 'padding-top:0' },
    h('div', { class: 'head' }, h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Your sections'), h('p', { class: 'muted' }, secs.length ? `${secs.length} running section${secs.length === 1 ? '' : 's'} across ${bs.length} branch${bs.length === 1 ? '' : 'es'}` : 'Nothing is running right now')),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => go('import') }, 'Import Excel gradebook'), h('button', { class: 'btn primary', onclick: addSectionModal }, 'Add section'))),
    need.length ? h('div', { class: 'banner mark row between' }, h('span', null, `${need.length} task${need.length === 1 ? ' has' : 's have'} reached the deadline and need${need.length === 1 ? 's' : ''} a release decision.`), h('button', { class: 'btn sm', onclick: () => go('tasks', { status: 'closed', sec: 'all' }) }, 'Review')) : null,
    secs.length ? bs.map(b => h('section', { class: 'col' },
      h('div', { class: 'branch-head' }, h('span', { class: 'label' }, 'Branch'), h('h3', null, b), h('hr')),
      h('div', { class: 'cards' }, secs.filter(s => s.branch === b).map(secCard))))
      : h('div', { class: 'card empty' }, done.length ? [h('b', null, 'No running sections'), 'Every semester is finished. Add a section to start the next one.'] : [h('b', null, 'No sections yet'), 'Add a section, or import your Excel gradebook to create them.']),
    done.length ? h('section', { class: 'col' }, h('div', { class: 'branch-head' }, h('span', { class: 'label' }, 'Finished semesters'), h('h3', null, String(done.length)), h('hr')), done.map(finishedFold)) : null);
}
function secCard(s) {
  const ts = myTasks().filter(t => t.sectionId === s.id), open = ts.filter(t => !isClosed(t)).sort((a, b) => a.deadline - b.deadline), need = ts.filter(t => isClosed(t) && !t.policy && !t.sentAt).length;
  return h('div', { class: 'card sec' },
    h('div', { class: 'row between', style: 'align-items:flex-start' },
      h('div', null,
        h('button', { class: 'go', type: 'button', 'aria-label': `${s.name}, ${s.subject}: open its tasks`, onclick: () => go('tasks', { sec: s.id, status: 'all' }) }, s.name),
        h('div', { class: 'muted small', style: 'margin-top:4px' }, s.subject)),
      need ? h('span', { class: 'pill warn' }, need + ' to decide') : null),
    h('dl', { class: 'kv', style: 'margin:0' },
      h('dt', null, 'Branch'), h('dd', null, s.branch), h('dt', null, 'Students'), h('dd', { class: 'mono' }, rosterOf(s).length),
      h('dt', null, 'Open tasks'), h('dd', { class: 'mono' }, open.length), h('dt', null, 'Next deadline'), h('dd', null, open[0] ? fmtDT(open[0].deadline) : 'None'),
      h('dt', null, 'Semester'), h('dd', null, semName(s)), h('dt', null, 'Final grades'), h('dd', null, s.final ? 'Sent ' + fmtDT(s.final.at) : 'Not sent')),
    h('div', { class: 'row' },
      h('button', { class: 'btn sm primary', onclick: () => { NAV.picked = [s.id]; go('assign', { assignOnly: s.id }); } }, 'Assign work'),
      h('button', { class: 'btn sm', onclick: () => go('students', { stuSec: s.id }) }, 'Students'),
      h('button', { class: 'btn sm ghost', onclick: () => gradingModal(s) }, 'Grading')));
}
function addSectionModal() {
  const err = errBox();
  const dl = h('datalist', { id: 'br-list' }, branches().map(b => h('option', { value: b })));
  const form = formWrap([
    field('Section name', inp('as-name', 'text', { placeholder: 'BSIT 2-A' })),
    field('University / school branch', inp('as-branch', 'text', { list: 'br-list', placeholder: 'Main Campus' })), dl,
    field('Subject', inp('as-subject', 'text', { placeholder: 'Data Structures' }))],
    () => {
      const v = i => $('#' + i).value.trim().replace(/\s+/g, ' '); if (!v('as-name') || !v('as-branch') || !v('as-subject')) return 'Fill in the section, branch and subject.';
      if (DB.sections.some(s => s.teacherId === ME.id && s.name.toLowerCase() === v('as-name').toLowerCase() && s.branch.toLowerCase() === v('as-branch').toLowerCase() && s.subject.toLowerCase() === v('as-subject').toLowerCase())) return 'You already have that section and subject.';
      const ex = DB.sections.find(s => s.branch.toLowerCase() === v('as-branch').toLowerCase());
      DB.sections.push({ id: uid('s'), name: v('as-name'), branch: ex ? ex.branch : v('as-branch'), subject: v('as-subject'), teacherId: ME.id, ...schemeFields(meRec()) });   // starts with this teacher's own grading setup
      save(); closeModal(); render(); toast('Section added.'); return '';
    }, err, 'Add section');
  openModal('Add a section', form);
}
/* ---------- how grades are calculated: the first-sign-in screen and each section's Grading window ---------- */
/* There is no built-in formula. The three presets only fill the boxes; nothing is saved until the teacher presses the save button. */
function gradingFields({ w = {}, sem = {}, locked = false }) {
  const ins = {}, total = h('b', { class: 'mono' }), meter = h('p', { class: 'small', 'aria-live': 'polite' });
  const upd = () => {
    const sum = Math.round(Object.keys(ins).reduce((a, c) => a + (parseFloat(ins[c].value) || 0), 0) * 100) / 100, diff = Math.round((100 - sum) * 100) / 100;
    total.textContent = fmtN(sum); meter.style.color = diff === 0 ? 'var(--good)' : '';
    meter.replaceChildren('Total: ', total, ' of 100 %', diff === 0 ? ' · ready' : diff > 0 ? ` · ${fmtN(diff)} left to give` : ` · ${fmtN(-diff)} over`);
  };
  const grid = h('div', { class: 'fgrid' }, Object.keys(CATS).map(c => { ins[c] = inp('w-' + c, 'number', { min: '0', max: '100', step: 'any', inputmode: 'decimal', value: w[c] ?? '', placeholder: '0', oninput: upd, disabled: locked }); return field(CATS[c] + ' (%)', ins[c]); }));
  const presets = locked ? null : h('div', { class: 'row' }, h('span', { class: 'small muted' }, 'Quick fill, then edit any box:'),
    PRESETS.map(p => h('button', { class: 'btn sm', type: 'button', onclick: () => { for (const c in ins) ins[c].value = p.w[c]; upd(); } }, p.name)));
  const semBox = h('div', { class: 'fgrid' },
    field('Semester name', inp('g-name', 'text', { value: sem.name || '', placeholder: '1st Semester 2026–2027', maxlength: '60', disabled: locked })),
    field('First day', inp('g-start', 'date', { value: sem.start || '', disabled: locked })),
    field('Last day', inp('g-end', 'date', { value: sem.end || '', disabled: locked })),
    field('Class days in the semester', inp('g-days', 'number', { min: '1', max: '400', step: '1', inputmode: 'numeric', value: sem.days || '', placeholder: 'e.g. 54', disabled: locked }), 'Attendance = (class days − days absent) ÷ class days.'));
  upd();
  const read = () => {
    const name = $('#g-name').value.trim().replace(/\s+/g, ' '), start = $('#g-start').value, end = $('#g-end').value, days = parseInt($('#g-days').value, 10);
    if (!name) return { error: 'Give the semester a name.' };
    if (!start || !end) return { error: 'Choose the first and last day of the semester.' };
    if (end < start) return { error: 'The last day cannot be before the first day.' };
    const nw = {}; let sum = 0;
    for (const c in ins) { const raw = ins[c].value.trim(), v = raw === '' ? 0 : Number(raw); if (!isFinite(v) || v < 0 || v > 100) return { error: `${CATS[c]} must be a number from 0 to 100.` }; nw[c] = v; sum += v; }
    if (Math.round(sum * 100) / 100 !== 100) return { error: `The weights add up to ${fmtN(sum)}. They must total 100.` };
    if (nw.attend > 0 && !(days > 0)) return { error: 'Enter the number of class days. Attendance counts toward the grade.' };
    return { w: nw, sem: { name, start, end, days: days > 0 ? days : 0 } };
  };
  return {
    read, nodes: [
      h('div', { class: 'card col' }, h('h3', null, 'Semester'), semBox),
      h('div', { class: 'card col' }, h('h3', null, 'How grades are calculated'), h('p', { class: 'muted small' }, 'Say how much each category counts toward the final grade. A category with 0% is left out. The total must be 100.'), presets, grid, meter)]
  };
}
function setupView(me) {
  const first = DB.sections.find(s => s.teacherId === me.id && s.weights), f = gradingFields({ w: first ? first.weights : {}, sem: first && first.sem ? first.sem : {} }), err = errBox();
  const form = formWrap(f.nodes, () => {
    const r = f.read(); if (r.error) return r.error;
    me.scheme = { w: r.w, sem: r.sem }; me.setupAt = Date.now();
    for (const s of DB.sections.filter(x => x.teacherId === me.id && !isDone(x) && !x.final)) { s.weights = { ...r.w }; s.sem = { ...r.sem, closed: null }; s.absent ||= {}; }
    save(); NAV.tab = 'overview'; toast('Saved. It applies to all of your sections.'); render(); return '';
  }, err, 'Save and continue');
  return h('div', { class: 'setup col narrow', style: 'gap:22px;max-width:760px;padding-top:24px' },
    h('div', { class: 'row between' }, brandEl(), h('button', { class: 'btn sm', onclick: logout }, 'Sign out')),
    h('div', { class: 'col', style: 'gap:8px' }, h('span', { class: 'label' }, 'First sign-in · ' + me.name), h('h1', null, 'How are your grades calculated?'),
      h('p', { class: 'muted' }, 'GrandeLens does not assume a grading formula. Tell it how you grade: which categories count, how much each is worth, and the semester you are teaching. This applies to all of your sections, and you can change a single section later with its Grading button.')),
    form);
}
function gradingModal(s) {
  const err = errBox(), locked = !!s.final, f = gradingFields({ w: s.weights || {}, sem: s.sem || (meRec().scheme || {}).sem || {}, locked }), title = `Grading · ${s.name} ${s.subject}`;
  if (locked) return openModal(title, h('div', { class: 'col' }, h('div', { class: 'banner' }, `Final grades were sent on ${fmtDT(s.final.at)}. The weights and semester are locked, so what students were shown stays true.`), f.nodes), [h('button', { class: 'btn primary', onclick: closeModal }, 'Close')]);
  const form = formWrap(f.nodes, () => {
    const r = f.read(); if (r.error) return r.error;
    s.weights = r.w; s.sem = { ...(s.sem || {}), ...r.sem, closed: (s.sem && s.sem.closed) || null }; s.absent ||= {};
    save(); closeModal(); toast('Grading saved.'); render(); return '';
  }, err, 'Save grading');
  openModal(title, form);
}

/* ---------- assign work: one section or all at once ---------- */
const DEFAULT_MAX = { quiz: 20, longquiz: 50, activity: 10, assignment: 30, performance: 50, recitation: 10, exam: 100 };
const RECIT_HINT = 'Recitation is the only type with the + / − counter for correct and wrong answers.';
function assignView() {
  const mine = mySections(), only = NAV.assignOnly ? mine.find(s => s.id === NAV.assignOnly) : null;
  if (NAV.assignOnly && !only) NAV.assignOnly = null;
  const secs = only ? [only] : mine, bs = [...new Set(secs.map(s => s.branch))].sort();
  NAV.picked = only ? [only.id] : NAV.picked.filter(id => mine.some(s => s.id === id));
  const summary = h('p', { class: 'small' }), allBtn = h('button', { type: 'button', class: 'btn sm' }), err = errBox(), boxes = [];
  const today = todayStr(), mk = (id, a) => h('input', { id, ...a });
  const dateIn = mk('a-date', { type: 'date', value: today }), dlIn = mk('a-dl', { type: 'datetime-local', value: today + 'T17:00' });
  const maxIn = mk('a-max', { type: 'number', min: '1', max: '1000', step: 'any', value: DEFAULT_MAX[NAV.type] });
  maxIn.dataset.auto = '1'; maxIn.addEventListener('input', () => { maxIn.dataset.auto = '0'; });
  const perSel = h('select', { id: 'a-period' }, PERIOD_KEYS.map((k, i) => h('option', { value: k }, PERIOD_LABEL[i] + ' exam')));
  const perField = field('Exam period', perSel, 'In the Tasks list, work is grouped under the exam it leads up to.');
  perField.style.display = NAV.type === 'exam' ? '' : 'none';
  const typeHint = h('p', { class: 'hint' }, NAV.type === 'recitation' ? RECIT_HINT : '');
  let touched = false; perSel.addEventListener('change', () => { touched = true; });
  const taken = k => NAV.picked.some(id => DB.tasks.some(t => t.sectionId === id && t.type === 'exam' && examPeriod(t) === k));
  function suggest() { if (!touched) perSel.value = PERIOD_KEYS.find(k => !taken(k)) || 'finals'; }
  function sum() {
    const n = NAV.picked.length;
    summary.textContent = only ? '' : n ? `This creates ${n} task${n > 1 ? 's' : ''}, one per section, all on the same date and deadline: ${mine.filter(s => NAV.picked.includes(s.id)).map(s => s.name + ' (' + s.subject + ')').join(', ')}.` : 'Pick at least one section.';
  }
  function sync() {
    if (!only) { NAV.picked = boxes.filter(b => b.checked).map(b => b.value); allBtn.textContent = NAV.picked.length === secs.length ? 'Clear selection' : 'Select all my sections'; }
    sum(); suggest();
  }
  allBtn.onclick = () => { const all = NAV.picked.length !== secs.length; boxes.forEach(b => { b.checked = all; }); sync(); };
  function pickType(k) {
    NAV.type = k; if (maxIn.dataset.auto === '1') maxIn.value = DEFAULT_MAX[k];
    perField.style.display = k === 'exam' ? '' : 'none';
    typeHint.textContent = k === 'recitation' ? RECIT_HINT : '';
    suggest();
  }
  const pickers = only ? null : bs.map(b => h('div', { class: 'col', style: 'gap:8px' }, h('span', { class: 'label' }, b),
    h('div', { class: 'chips' }, secs.filter(s => s.branch === b).map(s => {
      const cb = h('input', { type: 'checkbox', value: s.id, checked: NAV.picked.includes(s.id), onchange: sync }); boxes.push(cb);
      return h('label', { class: 'chip' }, cb, h('span', null, s.name, h('small', null, s.subject)));
    }))));
  const typeBox = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Type of work' }, Object.entries(TYPES).sort((a, b) => a[1].rank - b[1].rank).map(([k, v]) =>
    h('label', { class: 'chip' }, h('input', { type: 'radio', name: 'wtype', value: k, checked: NAV.type === k, onchange: () => pickType(k) }), h('span', null, v.label, h('small', null, IMP_LABEL[v.imp])))));
  dateIn.onchange = () => { if (dateIn.value) dlIn.value = dateIn.value + 'T' + ((dlIn.value || '').slice(11) || '17:00'); sum(); };
  dlIn.onchange = sum;
  const form = h('form', {
    class: 'col', novalidate: true, onsubmit: e => {
      e.preventDefault(); err.textContent = '';
      const title = $('#a-title').value.trim().replace(/\s+/g, ' '), max = parseFloat(maxIn.value), dl = new Date(dlIn.value).getTime();
      if (!NAV.picked.length) { err.textContent = 'Pick at least one section.'; return; }
      if (!title) { err.textContent = 'Give the work a title.'; return; }
      if (!dateIn.value) { err.textContent = 'Choose the date.'; return; }
      if (!dlIn.value || isNaN(dl)) { err.textContent = 'Choose the deadline.'; return; }
      if (dl < new Date(dateIn.value + 'T00:00').getTime()) { err.textContent = 'The deadline cannot be before the date.'; return; }
      if (!(max > 0 && max <= 1000)) { err.textContent = 'The grade must be a number from 1 to 1000.'; return; }
      const batch = uid('b'), made = [];
      for (const id of NAV.picked) made.push({ id: uid('t'), sectionId: id, teacherId: ME.id, type: NAV.type, title, max, date: dateIn.value, deadline: dl, created: Date.now(), batch, notified: false, policy: null, policyAt: null, sentAt: null, sentTo: null, ...(NAV.type === 'exam' ? { period: perSel.value } : {}) });
      DB.tasks.push(...made); save();
      toast(`${TYPES[NAV.type].label} assigned to ${made.length} section${made.length > 1 ? 's' : ''}.`); NAV.picked = [];
      go('tasks', { sec: only ? only.id : 'all', status: 'all', assignOnly: null });
    }
  },
    h('div', { class: 'card col' },
      only ? [h('h3', null, '1. Section'), h('div', { class: 'card flat col', style: 'gap:4px' }, h('span', { class: 'label' }, 'Assigning to'), h('b', { style: 'font-size:18px' }, only.name), h('span', { class: 'muted small' }, `${only.subject} · ${only.branch}`))]
        : [h('div', { class: 'row between' }, h('h3', null, '1. Choose sections'), allBtn), h('div', { class: 'col' }, pickers), summary]),
    h('div', { class: 'card col' }, h('h3', null, '2. Choose the type of work'), typeBox, typeHint),
    h('div', { class: 'card col' }, h('h3', null, '3. Date, deadline and grade'),
      field('Title', inp('a-title', 'text', { placeholder: 'e.g. Quiz 3: Recursion', maxlength: '80' })),
      h('div', { class: 'fgrid' }, field('Date', dateIn), field('Deadline', dlIn), field('Grade (maximum points)', maxIn, 'What a perfect score is worth.')), perField),
    err, h('div', { class: 'row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Assign work')));
  sync();
  return h('div', { class: 'col', style: 'gap:20px' },
    h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Assign work'),
      h('p', { class: 'muted' }, only ? `Giving work to ${only.name} (${only.subject}) only. To give the same work to several sections, use Assign work in the top bar.` : 'Pick one section, or use Select all to give every section the same work on the same day.')),
    mine.length ? form : h('div', { class: 'card empty' }, 'Add a section first.'));
}

/* ---------- task list: grouped by exam period (Prelim, Midterm, Finals), then date and importance ---------- */
function periodFold(g) {
  const key = `${NAV.sec}|${NAV.status}|${g.i}`;
  const isOpen = key in NAV.openGroups ? NAV.openGroups[key] : (NAV.status !== 'all' || !!g.current || g.open > 0 || g.decide > 0);
  const det = h('details', { class: 'fold', open: isOpen });
  const range = g.first === g.last ? fmtShort(g.first) : `${fmtShort(g.first)} – ${fmtShort(g.last)}`;
  const pill = (cls, txt) => h('span', { class: 'pill ' + cls }, txt);
  const head = h('summary', { onclick: e => { e.preventDefault(); det.open = !det.open; NAV.openGroups[key] = det.open; } },
    h('b', { style: 'font:650 16px var(--f-display)' }, g.label),
    h('span', { class: 'small muted' }, `${g.items.length} task${g.items.length === 1 ? '' : 's'} · ${range}`),
    g.current ? pill('accent', 'Current') : null,
    g.decide ? pill('warn', `${g.decide} need${g.decide === 1 ? 's' : ''} your decision`) : null,
    g.open ? pill('', `${g.open} open`) : null,
    !g.open && !g.decide && g.sent === g.items.length ? pill('good', 'All results sent') : null);
  det.append(head, ...groupTasks(g.items, 'date').flatMap(d => [h('div', { class: 'day' }, h('span', null, d.head), d.past ? h('span', null, 'Earlier') : null), ...d.items.map(taskRow)]));
  return det;
}
function tasksView() {
  const secs = mySections();
  if (NAV.sec !== 'all' && !secs.some(s => s.id === NAV.sec)) NAV.sec = 'all';
  let list = myTasks();
  if (NAV.sec !== 'all') list = list.filter(t => t.sectionId === NAV.sec);
  if (NAV.status === 'open') list = list.filter(t => !isClosed(t));
  if (NAV.status === 'closed') list = list.filter(t => isClosed(t) && !t.sentAt);
  if (NAV.status === 'sent') list = list.filter(t => t.sentAt);
  const one = NAV.sec !== 'all' ? secs.find(s => s.id === NAV.sec) : null;
  const LAB = { 'f-sec': 'Filter by section', 'f-status': 'Filter by status', 'f-org': 'Organize tasks by' };
  const sel = (id, opts, val, fn) => h('select', { id, 'aria-label': LAB[id], value: val, onchange: e => fn(e.target.value), style: 'width:auto;min-width:150px;max-width:100%' }, opts.map(([v, l]) => h('option', { value: v }, l)));
  const how = NAV.org === 'imp' ? 'importance, then date' : 'exam period (Prelim, Midterm, Finals), then date';
  const body = !list.length ? h('div', { class: 'card empty' }, h('b', null, 'Nothing here'), 'No tasks match these filters.')
    : NAV.org === 'imp' ? h('div', { class: 'col' }, groupTasks(list, 'imp').map(g => h('div', { class: 'sheet' }, h('div', { class: 'day' }, h('span', null, g.head)), g.items.map(taskRow))))
    : h('div', { class: 'col' }, periodGroups(list).map(periodFold));
  return h('div', { class: 'col', style: 'gap:18px' },
    h('div', { class: 'head' },
      h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Tasks'),
        h('p', { class: 'muted' }, `${one ? one.name + ' · ' + one.subject + ' · ' + one.branch + '. ' : ''}${list.length} shown. Grouped by ${how}. Exams and long quizzes carry a red margin.`)),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => go('students', { stuSec: one ? one.id : 'all' }) }, 'List of students'),
        h('button', { class: 'btn primary', onclick: () => { NAV.picked = one ? [one.id] : []; go('assign', { assignOnly: one ? one.id : null }); } }, 'Assign work'))),
    h('div', { class: 'row' },
      sel('f-sec', [['all', 'All sections'], ...secs.map(s => [s.id, `${s.name} · ${s.subject} · ${s.branch}`])], NAV.sec, v => { NAV.sec = v; render(); }),
      sel('f-status', [['all', 'All statuses'], ['open', 'Open'], ['closed', 'Closed, not sent'], ['sent', 'Results sent']], NAV.status, v => { NAV.status = v; render(); }),
      sel('f-org', [['date', 'Exam period, then date'], ['imp', 'Importance, then date']], NAV.org, v => { NAV.org = v; render(); })),
    body);
}
function taskRow(t) {
  const sec = secOf(t), st = taskState(t), n = rosterOf(sec).length;
  return h('button', { class: 'trow ' + imp(t), onclick: () => go('tasks', { taskId: t.id }) },
    h('span', { class: 'marg', 'aria-hidden': 'true' }),
    h('span', { class: 'col', style: 'gap:5px;min-width:0' },
      h('span', { class: 'ttl' }, t.title),
      h('span', { class: 'meta' }, h('span', { class: 'pill ' + (imp(t) === 'high' ? 'mark' : '') }, TYPES[t.type].label), h('span', null, `${sec.name} · ${sec.subject} · ${sec.branch}`), h('span', null, `Due ${fmtDT(t.deadline)}`), h('span', { class: 'mono' }, `${t.max} pts`))),
    h('span', { class: 'end col', style: 'gap:6px;align-items:flex-end' }, h('span', { class: 'pill ' + st.cls }, st.label), h('span', { class: 'tiny muted mono' }, `${gradedCount(t)}/${n} graded`)));
}
/* ---------- one task: roster, groups, scores, recitation, release ---------- */
function taskDetail() {
  const t = DB.tasks.find(x => x.id === NAV.taskId);
  if (!t || t.teacherId !== ME.id) { NAV.taskId = null; return tasksView(); }
  const sec = secOf(t), ros = rosterOf(sec), g = G(t.id), me = teacherById(t.teacherId), sel = new Set();
  const isRec = t.type === 'recitation'; if (isRec) g.mode = 'individual';   // the + / − counter belongs to Recitation only
  const locked = () => !!t.sentAt;
  const wrap = h('div', { class: 'col', style: 'gap:20px' });
  let progBar, progTxt;

  function refreshProg() {
    const n = ros.filter(s => scoreOf(t, s.id) != null).length;
    progTxt.textContent = `${n} of ${ros.length} graded`; progBar.firstChild.style.width = (ros.length ? n / ros.length * 100 : 0) + '%';
  }
  function afterScore() { refreshProg(); }   // when the last score completes an "auto" task, the server releases it and the page refreshes itself
  function scoreField(id, current, set, label) {
    const i = h('input', { type: 'number', id, min: '0', max: String(t.max), step: 'any', inputmode: 'decimal', 'aria-label': label, value: current == null ? '' : current, disabled: locked() });
    i.addEventListener('change', () => {
      const raw = i.value.trim();
      if (raw === '') { set(null); i.classList.remove('bad'); afterScore(); return; }
      const v = Number(raw);
      if (!isFinite(v) || v < 0 || v > t.max) { i.classList.add('bad'); toast(`Enter a score from 0 to ${t.max}.`); return; }
      i.classList.remove('bad'); set(v); afterScore();
    });
    return h('div', { class: 'score' }, i, h('span', { class: 'of' }, '/ ' + t.max));
  }
  function counter(sid) {
    const gEl = h('span', { class: 'g' }), bEl = h('span', { class: 'b' });
    const paint = () => { const r = g.recit[sid] || { p: 0, m: 0 }; gEl.textContent = '+' + r.p; bEl.textContent = '−' + r.m; };
    const bump = k => () => { const r = (g.recit[sid] ||= { p: 0, m: 0 }); r[k]++; save(); paint(); };
    paint();
    return h('div', { class: 'cnt' },
      h('button', { class: 'cb minus', type: 'button', title: 'Wrong recitation', 'aria-label': 'Wrong recitation', disabled: locked(), onclick: bump('m') }, '−'),
      h('span', { class: 'tally', title: 'Correct and wrong recitations' }, gEl, bEl),
      h('button', { class: 'cb plus', type: 'button', title: 'Correct recitation', 'aria-label': 'Correct recitation', disabled: locked(), onclick: bump('p') }, '+'));
  }
  const nameCell = s => h('div', { style: 'min-width:0' }, h('div', { style: 'font-weight:600' }, s.name), h('div', { class: 'tiny muted mono' }, (s.sid || 'No student ID yet') + (s.hasAccount ? '' : ' · no account yet')));
  const indRow = s => h('div', { class: 'rrow' + (isRec ? '' : ' two') }, nameCell(s),
    scoreField('sc-' + s.id, g.scores[s.id], v => { if (v == null) delete g.scores[s.id]; else g.scores[s.id] = v; save(); }, 'Score for ' + s.name), isRec ? counter(s.id) : null);

  function groupCard(gr) {
    const mem = gr.members.map(id => ros.find(s => s.id === id)).filter(Boolean);
    return h('div', { class: 'grp' },
      h('header', null,
        h('input', { class: 'nm', id: 'gn-' + gr.id, value: gr.name, disabled: locked(), 'aria-label': 'Group name', onchange: e => { gr.name = e.target.value.trim() || gr.name; save(); } }),
        h('span', { class: 'pill' }, mem.length + ' member' + (mem.length === 1 ? '' : 's')),
        h('div', { class: 'end' }, scoreField('gs-' + gr.id, gr.score, v => { gr.score = v; save(); }, 'Grade for ' + gr.name)),
        locked() ? null : h('button', { class: 'btn sm ghost', onclick: () => { g.groups = g.groups.filter(x => x !== gr); save(); draw(); } }, 'Dissolve')),
      mem.map(s => h('div', { class: 'mem' }, h('div', { style: 'min-width:0' }, s.name),
        h('div', { class: 'row', style: 'flex-wrap:nowrap' },
          locked() ? null : h('button', { class: 'btn sm ghost', 'aria-label': 'Remove ' + s.name + ' from ' + gr.name, onclick: () => { gr.members = gr.members.filter(x => x !== s.id); if (!gr.members.length) g.groups = g.groups.filter(x => x !== gr); save(); draw(); } }, 'Remove')))));
  }
  function groupBody() {
    const inG = new Set(g.groups.flatMap(x => x.members)), free = ros.filter(s => !inG.has(s.id));
    const mk = h('button', { class: 'btn sm primary', type: 'button', disabled: true }, 'Group selected (0)');
    const upd = () => { mk.textContent = `Group selected (${sel.size})`; mk.disabled = !sel.size; };
    mk.onclick = () => { const nums = g.groups.map(x => Number((/^Group (\d+)$/.exec(x.name) || [])[1]) || 0); g.groups.push({ id: uid('g'), name: 'Group ' + (Math.max(0, ...nums) + 1), members: [...sel], score: null }); sel.clear(); save(); draw(); };
    upd();
    return h('div', { class: 'col' },
      g.groups.length ? null : h('div', { class: 'banner' }, 'Tick the students who work together, then press "Group selected". Each group gets one grade that applies to every member.'),
      g.groups.map(groupCard),
      free.length ? h('div', { class: 'sheet' },
        h('div', { class: 'day' }, h('span', null, `Not in a group · ${free.length}`)),
        locked() ? null : h('div', { class: 'row', style: 'padding:10px 16px' }, mk,
          h('button', { class: 'btn sm', type: 'button', onclick: () => { free.forEach(s => sel.add(s.id)); draw(); } }, 'Select all'),
          h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { sel.clear(); draw(); } }, 'Clear')),
        free.map(s => h('div', { class: 'rrow one' },
          h('label', { class: 'row', style: 'flex-wrap:nowrap;cursor:pointer;min-width:0' }, h('input', { type: 'checkbox', checked: sel.has(s.id), disabled: locked(), onchange: e => { e.target.checked ? sel.add(s.id) : sel.delete(s.id); upd(); } }), nameCell(s)),
          ))) : null);
  }

  async function releaseNow() {
    const n = ros.filter(s => scoreOf(t, s.id) != null).length, miss = ros.length - n;
    const ok = await ask({
      title: 'Send results to the section?', ok: 'Send results', check: 'I understand this cannot be undone.',
      body: h('div', { class: 'col' }, h('p', null, `${n} of ${ros.length} students in ${sec.name} have a grade.` + (miss ? ` ${miss} without a grade will see "No grade recorded".` : '')),
        h('p', { class: 'small muted' }, 'Students see their score right away. Sent results cannot be recalled, and the scores become read-only.'))
    });
    if (ok) { doSend(t, 'all'); toast('Results sent to ' + sec.name + '.'); draw(); }
  }
  function decisionCard() {
    let choice = null, sure = false;
    const lock = h('button', { class: 'btn primary', disabled: true }, 'Lock in this choice'), upd = () => { lock.disabled = !(choice && sure); };
    const opt = (v, title, text) => h('label', { class: 'radio-card' }, h('input', { type: 'radio', name: 'policy', value: v, onchange: () => { choice = v; upd(); } }), h('span', { class: 'col', style: 'gap:3px' }, h('b', null, title), h('span', { class: 'small muted' }, text)));
    lock.onclick = () => {
      t.policy = choice; t.policyAt = Date.now(); save();
      toast(choice === 'auto' ? 'Auto-send is on.' : 'You will release the results yourself.'); draw();
    };
    return h('div', { class: 'card col', style: 'border-color:var(--mark)' },
      h('div', { class: 'row between' }, h('h3', null, `Deadline reached. How should results reach ${sec.name}?`), h('span', { class: 'pill warn' }, 'Closed ' + rel(t.deadline))),
      h('p', { class: 'small muted' }, `GrandeLens emailed ${me.email} when the deadline passed. Pick one.`),
      opt('auto', 'Send automatically', 'Results reach students the moment every student in the section has a grade. Nothing more to do.'),
      opt('manual', 'I will send them myself', 'Results stay hidden until you press Release.'),
      h('label', { class: 'row', style: 'flex-wrap:nowrap;align-items:flex-start;cursor:pointer' }, h('input', { type: 'checkbox', id: 'pol-sure', onchange: e => { sure = e.target.checked; upd(); } }), h('span', { class: 'small' }, 'I understand this choice is final and cannot be undone.')),
      h('div', null, lock));
  }
  function releasePanel() {
    const n = ros.filter(s => scoreOf(t, s.id) != null).length;
    if (t.sentAt) return h('div', { class: 'banner good' }, h('b', null, 'Results sent. '), `${fmtDT(t.sentAt)} to ${t.sentTo === 'all' ? 'everyone in ' + sec.name : t.sentTo.length + ' students'}. Scores are locked.`);
    if (!isClosed(t)) return h('div', { class: 'banner' }, `Open until ${fmtDT(t.deadline)} (${rel(t.deadline)}). When the deadline passes, GrandeLens emails you and asks how results should be sent. You can record scores and recitation now.`);
    if (!t.policy) return decisionCard();
    if (t.policy === 'auto') return h('div', { class: 'banner' }, h('b', null, 'Auto-send is on. '), `Results go out the moment every student has a grade (${ros.length - n} still missing).`);
    return h('div', { class: 'card row between' }, h('div', null, h('b', null, 'You chose to release these results yourself.'), h('p', { class: 'small muted' }, `${n} of ${ros.length} students have a grade.`)), h('button', { class: 'btn primary', onclick: releaseNow }, 'Release results…'));
  }
  function recitBar() {
    const fill = async () => {
      if (ros.some(s => g.scores[s.id] != null) && !await ask({ title: 'Replace the typed scores?', body: `Each student's score becomes the number of correct answers, up to ${t.max}. Scores you typed in will be replaced.`, ok: 'Replace scores' })) return;
      for (const s of ros) { const r = g.recit[s.id]; g.scores[s.id] = Math.min(t.max, r ? r.p : 0); }
      save(); afterScore(); draw();
    };
    return h('div', { class: 'col' },
      h('div', { class: 'card flat row between' },
        h('div', { class: 'col', style: 'gap:3px;min-width:0;flex:1 1 280px' }, h('b', null, 'Recitation counter'),
          h('span', { class: 'small muted' }, `Press + for a correct answer and − for a wrong one. Set each score yourself, or fill them from the tallies: 1 point per correct answer, up to ${t.max}. Wrong answers do not subtract.`)),
        h('button', { class: 'btn sm', type: 'button', disabled: locked(), onclick: fill }, 'Score = correct answers'))
    );
  }
  const kv = (l, v) => h('div', { class: 'col', style: 'gap:3px;min-width:0' }, h('span', { class: 'label' }, l), h('span', { style: 'font-weight:600' }, v));
  function draw() {
    progBar = h('div', { class: 'progress' }, h('i')); progTxt = h('span', { class: 'small mono muted' }); refreshProg();
    const modeBtn = (m, l) => h('button', { class: 'btn sm' + (g.mode === m ? ' primary' : ''), type: 'button', 'aria-pressed': g.mode === m ? 'true' : 'false', disabled: locked(), onclick: () => { g.mode = m; save(); draw(); } }, l);
    wrap.replaceChildren(...nn(
      h('div', { class: 'col', style: 'gap:10px' },
        h('div', null, h('button', { class: 'btn ghost sm', onclick: () => go('tasks') }, '← All tasks')),
        h('div', { class: 'row' }, h('span', { class: 'pill ' + (imp(t) === 'high' ? 'mark' : 'accent') }, TYPES[t.type].label), h('span', { class: 'pill' }, IMP_LABEL[imp(t)])),
        h('h1', null, t.title),
        h('div', { class: 'card flat', style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px' }, kv('Section', sec.name), kv('Subject', sec.subject), kv('Branch', sec.branch), kv('Date', fmtDate(t.date)), kv('Deadline', fmtDT(t.deadline)), kv('Grade', t.max + ' points'))),
      releasePanel(),
      isRec ? recitBar() : null,
      h('div', { class: 'row between' }, isRec ? h('span') : h('div', { class: 'row', role: 'group', 'aria-label': 'Work type' }, modeBtn('individual', 'Individual work'), modeBtn('group', 'Group work')), h('div', { class: 'row' }, progTxt, progBar)),
      g.mode === 'group' && !isRec ? groupBody() : h('div', { class: 'sheet' }, ros.length ? ros.map(indRow) : h('div', { class: 'empty' }, 'No students in this section yet. They appear when they create an account, or when you import your Excel sheet.')),
      h('p', { class: 'hint' }, 'Scores save as you type them.'),
      locked() ? null : h('div', null, h('button', { class: 'btn ghost sm', onclick: async () => { if (await ask({ title: 'Delete this task?', body: `"${t.title}" and all its scores for ${sec.name} will be removed.`, ok: 'Delete task', danger: true })) { DB.tasks = DB.tasks.filter(x => x !== t); delete DB.grades[t.id]; save(); go('tasks'); toast('Task deleted.'); } } }, 'Delete this task'))));
  }
  draw();
  return wrap;
}
/* ---------- Students: the class list with absences, per-student report, final grades, end of semester ---------- */
function stuStats(sec, st) {   // completed = scored, or marked done by the student. missing = past the deadline with no score.
  let done = 0, missing = 0; const tasks = secTasks(sec);
  for (const t of tasks) { const k = workStatus(t, st).k; if (k === 'scored' || k === 'done') done++; else if (k === 'missing') missing++; }
  return { done, missing, total: tasks.length };
}
/* On phones the stacked tables change their CSS display, and a browser may then drop the table meaning for screen readers, so the roles are written out. */
function tableRoles(t) {
  t.setAttribute('role', 'table');
  t.querySelectorAll('thead,tbody,tfoot').forEach(e => e.setAttribute('role', 'rowgroup'));
  t.querySelectorAll('tr').forEach(e => e.setAttribute('role', 'row'));
  t.querySelectorAll('thead th').forEach(e => e.setAttribute('role', 'columnheader'));
  t.querySelectorAll('tbody th,tfoot th').forEach(e => e.setAttribute('role', 'rowheader'));
  t.querySelectorAll('td').forEach(e => e.setAttribute('role', 'cell'));
  return t;
}
/* One student's report: every task grouped by category with its status and score, the attendance row, and the final grade at the end. */
function reportBody(sec, st) {
  const res = gradeFor(sec, st), a = attOf(sec, st.id), f = releasedFor(sec, st.id), rows = [];
  const meta = r => `${r.weight ? 'weight ' + r.weight + '%' : 'not counted'}${r.pct != null ? ' · average ' + fmtN(r.pct) + '%' : ''}`;
  for (const g of byCategory(secTasks(sec))) {
    rows.push(h('tr', { class: 'cat' }, h('th', { colspan: '4' }, g.label, h('span', { class: 'cat-meta' }, meta(res.rows.find(x => x.cat === g.cat))))));
    for (const t of g.list) {
      const ws = workStatus(t, st), sc = scoreOf(t, st.id);
      rows.push(h('tr', null, h('td', { class: 'tk' }, t.title), h('td', { class: 'dt' }, fmtShort(t.date)), h('td', { class: 'st' }, h('span', { class: 'pill ' + ws.cls }, ws.label)), h('td', { class: 'n sc' }, sc == null ? '—' : `${fmtN(sc)} / ${t.max}`)));
    }
  }
  rows.push(h('tr', { class: 'cat' }, h('th', { colspan: '4' }, 'Attendance', h('span', { class: 'cat-meta' }, meta(res.rows.find(x => x.cat === 'attend'))))));
  rows.push(a ? h('tr', null, h('td', { class: 'tk' }, `${a.days} class days`), h('td', { class: 'dt' }), h('td', { class: 'st' }, h('span', { class: 'pill ' + (a.absent ? 'warn' : 'good') }, a.absent ? `${a.absent} absent` : 'No absences')), h('td', { class: 'n sc' }, `${a.present} / ${a.days} days`))
    : h('tr', null, h('td', { colspan: '4', class: 'muted tk' }, 'Class days are not set for this section yet.')));
  const g = f ? f.grade : sec.final ? null : res.grade;
  return h('div', { class: 'stu-body col', style: 'gap:8px' },
    h('div', { class: 'scroll' }, tableRoles(h('table', { class: 't rep stack' },
      h('thead', null, h('tr', null, h('th', null, 'Task'), h('th', null, 'Date'), h('th', null, 'Status'), h('th', { class: 'n' }, 'Score'))), h('tbody', null, rows),
      h('tfoot', null, h('tr', { class: 'fin-row' }, h('th', { colspan: '3' }, f ? 'Final grade, as sent to the student' : 'Final grade so far'), h('th', { class: 'n' }, g == null ? '—' : fmtN(g) + '%')))))),
    !sec.weights ? h('p', { class: 'hint' }, 'No grade yet: set how grades are calculated with the Grading button.') : res.complete || f ? null : h('p', { class: 'hint' }, 'Some categories have no results yet, so the remaining weights are scaled to 100%.'));
}
/* One row of the list. ro = read-only (a finished semester). Expanding it opens the report. */
function studentRow(sec, st, ro) {
  const key = sec.id + '|' + st.id, locked = !!ro || !!sec.final, days = Number(sec.sem && sec.sem.days) || 0;
  const wrap = h('div', { class: 'stu' }), stats = h('div', { class: 'row stu-stats', style: 'gap:6px' }), finEl = h('b', { class: 'fin' }), present = h('span', { class: 'tiny muted' });
  let body = h('div');
  const num =h('input', { type: 'number', min: '0', max: String(days), step: '1', inputmode: 'numeric', 'aria-label': 'Days absent: ' + st.name, disabled: locked });
  const abs = () => (attOf(sec, st.id) || { absent: 0 }).absent;
  const setAbs = n => { if (!isFinite(n)) { paint(); return; } (sec.absent ||= {})[st.id] = Math.max(0, Math.min(days, Math.round(n))); save(); paint(); };
  const minus = h('button', { class: 'cb minus', type: 'button', title: 'One day less', 'aria-label': 'One less absence for ' + st.name, disabled: locked, onclick: () => setAbs(abs() - 1) }, '−');
  const plus = h('button', { class: 'cb plus', type: 'button', title: 'One more day absent', 'aria-label': 'One more absence for ' + st.name, disabled: locked, onclick: () => setAbs(abs() + 1) }, '+');
  num.addEventListener('change', () => setAbs(num.value.trim() === '' ? 0 : Number(num.value)));
  const counter = ro ? h('div', { class: 'abs' }, h('span', { class: 'col', style: 'gap:0' }, h('span', { class: 'small' }, days > 0 ? `${abs()} absent of ${days} days` : 'No class days set'), present))   // a finished semester only reads
    : days > 0 ? h('div', { class: 'abs', role: 'group', 'aria-label': 'Absences of ' + st.name }, minus, num, plus, h('span', { class: 'col', style: 'gap:0' }, h('span', { class: 'tiny' }, `absent of ${days} days`), present))
    : h('div', { class: 'abs' }, h('button', { class: 'btn sm', type: 'button', onclick: () => gradingModal(sec) }, 'Set class days'));
  const btn = h('button', { class: 'btn sm', type: 'button', onclick: () => { NAV.stuOpen[key] = !NAV.stuOpen[key]; sync(); } });
  function sync() {
    const open = !!NAV.stuOpen[key];
    btn.textContent = open ? 'Hide report' : 'Report'; btn.setAttribute('aria-expanded', open ? 'true' : 'false'); btn.setAttribute('aria-label', (open ? 'Hide report of ' : 'Show report of ') + st.name);
    if (open) { body.replaceWith(body = reportBody(sec, st)); wrap.append(body); } else body.remove();
  }
  function paint() {   // the cells that change when an absence is counted; the buttons stay put so the keyboard focus is not lost
    const r = stuStats(sec, st), a = attOf(sec, st.id), f = releasedFor(sec, st.id), g = f ? f.grade : sec.final ? null : gradeFor(sec, st).grade;
    stats.replaceChildren(h('span', { class: 'pill good' }, `${r.done} completed`), h('span', { class: 'pill ' + (r.missing ? 'crit' : '') }, `${r.missing} missing`));
    if (a) { num.value = a.absent; minus.disabled = locked || a.absent <= 0; plus.disabled = locked || a.absent >= a.days; present.textContent = `${fmtN(a.pct)}% present`; }
    finEl.textContent = g == null ? '—' : fmtN(g) + '%'; finEl.title = f ? 'Final grade sent to the student' : sec.final ? 'No final grade was sent for this student' : 'Final grade so far';
    if (NAV.stuOpen[key]) { body.replaceWith(body = reportBody(sec, st)); }
  }
  wrap.append(h('div', { class: 'stu-h' },
    h('div', { style: 'min-width:0' }, h('div', { style: 'font-weight:600' }, st.name), h('div', { class: 'tiny muted mono' }, (st.sid || 'No student ID yet') + (st.hasAccount ? '' : ' · no account yet'))),
    stats, counter, h('div', { class: 'col', style: 'gap:2px;align-items:flex-start' }, h('span', { class: 'label' }, 'Final grade'), finEl), btn));
  paint(); sync();
  return wrap;
}

async function sendFinal(sec) {
  const ros = rosterOf(sec);
  if (!sec.weights) { toast('Set how grades are calculated first (Grading).'); return; }
  const ok = await ask({
    title: 'Send final grades?', ok: 'Send final grades', check: 'I have checked the grades. I understand this cannot be undone.',
    body: h('div', { class: 'col' }, h('p', null, `${ros.length} student${ros.length === 1 ? '' : 's'} in ${sec.name} (${sec.subject}) will see their overall grade and exam grade right away.`),
      h('p', { class: 'small muted' }, 'Work without a score is left out of the grade. Type 0 on the task page to count it as zero. Anything you change after this will not change what students see, and absences and grading are locked.'))
  });
  if (!ok) return;
  sec.final = { at: Date.now(), by: ME.id, grades: buildFinal(sec) };
  save(); toast(`Final grades sent to ${sec.name}.`); render();
}
async function endSemester(sec) {
  if (!sec.final) { toast('Send the final grades first.'); return; }
  const ok = await ask({
    title: 'End this semester?', ok: 'End semester', check: 'I understand the subject moves to Finished semesters.',
    body: h('div', { class: 'col' }, h('p', null, `${sec.subject} (${sec.name}) becomes a finished semester for you and for your students.`), h('p', { class: 'small muted' }, 'Everyone keeps the report card: every task, score and the final grade. You can reopen the semester later if you ended it by mistake.'))
  });
  if (!ok) return;
  sec.sem = { ...(sec.sem || { name: 'Semester', start: '', end: '', days: 0 }), closed: Date.now() };
  save(); toast(`${sec.subject} (${sec.name}) is now a finished semester.`); render();
}
async function reopenSemester(sec) {
  if (!await ask({ title: 'Reopen this semester?', ok: 'Reopen', body: `${sec.subject} (${sec.name}) goes back to your running sections. The final grades that were sent stay as they are.` })) return;
  sec.sem.closed = null; save(); toast('Semester reopened.'); render();
}

function sectionBlock(sec) {
  const ros = rosterOf(sec), fin = sec.final, ready = !!sec.weights;
  const openAll = v => { ros.forEach(st => { NAV.stuOpen[sec.id + '|' + st.id] = v; }); render(); };
  return h('section', { class: 'col', style: 'gap:12px' },
    h('div', { class: 'row between' },
      h('div', { class: 'col', style: 'gap:3px' }, h('h2', null, `${sec.name} · ${sec.subject}`), h('p', { class: 'small muted' }, `${sec.branch} · ${semName(sec)}${semDates(sec) ? ' · ' + semDates(sec) : ''}${sec.sem && sec.sem.days ? ' · ' + sec.sem.days + ' class days' : ''}`)),
      h('div', { class: 'row' }, h('span', { class: 'pill ' + (fin ? 'good' : '') }, fin ? 'Final grades sent' : 'Final grades not sent'),
        h('button', { class: 'btn sm', 'aria-label': 'Show every report in ' + sec.name, onclick: () => openAll(true) }, 'Show all reports'), h('button', { class: 'btn sm ghost', 'aria-label': 'Hide every report in ' + sec.name, onclick: () => openAll(false) }, 'Hide all'))),
    h('div', { class: 'sheet' }, ros.length ? ros.map(st => studentRow(sec, st, false)) : h('div', { class: 'empty' }, 'No students in this section yet. They appear when they create an account, or when you import your Excel sheet.')),
    h('div', { class: 'card flat col', style: 'gap:10px' },
      fin ? h('div', { class: 'banner good' }, h('b', null, 'Final grades sent. '), `${fmtDT(fin.at)}. Students in ${sec.name} can now see their overall and exam grade.`)
        : h('p', { class: 'small' }, !ready ? 'Set how grades are calculated (the Grading button on the Sections page) before you send final grades.' : 'Students do not see an overall or exam grade until you send the final grades. Check the list above first: sending cannot be undone.'),
      h('div', { class: 'row' },
        fin ? null : h('button', { class: 'btn primary', 'aria-label': `Send final grades to ${sec.name} (${sec.subject})`, disabled: !ready || !ros.length, onclick: () => sendFinal(sec) }, 'Send final grades'),
        h('button', { class: 'btn', 'aria-label': `End semester for ${sec.name} (${sec.subject})`, disabled: !fin, onclick: () => endSemester(sec) }, 'End semester'),
        fin ? null : h('span', { class: 'small muted' }, 'End semester unlocks after the final grades are sent.'))));
}
function studentsView() {
  const secs = mySections();
  if (NAV.stuSec !== 'all' && !secs.some(s => s.id === NAV.stuSec)) NAV.stuSec = 'all';
  const shown = NAV.stuSec === 'all' ? secs : secs.filter(s => s.id === NAV.stuSec);
  const sel = h('select', { id: 'f-stu', 'aria-label': 'Filter by section', value: NAV.stuSec, onchange: e => { NAV.stuSec = e.target.value; render(); }, style: 'width:auto;min-width:150px;max-width:100%' },
    [['all', 'All my sections'], ...secs.map(s => [s.id, `${s.name} · ${s.subject} · ${s.branch}`])].map(([v, l]) => h('option', { value: v }, l)));
  return h('div', { class: 'col', style: 'gap:20px' },
    h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Students'),
      h('p', { class: 'muted' }, 'Every student in your sections: completed and missing work, days absent, and the final grade. Open a report to see each task by category. Completed means scored or marked done by the student; missing means past the deadline with no score.')),
    h('div', { class: 'row' }, sel),
    shown.length ? shown.map(sectionBlock) : h('div', { class: 'card empty' }, h('b', null, 'No running sections'), 'Add a section, or import your Excel gradebook, and its students appear here.'));
}
/* ---------- Account: the same page for teachers and students (login details, and Customization with colour presets) ---------- */
const CLASSIC_PV = { '--bg': '#F4F6FA', '--surface': '#FFFFFF', '--line': '#D5DBE8', '--ink': '#121A2B', '--ink-2': '#4B5670', '--accent': '#1F3FBF' };
function skinPreview(s) {   // a tiny page: its background, three tabs and a card, so each preset can be judged at a glance
  const v = s.v || CLASSIC_PV, tab = on => h('i', { style: `background:${on ? v['--accent'] : v['--surface']};border-color:${on ? v['--accent'] : v['--line']}` });
  return h('span', { class: 'sw', 'aria-hidden': 'true', style: `background:${v['--bg']};border-color:${v['--line']}` },
    h('span', { class: 'sw-tabs' }, tab(true), tab(false), tab(false)),
    h('span', { class: 'sw-card', style: `background:${v['--surface']};border-color:${v['--line']}` }, h('b', { style: `background:${v['--ink']}` }), h('b', { style: `background:${v['--ink-2']};width:58%` })));
}
function lookPanel(me) {
  const cur = skinOf(me.skin).id;
  return h('div', { class: 'card col', role: 'tabpanel', 'aria-label': 'Customization' },
    h('h3', null, 'Customization'),
    h('p', { class: 'muted small' }, 'Pick a colour preset. Each one sets the page background, the border colour of tabs and cards, and the colour inside those borders together. All of them are soft on the eyes: no pure white or black, low glare, nothing neon. It applies to your account only, and GrandeLens remembers it.'),
    h('div', { class: 'skins', role: 'radiogroup', 'aria-label': 'Colour preset' }, SKINS.map(s => h('label', { class: 'skin' },
      h('input', { type: 'radio', name: 'skin', value: s.id, checked: cur === s.id, onchange: () => { me.skin = s.id; save(); applySkin(s.id); toast(`Colour preset: ${s.name}.`); } }),
      skinPreview(s), h('b', null, s.name), h('span', { class: 'small muted' }, s.note), h('span', { class: 'tick' }, 'Selected')))));
}
function teacherLoginForm(me) {
  const err = errBox();
  return formWrap([
    field('Current password', inp('ac-cur', 'password', { autocomplete: 'current-password' })),
    h('div', { class: 'fgrid' }, field('New username', inp('ac-user', 'text', { value: me.username, autocomplete: 'username' })), field('New password', inp('ac-pw', 'password', { autocomplete: 'new-password' }), 'Leave empty to keep the current one'))],
    async () => {
      const cur = $('#ac-cur').value, u = $('#ac-user').value.trim(), pw = $('#ac-pw').value;
      if (!cur) return 'Enter your current password.';
      if (u.length < 3) return 'Choose a username with at least 3 characters.';
      if (pw) { const pp = pwProblem(pw); if (pp) return pp; }
      try { await api('account.php', { current: cur, username: u, password: pw }); } catch (e) { return e.message; }
      me.username = u; $('#ac-cur').value = ''; $('#ac-pw').value = ''; toast('Login details updated.'); return '';
    }, err, 'Save changes');
}
function studentLoginForm(me) {   // students sign in with their Student ID or Gmail, so only the password changes here
  const err = errBox();
  return formWrap([
    field('Current password', inp('ac-cur', 'password', { autocomplete: 'current-password' })),
    h('div', { class: 'fgrid' }, field('New password', inp('ac-pw', 'password', { autocomplete: 'new-password' }), '8+ characters with letters and numbers'), field('Confirm new password', inp('ac-pw2', 'password', { autocomplete: 'new-password' })))],
    async () => {
      const cur = $('#ac-cur').value, pw = $('#ac-pw').value;
      if (!cur) return 'Enter your current password.';
      if (!pw) return 'Enter a new password.';
      const pp = pwProblem(pw); if (pp) return pp;
      if (pw !== $('#ac-pw2').value) return 'The two passwords do not match.';
      try { await api('account.php', { current: cur, password: pw }); } catch (e) { return e.message; }
      for (const i of ['ac-cur', 'ac-pw', 'ac-pw2']) $('#' + i).value = ''; toast('Password updated.'); return '';
    }, err, 'Save changes');
}
function accountView() {
  const me = meRec(), stu = ME.role === 'student', tab = NAV.acTab === 'look' ? 'look' : 'login';
  const rows = stu ? [['Name', me.name], ['Student ID', me.sid || 'Not set'], ['Gmail', me.email || '—'], ['Class', `${me.section} · ${me.branch}`]] : [['Name', me.name], ['ID number', me.id], ['Email for deadline notices', me.email]];
  return h('div', { class: 'col narrow', style: 'gap:20px;max-width:620px' }, h('h1', null, 'Account'),
    h('div', { class: 'card flat' }, h('dl', { class: 'kv', style: 'margin:0' }, rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', { class: k.includes('ID') ? 'mono' : '' }, v)]))),
    h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Account sections' }, [['login', 'Login details'], ['look', 'Customization']].map(([k, l]) =>
      h('button', { role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', onclick: () => { NAV.acTab = k; render(); } }, l))),
    tab === 'look' ? lookPanel(me) : h('div', { class: 'col', style: 'gap:16px' }, h('div', { class: 'card col', role: 'tabpanel', 'aria-label': 'Login details' }, h('h3', null, 'Login details'), stu ? studentLoginForm(me) : teacherLoginForm(me)),
      h('p', { class: 'hint' }, stu ? 'Forgot your password? Sign out and choose "Forgot password?" on the sign-in screen. A code is sent to your Gmail.'
        : 'If you lose access or suspect someone else used your account, contact the IT department from the sign-in screen. They confirm your identity, disable the account and issue a recovery key.')));
}
/* ---------- Excel extraction (pure functions: rows in, structured gradebook out) ---------- */
const cs = v => v == null ? '' : String(v).trim();
const isNum = v => typeof v === 'number' ? isFinite(v) : (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v.replace(/,/g, ''))));
const toNum = v => typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
const SKIP_COL = /^(total|totals|average|ave|avg|mean|grade|final grade|overall|remarks?|rank|rating|percent(age)?|%|sum|gwa|transmuted( grade)?|equivalent|status)\b|\b(total|average|ave|avg|percentage|rank|remarks)$/i;
const MAX_LABEL = /^(max(imum)?( possible)?( score| points| grade)?|highest possible( score)?|hps|perfect( score)?|items?|no\.? of items|number of items|total (score|items|points)|points|full (score|marks)|out of|over)\b/i;
const SUMMARY_ROW = /^(average|ave|avg|mean|total|totals|class average|highest|lowest|passing|maximum|hps|items?|points|perfect)\b/i;
const NAME_HDR = /^(student'?s?\s*name|names?|name of student|full\s*name|learner'?s?\s*name|students?|last\s*name|surname|family\s*name|first\s*name|given\s*name)$/i;
const ID_HDR = /^(student\s*(id|no\.?|number)|id(\s*(no\.?|number))?|lrn|student\s*#)$/i;

function scanMeta(rows) {
  const meta = {};
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const row = rows[r] || [];
    for (let c = 0; c < row.length; c++) {
      const s = cs(row[c]); if (!s) continue;
      let key, val;
      const m = /^(year\s*(?:&|and)?\s*section|course\s*(?:&|and)?\s*section|section|class|branch|campus|school|university|subject|course)\s*(?:name)?\s*[:\-–]\s*(.*)$/i.exec(s);
      if (m) { key = m[1].toLowerCase(); val = m[2].trim() || cs(row[c + 1]) || cs(row[c + 2]); }
      else if (/^(section|class|branch|campus|subject|course|school|university)$/i.test(s)) { key = s.toLowerCase(); val = cs(row[c + 1]); }
      else continue;
      const k = /section|class/.test(key) ? 'section' : /branch|campus|school|university/.test(key) ? 'branch' : 'subject';
      if (val && !meta[k]) meta[k] = val;
    }
  }
  return meta;
}
function findHeader(rows) {
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const row = rows[r] || [];
    if (row.some(v => NAME_HDR.test(cs(v))) && row.filter(v => cs(v) !== '').length >= 3) return r;
  }
  return -1;
}
function splitTitle(s) {
  const pats = [/\s*\(\s*\/\s*(\d+(?:\.\d+)?)\s*\)/, /\s*\b(?:out of|over)\s+(\d+(?:\.\d+)?)\b/i, /\s*\/\s*(\d+(?:\.\d+)?)\s*$/, /\s*\(\s*(?:max|total|hps|items?|pts?|points?)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:pts?|points?|items?)?\s*\)/i, /\s*\[\s*(\d+(?:\.\d+)?)\s*\]/, /[\s,\-–]*\b(\d+(?:\.\d+)?)\s*(?:pts?|points?|items?)\b/i];
  for (const p of pats) { const m = p.exec(s); if (m) { const t = s.replace(m[0], '').replace(/[\s\-–,:]+$/, '').trim(); return { title: t || s, max: Number(m[1]) }; } }
  return { title: s, max: null };
}
function guessType(t) {
  const s = t.toLowerCase();
  if (/long\s*(quiz|test)|\blq\b/.test(s)) return 'longquiz';
  if (/exam|mid-?term|finals?\b|prelim|periodical/.test(s)) return 'exam';
  if (/perf(ormance)?(\s|-)*(task|test)?|\bpt\b|project|output/.test(s)) return 'performance';
  if (/quiz|\bq\d|\btest\b/.test(s)) return 'quiz';
  if (/assign|homework|\bhw\b|take[\s-]*home/.test(s)) return 'assignment';
  if (/recit/.test(s)) return 'recitation';
  if (/activit|\bact\b|seatwork|\blab\b|exercise/.test(s)) return 'activity';
  return null;
}
function parseScore(v) {
  if (v == null || (typeof v === 'string' && v.trim() === '')) return { v: null };
  if (isNum(v)) return { v: toNum(v) };
  const s = String(v).trim();
  if (/^(a|abs|absent|inc|incomplete|drp|dropped|d|n\/a|na|-|—|x)$/i.test(s)) return { v: null, note: s };
  const f = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (f) return { v: Number(f[1]), max: Number(f[2]) };
  return { v: null, bad: s };
}
const displayName = s => { s = s.replace(/\s+/g, ' ').trim(); const p = s.split(','); return p.length === 2 && p[0].trim() && p[1].trim() ? `${p[1].trim()} ${p[0].trim()}` : s; };

function parseSheet(rows, sheetName, sheetCount, today) {
  const hr = findHeader(rows); if (hr < 0) return null;
  const head = rows[hr], meta = scanMeta(rows.slice(0, hr));
  const nameCols = [], idCols = [];
  let lastC = -1, firstC = -1;
  head.forEach((v, i) => {
    const s = cs(v);
    if (/^(last\s*name|surname|family\s*name)$/i.test(s)) lastC = i; else if (/^(first\s*name|given\s*name)$/i.test(s)) firstC = i;
    else if (NAME_HDR.test(s) && !nameCols.length) nameCols.push(i); else if (ID_HDR.test(s)) idCols.push(i);
  });
  if (lastC >= 0 && firstC >= 0) { nameCols.length = 0; nameCols.push(lastC, firstC); }
  else if (!nameCols.length) nameCols.push(Math.max(lastC, firstC));
  const IDX_COL = /^(no\.?|#|nr\.?|sn|s\.n\.?|seq\.?|num\.?)$/i;
  const taskCols = head.map((v, i) => i).filter(i => !nameCols.includes(i) && !idCols.includes(i) && cs(head[i]) && !SKIP_COL.test(cs(head[i])) && !IDX_COL.test(cs(head[i])));
  if (!taskCols.length) return null;
  // optional "highest possible score" row right under the heading
  let dataStart = hr + 1, maxRow = null;
  const firstTask = Math.min(...taskCols);
  for (let r = hr + 1; r < Math.min(rows.length, hr + 5); r++) {
    const row = rows[r] || [], label = row.slice(0, firstTask).map(cs).find(Boolean) || '';
    const nums = taskCols.filter(c => isNum(row[c])).length;
    if (nums && (MAX_LABEL.test(label) || (!label && nums >= taskCols.length / 2))) { maxRow = row; dataStart = r + 1; break; }
    if (label && !MAX_LABEL.test(label) && !SUMMARY_ROW.test(label)) break;
  }
  const tasks = taskCols.map(c => {
    const raw = cs(head[c]), sp = splitTitle(raw), ty = guessType(raw);
    let max = maxRow && isNum(maxRow[c]) ? toNum(maxRow[c]) : sp.max;
    return { title: sp.title, type: ty || 'activity', guessed: !ty, max: max, date: today };
  });
  const students = [], warnings = [];
  for (let r = dataStart; r < rows.length; r++) {
    const row = rows[r] || [];
    let nm = nameCols.length === 2 ? [cs(row[nameCols[0]]), cs(row[nameCols[1]])].filter(Boolean).join(', ') : cs(row[nameCols[0]]);
    if (!nm || !/[A-Za-z]/.test(nm) || SUMMARY_ROW.test(nm)) continue;
    const scores = taskCols.map((c, i) => { const p = parseScore(row[c]); if (p.max && !tasks[i].max) tasks[i].max = p.max; return p; });
    if (!scores.some(s => s.v != null || s.note || s.bad) && !cs(row[taskCols[0]]) && nm.length > 60) continue;
    students.push({ name: displayName(nm), sid: idCols.length ? cs(row[idCols[0]]) : '', scores });
  }
  if (!students.length) return null;
  const generic = /^(sheet|page|worksheet|grades?|gradebook|class record)\s*\d*$/i;
  const section = meta.section || (sheetCount > 1 && !generic.test(sheetName) ? sheetName : '') || (!generic.test(sheetName) && sheetName.length < 30 ? sheetName : '');
  return { sheetName, section, branch: meta.branch || '', subject: meta.subject || '', tasks, students, warnings };
}
/* ---------- Excel import: drop, review, confirm ---------- */
const IMP = { step: 'drop', file: '', blocks: [], skipped: [], err: '', checked: false, result: null };
const impReset = () => Object.assign(IMP, { step: 'drop', file: '', blocks: [], skipped: [], err: '', checked: false, result: null });
function importView() { return IMP.step === 'review' ? importReview() : IMP.step === 'confirm' ? importConfirm() : IMP.step === 'done' ? importDone() : importDrop(); }

async function handleFile(file) {
  if (!file) return;
  if (typeof XLSX === 'undefined') { IMP.err = 'The spreadsheet reader did not load. Check your connection and reload the page.'; render(); return; }
  try {
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' }), blocks = [], skipped = [];
    for (const nm of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[nm], { header: 1, defval: null, blankrows: true, raw: true });
      const b = parseSheet(rows, nm, wb.SheetNames.length, todayStr()); b ? blocks.push(b) : skipped.push(nm);
    }
    if (!blocks.length) { IMP.err = 'I could not find a student table. One row needs a "Student Name" heading followed by a column for each task.'; render(); return; }
    Object.assign(IMP, { step: 'review', file: file.name, blocks, skipped, err: '', checked: false }); render(); window.scrollTo(0, 0);
  } catch (e) { IMP.err = 'That file could not be read. Save it as .xlsx and try again.'; render(); }
}

function importDrop() {
  const input = h('input', { type: 'file', id: 'imp-file', accept: '.xlsx,.xls,.csv', hidden: true, onchange: e => handleFile(e.target.files[0]) });
  const zone = h('div', {
    class: 'drop', tabindex: '0', role: 'button', 'aria-label': 'Choose an Excel file', onclick: () => input.click(),
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } },
    ondragover: e => { e.preventDefault(); zone.classList.add('over'); }, ondragleave: () => zone.classList.remove('over'),
    ondrop: e => { e.preventDefault(); zone.classList.remove('over'); handleFile(e.dataTransfer.files[0]); }
  }, h('b', { style: 'font-size:17px' }, 'Drop your Excel gradebook here'), h('span', { class: 'muted small' }, '.xlsx, .xls or .csv. Or click to choose a file.'), input);
  const ex = [['Section: BSIT 2-A', 'Branch: Main Campus', '', ''], ['Student Name', 'Quiz 1', 'Activity 1', 'Long Quiz 1'], ['Highest possible score', '20', '10', '50'], ['Santos, Ben', '18', '9', '44'], ['Reyes, Ana', '19', '10', '47']];
  return h('div', { class: 'col narrow', style: 'gap:20px;max-width:820px' },
    h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Import an Excel gradebook'), h('p', { class: 'muted' }, 'GrandeLens reads the section, branch, student names, every task, each score and the maximum score. You check the result before anything is saved or sent.')),
    IMP.err ? h('div', { class: 'banner crit', role: 'alert' }, IMP.err) : null, zone,
    h('div', { class: 'card col' }, h('h3', null, 'What GrandeLens looks for'),
      h('div', { class: 'scroll' }, h('table', { class: 't' }, h('tbody', null, ex.map((r, i) => h('tr', null, r.map(c => h(i === 1 ? 'th' : 'td', null, c))))))),
      h('ul', { class: 'small muted', style: 'margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px' },
        h('li', null, 'Section and branch can sit in the top rows as "Section: …" and "Branch: …", or the sheet can be named after the section. One sheet per section works.'),
        h('li', null, 'A "Student Name" column (or Last Name and First Name), then one column per task. A Student ID column is optional.'),
        h('li', null, 'The maximum score can be a row under the headings, or part of the heading, like "Quiz 1 (20)" or "Quiz 1 /20".'),
        h('li', null, 'Columns named Total, Average, Grade or Remarks are skipped. You can fix anything on the next screen.'))));
}

function importReview() {
  const sumBox = h('div', { class: 'banner', 'aria-live': 'polite' }), cont = h('button', { class: 'btn primary', disabled: true }, 'Continue');
  const chk = h('input', { type: 'checkbox', id: 'imp-check', checked: IMP.checked, onchange: () => { IMP.checked = chk.checked; upd(); } });
  function stats() {
    let blocking = 0, blanks = 0, bad = 0, guessed = 0, scores = 0, studs = 0, tasks = 0;
    for (const b of IMP.blocks) {
      if (!b.section.trim() || !b.branch.trim()) blocking++;
      studs += b.students.length; tasks += b.tasks.length;
      b.tasks.forEach(t => { if (!(t.max > 0)) blocking++; if (t.guessed) guessed++; });
      b.students.forEach(s => s.scores.forEach((sc, i) => { const m = b.tasks[i].max; if (sc.v == null) { blanks++; if (sc.bad) bad++; } else { scores++; if (sc.v < 0 || (m > 0 && sc.v > m)) bad++; } }));
    }
    return { blocking, blanks, bad, guessed, scores, studs, tasks, secs: IMP.blocks.length, brs: new Set(IMP.blocks.map(b => b.branch.trim().toLowerCase()).filter(Boolean)).size };
  }
  function upd() {
    const s = stats();
    sumBox.className = 'banner ' + (s.blocking || s.bad ? 'warn' : 'good');
    sumBox.replaceChildren(h('b', null, 'Extracted: '), `${s.secs} section${s.secs === 1 ? '' : 's'} · ${s.brs} branch${s.brs === 1 ? '' : 'es'} · ${s.studs} students · ${s.tasks} tasks · ${s.scores} scores. `,
      s.blanks ? `${s.blanks} blank cells will be kept as "no grade". ` : '', s.guessed ? `${s.guessed} task types were guessed from the heading. ` : '',
      s.bad ? h('b', null, `${s.bad} score${s.bad === 1 ? ' needs' : 's need'} a fix (over the maximum or not a number). `) : '', s.blocking ? h('b', null, 'Fill in every section, branch and maximum grade to continue.') : '');
    cont.disabled = !!(s.blocking || s.bad) || !chk.checked;
  }
  cont.onclick = () => { IMP.step = 'confirm'; IMP.blocks.forEach(b => { b.mode = null; b.students.forEach(st => { st.send = true; }); }); render(); window.scrollTo(0, 0); };
  const view = h('div', { class: 'col', style: 'gap:20px' },
    h('div', { class: 'head' }, h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Check what was extracted'), h('p', { class: 'muted' }, `From ${IMP.file}. Edit any cell, then confirm it is complete. Amber cells are blank, red cells need a fix.`)), h('button', { class: 'btn', onclick: () => { impReset(); render(); } }, 'Start over')),
    IMP.skipped.length ? h('div', { class: 'banner warn' }, `Skipped ${IMP.skipped.length} sheet${IMP.skipped.length === 1 ? '' : 's'} with no student table: ${IMP.skipped.join(', ')}.`) : null,
    sumBox, IMP.blocks.map((b, bi) => blockCard(b, bi, upd)),
    h('div', { class: 'card col' }, h('label', { class: 'row', style: 'flex-wrap:nowrap;align-items:flex-start;cursor:pointer' }, chk, h('span', null, 'The extraction is complete: sections, branches, students, tasks, scores and maximums all look right.')), h('div', { class: 'row' }, cont)));
  upd(); return view;
}
function blockCard(b, bi, upd) {
  const cols = b.tasks.map(() => []);
  const cls = (sc, m) => sc.bad ? 'bad' : sc.v == null ? 'warn' : (sc.v < 0 || (m > 0 && sc.v > m)) ? 'bad' : '';
  const scoreCell = (st, i) => {
    const td = h('td', { class: 'n' }), sc0 = st.scores[i];
    const el = h('input', { class: 'num', inputmode: 'decimal', 'aria-label': `${st.name}, ${b.tasks[i].title}`, value: sc0.v != null ? sc0.v : (sc0.bad || sc0.note || '') });
    const paint = () => { td.className = 'n ' + cls(st.scores[i], b.tasks[i].max); };
    el.onchange = () => { st.scores[i] = parseScore(el.value.trim()); paint(); upd(); }; cols[i].push(paint); paint(); td.append(el); return td;
  };
  const typeOpts = Object.entries(TYPES).sort((a, c) => a[1].rank - c[1].rank);
  const head1 = h('tr', null, h('th', { class: 'sk' }, 'Task'), b.tasks.map(t => h('th', null, h('input', { value: t.title, 'aria-label': 'Task title', style: 'min-width:150px', oninput: e => { t.title = e.target.value; } }))));
  const head2 = h('tr', null, h('th', { class: 'sk' }, 'Type'), b.tasks.map(t => h('th', null, h('select', { 'aria-label': 'Task type', title: t.guessed ? 'Guessed from the heading. Please check.' : '', style: t.guessed ? 'border-color:var(--warn)' : '', value: t.type, onchange: e => { t.type = e.target.value; t.guessed = false; e.target.style.borderColor = ''; upd(); } }, typeOpts.map(([k, v]) => h('option', { value: k }, v.label))))));
  const head3 = h('tr', null, h('th', { class: 'sk' }, 'Maximum grade'), b.tasks.map((t, i) => { const el = h('input', { class: 'num', type: 'number', min: '0', step: 'any', 'aria-label': 'Maximum grade for ' + t.title, value: t.max == null ? '' : t.max }); const sty = () => { el.style.borderColor = t.max > 0 ? '' : 'var(--crit)'; }; el.oninput = () => { t.max = parseFloat(el.value) || null; sty(); cols[i].forEach(p => p()); upd(); }; sty(); return h('th', null, el); }));
  const head4 = h('tr', null, h('th', { class: 'sk' }, 'Date given'), b.tasks.map(t => h('th', null, h('input', { type: 'date', 'aria-label': 'Date for ' + t.title, value: t.date, onchange: e => { t.date = e.target.value || t.date; } }))));
  const rows = b.students.map(st => h('tr', null, h('td', { class: 'sk' }, h('input', { value: st.name, 'aria-label': 'Student name', onchange: e => { st.name = e.target.value.trim() || st.name; } }), st.sid ? h('div', { class: 'tiny muted mono' }, st.sid) : null), b.tasks.map((_, i) => scoreCell(st, i))));
  return h('div', { class: 'card col' },
    h('div', { class: 'fgrid' },
      field('Section', inp('imp-sec-' + bi, 'text', { value: b.section, oninput: e => { b.section = e.target.value; upd(); } })),
      field('University / school branch', inp('imp-brn-' + bi, 'text', { value: b.branch, list: 'imp-bl-' + bi, oninput: e => { b.branch = e.target.value; upd(); } })),
      field('Subject', inp('imp-sub-' + bi, 'text', { value: b.subject, placeholder: 'e.g. Data Structures', oninput: e => { b.subject = e.target.value; } }))),
    h('datalist', { id: 'imp-bl-' + bi }, branches().map(x => h('option', { value: x }))),
    h('p', { class: 'small muted' }, `Sheet "${b.sheetName}": ${b.students.length} students, ${b.tasks.length} tasks.`),
    h('div', { class: 'scroll', style: 'max-height:70vh;overflow:auto' }, h('table', { class: 't' }, h('thead', null, head1, head2, head3, head4), h('tbody', null, rows))));
}

function importConfirm() {
  const ready = () => IMP.blocks.every(b => b.mode), btn = h('button', { class: 'btn primary', disabled: !ready(), onclick: commitImport }, 'Import now');
  const radio = (b, bi, v, title, text) => h('label', { class: 'radio-card' }, h('input', { type: 'radio', name: 'mode-' + bi, checked: b.mode === v, onchange: () => { b.mode = v; render(); } }), h('span', { class: 'col', style: 'gap:3px' }, h('b', null, title), h('span', { class: 'small muted' }, text)));
  return h('div', { class: 'col narrow', style: 'gap:20px;max-width:760px' },
    h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Send these grades to students?'), h('p', { class: 'muted' }, 'Choose for each section. Nothing leaves your gradebook until you press Import.')),
    IMP.blocks.map((b, bi) => h('div', { class: 'card col' },
      h('div', null, h('h3', null, `${b.section} · ${b.branch}`), h('p', { class: 'small muted' }, `${b.subject || 'No subject given'} · ${b.students.length} students · ${b.tasks.length} tasks`)),
      radio(b, bi, 'send', 'Send grades to students', 'Students with accounts see every score as soon as you import. Others see theirs after they join this section.'),
      radio(b, bi, 'hold', 'Do not send', 'Scores stay in your gradebook only. Release each task later from its page.'),
      b.mode === 'send' ? h('details', null, h('summary', { style: 'cursor:pointer;font-weight:600' }, `Choose who receives grades (${b.students.filter(s => s.send).length} of ${b.students.length})`),
        h('div', { class: 'col', style: 'gap:6px;padding-top:10px' }, b.students.map(st => h('label', { class: 'row', style: 'flex-wrap:nowrap;cursor:pointer' }, h('input', { type: 'checkbox', checked: st.send, onchange: e => { st.send = e.target.checked; } }), st.name)))) : null)),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { IMP.step = 'review'; render(); } }, 'Back to review'), btn, ready() ? null : h('span', { class: 'small muted' }, 'Choose an option for every section.')));
}
function commitImport() {
  let secs = 0, tasks = 0, sentN = 0, heldN = 0, newStud = 0;
  for (const b of IMP.blocks) {
    const bn = b.branch.trim().replace(/\s+/g, ' '), sn = b.section.trim().replace(/\s+/g, ' '), sub = (b.subject || '').trim();
    const exB = DB.sections.find(s => s.branch.toLowerCase() === bn.toLowerCase()), exS = DB.sections.find(s => s.name.toLowerCase() === sn.toLowerCase() && s.branch.toLowerCase() === bn.toLowerCase());
    const branch = exB ? exB.branch : bn, name = exS ? exS.name : sn;
    let sec = DB.sections.find(s => s.teacherId === ME.id && s.name === name && s.branch === branch && (!sub || s.subject.toLowerCase() === sub.toLowerCase()));
    if (!sec) { sec = { id: uid('s'), name, branch, subject: sub || 'General', teacherId: ME.id, ...schemeFields(meRec()) }; DB.sections.push(sec); secs++; }   // a new section starts with this teacher's own grading setup
    const pool = DB.students.filter(s => s.branch === sec.branch && s.section === sec.name);
    const ids = b.students.map(st => {
      let rec = (st.sid && pool.find(p => p.sid && p.sid.toLowerCase() === st.sid.toLowerCase())) || pool.find(p => nameKey(p.name) === nameKey(st.name));
      if (!rec) { rec = { id: uid('u'), name: st.name, sid: st.sid || '', branch: sec.branch, section: sec.name, email: null, pass: null, hasAccount: false, done: {} }; DB.students.push(rec); pool.push(rec); newStud++; }
      else if (!rec.sid && st.sid) rec.sid = st.sid;
      return rec.id;
    });
    const sendIds = b.mode === 'send' ? ids.filter((_, i) => b.students[i].send) : [];
    b.tasks.forEach((tk, ti) => {
      const t = { id: uid('t'), sectionId: sec.id, teacherId: ME.id, type: tk.type, title: tk.title.trim() || 'Untitled', max: tk.max, date: tk.date, deadline: new Date(tk.date + 'T23:59').getTime(), created: Date.now(), notified: true, policy: 'manual', policyAt: Date.now(), sentAt: null, sentTo: null, imported: true, ...(tk.type === 'exam' ? { period: guessPeriod(tk.title) } : {}) };
      const g = G(t.id); b.students.forEach((st, si) => { const v = st.scores[ti].v; if (v != null) g.scores[ids[si]] = v; });
      if (b.mode === 'send') { t.sentAt = Date.now(); t.sentTo = sendIds; }
      DB.tasks.push(t); tasks++;
    });
    if (b.mode === 'send') { sentN += b.tasks.length; } else heldN += b.tasks.length;
  }
  save(); IMP.result = { secs, tasks, sentN, heldN, newStud }; IMP.step = 'done'; render(); window.scrollTo(0, 0);
}
function importDone() {
  const r = IMP.result;
  return h('div', { class: 'col narrow', style: 'gap:18px;max-width:640px' }, h('h1', null, 'Import finished'),
    h('div', { class: 'banner good' }, `${r.tasks} tasks saved${r.secs ? `, ${r.secs} new section${r.secs === 1 ? '' : 's'}` : ''}${r.newStud ? `, ${r.newStud} students added to class lists` : ''}. ${r.sentN} sent to students, ${r.heldN} kept private.`),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { impReset(); go('tasks', { sec: 'all', status: 'all' }); } }, 'Open tasks'), h('button', { class: 'btn', onclick: () => { impReset(); render(); } }, 'Import another file')));
}
/* ---------- student account ---------- */
const myClasses = me => DB.sections.filter(s => s.branch === me.branch && s.name === me.section);
const liveClasses = me => myClasses(me).filter(s => !isDone(s));
const pastClasses = me => myClasses(me).filter(isDone);
const classTasks = secTasks;
const mineTasks = (sec, me) => classTasks(sec).filter(t => t.type !== 'recitation' || visibleTo(t, me.id));   // recitation is in-class, so it only shows once results are out
const myScore = (t, me) => visibleTo(t, me.id) ? scoreOf(t, me.id) : null;
const stat = (l, v, s, soon) => h('div', { class: 'stat' + (soon ? ' soon' : '') }, h('span', { class: 'label' }, l), h('b', null, v), h('span', { class: 'small muted' }, s));
function taskStatus(t, me) {
  const vis = visibleTo(t, me.id), sc = myScore(t, me), closed = isClosed(t);
  if (vis && sc != null) return { done: true, label: `Scored ${fmtN(sc)}/${t.max}`, cls: 'good' };
  if (vis) return { done: false, label: 'No grade recorded', cls: 'warn' };
  if (me.done[t.id]) return { done: true, label: closed ? 'Waiting for results' : 'Marked done', cls: 'accent' };
  return closed ? { done: false, label: 'Past deadline', cls: 'crit' } : { done: false, label: 'Not done', cls: '' };
}
function studentApp() {
  const me = meRec(); me.done ||= {};
  const tabs = [['home', 'Overview'], ['todo', 'Done and not done'], ['scores', 'Scores'], ['account', 'Account']];
  const v = NAV.tab === 'todo' ? todoView(me) : NAV.tab === 'scores' ? scoresView(me) : NAV.tab === 'account' ? accountView() : homeView(me);
  return h('div', null, topbar(me, tabs), h('main', { class: 'page' }, v));
}
function pinnedCards(me) {
  const list = liveClasses(me).flatMap(sec => classTasks(sec).filter(t => !isClosed(t) && (t.type === 'exam' || t.type === 'longquiz')).map(t => ({ t, sec }))).sort((a, b) => a.t.deadline - b.t.deadline);
  return h('section', { class: 'col' }, h('div', { class: 'row' }, h('span', { class: 'label', style: 'color:var(--mark)' }, 'Coming up first'), h('span', { class: 'small muted' }, 'Long quizzes and exams')),
    list.length ? list.map(({ t, sec }) => h('div', { class: 'pin' },
      h('div', { class: 'col', style: 'gap:6px;min-width:0' }, h('div', { class: 'row' }, h('span', { class: 'pill mark' }, TYPES[t.type].label), h('span', { class: 'small muted' }, sec.subject)), h('b', { style: 'font-size:17px' }, t.title)),
      h('div', { class: 'col', style: 'gap:3px;text-align:right' }, h('span', { class: 'when' }, new Date(t.date + 'T00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })), h('span', { class: 'small' }, `Closes ${fmtDT(t.deadline)} · ${rel(t.deadline)} · ${t.max} pts`))))
      : h('div', { class: 'card flat small muted' }, 'No long quiz or exam is scheduled yet. They show up here as soon as your teacher sets a date.'));
}

/* The overall grade and the exam grade are shown only after the teacher sends the final grades (sec.final). Until then: "Not released yet". */
function gradeTiles(sec, me) {
  const f = releasedFor(sec, me.id), pct = x => x == null ? '—' : fmtN(x) + '%';
  const why = sec.final ? 'Final grades were sent before you joined this section.' : 'Your teacher sends the final grades when the calculation is done.';
  return [stat('Overall grade', f ? pct(f.grade) : 'Not released yet', f ? `Sent ${fmtDT(sec.final.at)}` : why, !f),
    stat('Exam grade', f ? pct(f.exam) : 'Not released yet', f ? (f.exam == null ? 'No exam result' : 'Average of your exams') : 'Shown with the final grades.', !f)];
}
function homeView(me) {
  const live = liveClasses(me), past = pastClasses(me);
  return h('div', { class: 'col', style: 'gap:22px' },
    h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Hello, ' + me.name.split(' ')[0]), h('p', { class: 'muted' }, `${me.section} · ${me.branch} · Student ID ${me.sid || 'not set'}`)),
    live.length ? pinnedCards(me) : null,
    live.length ? live.map(sec => {
      const mine = mineTasks(sec, me), done = mine.filter(t => taskStatus(t, me).done).length, tc = teacherById(sec.teacherId);
      return h('div', { class: 'card col' }, h('div', null, h('h2', null, sec.subject), h('p', { class: 'small muted' }, `${tc ? tc.name + ' · ' : ''}${semName(sec)}`)),
        h('div', { class: 'stats' }, ...gradeTiles(sec, me), stat('Tasks done', `${done} / ${mine.length}`, 'finished or scored')),
        h('div', null, h('button', { class: 'btn sm', 'aria-label': `See every score in ${sec.subject}`, onclick: () => go('scores', { scoreSec: sec.id }) }, 'See every score')));
    }) : h('div', { class: 'card empty' }, past.length ? 'No subject is running right now. Your finished semesters are below.' : 'Your teacher has not set up this section yet.'),
    past.length ? pastSection(past, me) : null);
}
const pastSection = (list, me) => h('section', { class: 'col' }, h('div', { class: 'branch-head' }, h('span', { class: 'label' }, 'Finished semesters'), h('h3', null, String(list.length)), h('hr')), list.map(s => pastFold(s, me)));
/* a finished semester: a collapsible with the semester and its dates, and the report card inside */
function pastFold(sec, me) {
  const f = releasedFor(sec, me.id), tc = teacherById(sec.teacherId);
  const head = [h('b', { style: 'font:650 16px var(--f-display)' }, sec.subject), h('span', { class: 'small' }, `${semName(sec)}${semDates(sec) ? ' · ' + semDates(sec) : ''}`), tc ? h('span', { class: 'small muted' }, tc.name) : null, f && f.grade != null ? h('span', { class: 'pill good' }, 'Final grade ' + fmtN(f.grade) + '%') : null];
  return foldEl('sfin|' + sec.id, head, () => h('div', { class: 'col', style: 'gap:14px;padding:14px 16px' }, h('div', { class: 'stats' }, gradeTiles(sec, me)), scoreTable(sec, me), weightsTable(sec, me)));
}
function todoView(me) {
  const all = liveClasses(me).flatMap(sec => mineTasks(sec, me).map(t => ({ t, sec }))).map(x => ({ ...x, st: taskStatus(x.t, me) }));
  const notDone = all.filter(x => !x.st.done).sort((a, b) => (isClosed(a.t) - isClosed(b.t)) || a.t.deadline - b.t.deadline);
  const done = all.filter(x => x.st.done).sort((a, b) => b.t.deadline - a.t.deadline);
  const row = ({ t, sec, st }) => h('div', { class: 'trow ' + imp(t), style: 'cursor:default' }, h('span', { class: 'marg', 'aria-hidden': 'true' }),
    h('span', { class: 'col', style: 'gap:5px;min-width:0' }, h('span', { class: 'ttl' }, t.title),
      h('span', { class: 'meta' }, h('span', { class: 'pill ' + (imp(t) === 'high' ? 'mark' : '') }, TYPES[t.type].label), h('span', null, sec.subject), h('span', null, `Date ${fmtDate(t.date)}`), h('span', null, `Deadline ${fmtDT(t.deadline)} (${rel(t.deadline)})`))),
    h('span', { class: 'end row', style: 'flex-wrap:nowrap' }, h('span', { class: 'pill ' + st.cls }, st.label),
      visibleTo(t, me.id) ? null : h('button', { class: 'btn sm', 'aria-pressed': me.done[t.id] ? 'true' : 'false', onclick: () => { me.done[t.id] = !me.done[t.id]; save(); render(); } }, me.done[t.id] ? 'Undo' : 'Mark done')));
  const sheet = (title, list, empty) => h('div', { class: 'sheet' }, h('div', { class: 'day' }, h('span', null, `${title} · ${list.length}`)), list.length ? list.map(row) : h('div', { class: 'empty' }, empty));
  return h('div', { class: 'col', style: 'gap:20px' }, h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Done and not done'), h('p', { class: 'muted' }, 'Tap "Mark done" when you have finished something. Scored work moves to Done by itself.')),
    pinnedCards(me), sheet('Not done', notDone, 'Everything is done. Nice.'), sheet('Done', done, 'Nothing finished yet.'));
}

/* ---------- scores ---------- */
/* The Scores tab in the top bar shows every subject. A subject's own "See every score" button opens only that subject (NAV.scoreSec). */
function scoresView(me) {
  const cls = myClasses(me), one = NAV.scoreSec ? cls.find(s => s.id === NAV.scoreSec) : null;
  if (NAV.scoreSec && !one) NAV.scoreSec = null;
  const live = cls.filter(s => !isDone(s)), past = cls.filter(isDone);
  return h('div', { class: 'col', style: 'gap:20px' },
    h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, one ? 'Scores · ' + one.subject : 'Scores'),
      h('p', { class: 'muted' }, one ? `Only ${one.subject} is shown here. The Scores tab in the top bar shows every subject.` : 'Quizzes, activities, assignments, performance tasks and exams. A score appears once your teacher sends the results.')),
    one ? scoreCard(one, me) : cls.length ? [live.map(s => scoreCard(s, me)), past.length ? pastSection(past, me) : null] : h('div', { class: 'card empty' }, 'No subjects yet.'));
}
function scoreTable(sec, me) {   // every score the teacher has sent, grouped by category. Averages appear only after the final grades are sent.
  const shown = classTasks(sec).filter(t => visibleTo(t, me.id)), f = releasedFor(sec, me.id), hasRec = shown.some(t => t.type === 'recitation'), cols = hasRec ? 5 : 4;
  const recit = t => { const r = t.type === 'recitation' && (DB.grades[t.id] || {}).recit; const x = r && r[me.id]; return x && (x.p || x.m) ? `+${x.p} −${x.m}` : ''; };
  const rows = [];
  for (const g of byCategory(shown)) {
    const r = f && f.rows.find(x => x.cat === g.cat);
    rows.push(h('tr', { class: 'cat' }, h('th', { colspan: String(cols) }, `${g.label}${r && r.pct != null ? ' · average ' + fmtN(r.pct) + '%' : ''}`)));
    g.list.forEach(t => { const s = myScore(t, me); rows.push(h('tr', null, h('td', { class: 'tk' }, t.title), h('td', { class: 'dt' }, fmtDate(t.date)), h('td', { class: 'n sc' }, s == null ? 'No grade' : `${fmtN(s)} / ${t.max}`), h('td', { class: 'n pc' }, s == null ? '' : fmtN(s / t.max * 100) + '%'), hasRec ? h('td', { class: 'n rc', 'data-l': 'Recitation' }, recit(t)) : null)); });
  }
  return rows.length ? h('div', { class: 'scroll' }, tableRoles(h('table', { class: 't stack' }, h('thead', null, h('tr', null, h('th', null, 'Task'), h('th', null, 'Date'), h('th', { class: 'n' }, 'Score'), h('th', { class: 'n' }, 'Percent'), hasRec ? h('th', { class: 'n' }, 'Recitation') : null)), h('tbody', null, rows))))
    : h('div', { class: 'empty' }, 'No results have been sent yet.');
}
function weightsTable(sec, me) {
  const f = releasedFor(sec, me.id), w = sec.weights;
  if (!w) return h('p', { class: 'hint' }, 'Your teacher has not set how grades are calculated yet.');
  const list = (f ? f.rows : Object.keys(CATS).map(c => ({ cat: c, label: CATS[c], weight: w[c] || 0, pct: null }))).filter(r => r.weight > 0);
  return h('div', { class: 'col', style: 'gap:8px' }, h('span', { class: 'label' }, 'How the overall grade is built'),
    h('div', { class: 'scroll' }, h('table', { class: 't tight' }, h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', { class: 'n' }, 'Weight'), f ? h('th', { class: 'n' }, 'Your average') : null)),
      h('tbody', null, list.map(r => h('tr', null, h('td', null, r.label), h('td', { class: 'n' }, r.weight + '%'), f ? h('td', { class: 'n' }, r.pct == null ? '—' : fmtN(r.pct) + '%') : null))))),
    f ? h('p', { class: 'hint' }, `Categories with no results are left out, and the remaining weights are scaled to 100%.${f.days ? ` Attendance: absent ${f.absent} of ${f.days} class days.` : ''}`)
      : h('p', { class: 'hint' }, 'Your averages and your overall grade appear here once your teacher sends the final grades.'));
}
function scoreCard(sec, me) {
  return h('div', { class: 'card col' },
    h('div', null, h('h2', null, sec.subject), h('p', { class: 'small muted' }, (teacherById(sec.teacherId) || {}).name)),
    h('div', { class: 'stats' }, gradeTiles(sec, me)), scoreTable(sec, me), weightsTable(sec, me));
}
/* ---------- IT department: teacher accounts, support requests, approved computers ---------- */
async function itDo(action, data, okMsg) {   // one IT action on the server, then reload the lists
  try { const r = await api('it.php?action=' + action, data || {}); await pull(); render(); if (okMsg) toast(okMsg); return r; }
  catch (e) { toast(e.message); if (e.data && e.data.mustChange) { try { await pull(); render(); } catch (x) { } } return null; }
}
function itApp() {
  const me = meRec();
  if (me.mustChange) return h('div', null, topbar(me, []), h('main', { class: 'page' }, itForcedChange(me)));
  const open = DB.tickets.filter(k => k.status !== 'closed').length;
  const tabs = [['teachers', 'Teacher accounts'], ['tickets', 'Requests' + (open ? ` (${open})` : '')], ['new', 'Add teacher'], ['devices', 'Computers'], ['mail', 'Mail log'], ['log', 'Activity log'], ['account', 'Account']];
  const v = { tickets: ticketsView, new: newTeacherView, devices: devicesView, mail: mailView, log: logView, account: itAccountView }[NAV.tab] || teachersView;
  return h('div', null, topbar(me, tabs), h('main', { class: 'page' }, v()));
}
const stPill = t => ({ active: ['good', 'Active'], disabled: ['crit', 'Disabled'], recovery: ['warn', 'Recovery in progress'] }[t.status] || ['', t.status]);

/* The install comes with a shared first password. IT must replace it before anything else works. */
function itForcedChange(me) {
  const err = errBox();
  return h('div', { class: 'col narrow', style: 'gap:18px;max-width:560px' }, h('h1', null, 'Choose your own IT password'),
    h('div', { class: 'banner' }, 'This account still has the password that came with the install. Choose a new one now. Nothing else is available until you do.'),
    h('div', { class: 'card col' }, itPasswordForm(err, async () => { await pull(); NAV.tab = 'teachers'; render(); toast('Password changed. Welcome.'); })));
}
function itPasswordForm(err, done) {
  return formWrap([
    field('Current password', inp('ip-cur', 'password', { autocomplete: 'current-password' })),
    h('div', { class: 'fgrid' }, field('New password', inp('ip-pw', 'password', { autocomplete: 'new-password' }), '8+ characters with letters and numbers'), field('Confirm new password', inp('ip-pw2', 'password', { autocomplete: 'new-password' })))],
    async () => {
      const cur = $('#ip-cur').value, pw = $('#ip-pw').value;
      if (!cur) return 'Enter your current password.';
      const pp = pwProblem(pw); if (pp) return pp;
      if (pw !== $('#ip-pw2').value) return 'The two passwords do not match.';
      try { await api('account.php', { current: cur, password: pw }); } catch (e) { return e.message; }
      await done(); return '';
    }, err, 'Change password');
}

async function itDisable(t) {
  if (!await ask({ title: `Disable ${t.name}?`, body: 'The teacher is signed out and cannot sign in until you recover or re-enable the account. Do this only after you have confirmed who is asking.', ok: 'Disable account', danger: true, check: 'I have confirmed the identity of the person asking.' })) return;
  await itDo('disable', { teacherId: t.id }, `${t.name} is disabled.`);
}
async function itRecover(t) {
  const r = await itDo('recover', { teacherId: t.id });
  if (!r) return;
  const sent = DB.meta.mailMode === 'smtp' ? `A copy was emailed to ${t.email}.` : 'Email is in test mode on this server, so nothing was emailed: give the key to them yourself.';
  openModal('Recovery key issued', h('div', { class: 'col' }, h('p', null, `Give this one-time key to ${t.name} only. ${sent}`),
    h('div', { class: 'card flat', style: 'text-align:center' }, h('b', { class: 'mono', style: 'font-size:28px;letter-spacing:.08em' }, r.key)), h('p', { class: 'small muted' }, 'Valid for 24 hours. It cannot be shown again; issue a new key if it is lost.')), [h('button', { class: 'btn primary', onclick: closeModal }, 'Done')]);
}
function teacherActions(t) {
  const b = (l, fn, c = '') => h('button', { class: 'btn sm ' + c, onclick: fn }, l);
  if (t.status === 'active') return [b('Disable account', () => itDisable(t), 'danger')];
  if (t.status === 'disabled') return [b('Start recovery', () => itRecover(t), 'primary'), b('Re-enable', () => itDo('enable', { teacherId: t.id }, 'Account re-enabled.'))];
  return [b('Issue a new key', () => itRecover(t), 'primary'), b('Cancel recovery', () => itDo('cancel_recovery', { teacherId: t.id }))];
}
/* See password: asks for the IT password first, shows the teacher's password for 30 seconds, and logs the view. */
function seePwModal(t) {
  const body = h('div', { class: 'col' });
  const info = text => { body.append(h('p', null, text)); openModal('See password', body, [h('button', { class: 'btn primary', onclick: closeModal }, 'Close')]); };
  if (!DB.meta.vault) return info('Passwords cannot be shown here: this server does not have the libsodium PHP extension turned on.');
  if (!t.vault) return info(`No password is on file for ${t.name} yet. It is saved the next time they sign in. If they cannot sign in, issue a recovery key instead.`);
  let modal = null;
  const err = errBox(), pwIn = inp('sp-pw', 'password', { autocomplete: 'current-password' });
  const show = plain => {
    const foot = modal.querySelector(':scope > .row'); if (foot) foot.remove();
    const timer = setTimeout(() => { if (modal.isConnected) closeModal(); }, 30000);
    body.replaceChildren(
      h('p', { class: 'muted small' }, `Password for ${t.name} (${t.id}). This window closes by itself in 30 seconds.`),
      h('div', { class: 'card flat', style: 'text-align:center' }, h('b', { class: 'mono', id: 'revealed-pw', style: 'font-size:22px;word-break:break-all' }, plain)),
      h('div', { class: 'row', style: 'justify-content:flex-end' },
        h('button', { class: 'btn', onclick: async () => { try { await navigator.clipboard.writeText(plain); toast('Copied.'); } catch (e) { toast('Select the password and copy it.'); } } }, 'Copy'),
        h('button', { class: 'btn primary', onclick: () => { clearTimeout(timer); closeModal(); } }, 'Close')));
  };
  body.append(formWrap([
    h('p', { class: 'muted small' }, `Enter your IT password to see ${t.name}'s password. Every view is written to the activity log.`),
    field('Your IT password', pwIn)],
    async () => {
      const typed = $('#sp-pw').value; if (!typed) return 'Enter your IT password.';
      let r; try { r = await api('it.php?action=see_password', { teacherId: t.id, password: typed }); } catch (e) { return e.message; }
      show(r.password); pull().catch(() => { }); return '';
    }, err, 'Show password'));
  modal = openModal(`See password · ${t.name}`, body, [h('button', { class: 'btn', onclick: closeModal }, 'Cancel')]);
}
function teachersView() {
  return h('div', { class: 'col', style: 'gap:18px' }, h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Teacher accounts'), h('p', { class: 'muted' }, 'Disable an account the moment a teacher reports a problem, then recover it with a one-time key. See password asks for your IT password first.')),
    h('div', { class: 'scroll' }, h('table', { class: 't' }, h('thead', null, h('tr', null, ['ID number', 'Name', 'Username', 'Email', 'Password', 'Status', 'Sections', ''].map(x => h('th', null, x)))),
      h('tbody', null, DB.teachers.map(t => { const [c, l] = stPill(t); return h('tr', null, h('td', { class: 'mono' }, t.id), h('td', null, t.name), h('td', { class: 'mono' }, t.username), h('td', null, t.email),
        h('td', null, t.status === 'recovery' ? h('span', { class: 'small muted' }, 'Reset in progress') : h('button', { class: 'btn sm', 'aria-label': 'See password of ' + t.name, onclick: () => seePwModal(t) }, 'See password')),
        h('td', null, h('span', { class: 'pill ' + c }, l)), h('td', { class: 'n' }, t.sections), h('td', null, h('div', { class: 'row', style: 'flex-wrap:nowrap' }, teacherActions(t)))); })))));
}
function ticketsView() {
  const reasons = { forgot: 'Forgot login details', compromised: 'Account may be compromised', other: 'Other problem' };
  return h('div', { class: 'col', style: 'gap:18px' }, h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Support requests'), h('p', { class: 'muted' }, 'Requests sent from the teacher sign-in page. Confirm identity first (call back, ID check), then disable and recover.')),
    DB.tickets.length ? DB.tickets.map(k => {
      const t = DB.teachers.find(x => x.id.toLowerCase() === k.teacherId.toLowerCase());
      const act = [];
      if (k.status === 'open') act.push(t ? h('button', { class: 'btn sm danger', onclick: () => itDisable(t) }, 'Confirm identity and disable') : null, h('button', { class: 'btn sm ghost', onclick: () => itDo('ticket_close', { id: k.id }) }, 'Dismiss'));
      if (k.status === 'confirmed' && t) act.push(t.status === 'disabled' ? h('button', { class: 'btn sm primary', onclick: () => itRecover(t) }, 'Start recovery') : h('span', { class: 'small muted' }, 'Status: ' + stPill(t)[1]));
      return h('div', { class: 'card col' },
        h('div', { class: 'row between' }, h('div', null, h('b', null, k.name), h('span', { class: 'muted small mono' }, ' · ' + k.teacherId)), h('div', { class: 'row' }, h('span', { class: 'pill ' + (k.reason === 'compromised' ? 'crit' : k.reason === 'other' ? 'accent' : 'warn') }, reasons[k.reason]), h('span', { class: 'pill ' + (k.status === 'closed' ? 'good' : k.status === 'confirmed' ? 'accent' : '') }, k.status === 'open' ? 'Waiting for IT' : k.status === 'confirmed' ? 'Identity confirmed' : 'Closed'))),
        k.reason === 'other' ? h('div', { class: 'card flat col', style: 'gap:4px' }, h('span', { class: 'label' }, 'Their explanation'), h('p', { class: 'small', style: 'white-space:pre-wrap' }, k.note)) : h('p', { class: 'small' }, k.note || 'No details given.'), h('p', { class: 'small muted' }, `Reach them at ${k.contact} · sent ${fmtDT(k.at)}${t ? '' : ' · No teacher account has this ID number'}`),
        act.length ? h('div', { class: 'row' }, act) : null);
    }) : h('div', { class: 'card empty' }, 'No requests.'));
}
function newTeacherView() {
  const err = errBox();
  const form = formWrap([
    h('div', { class: 'fgrid' }, field('ID number', inp('nt-id', 'text', { placeholder: 'T-1003' })), field('Full name', inp('nt-name', 'text'))),
    h('div', { class: 'fgrid' }, field('School email (deadline notices go here)', inp('nt-mail', 'email')), field('Username', inp('nt-user', 'text'))),
    field('Temporary password', inp('nt-pw', 'password', { autocomplete: 'new-password' }), '8+ characters with letters and numbers. The teacher can change it under Account.')],
    async () => {
      const v = i => $('#' + i).value.trim(), id = v('nt-id'), u = v('nt-user');
      if (!id || !v('nt-name') || !v('nt-mail') || u.length < 3) return 'Fill in every field. The username needs 3 or more characters.';
      if (!/^\S+@\S+\.\S+$/.test(v('nt-mail'))) return 'Enter a valid email address.';
      const pp = pwProblem($('#nt-pw').value); if (pp) return pp;
      try { await api('it.php?action=create_teacher', { id, name: v('nt-name'), email: v('nt-mail'), username: u, password: $('#nt-pw').value }); } catch (e) { return e.message; }
      await pull(); go('teachers'); toast('Teacher account created.'); return '';
    }, err, 'Create account');
  return h('div', { class: 'col narrow', style: 'gap:18px;max-width:640px' }, h('h1', null, 'Add a teacher'), h('div', { class: 'card col' }, form));
}

/* The computers allowed to open this page. Everything else is turned away before a sign-in form is even shown. */
function devicesView() {
  const meta = DB.meta, err = errBox();
  const form = formWrap([
    h('div', { class: 'fgrid' }, field('Name of the computer', inp('dv-label', 'text', { placeholder: 'IT desk 2', maxlength: '80' })), field('IP address or range', inp('dv-ip', 'text', { placeholder: '192.168.1.20 or 192.168.1.0/28', value: meta.yourIp }))),
    field('MAC address (optional, stricter)', inp('dv-mac', 'text', { placeholder: 'AA:BB:CC:DD:EE:FF' }), meta.macCheck ? 'When filled in, the computer must also have this network card. It works for computers on the same network as the server.' : 'This server cannot read MAC addresses (PHP exec is turned off), so a computer saved with a MAC address would be refused.')],
    async () => {
      const v = i => $('#' + i).value.trim();
      if (!v('dv-label') || !v('dv-ip')) return 'Give the computer a name and its IP address.';
      try { await api('it.php?action=device_add', { label: v('dv-label'), ip: v('dv-ip'), mac: v('dv-mac') }); } catch (e) { return e.message; }
      await pull(); render(); toast('Computer approved.'); return '';
    }, err, 'Approve computer');
  return h('div', { class: 'col', style: 'gap:18px' }, h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Approved computers'),
    h('p', { class: 'muted' }, 'Only the computers listed here can open the IT page and sign in. Any other computer is turned away and the attempt is written to the activity log.')),
    h('div', { class: 'card flat col', style: 'gap:4px' }, h('span', { class: 'small' }, 'This computer, as the server sees it: ', h('b', { class: 'mono' }, meta.yourIp)),
      h('span', { class: 'small muted' }, meta.macCheck ? 'MAC address check: available.' : 'MAC address check: not available on this server.')),
    h('div', { class: 'scroll' }, h('table', { class: 't' }, h('thead', null, h('tr', null, ['Computer', 'Address', 'MAC address', 'Status', 'Last used', ''].map(x => h('th', null, x)))),
      h('tbody', null, DB.devices.map(d => h('tr', null, h('td', null, d.label), h('td', { class: 'mono' }, d.ip), h('td', { class: 'mono' }, d.mac || 'Not checked'),
        h('td', null, h('span', { class: 'pill ' + (d.enabled ? 'good' : '') }, d.enabled ? 'Allowed' : 'Turned off')), h('td', { class: 'small muted' }, d.lastSeen ? fmtDT(d.lastSeen) : 'Never'),
        h('td', null, h('div', { class: 'row', style: 'flex-wrap:nowrap' },
          h('button', { class: 'btn sm', onclick: () => itDo('device_set', { id: d.id, enabled: !d.enabled }, d.enabled ? 'Turned off.' : 'Allowed.') }, d.enabled ? 'Turn off' : 'Allow'),
          h('button', { class: 'btn sm danger', onclick: async () => { if (await ask({ title: `Remove ${d.label}?`, body: 'This computer will no longer be able to open the IT page.', ok: 'Remove', danger: true })) itDo('device_remove', { id: d.id }, 'Computer removed.'); } }, 'Remove')))))))),
    h('div', { class: 'card col' }, h('h3', null, 'Approve a computer'), form));
}
function mailView() {
  return h('div', { class: 'col', style: 'gap:18px' }, h('div', { class: 'col', style: 'gap:6px' }, h('h1', null, 'Mail log'),
    h('p', { class: 'muted' }, DB.meta.mailMode === 'smtp' ? 'Emails the system sent, newest first. "Failed" rows show why the mail server refused them.' : 'Email is in test mode: messages are only recorded here and nothing is sent. Set mail "mode" to "smtp" in config.php to send them.')),
    DB.mails.length ? h('div', { class: 'scroll' }, h('table', { class: 't' }, h('thead', null, h('tr', null, ['When', 'To', 'Subject', 'Type', 'Status'].map(x => h('th', null, x)))),
      h('tbody', null, DB.mails.map(m => h('tr', null, h('td', { class: 'small muted' }, fmtDT(m.at)), h('td', null, m.to), h('td', null, m.subject), h('td', { class: 'small' }, m.kind),
        h('td', null, h('span', { class: 'pill ' + (m.status === 'sent' ? 'good' : m.status === 'failed' ? 'crit' : m.status === 'queued' ? 'warn' : '') }, m.status), m.error ? h('div', { class: 'tiny muted' }, m.error) : null)))))) : h('div', { class: 'card empty' }, 'No emails yet.'));
}
function logView() {
  return h('div', { class: 'col narrow', style: 'gap:18px;max-width:760px' }, h('h1', null, 'Activity log'),
    DB.log.length ? h('div', { class: 'sheet' }, DB.log.map(l => h('div', { class: 'rrow', style: 'grid-template-columns:minmax(0,1fr) auto' }, h('span', null, l.text, l.ip ? h('span', { class: 'tiny muted mono' }, '  ' + l.ip) : null), h('span', { class: 'tiny muted mono' }, fmtDT(l.at))))) : h('div', { class: 'card empty' }, 'Nothing yet. Disable, recover and account changes are recorded here.'));
}
function itAccountView() {
  const me = meRec(), err = errBox(), tab = NAV.acTab === 'look' ? 'look' : 'login';
  return h('div', { class: 'col narrow', style: 'gap:20px;max-width:620px' }, h('h1', null, 'Account'),
    h('div', { class: 'card flat' }, h('dl', { class: 'kv', style: 'margin:0' }, [['Name', me.name], ['IT ID', me.id], ['Username', me.username]].flatMap(([k, v]) => [h('dt', null, k), h('dd', { class: k.includes('ID') || k === 'Username' ? 'mono' : '' }, v)]))),
    h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Account sections' }, [['login', 'Password'], ['look', 'Customization']].map(([k, l]) =>
      h('button', { role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', onclick: () => { NAV.acTab = k; render(); } }, l))),
    tab === 'look' ? lookPanel(me) : h('div', { class: 'card col', role: 'tabpanel', 'aria-label': 'Password' }, h('h3', null, 'Change your IT password'),
      h('p', { class: 'hint' }, 'Teacher passwords that IT can look up stay readable after the change.'), itPasswordForm(err, async () => { toast('Password changed.'); })));
}
/* ---------- boot ---------- */
noticeHook = (t, sec) => { if (ME && ME.role === 'teacher' && t.teacherId === ME.id) toast(`Deadline reached: ${t.title} (${sec.name}). We emailed you.`); };

/* Every 30 seconds, ask the server for anything new (a student marked work done, a deadline passed, results released).
   It never redraws while the person is typing, a window is open, or changes are still on their way to the server. */
async function refresh() {
  if (!ME || !DB || SYNC.busy || SYNC.dirty) return;
  const a = document.activeElement, typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !/^(checkbox|radio|button)$/.test(a.type || '');
  if (typing || $('#modal-root').children.length) return;
  try {
    const before = J(DB), s = await api('state.php');
    if (SYNC.busy || SYNC.dirty) return;
    if (!s.signedIn) { ME = null; DB = null; SNAP = null; toast('You were signed out.'); render(); return; }
    adopt(s);
    const crossed = DB.tasks.some(t => t.deadline > LAST_RENDER && t.deadline <= Date.now());   // a deadline passed since the last drawing
    if (J(DB) !== before || crossed) render();
  } catch (e) { /* the connection dropped: try again next time */ }
}
(async function boot() {
  try {
    if (await pull()) { NAV.tab = ROLE === 'it' ? 'teachers' : ROLE === 'student' ? 'home' : 'overview'; }
    render();
    setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (SYNC.dirty || SYNC.timer) push(true); } else refresh(); });
    window.addEventListener('pagehide', () => { if (SYNC.dirty) push(true); });
  } catch (e) {
    console.error(e);
    $('#root').replaceChildren(h('div', { class: 'card', style: 'margin:40px auto;max-width:520px' }, h('h2', null, 'GrandeLens could not start'), h('p', { class: 'muted' }, e && e.message ? e.message : 'Reload the page. If this keeps happening, tell the IT department.')));
  }
})();
