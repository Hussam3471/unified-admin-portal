const ExcelJS = require('exceljs');
const {
  dbOps,
  SLOT_COUNT,
  SLOT_NAMES,
  formatSlotsCount,
  formatSlotsNumbers
} = require('./db.js');

const WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const STATUS_LABELS = {
  present: 'حاضر',
  leave: 'إجازة',
  late: 'تأخير مبرر',
  absent: 'غياب'
};

function getDaysInMonth(yearMonth) {
  const [y, m] = yearMonth.split('-').map(Number);
  const count = new Date(y, m, 0).getDate();
  const days = [];
  for (let d = 1; d <= count; d++) {
    const dayStr = String(d).padStart(2, '0');
    const iso = `${yearMonth}-${dayStr}`;
    const dt = new Date(`${iso}T12:00:00`);
    days.push({
      iso,
      dayNumber: d,
      dayIndex: dt.getDay(),
      dayName: WEEKDAY_NAMES[dt.getDay()]
    });
  }
  return days;
}

function compactSlotsLabel(att) {
  if (!att) return '-';
  if (att.status === 'leave') return 'إجازة';
  if (att.status === 'absent') return 'غياب';
  const nums = [];
  (att.slots || []).forEach((on, idx) => {
    if (on) nums.push(idx + 1);
  });
  if (nums.length === 0) return '-';
  if (nums.length === SLOT_COUNT) return `كامل (1-${SLOT_COUNT})`;
  return nums.join('، ');
}

const orgPrefix = (orgName) => (orgName ? `${orgName} - ` : '');

async function generateMonthlyExcel(yearMonth, orgName = '') {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = orgName || 'Unified Admin Portal';
  workbook.created = new Date();

  const [y, m] = yearMonth.split('-');
  const monthTitle = `${m} / ${y}`;

  const staffNames = dbOps.getStaffNames();
  const offDays = dbOps.getOffDays();
  const allDays = getDaysInMonth(yearMonth);
  const workDays = allDays.filter(d => !offDays.includes(d.dayIndex));
  const attendanceMap = dbOps.getAttendanceForMonth(yearMonth);
  const monthTotals = dbOps.getMonthStaffTotals(yearMonth);
  const achievements = dbOps.getAchievementsForMonth(yearMonth);

  // =========================================================================
  // SHEET 1: Monthly Slot Attendance Matrix
  // =========================================================================
  const schedSheet = workbook.addWorksheet('جدول فترات الدوام الشهري', {
    views: [{ rightToLeft: true }]
  });

  const totalColsSheet1 = 1 + workDays.length * 2 + 2;
  schedSheet.mergeCells(1, 1, 1, Math.max(10, totalColsSheet1));
  const titleCell = schedSheet.getCell(1, 1);
  titleCell.value = `${orgPrefix(orgName)}جدول دوام الموظفين بنظام الفترات اليومية - شهر ${monthTitle}`;
  titleCell.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  schedSheet.getRow(1).height = 38;

  schedSheet.getColumn(1).width = 22;
  schedSheet.getCell('A3').value = 'اليوم / التاريخ';
  schedSheet.getCell('A4').value = 'اسم الموظف';
  ['A3', 'A4'].forEach(addr => {
    const c = schedSheet.getCell(addr);
    c.font = { bold: true, name: 'Arial', size: 10 };
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  });

  let colIdx = 2;
  workDays.forEach(day => {
    const startCol = colIdx;
    const endCol = colIdx + 1;

    schedSheet.mergeCells(3, startCol, 3, endCol);
    const dayCell = schedSheet.getCell(3, startCol);
    dayCell.value = `${day.dayName} (${day.dayNumber}/${m})`;
    dayCell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
    dayCell.alignment = { vertical: 'middle', horizontal: 'center' };
    dayCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

    const pCell = schedSheet.getCell(4, startCol);
    pCell.value = `الفترات (1-${SLOT_COUNT})`;
    pCell.font = { bold: true, size: 9 };
    pCell.alignment = { horizontal: 'center', vertical: 'middle' };
    pCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    schedSheet.getColumn(startCol).width = 14;

    const totCell = schedSheet.getCell(4, endCol);
    totCell.value = 'العدد';
    totCell.font = { bold: true, size: 9, color: { argb: 'FF1E3A8A' } };
    totCell.alignment = { horizontal: 'center', vertical: 'middle' };
    totCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    schedSheet.getColumn(endCol).width = 8;

    colIdx += 2;
  });

  const daysAttCol = colIdx;
  schedSheet.mergeCells(3, daysAttCol, 4, daysAttCol);
  const dAttHead = schedSheet.getCell(3, daysAttCol);
  dAttHead.value = 'أيام الحضور';
  dAttHead.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
  dAttHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
  dAttHead.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  schedSheet.getColumn(daysAttCol).width = 14;

  const grandTotCol = colIdx + 1;
  schedSheet.mergeCells(3, grandTotCol, 4, grandTotCol);
  const gTotHead = schedSheet.getCell(3, grandTotCol);
  gTotHead.value = 'إجمالي فترات الشهر';
  gTotHead.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
  gTotHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16A34A' } };
  gTotHead.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  schedSheet.getColumn(grandTotCol).width = 18;

  schedSheet.getRow(3).height = 24;
  schedSheet.getRow(4).height = 22;

  let curRow = 5;
  if (staffNames.length === 0) {
    schedSheet.mergeCells(5, 1, 5, grandTotCol);
    const emptyCell = schedSheet.getCell(5, 1);
    emptyCell.value = 'لا توجد أسماء موظفين مسجلة لهذا الشهر. يرجى إضافتهم من لوحة الإدارة.';
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    emptyCell.font = { italic: true, size: 10, color: { argb: 'FF64748B' } };
    schedSheet.getRow(5).height = 30;
    curRow = 6;
  } else {
    staffNames.forEach((name, sIdx) => {
      schedSheet.getRow(curRow).height = 22;
      const nameCell = schedSheet.getCell(curRow, 1);
      nameCell.value = name;
      nameCell.font = { bold: true, size: 10 };
      nameCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
      const bg = sIdx % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC';
      nameCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };

      let staffCol = 2;
      workDays.forEach(day => {
        const att = (attendanceMap[day.iso] && attendanceMap[day.iso][name]) || null;
        const sCount = att ? att.total_slots : 0;

        const cSlots = schedSheet.getCell(curRow, staffCol);
        cSlots.value = compactSlotsLabel(att);
        cSlots.alignment = { horizontal: 'center', vertical: 'middle' };
        cSlots.font = { size: 9, color: { argb: sCount > 0 ? 'FF0F172A' : 'FF94A3B8' } };

        const cTot = schedSheet.getCell(curRow, staffCol + 1);
        cTot.value = sCount > 0 ? sCount : '-';
        cTot.alignment = { horizontal: 'center', vertical: 'middle' };
        cTot.font = { bold: sCount > 0, color: { argb: sCount > 0 ? 'FF1E40AF' : 'FF94A3B8' } };

        cSlots.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cTot.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sCount > 0 ? 'FFEFF6FF' : bg } };

        staffCol += 2;
      });

      const totData = monthTotals[name] || { total_slots: 0, days_attended: 0 };

      const cDays = schedSheet.getCell(curRow, daysAttCol);
      cDays.value = `${totData.days_attended || 0} يوم`;
      cDays.font = { bold: true, size: 10, color: { argb: 'FF0369A1' } };
      cDays.alignment = { horizontal: 'center', vertical: 'middle' };
      cDays.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } };

      const cGrand = schedSheet.getCell(curRow, grandTotCol);
      cGrand.value = formatSlotsCount(totData.total_slots || 0);
      cGrand.font = { bold: true, size: 10, color: { argb: 'FF166534' } };
      cGrand.alignment = { horizontal: 'center', vertical: 'middle' };
      cGrand.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };

      curRow++;
    });
  }

  for (let r = 3; r < curRow; r++) {
    for (let c = 1; c <= grandTotCol; c++) {
      schedSheet.getCell(r, c).border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
      };
    }
  }

  // =========================================================================
  // SHEET 2: Daily Slot Breakdown
  // =========================================================================
  const detailSheet = workbook.addWorksheet('تفصيل الفترات اليومية', {
    views: [{ rightToLeft: true }]
  });

  const detTotalCols = 3 + SLOT_COUNT + 3;
  detailSheet.mergeCells(1, 1, 1, detTotalCols);
  const detTitle = detailSheet.getCell(1, 1);
  detTitle.value = `${orgPrefix(orgName)}التفصيل اليومي لفترات الدوام (1 إلى ${SLOT_COUNT}) - شهر ${monthTitle}`;
  detTitle.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  detTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
  detTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  detailSheet.getRow(1).height = 38;

  const detHeaders = [
    { header: 'التاريخ', width: 13 },
    { header: 'اليوم', width: 11 },
    { header: 'اسم الموظف', width: 22 },
    ...SLOT_NAMES.map(p => ({ header: p, width: 13 })),
    { header: 'مجموع الفترات', width: 14 },
    { header: 'الحالة', width: 12 },
    { header: 'ملاحظات', width: 25 }
  ];

  const detHeadRow = detailSheet.getRow(3);
  detHeadRow.height = 26;
  detHeaders.forEach((col, idx) => {
    detailSheet.getColumn(idx + 1).width = col.width;
    const c = detHeadRow.getCell(idx + 1);
    c.value = col.header;
    c.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3730A3' } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });

  let detRowIdx = 4;
  workDays.forEach(day => {
    const dayAtt = attendanceMap[day.iso] || {};
    const dayHasData = Object.keys(dayAtt).length > 0;
    staffNames.forEach(name => {
      const att = dayAtt[name] || { slots: Array(SLOT_COUNT).fill(false), total_slots: 0, status: 'present', notes: '' };
      const hasAnyRecord = att.total_slots > 0 || att.status !== 'present' || Boolean(att.notes);
      if (!dayHasData && !hasAnyRecord) return;

      const row = detailSheet.getRow(detRowIdx);
      row.height = 22;
      const bg = detRowIdx % 2 === 0 ? 'FFFFFFFF' : 'FFF5F3FF';

      row.getCell(1).value = day.iso;
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(2).value = day.dayName;
      row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(3).value = name;
      row.getCell(3).font = { bold: true };
      row.getCell(3).alignment = { horizontal: 'right', vertical: 'middle', indent: 1 };

      for (let p = 0; p < SLOT_COUNT; p++) {
        const cell = row.getCell(4 + p);
        const on = Boolean(att.slots && att.slots[p]);
        cell.value = on ? '✓' : '-';
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        cell.font = {
          bold: on,
          size: on ? 12 : 9,
          color: { argb: on ? 'FF16A34A' : 'FFCBD5E1' }
        };
      }

      const cTot = row.getCell(4 + SLOT_COUNT);
      cTot.value = att.total_slots || 0;
      cTot.alignment = { horizontal: 'center', vertical: 'middle' };
      cTot.font = { bold: true, color: { argb: att.total_slots > 0 ? 'FF1E40AF' : 'FF94A3B8' } };

      const cStatus = row.getCell(5 + SLOT_COUNT);
      cStatus.value = STATUS_LABELS[att.status] || 'حاضر';
      cStatus.alignment = { horizontal: 'center', vertical: 'middle' };

      const cNotes = row.getCell(6 + SLOT_COUNT);
      cNotes.value = att.notes || '-';
      cNotes.alignment = { horizontal: 'right', vertical: 'middle' };

      for (let c = 1; c <= detTotalCols; c++) {
        const cell = row.getCell(c);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };
      }

      detRowIdx++;
    });
  });

  if (detRowIdx === 4) {
    detailSheet.mergeCells(4, 1, 4, detTotalCols);
    const empty = detailSheet.getCell(4, 1);
    empty.value = 'لم يتم تسجيل فترات دوام يومية لهذا الشهر حتى الآن.';
    empty.alignment = { horizontal: 'center', vertical: 'middle' };
    empty.font = { italic: true, color: { argb: 'FF64748B' } };
    detailSheet.getRow(4).height = 28;
  } else {
    detailSheet.autoFilter = {
      from: { row: 3, column: 1 },
      to: { row: detRowIdx - 1, column: detTotalCols }
    };
  }

  // =========================================================================
  // SHEET 3: Daily Achievements & Tasks Log
  // =========================================================================
  const achSheet = workbook.addWorksheet('سجل الإنجاز اليومي والمهام', {
    views: [{ rightToLeft: true }]
  });

  achSheet.mergeCells('A1:I1');
  const achTitle = achSheet.getCell('A1');
  achTitle.value = `${orgPrefix(orgName)}تقرير الإنجازات اليومية والمهام التفصيلية - لشهر ${monthTitle}`;
  achTitle.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
  achTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D9488' } };
  achTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  achSheet.getRow(1).height = 38;

  const achHeaders = [
    { header: 'التاريخ', width: 14 },
    { header: 'اليوم', width: 12 },
    { header: 'اسم الموظف', width: 20 },
    { header: 'الفترات المنفذة', width: 18 },
    { header: 'ساعات الإنجاز', width: 15 },
    { header: 'نسبة الإنجاز', width: 13 },
    { header: 'ملخص الإنجاز العام', width: 35 },
    { header: 'تفاصيل المهام والبنود المنجزة', width: 45 },
    { header: 'الصعوبات والملاحظات', width: 30 }
  ];

  const achHeadRow = achSheet.getRow(3);
  achHeadRow.height = 28;
  achHeaders.forEach((col, idx) => {
    achSheet.getColumn(idx + 1).width = col.width;
    const c = achHeadRow.getCell(idx + 1);
    c.value = col.header;
    c.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.border = {
      top: { style: 'thin', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FF94A3B8' } },
      bottom: { style: 'medium', color: { argb: 'FF042F2E' } },
      right: { style: 'thin', color: { argb: 'FF94A3B8' } }
    };
  });

  let achRowIdx = 4;
  if (achievements.length === 0) {
    achSheet.mergeCells('A4:I4');
    const emptyCell = achSheet.getCell('A4');
    emptyCell.value = 'لا توجد سجلات إنجاز مدخلة لهذا الشهر حتى الآن.';
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    emptyCell.font = { italic: true, color: { argb: 'FF64748B' } };
    achSheet.getRow(4).height = 30;
  } else {
    achievements.forEach((ach, index) => {
      const dt = new Date(`${ach.date}T12:00:00`);
      const dayName = WEEKDAY_NAMES[dt.getDay()] || '';
      const att = (attendanceMap[ach.date] && attendanceMap[ach.date][ach.staff_name]) || null;
      const slotsStr = att && att.total_slots > 0
        ? `${formatSlotsCount(att.total_slots)} (${formatSlotsNumbers(att.slots)})`
        : '-';

      let tasksText = '';
      if (Array.isArray(ach.tasks) && ach.tasks.length > 0) {
        tasksText = ach.tasks.map((t, ti) => {
          const statusMap = {
            completed: '✓ مكتمل',
            in_progress: '⏳ قيد التنفيذ',
            pending: '⚠️ معلق'
          };
          const st = statusMap[t.status] || '✓';
          const title = t.title || t.text || '';
          const hoursStr = (t.hours !== undefined && t.hours !== null && t.hours !== '') ? ` (${t.hours} س)` : '';
          const note = t.notes ? ` (${t.notes})` : '';
          return `${ti + 1}. [${st}] ${title}${hoursStr}${note}`;
        }).join('\n');
      } else {
        tasksText = 'لم تحدد بنود منفصلة';
      }

      const row = achSheet.getRow(achRowIdx);
      const bg = index % 2 === 0 ? 'FFFFFFFF' : 'FFF0FDFA';

      row.getCell(1).value = ach.date;
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(2).value = dayName;
      row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(3).value = ach.staff_name;
      row.getCell(3).font = { bold: true };
      row.getCell(3).alignment = { horizontal: 'right', vertical: 'middle', indent: 1 };

      row.getCell(4).value = slotsStr;
      row.getCell(4).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(4).font = { bold: Boolean(att && att.total_slots > 0), color: { argb: 'FF0F766E' } };

      row.getCell(5).value = (ach.hours !== undefined && ach.hours !== null && ach.hours > 0) ? `${ach.hours} س` : '-';
      row.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(5).font = { bold: Boolean(ach.hours && ach.hours > 0), color: { argb: 'FF0D9488' } };

      row.getCell(6).value = `${ach.rating_or_progress ?? 100}%`;
      row.getCell(6).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(6).font = { bold: true };

      row.getCell(7).value = ach.summary || '-';
      row.getCell(7).alignment = { horizontal: 'right', vertical: 'top', wrapText: true };

      row.getCell(8).value = tasksText;
      row.getCell(8).alignment = { horizontal: 'right', vertical: 'top', wrapText: true };

      row.getCell(9).value = ach.challenges || '-';
      row.getCell(9).alignment = { horizontal: 'right', vertical: 'top', wrapText: true };

      for (let c = 1; c <= 9; c++) {
        const cell = row.getCell(c);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };
      }

      const taskLineCount = (tasksText.match(/\n/g) || []).length + 1;
      const sumLineCount = Math.ceil((ach.summary || '').length / 30);
      const estHeight = Math.max(26, Math.max(taskLineCount, sumLineCount) * 18);
      row.height = Math.min(150, estHeight);

      achRowIdx++;
    });
  }

  achSheet.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: Math.max(4, achRowIdx - 1), column: 9 }
  };

  return workbook;
}

module.exports = {
  generateMonthlyExcel,
  getDaysInMonth,
  WEEKDAY_NAMES
};
