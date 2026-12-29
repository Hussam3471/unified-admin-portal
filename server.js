// Load optional .env file (Node >= 20.12)
try { process.loadEnvFile(); } catch (_) { /* optional .env */ }

const express = require('express');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const QRCode = require('qrcode');
const {
  dbOps,
  SLOT_COUNT,
  SLOT_NAMES,
  SLOT_SHORT_NAMES,
  formatSlotsCount
} = require('./lib/db.js');
const { generateMonthlyExcel, getDaysInMonth } = require('./lib/excel.js');
const { readLists, defineForms } = require('./lib/forms.js');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

// Admin session store (supports header token, query token, and HttpOnly cookie)
const adminSessions = new Set();

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function isAdmin(req) {
  const token = req.headers['x-admin-token'] || req.query.adminToken || readCookie(req, 'admin_sess');
  return Boolean(token && adminSessions.has(token));
}

function requireAdmin(req, res, next) {
  if (!isAdmin(req)) {
    return res.status(401).json({ success: false, error: 'غير مصرّح، يلزم تسجيل الدخول كمشرف أو إدارة' });
  }
  next();
}

// Detect LAN IPs for mobile network access
const VIRTUAL = /(vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback|tailscale|zerotier|hamachi|vpn|tap|tun|bluetooth)/i;
function isPrivate(ip) {
  return /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
}

function lanUrls() {
  const list = [];
  const ifaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      const score = (VIRTUAL.test(name) ? 0 : 2) + (isPrivate(a.address) ? 1 : 0) + (/^192\.168\./.test(a.address) ? 0.5 : 0);
      list.push({ name, ip: a.address, url: `http://${a.address}:${PORT}`, score });
    }
  }
  list.sort((x, y) => y.score - x.score);
  return list.map(({ score, ...rest }, i) => ({ ...rest, primary: i === 0 }));
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getThisMonthIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function summaryOf(form, data) {
  try {
    if (typeof form.summaryKey === 'function') return form.summaryKey(data) || '';
    return String(data?.[form.summaryKey] || '');
  } catch (_) {
    return '';
  }
}

function safeName(sv) {
  return String(sv || '')
    .replace(/[\\/:*?"<>|\n\r]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

async function sendFormExcel(res, form, sub) {
  const wb = await form.build(sub.data, sub.name);
  wb.creator = dbOps.getOrgName() || 'Unified Admin Portal';
  const buf = await wb.xlsx.writeBuffer();
  const file = safeName(`${form.title} - ${sub.name}${sub.summary ? ' - ' + sub.summary : ''}`) + '.xlsx';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="form.xlsx"; filename*=UTF-8''${encodeURIComponent(file)}`);
  res.send(Buffer.from(buf));
}

(async () => {
  const lists = await readLists();
  const forms = defineForms(lists);
  const formsById = Object.fromEntries(forms.map(f => [f.id, f]));
  const publicForms = forms.map(({ build, summaryKey, ...rest }) => rest);

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.static(path.join(__dirname, 'public')));

  // ==========================================
  // 1. Health, Bootstrap & Authentication
  // ==========================================
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'healthy', slots: SLOT_COUNT });
  });

  app.get('/api/bootstrap', (req, res) => {
    try {
      const today = getTodayIso();
      const thisMonth = getThisMonthIso();
      const staffNames = dbOps.getStaffNames();
      const offDays = dbOps.getOffDays();
      const orgName = dbOps.getOrgName();
      const admin = isAdmin(req);

      res.json({
        success: true,
        data: {
          today,
          thisMonth,
          orgName,
          staffNames,
          offDays,
          slotCount: SLOT_COUNT,
          slotNames: SLOT_NAMES,
          slotShortNames: SLOT_SHORT_NAMES,
          isAdmin: admin,
          defaultPassword: admin ? dbOps.isDefaultPassword() : false,
          forms: publicForms
        }
      });
    } catch (err) {
      console.error('Bootstrap error:', err);
      res.status(500).json({ success: false, error: 'فشل تحميل الإعدادات الأولية' });
    }
  });

  app.get('/api/forms', (_req, res) => {
    res.json(publicForms);
  });

  app.post('/api/login', (req, res) => {
    const { password } = req.body || {};
    if (dbOps.checkAdminPassword(password)) {
      const token = crypto.randomBytes(24).toString('hex');
      adminSessions.add(token);
      res.setHeader('Set-Cookie', `admin_sess=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 7}`);
      return res.json({
        success: true,
        token,
        defaultPassword: dbOps.isDefaultPassword()
      });
    }
    res.status(401).json({ success: false, error: 'كلمة المرور غير صحيحة' });
  });

  app.post('/api/logout', (req, res) => {
    const token = req.headers['x-admin-token'] || readCookie(req, 'admin_sess');
    if (token) adminSessions.delete(token);
    res.setHeader('Set-Cookie', 'admin_sess=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ success: true });
  });

  app.get('/api/me', (req, res) => {
    const admin = isAdmin(req);
    res.json({
      success: true,
      isAdmin: admin,
      defaultPassword: admin ? dbOps.isDefaultPassword() : false
    });
  });

  // ==========================================
  // 2. Slot Attendance Schedule (Admin / Supervisor Only)
  // ==========================================
  app.post('/api/attendance', requireAdmin, (req, res) => {
    try {
      const { date, staff_name, slots, notes, status } = req.body || {};
      if (!date || !DATE_RE.test(date) || !staff_name) {
        return res.status(400).json({ success: false, error: 'التاريخ الصحيح واسم الموظف مطلوبان' });
      }
      const saved = dbOps.saveAttendance(date, staff_name, slots, notes, status);
      res.json({
        success: true,
        data: saved,
        formatted_duration: formatSlotsCount(saved.total_slots)
      });
    } catch (err) {
      console.error('Save attendance error:', err);
      res.status(500).json({ success: false, error: 'حدث خطأ أثناء حفظ فترات الدوام' });
    }
  });

  app.post('/api/attendance/bulk', requireAdmin, (req, res) => {
    try {
      const { date, entries } = req.body || {};
      if (!date || !DATE_RE.test(date) || !Array.isArray(entries)) {
        return res.status(400).json({ success: false, error: 'البيانات غير مكتملة' });
      }
      const updated = dbOps.saveDailyAttendanceBulk(date, entries);
      res.json({ success: true, data: updated });
    } catch (err) {
      console.error('Bulk attendance error:', err);
      res.status(500).json({ success: false, error: 'فشل حفظ جدول فترات اليوم' });
    }
  });

  app.get('/api/schedule', requireAdmin, (req, res) => {
    try {
      const month = req.query.month || getThisMonthIso();
      if (!MONTH_RE.test(month)) {
        return res.status(400).json({ success: false, error: 'صيغة الشهر غير صحيحة (YYYY-MM)' });
      }
      const days = getDaysInMonth(month);
      const staffNames = dbOps.getStaffNames();
      const offDays = dbOps.getOffDays();
      const attendance = dbOps.getAttendanceForMonth(month);
      const totals = dbOps.getMonthStaffTotals(month);

      res.json({
        success: true,
        month,
        days,
        staffNames,
        offDays,
        slotCount: SLOT_COUNT,
        slotNames: SLOT_NAMES,
        attendance,
        totals
      });
    } catch (err) {
      console.error('Schedule fetch error:', err);
      res.status(500).json({ success: false, error: 'فشل جلب بيانات جدول الدوام الشهري' });
    }
  });

  // ==========================================
  // 3. Daily Achievements & Tasks
  // ==========================================
  // Scoped endpoint for the staff portal (returns only the requested employee's record)
  app.get('/api/staff/day', (req, res) => {
    try {
      const date = String(req.query.date || getTodayIso());
      const staff = String(req.query.staff || '').trim();
      if (!DATE_RE.test(date) || !staff) {
        return res.status(400).json({ success: false, error: 'التاريخ واسم الموظف مطلوبان' });
      }
      const data = dbOps.getStaffDay(date, staff);
      res.json({ success: true, date, data });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل جلب بيانات اليوم للموظف' });
    }
  });

  app.get('/api/achievement', (req, res) => {
    try {
      const { date, staff } = req.query;
      if (!date || !DATE_RE.test(String(date)) || !staff) {
        return res.status(400).json({ success: false, error: 'التاريخ واسم الموظف مطلوبان' });
      }
      const ach = dbOps.getAchievement(String(date), String(staff));
      res.json({ success: true, data: ach });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل جلب الإنجاز' });
    }
  });

  app.post('/api/achievement', (req, res) => {
    try {
      const { date, staff_name, summary, challenges, tasks, rating_or_progress, hours, summary_items } = req.body || {};
      if (!date || !DATE_RE.test(String(date)) || !staff_name) {
        return res.status(400).json({ success: false, error: 'التاريخ واسم الموظف مطلوبان' });
      }

      const parsedItems = Array.isArray(summary_items) ? summary_items : [];
      if (parsedItems.length > 0) {
        for (let i = 0; i < parsedItems.length; i++) {
          const item = parsedItems[i];
          if (!item.text || !String(item.text).trim()) {
            return res.status(400).json({ success: false, error: `يرجى كتابة نص الإنجاز للبند رقم ${i + 1}` });
          }
          const itHours = parseFloat(item.hours);
          if (item.hours === undefined || item.hours === null || isNaN(itHours) || itHours <= 0) {
            return res.status(400).json({ success: false, error: `يرجى تحديد عدد الساعات للبند رقم ${i + 1} ("${item.text}")` });
          }
        }
      }

      let formattedSummary = String(summary || '').trim();
      if (parsedItems.length > 0) {
        formattedSummary = parsedItems.map(it => `• ${it.text.trim()} (${it.hours} س)`).join('\n');
      }
      if (!formattedSummary) {
        return res.status(400).json({ success: false, error: 'يرجى كتابة ملخص أو إضافة بنود الإنجاز العام لليوم' });
      }

      let parsedHours = parseFloat(hours);
      if (isNaN(parsedHours) || parsedHours <= 0) {
        if (parsedItems.length > 0) {
          parsedHours = parsedItems.reduce((acc, it) => acc + (parseFloat(it.hours) || 0), 0);
        }
      }
      if (isNaN(parsedHours) || parsedHours <= 0) {
        return res.status(400).json({ success: false, error: 'عدد ساعات الإنجاز اليومي مطلوب ويجب أن يكون أكبر من الصفر' });
      }

      const parsedTasks = Array.isArray(tasks) ? tasks : [];
      for (let i = 0; i < parsedTasks.length; i++) {
        const t = parsedTasks[i];
        if (t.title && String(t.title).trim()) {
          const tHours = parseFloat(t.hours);
          if (t.hours === undefined || t.hours === null || isNaN(tHours) || tHours <= 0) {
            return res.status(400).json({ success: false, error: `يرجى تحديد عدد الساعات للمهمة: "${t.title}"` });
          }
        }
      }

      const saved = dbOps.saveAchievement(String(date), String(staff_name).trim(), {
        summary: formattedSummary,
        summary_items: parsedItems,
        challenges,
        tasks: parsedTasks,
        rating_or_progress,
        hours: Math.round(parsedHours * 100) / 100
      });
      res.json({ success: true, data: saved });
    } catch (err) {
      console.error('Save achievement error:', err);
      res.status(500).json({ success: false, error: 'حدث خطأ أثناء حفظ الإنجاز اليومي' });
    }
  });

  app.get('/api/day', requireAdmin, (req, res) => {
    try {
      const date = String(req.query.date || getTodayIso());
      if (!DATE_RE.test(date)) {
        return res.status(400).json({ success: false, error: 'صيغة التاريخ غير صحيحة (YYYY-MM-DD)' });
      }
      const overview = dbOps.getDayOverview(date);
      res.json({ success: true, date, data: overview });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل جلب تفاصيل اليوم' });
    }
  });

  app.get('/api/achievements', requireAdmin, (req, res) => {
    try {
      const { month, date, staff } = req.query;
      if (date) {
        if (!DATE_RE.test(String(date))) {
          return res.status(400).json({ success: false, error: 'صيغة التاريخ غير صحيحة' });
        }
        const list = dbOps.getAchievementsForDate(String(date), staff ? String(staff) : null);
        const attMap = dbOps.getAttendanceForDate(String(date));
        const enriched = list.map(a => ({ ...a, attendance: attMap[a.staff_name] || null }));
        return res.json({ success: true, data: enriched });
      }
      const targetMonth = String(month || getThisMonthIso());
      if (!MONTH_RE.test(targetMonth)) {
        return res.status(400).json({ success: false, error: 'صيغة الشهر غير صحيحة' });
      }
      const list = dbOps.getAchievementsForMonth(targetMonth, staff ? String(staff) : null);
      const attMonth = dbOps.getAttendanceForMonth(targetMonth);
      const enriched = list.map(a => ({
        ...a,
        attendance: (attMonth[a.date] && attMonth[a.date][a.staff_name]) || null
      }));
      res.json({ success: true, month: targetMonth, data: enriched });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل جلب قائمة الإنجازات' });
    }
  });

  app.delete('/api/achievements/:id', requireAdmin, (req, res) => {
    try {
      const ok = dbOps.deleteAchievement(req.params.id);
      res.json({ success: ok });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل حذف السجل' });
    }
  });

  // ==========================================
  // 4. Administrative Form Submissions & Excel
  // ==========================================
  app.post('/api/submissions', (req, res) => {
    try {
      const { formId, name, data } = req.body || {};
      const form = formsById[formId];
      if (!form) return res.status(400).json({ error: 'نموذج غير معروف' });
      if (form.group === 'supervisor' && !isAdmin(req)) {
        return res.status(401).json({ error: 'هذا النموذج مخصص للمشرف والإدارة فقط' });
      }
      if (!String(name || '').trim()) {
        return res.status(400).json({ error: 'يرجى كتابة الاسم' });
      }
      const summary = summaryOf(form, data || {});
      const token = crypto.randomBytes(16).toString('hex');
      const id = dbOps.insertSubmission({
        formId,
        name: String(name).trim(),
        summary,
        data: data || {},
        token
      });
      res.json({ success: true, id, token });
    } catch (err) {
      console.error('Create submission error:', err);
      res.status(500).json({ error: 'فشل حفظ النموذج' });
    }
  });

  app.get('/api/submissions', requireAdmin, (req, res) => {
    try {
      const rows = dbOps.listSubmissions({
        formId: req.query.formId || '',
        q: (req.query.q || '').trim()
      });
      res.json({ success: true, data: rows });
    } catch (err) {
      res.status(500).json({ error: 'فشل جلب أرشيف النماذج' });
    }
  });

  app.get('/api/stats', requireAdmin, (_req, res) => {
    try {
      res.json({ success: true, data: dbOps.statsSubmissions() });
    } catch (err) {
      res.status(500).json({ error: 'فشل جلب الإحصائيات' });
    }
  });

  app.get('/api/submissions/:id', requireAdmin, (req, res) => {
    const sub = dbOps.getSubmission(Number(req.params.id));
    if (!sub) return res.status(404).json({ error: 'النموذج غير موجود' });
    delete sub.token;
    res.json({ success: true, data: sub });
  });

  app.put('/api/submissions/:id', requireAdmin, (req, res) => {
    const sub = dbOps.getSubmission(Number(req.params.id));
    if (!sub) return res.status(404).json({ error: 'النموذج غير موجود' });
    const form = formsById[sub.form_id];
    const { name, data } = req.body || {};
    dbOps.updateSubmission(sub.id, {
      name: String(name || sub.name).trim(),
      summary: form ? summaryOf(form, data || {}) : sub.summary,
      data: data || {}
    });
    res.json({ success: true, id: sub.id, token: sub.token });
  });

  app.delete('/api/submissions/:id', requireAdmin, (req, res) => {
    dbOps.removeSubmission(Number(req.params.id));
    res.json({ success: true });
  });

  app.get('/api/submissions/:id/excel', async (req, res) => {
    const sub = dbOps.getSubmission(Number(req.params.id));
    if (!sub) return res.status(404).send('غير موجود');
    const rawTok = typeof req.query.token === 'string' ? req.query.token : '';
    const tokBuf = Buffer.from(rawTok);
    const subBuf = Buffer.from(String(sub.token || ''));
    const tokenOk = rawTok.length > 0 && tokBuf.length === subBuf.length && crypto.timingSafeEqual(tokBuf, subBuf);
    if (!tokenOk && !isAdmin(req)) return res.status(401).send('غير مصرح');
    const form = formsById[sub.form_id];
    if (!form) return res.status(404).send('قالب النموذج غير موجود');
    try {
      await sendFormExcel(res, form, sub);
    } catch (e) {
      console.error('Form Excel error:', e);
      res.status(500).send('حدث خطأ أثناء إنشاء ملف Excel');
    }
  });

  // ==========================================
  // 5. Monthly Schedule & Achievements Excel Export
  // ==========================================
  app.get('/api/export/excel', requireAdmin, async (req, res) => {
    try {
      const month = String(req.query.month || getThisMonthIso());
      if (!MONTH_RE.test(month)) {
        return res.status(400).send('صيغة الشهر غير صحيحة');
      }
      const orgName = dbOps.getOrgName();
      const workbook = await generateMonthlyExcel(month, orgName);

      const filename = `Monthly_Attendance_Achievements_${month}.xlsx`;
      const encodedFilename = encodeURIComponent(`جدول_الدوام_والإنجاز_${month}.xlsx`);

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodedFilename}`);

      await workbook.xlsx.write(res);
      res.end();
    } catch (err) {
      console.error('Excel export error:', err);
      res.status(500).send('فشل تصدير ملف الإكسل');
    }
  });

  // ==========================================
  // 6. Settings Management (Admin Only)
  // ==========================================
  app.get('/api/settings/names', (_req, res) => {
    res.json({ success: true, data: dbOps.getStaffNames() });
  });

  app.put('/api/settings/org', requireAdmin, (req, res) => {
    try {
      const name = String(req.body?.orgName || '').trim();
      if (!name) return res.status(400).json({ success: false, error: 'اسم المؤسسة مطلوب' });
      const updated = dbOps.setOrgName(name);
      res.json({ success: true, data: updated });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل حفظ اسم المؤسسة' });
    }
  });

  app.put('/api/settings/names', requireAdmin, (req, res) => {
    try {
      const names = Array.isArray(req.body) ? req.body : req.body?.names;
      if (!Array.isArray(names)) {
        return res.status(400).json({ success: false, error: 'قائمة الأسماء غير صحيحة' });
      }
      const updated = dbOps.setStaffNames(names);
      res.json({ success: true, data: updated });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل حفظ الأسماء' });
    }
  });

  app.put('/api/settings/off-days', requireAdmin, (req, res) => {
    try {
      const offDays = req.body.offDays;
      if (!Array.isArray(offDays)) {
        return res.status(400).json({ success: false, error: 'بيانات أيام العطلة غير صحيحة' });
      }
      const updated = dbOps.setOffDays(offDays);
      res.json({ success: true, data: updated });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل حفظ أيام العطلة' });
    }
  });

  app.put('/api/settings/password', requireAdmin, (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      if (!dbOps.checkAdminPassword(currentPassword)) {
        return res.status(400).json({ success: false, error: 'كلمة المرور الحالية غير صحيحة' });
      }
      if (!newPassword || String(newPassword).trim().length < 4) {
        return res.status(400).json({ success: false, error: 'كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل' });
      }
      dbOps.setAdminPassword(newPassword);
      res.json({ success: true, message: 'تم تحديث كلمة المرور بنجاح' });
    } catch (err) {
      res.status(500).json({ success: false, error: 'فشل تحديث كلمة المرور' });
    }
  });

  // ==========================================
  // 7. Network & QR Code
  // ==========================================
  app.get('/api/network', (_req, res) => {
    const host = os.hostname();
    res.json({
      success: true,
      urls: lanUrls(),
      hostname: host,
      hostUrl: `http://${host}:${PORT}`,
      port: PORT
    });
  });

  app.get('/api/qr.svg', async (req, res) => {
    try {
      const primaryUrl = (lanUrls()[0] && lanUrls()[0].url) || `http://localhost:${PORT}`;
      const targetUrl = String(req.query.url || primaryUrl);
      const svg = await QRCode.toString(targetUrl, {
        type: 'svg',
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' }
      });
      res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
    } catch (err) {
      res.status(500).send('فشل توليد رمز QR');
    }
  });

  app.listen(PORT, HOST, () => {
    console.log('\n======================================================');
    console.log(`  Unified Admin Portal (${dbOps.getOrgName()}) is running!`);
    console.log('======================================================');
    console.log(`  Local:  http://localhost:${PORT}`);
    for (const u of lanUrls()) {
      console.log(`  LAN:    ${u.url}${u.primary ? ' (recommended for mobile)' : ''}`);
    }
    if (dbOps.isDefaultPassword()) {
      console.log('  Admin default password: 1234 (change it in Admin -> Settings)');
    }
    console.log('======================================================\n');
  });
})().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
