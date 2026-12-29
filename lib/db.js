// Load optional .env file (Node >= 20.12)
try { process.loadEnvFile(); } catch (_) { /* optional .env */ }

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

// Database location (override with DB_PATH). Directory is created on first run.
const dbPath = path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'unified.db'));
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);

// Enable WAL mode for reliability & concurrency
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
`);

// Configurable daily work/shift slots (default: 6 slots, range 1..12)
const SLOT_COUNT = Math.min(12, Math.max(1, parseInt(process.env.WORK_SLOTS || '6', 10) || 6));

const ORDINAL_AR = [
  'الأولى', 'الثانية', 'الثالثة', 'الرابعة',
  'الخامسة', 'السادسة', 'السابعة', 'الثامنة',
  'التاسعة', 'العاشرة', 'الحادية عشرة', 'الثانية عشرة'
];

const SLOT_NAMES = Array.from({ length: SLOT_COUNT }, (_, i) => `الفترة ${ORDINAL_AR[i] || (i + 1)}`);
const SLOT_SHORT_NAMES = Array.from({ length: SLOT_COUNT }, (_, i) => `${ORDINAL_AR[i] || (i + 1)}`);

const DEFAULT_ORG_NAME = String(process.env.ORG_NAME || 'Your Organization').trim() || 'Your Organization';
const DEFAULT_ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '1234');

// Initialize database schema
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    staff_name TEXT NOT NULL,
    slots TEXT DEFAULT '[]',
    total_slots INTEGER DEFAULT 0,
    status TEXT DEFAULT 'present',
    notes TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE(date, staff_name)
  );

  CREATE INDEX IF NOT EXISTS idx_att_date ON attendance(date);
  CREATE INDEX IF NOT EXISTS idx_att_staff ON attendance(staff_name);

  CREATE TABLE IF NOT EXISTS achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    staff_name TEXT NOT NULL,
    summary TEXT DEFAULT '',
    challenges TEXT DEFAULT '',
    tasks TEXT DEFAULT '[]',
    rating_or_progress INTEGER DEFAULT 100,
    hours REAL DEFAULT 0,
    summary_items TEXT DEFAULT '[]',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE(date, staff_name)
  );

  CREATE INDEX IF NOT EXISTS idx_ach_date ON achievements(date);
  CREATE INDEX IF NOT EXISTS idx_ach_staff ON achievements(staff_name);

  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    form_id TEXT NOT NULL,
    name TEXT NOT NULL,
    summary TEXT DEFAULT '',
    data TEXT NOT NULL,
    token TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sub_form ON submissions(form_id);
`);

// Slot helpers
function normalizeSlots(input, count = SLOT_COUNT) {
  const arr = Array(count).fill(false);
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch (_) { input = []; }
  }
  if (Array.isArray(input)) {
    for (let i = 0; i < count; i++) {
      arr[i] = Boolean(input[i]);
    }
  }
  return arr;
}

function calcTotalSlots(slotsArr) {
  return normalizeSlots(slotsArr).reduce((acc, v) => acc + (v ? 1 : 0), 0);
}

function formatSlotsCount(count) {
  const n = Number(count) || 0;
  if (n <= 0) return '0 فترة';
  if (n === 1) return 'فترة واحدة (1)';
  if (n === 2) return 'فترتان (2)';
  if (n >= 3 && n <= 10) return `${n} فترات`;
  return `${n} فترة`;
}

function formatSlotsNumbers(slotsArr) {
  const norm = normalizeSlots(slotsArr);
  const active = [];
  norm.forEach((v, i) => { if (v) active.push(i + 1); });
  return active.length ? active.join('، ') : '—';
}

// Salted scrypt password hashing (transparently upgrades legacy plain-text entries)
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(pw, stored) {
  if (!stored) return false;
  if (!stored.startsWith('scrypt$')) return String(pw) === stored;
  const [, salt, hash] = stored.split('$');
  const candidate = crypto.scryptSync(String(pw), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function initSettings() {
  const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
  const insert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');

  if (!getSetting.get('admin_password')) {
    insert.run('admin_password', hashPassword(DEFAULT_ADMIN_PASSWORD));
  }
  if (!getSetting.get('org_name')) {
    insert.run('org_name', DEFAULT_ORG_NAME);
  }
  if (!getSetting.get('staff_names')) {
    insert.run('staff_names', JSON.stringify([]));
  }
  if (!getSetting.get('off_days')) {
    // JS getDay(): 0 = Sun ... 5 = Fri, 6 = Sat
    insert.run('off_days', JSON.stringify([5, 6]));
  }
}
initSettings();

const nowIso = () => new Date().toISOString();

function parseAchievementRow(r) {
  if (!r) return null;
  let tasks = [];
  let summary_items = [];
  try { tasks = JSON.parse(r.tasks || '[]'); } catch (_) { tasks = []; }
  try { summary_items = JSON.parse(r.summary_items || '[]'); } catch (_) { summary_items = []; }
  return { ...r, tasks, summary_items };
}

const dbOps = {
  // --- Settings ---
  getSetting(key, fallback = null) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : fallback;
  },

  setSetting(key, value) {
    db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(key, typeof value === 'string' ? value : JSON.stringify(value));
  },

  getOrgName() {
    return this.getSetting('org_name', DEFAULT_ORG_NAME) || DEFAULT_ORG_NAME;
  },

  setOrgName(name) {
    const cleaned = String(name || '').trim() || DEFAULT_ORG_NAME;
    this.setSetting('org_name', cleaned);
    return cleaned;
  },

  getStaffNames() {
    const raw = this.getSetting('staff_names');
    try { return raw ? JSON.parse(raw) : []; } catch (_) { return []; }
  },

  setStaffNames(names) {
    const cleaned = [...new Set((names || []).map(n => String(n).trim()).filter(Boolean))];
    this.setSetting('staff_names', cleaned);
    return cleaned;
  },

  getOffDays() {
    const raw = this.getSetting('off_days');
    try { return raw ? JSON.parse(raw) : [5, 6]; } catch (_) { return [5, 6]; }
  },

  setOffDays(offDays) {
    const cleaned = [...new Set((offDays || []).map(Number).filter(n => !isNaN(n) && n >= 0 && n <= 6))];
    this.setSetting('off_days', cleaned);
    return cleaned;
  },

  checkAdminPassword(pw) {
    const stored = this.getSetting('admin_password');
    const ok = verifyPassword(pw ?? '', stored);
    if (ok && !stored.startsWith('scrypt$')) this.setAdminPassword(pw);
    return ok;
  },

  setAdminPassword(newPw) {
    this.setSetting('admin_password', hashPassword(String(newPw).trim()));
  },

  isDefaultPassword() {
    return verifyPassword('1234', this.getSetting('admin_password'));
  },

  // --- Slot Attendance ---
  parseAttendanceRow(r) {
    if (!r) return null;
    const slots = normalizeSlots(r.slots);
    const total_slots = calcTotalSlots(slots);
    return {
      ...r,
      slots,
      total_slots,
      formatted_slots: formatSlotsCount(total_slots),
      slots_numbers: formatSlotsNumbers(slots)
    };
  },

  getAttendanceForStaffOnDate(date, staffName) {
    const row = db.prepare('SELECT * FROM attendance WHERE date = ? AND staff_name = ?').get(date, staffName);
    return this.parseAttendanceRow(row);
  },

  getAttendanceForDate(date) {
    const rows = db.prepare('SELECT * FROM attendance WHERE date = ?').all(date);
    const map = {};
    rows.forEach(r => { map[r.staff_name] = this.parseAttendanceRow(r); });
    return map;
  },

  getAttendanceForMonth(yearMonth) {
    const rows = db.prepare(`
      SELECT * FROM attendance
      WHERE date LIKE ?
      ORDER BY date ASC, staff_name ASC
    `).all(`${yearMonth}%`);

    const byDate = {};
    rows.forEach(r => {
      if (!byDate[r.date]) byDate[r.date] = {};
      byDate[r.date][r.staff_name] = this.parseAttendanceRow(r);
    });
    return byDate;
  },

  saveAttendance(date, staffName, slotsInput, notes = '', status = 'present') {
    const isOff = status === 'absent' || status === 'leave';
    const slots = isOff ? Array(SLOT_COUNT).fill(false) : normalizeSlots(slotsInput);
    const totalSlots = isOff ? 0 : calcTotalSlots(slots);

    db.prepare(`
      INSERT INTO attendance (date, staff_name, slots, total_slots, notes, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      ON CONFLICT(date, staff_name) DO UPDATE SET
        slots = excluded.slots,
        total_slots = excluded.total_slots,
        notes = excluded.notes,
        status = excluded.status,
        updated_at = datetime('now', 'localtime')
    `).run(
      date,
      staffName,
      JSON.stringify(slots),
      totalSlots,
      String(notes || '').trim(),
      status || 'present'
    );

    return this.getAttendanceForStaffOnDate(date, staffName);
  },

  saveDailyAttendanceBulk(date, entries) {
    for (const item of entries) {
      if (!item || !item.staff_name) continue;
      this.saveAttendance(date, item.staff_name, item.slots, item.notes || '', item.status || 'present');
    }
    return this.getAttendanceForDate(date);
  },

  getMonthStaffTotals(yearMonth) {
    const offDays = this.getOffDays();
    const rows = db.prepare('SELECT * FROM attendance WHERE date LIKE ?').all(`${yearMonth}%`);

    const map = {};
    this.getStaffNames().forEach(name => {
      map[name] = {
        total_slots: 0,
        formatted: formatSlotsCount(0),
        days_attended: 0,
        leave_days: 0,
        absent_days: 0
      };
    });

    rows.forEach(r => {
      const dt = new Date(`${r.date}T12:00:00`);
      if (!isNaN(dt) && offDays.includes(dt.getDay())) return;

      const parsed = this.parseAttendanceRow(r);
      if (!map[r.staff_name]) {
        map[r.staff_name] = {
          total_slots: 0,
          formatted: formatSlotsCount(0),
          days_attended: 0,
          leave_days: 0,
          absent_days: 0
        };
      }
      const entry = map[r.staff_name];
      entry.total_slots += parsed.total_slots;
      if (parsed.total_slots > 0) entry.days_attended += 1;
      if (parsed.status === 'leave') entry.leave_days += 1;
      if (parsed.status === 'absent') entry.absent_days += 1;
      entry.formatted = formatSlotsCount(entry.total_slots);
    });

    return map;
  },

  // --- Daily Achievements ---
  getAchievement(date, staffName) {
    const row = db.prepare('SELECT * FROM achievements WHERE date = ? AND staff_name = ?').get(date, staffName);
    return parseAchievementRow(row);
  },

  getAchievementsForDate(date, staffFilter = null) {
    let sql = 'SELECT * FROM achievements WHERE date = ?';
    const params = [date];
    if (staffFilter && staffFilter !== 'all') {
      sql += ' AND staff_name = ?';
      params.push(staffFilter);
    }
    sql += ' ORDER BY staff_name ASC';
    return db.prepare(sql).all(...params).map(parseAchievementRow);
  },

  getAchievementsForMonth(yearMonth, staffFilter = null) {
    let sql = 'SELECT * FROM achievements WHERE date LIKE ?';
    const params = [`${yearMonth}%`];
    if (staffFilter && staffFilter !== 'all') {
      sql += ' AND staff_name = ?';
      params.push(staffFilter);
    }
    sql += ' ORDER BY date DESC, staff_name ASC';
    return db.prepare(sql).all(...params).map(parseAchievementRow);
  },

  saveAchievement(date, staffName, data) {
    const summary = String(data.summary || '').trim();
    const challenges = String(data.challenges || '').trim();
    const tasksJson = typeof data.tasks === 'string' ? data.tasks : JSON.stringify(data.tasks || []);
    const summaryItemsJson = typeof data.summary_items === 'string' ? data.summary_items : JSON.stringify(data.summary_items || []);
    const progress = parseInt(data.rating_or_progress ?? 100, 10);
    const hours = parseFloat(data.hours) || 0;

    db.prepare(`
      INSERT INTO achievements (date, staff_name, summary, challenges, tasks, rating_or_progress, hours, summary_items, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      ON CONFLICT(date, staff_name) DO UPDATE SET
        summary = excluded.summary,
        challenges = excluded.challenges,
        tasks = excluded.tasks,
        rating_or_progress = excluded.rating_or_progress,
        hours = excluded.hours,
        summary_items = excluded.summary_items,
        updated_at = datetime('now', 'localtime')
    `).run(date, staffName, summary, challenges, tasksJson, isNaN(progress) ? 100 : progress, hours, summaryItemsJson);

    return this.getAchievement(date, staffName);
  },

  deleteAchievement(id) {
    const res = db.prepare('DELETE FROM achievements WHERE id = ?').run(Number(id));
    return res.changes > 0;
  },

  getStaffDay(date, staffName) {
    const att = this.getAttendanceForStaffOnDate(date, staffName) || {
      slots: Array(SLOT_COUNT).fill(false),
      total_slots: 0,
      status: 'present',
      notes: '',
      formatted_slots: formatSlotsCount(0),
      slots_numbers: '—'
    };
    const ach = this.getAchievement(date, staffName);
    return {
      staff_name: staffName,
      attendance: att,
      achievement: ach,
      formatted_duration: formatSlotsCount(att.total_slots || 0)
    };
  },

  getDayOverview(date) {
    const staff = this.getStaffNames();
    const attMap = this.getAttendanceForDate(date);
    const achMap = {};
    this.getAchievementsForDate(date).forEach(a => { achMap[a.staff_name] = a; });

    return staff.map(name => {
      const att = attMap[name] || {
        slots: Array(SLOT_COUNT).fill(false),
        total_slots: 0,
        status: 'present',
        notes: '',
        formatted_slots: formatSlotsCount(0),
        slots_numbers: '—'
      };
      return {
        staff_name: name,
        attendance: att,
        achievement: achMap[name] || null,
        formatted_duration: formatSlotsCount(att.total_slots || 0)
      };
    });
  },

  // --- Administrative Form Submissions ---
  insertSubmission({ formId, name, summary, data, token }) {
    const t = nowIso();
    const r = db.prepare(`
      INSERT INTO submissions (form_id, name, summary, data, token, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(formId, name, summary || '', JSON.stringify(data || {}), token, t, t);
    return Number(r.lastInsertRowid);
  },

  updateSubmission(id, { name, summary, data }) {
    db.prepare(`
      UPDATE submissions SET name = ?, summary = ?, data = ?, updated_at = ? WHERE id = ?
    `).run(name, summary || '', JSON.stringify(data || {}), nowIso(), Number(id));
  },

  getSubmission(id) {
    const r = db.prepare('SELECT * FROM submissions WHERE id = ?').get(Number(id));
    if (!r) return null;
    let parsed = {};
    try { parsed = JSON.parse(r.data); } catch (_) { parsed = {}; }
    return { ...r, data: parsed };
  },

  listSubmissions({ formId, q } = {}) {
    let sql = 'SELECT id, form_id, name, summary, created_at, updated_at FROM submissions WHERE 1=1';
    const args = [];
    if (formId) {
      sql += ' AND form_id = ?';
      args.push(formId);
    }
    if (q) {
      sql += ' AND (name LIKE ? OR summary LIKE ?)';
      args.push(`%${q}%`, `%${q}%`);
    }
    sql += ' ORDER BY updated_at DESC LIMIT 1000';
    return db.prepare(sql).all(...args);
  },

  removeSubmission(id) {
    const res = db.prepare('DELETE FROM submissions WHERE id = ?').run(Number(id));
    return res.changes > 0;
  },

  statsSubmissions() {
    return db.prepare('SELECT form_id, COUNT(*) AS n FROM submissions GROUP BY form_id').all();
  }
};

module.exports = {
  db,
  dbOps,
  SLOT_COUNT,
  SLOT_NAMES,
  SLOT_SHORT_NAMES,
  normalizeSlots,
  calcTotalSlots,
  formatSlotsCount,
  formatSlotsNumbers
};
