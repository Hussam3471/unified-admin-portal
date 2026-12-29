// Smoke test: SQLite database (slot attendance, achievements, submissions),
// monthly Excel workbook export, and all 8 administrative form Excel builders.
// Runs against an isolated temporary SQLite database.
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uap-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');

const { db, dbOps, SLOT_COUNT } = require('../lib/db.js');
const { generateMonthlyExcel } = require('../lib/excel.js');
const { readLists, defineForms } = require('../lib/forms.js');

(async () => {
  console.log(`1. Slot attendance (${SLOT_COUNT} slots) & achievements DB operations...`);
  dbOps.setOrgName('Acme Operations');
  dbOps.setStaffNames(['Staff A', 'Staff B']);

  const partialSlots = Array.from({ length: SLOT_COUNT }, (_, i) => i < Math.min(4, SLOT_COUNT));
  const fullSlots = Array(SLOT_COUNT).fill(true);

  dbOps.saveAttendance('2026-10-14', 'Staff A', partialSlots, 'Partial shift', 'present');
  dbOps.saveAttendance('2026-10-14', 'Staff B', fullSlots, 'Full shift', 'present');
  dbOps.saveAchievement('2026-10-14', 'Staff A', {
    summary: 'Completed operational audits and updated workflow SOPs',
    summary_items: [
      { text: 'Completed operational audits', hours: 3 },
      { text: 'Updated workflow SOPs', hours: 2 }
    ],
    challenges: 'None',
    rating_or_progress: 95,
    hours: 5,
    tasks: [
      { title: 'Equipment calibration', status: 'completed', hours: 2, notes: 'Unit 1' },
      { title: 'Quarterly review draft', status: 'in_progress', hours: 1.5, notes: '' }
    ]
  });

  const totals = dbOps.getMonthStaffTotals('2026-10');
  const expectedA = partialSlots.filter(Boolean).length;
  if (totals['Staff A'].total_slots !== expectedA || totals['Staff B'].total_slots !== SLOT_COUNT) {
    throw new Error('Unexpected slot totals: ' + JSON.stringify(totals));
  }
  console.log('   OK totals:', totals['Staff A'].formatted, '/', totals['Staff B'].formatted);

  const dayRecord = dbOps.getStaffDay('2026-10-14', 'Staff A');
  if (!dayRecord.achievement || dayRecord.attendance.total_slots !== expectedA) {
    throw new Error('Unexpected staff day record');
  }

  const outDir = path.join(tmpDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  console.log('2. Monthly Excel report export...');
  const monthlyWb = await generateMonthlyExcel('2026-10', dbOps.getOrgName());
  const monthlyFile = path.join(outDir, 'monthly.xlsx');
  await monthlyWb.xlsx.writeFile(monthlyFile);
  console.log('   OK monthly Excel:', fs.statSync(monthlyFile).size, 'bytes');

  console.log('3. Administrative form Excel builders (all 8 forms)...');
  const L = await readLists();
  const forms = defineForms(L);
  const sample = {
    session_plan: {
      date: '2026-10-14',
      title: 'Team Communication Workshop',
      core: 'Structured coordination and clear feedback',
      m_ice: 5, m_att: 10, m_info: 20, m_act: 15, m_life: 5,
      strategy: 'Collaborative problem solving',
      outcomes: 'Clear ownership protocols',
      flow: 'Opening -> Activity -> Wrap-up',
      skills: [L.sessionSkills[0]?.label].filter(Boolean)
    },
    participant_eval: {
      date: '2026-10-14',
      department: 'Core Track',
      group_name: 'Group A',
      category: 'Cohort 1',
      session_notes: 'Strong engagement across all groups',
      participants: [{
        name: 'Participant 1',
        notes: 'Consistent progress',
        outputs: ['1', '2', '3', '4', '5', '6'],
        skills: Array(28).fill('نعم')
      }]
    },
    tasks_checklist: {
      date: '2026-10-14',
      role: 'staff',
      staff_tasks: L.staffTasks.map(() => ({ v: 'تم', n: '' }))
    },
    observation_report: {
      report_no: 'OBS-01',
      date: '2026-10-14',
      employee: 'Staff A',
      activity: 'Onboarding Workshop',
      tasks: L.observationItems.map(() => ({ v: 'ممتاز' })),
      notes: 'Well organized session'
    },
    performance_indicators: {
      employee: 'Staff A',
      activity: 'Onboarding Workshop',
      date: '2026-10-14',
      items: L.indicators.map(() => ({ v: 'ممتاز' })),
      notes: 'Exceeded targets'
    },
    pip: {
      month: '2026-10',
      rows: [{ employee: 'Staff B', issue: 'Report submission delay', seen: '2026-10-10' }]
    },
    supervisor_monthly: {
      month: '2026-10',
      daily: L.supDaily.map(() => Array(31).fill(true)),
      weekly: L.supWeekly.map(() => ({ w12: 'تم', w34: 'تم', note: '' })),
      monthly: L.supMonthly.map(() => ({ v: 'تم' }))
    },
    supervisor_periodic: {
      cycle: 'Q4 2026',
      date: '2026-10-14',
      tasks: L.supPeriodic.map(() => ({ v: 'تم', n: '' }))
    }
  };

  for (const f of forms) {
    const wb = await f.build(sample[f.id] || {}, 'Demo Supervisor');
    const file = path.join(outDir, `${f.id}.xlsx`);
    await wb.xlsx.writeFile(file);
    console.log('   OK form Excel:', f.id, fs.statSync(file).size, 'bytes');
  }

  console.log('ALL TESTS PASSED');
  process.exitCode = 0;
})().catch((err) => {
  console.error('Test failed:', err);
  process.exitCode = 1;
}).finally(() => {
  try { db.close(); } catch (_) { /* ignore */ }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
