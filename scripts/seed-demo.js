/**
 * Seeds the SQLite database with FAKE demo data (fictional staff, daily slot
 * attendance, itemized achievements, and sample administrative form submissions).
 *
 *   npm run seed
 */
const crypto = require('crypto');
const { dbOps, SLOT_COUNT } = require('../lib/db.js');

const STAFF = ['Ahmad Khaled', 'Sara Youssef', 'Layla Hassan', 'Omar Samir', 'Rana Fadi'];

const ITEMS = [
  'Completed morning operations inspection',
  'Updated weekly project tracking sheet',
  'Facilitated team onboarding workshop',
  'Reviewed quality assurance checklists',
  'Prepared monthly resource inventory report',
  'Coordinated equipment maintenance schedule',
  'Documented standard operating procedures',
  'Audited client support tickets'
];

const TASKS = [
  'Verify inventory log',
  'Calibrate presentation hardware',
  'Finalize quarterly summary',
  'Prepare new supplies request',
  'Sync project milestones with team'
];
const STATUSES = ['completed', 'completed', 'in_progress', 'pending'];

// Deterministic pseudo-random generator
let seed = 73;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const pad = (n) => String(n).padStart(2, '0');

const now = new Date();
const y = now.getFullYear();
const m = now.getMonth() + 1;
const ym = `${y}-${pad(m)}`;
const todayIso = `${y}-${pad(m)}-${pad(now.getDate())}`;
const offDays = dbOps.getOffDays();

dbOps.setOrgName(process.env.ORG_NAME || 'Acme Operations');
dbOps.setStaffNames(STAFF);

let workDayCount = 0;
for (let d = 1; d <= now.getDate(); d++) {
  const date = `${y}-${pad(m)}-${pad(d)}`;
  if (offDays.includes(new Date(y, m - 1, d).getDay())) continue;
  workDayCount++;

  STAFF.forEach((name, idx) => {
    if (d === now.getDate() && idx === 4) {
      dbOps.saveAttendance(date, name, Array(SLOT_COUNT).fill(false), 'Scheduled annual leave', 'leave');
      return;
    }
    if (rand() < 0.07) {
      dbOps.saveAttendance(date, name, Array(SLOT_COUNT).fill(false), 'Approved leave', 'leave');
      return;
    }

    const activeCount = d === now.getDate()
      ? [SLOT_COUNT, SLOT_COUNT - 1, SLOT_COUNT, Math.max(2, SLOT_COUNT - 2), 0][idx % 5]
      : Math.max(2, SLOT_COUNT - Math.floor(rand() * 3));
    const slots = Array.from({ length: SLOT_COUNT }, (_, sIdx) => sIdx < activeCount);
    const status = rand() < 0.12 ? 'late' : 'present';
    dbOps.saveAttendance(date, name, slots, status === 'late' ? 'Arrived 10m late (excused)' : '', status);

    const items = [pick(ITEMS), pick(ITEMS)]
      .filter((v, i, a) => a.indexOf(v) === i)
      .map((text) => ({ text, hours: pick([1, 1.5, 2, 2.5, 3]) }));
    const tasks = [pick(TASKS), pick(TASKS)]
      .filter((v, i, a) => a.indexOf(v) === i)
      .map((title) => ({ title, hours: pick([0.5, 1, 1.5]), status: pick(STATUSES), notes: '' }));

    dbOps.saveAchievement(date, name, {
      summary: items.map((it) => `• ${it.text} (${it.hours} س)`).join('\n'),
      summary_items: items,
      tasks,
      challenges: rand() < 0.25 ? 'Awaiting approval on updated equipment request' : '',
      rating_or_progress: pick([85, 90, 95, 100, 100]),
      hours: items.reduce((sum, it) => sum + it.hours, 0)
    });
  });
}

// Seed sample administrative form submissions if archive is empty
if (dbOps.listSubmissions().length === 0) {
  const sampleSubs = [
    {
      formId: 'session_plan',
      name: 'Sara Youssef',
      summary: 'Operations Quality & Safety Briefing',
      data: { date: todayIso, title: 'Operations Quality & Safety Briefing', core: 'Standardize daily handoffs and equipment readiness', m_ice: 5, m_att: 10, m_info: 20, m_act: 15, m_life: 5 }
    },
    {
      formId: 'tasks_checklist',
      name: 'Ahmad Khaled',
      summary: 'مهام موظف القسم',
      data: { date: todayIso, role: 'staff', staff_tasks: [{ v: 'تم', n: 'Completed before shift start' }] }
    },
    {
      formId: 'observation_report',
      name: 'Operations Supervisor',
      summary: 'Layla Hassan - Process Onboarding Workshop',
      data: { report_no: 'OBS-2026-14', date: todayIso, employee: 'Layla Hassan', activity: 'Process Onboarding Workshop', notes: 'Clear structure and smooth pacing.' }
    },
    {
      formId: 'performance_indicators',
      name: 'Operations Supervisor',
      summary: 'Omar Samir - Technical Orientation',
      data: { date: todayIso, employee: 'Omar Samir', activity: 'Technical Orientation', notes: 'High participant engagement throughout.' }
    },
    {
      formId: 'pip',
      name: 'Operations Supervisor',
      summary: `شهر ${m}/${y}`,
      data: { month: ym, rows: [{ employee: 'Rana Fadi', issue: 'Delayed end-of-day handoff logs', seen: todayIso, target: '100% same-day log completion' }] }
    },
    {
      formId: 'supervisor_periodic',
      name: 'Operations Supervisor',
      summary: `Q4 ${y}`,
      data: { cycle: `Q4 ${y}`, date: todayIso, tasks: [{ v: 'تم', n: 'Inventory reconciled' }] }
    }
  ];

  for (const sub of sampleSubs) {
    dbOps.insertSubmission({
      ...sub,
      token: crypto.randomBytes(16).toString('hex')
    });
  }
}

console.log(`Seeded ${STAFF.length} demo staff across ${workDayCount} working day(s) of ${ym} plus sample form submissions.`);
