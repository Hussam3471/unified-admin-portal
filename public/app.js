// =========================================================================
// State & Constants
// =========================================================================
let BOOTSTRAP = {
  today: new Date().toISOString().split('T')[0],
  thisMonth: new Date().toISOString().slice(0, 7),
  orgName: 'Your Organization',
  staffNames: [],
  offDays: [5, 6],
  slotCount: 6,
  slotNames: ['الفترة الأولى', 'الفترة الثانية', 'الفترة الثالثة', 'الفترة الرابعة', 'الفترة الخامسة', 'الفترة السادسة'],
  slotShortNames: ['الأولى', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة'],
  isAdmin: false,
  defaultPassword: false,
  forms: []
};

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

let currentAdminSchedule = null;
let currentAdminDay = null;
let archiveFilterState = { formId: '', q: '' };
let archiveSearchTimer = null;

// =========================================================================
// DOM & Formatting Helpers
// =========================================================================
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function toast(msg, isError = false) {
  const container = document.getElementById('toastContainer');
  const t = document.createElement('div');
  t.className = `toast ${isError ? 'error' : 'success'}`;
  t.innerHTML = `<span>${isError ? '⚠️' : '✓'}</span> <span>${escapeHtml(msg)}</span>`;
  container.appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transition = 'opacity 0.3s';
    setTimeout(() => t.remove(), 300);
  }, 3200);
}

async function api(urlPath, options = {}) {
  const token = localStorage.getItem('adminToken');
  const headers = Object.assign(
    options.body !== undefined ? { 'Content-Type': 'application/json' } : {},
    options.headers || {}
  );
  if (token) headers['x-admin-token'] = token;

  const bodyPayload =
    options.body !== undefined && typeof options.body !== 'string'
      ? JSON.stringify(options.body)
      : options.body;

  const res = await fetch(urlPath, {
    method: options.method || 'GET',
    headers,
    body: bodyPayload,
    credentials: 'same-origin'
  });

  if (res.status === 401 && options.requireAuth) {
    localStorage.removeItem('adminToken');
    BOOTSTRAP.isAdmin = false;
    showAdminGate();
    throw new Error('انتهت الجلسة، يرجى تسجيل الدخول مجدداً');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'حدث خطأ في الاتصال');
  }
  return data;
}

function formatSlotsCount(count) {
  const n = Number(count) || 0;
  if (n <= 0) return '0 فترة';
  if (n === 1) return 'فترة واحدة (1)';
  if (n === 2) return 'فترتان (2)';
  if (n >= 3 && n <= 10) return `${n} فترات`;
  return `${n} فترة`;
}

function formatDateTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return iso || '';
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function daysInMonthCount(ym) {
  if (!ym) return 31;
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

function applyOrgBranding() {
  const org = BOOTSTRAP.orgName || 'Your Organization';
  const lbl = document.getElementById('orgNameLabel');
  if (lbl) lbl.textContent = org;
  document.title = `${org} — البوابة الإدارية الموحدة`;
  const printTitle = document.getElementById('printHeaderTitle');
  if (printTitle) printTitle.textContent = `${org} — تقرير الدوام والإنجاز اليومي`;
  const orgInp = document.getElementById('orgNameInput');
  if (orgInp && document.activeElement !== orgInp) orgInp.value = org;

  // Apply dynamic slot count CSS variable and column headers
  const count = BOOTSTRAP.slotCount || 6;
  document.documentElement.style.setProperty('--slot-count', String(count));

  const slotsColTitle = document.getElementById('slotsColTitle');
  if (slotsColTitle) slotsColTitle.textContent = `الفترات اليومية (${count} فترات)`;

  const slotsSubhead = document.getElementById('slotsSubhead');
  if (slotsSubhead) {
    slotsSubhead.innerHTML = (BOOTSTRAP.slotShortNames || []).map(lblTxt => `<span>${escapeHtml(lblTxt)}</span>`).join('');
  }

  const badge = document.getElementById('workScheduleBadge');
  if (badge) {
    const workDays = WEEKDAYS.filter((_, i) => !(BOOTSTRAP.offDays || []).includes(i));
    const daysText = workDays.length ? `${workDays[0]} – ${workDays[workDays.length - 1]}` : 'جدول مرن';
    badge.textContent = `أيام الدوام: ${daysText} (${count} فترات يومياً)`;
  }
}

// =========================================================================
// Theme Toggle
// =========================================================================
function initTheme() {
  const saved = localStorage.getItem('theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcon(saved);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = cur === 'light' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  const btn = document.getElementById('themeToggleBtn');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
}

// =========================================================================
// Main View & Sub-Tab Navigation
// =========================================================================
function switchMainView(view) {
  const staffView = document.getElementById('staffView');
  const adminView = document.getElementById('adminView');
  const navStaffBtn = document.getElementById('navStaffBtn');
  const navAdminBtn = document.getElementById('navAdminBtn');

  if (view === 'staff') {
    staffView.classList.add('active');
    adminView.classList.remove('active');
    navStaffBtn.classList.add('active');
    navAdminBtn.classList.remove('active');
  } else {
    staffView.classList.remove('active');
    adminView.classList.add('active');
    navStaffBtn.classList.remove('active');
    navAdminBtn.classList.add('active');
    checkAdminAccess();
  }
}

function switchStaffSubTab(tab) {
  document.querySelectorAll('.staff-subtab').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.getElementById('staffTabDailyAch').classList.toggle('active', tab === 'daily-ach');
  document.getElementById('staffTabStaffForms').classList.toggle('active', tab === 'staff-forms');

  if (tab === 'staff-forms') {
    closeFormRunner('staff');
    renderFormsCards('staff');
  }
}

// =========================================================================
// 1. STAFF PORTAL: Daily Achievement & Operational Forms
// =========================================================================
function initStaffPortal() {
  const staffSelect = document.getElementById('staffSelect');
  if (!BOOTSTRAP.staffNames || BOOTSTRAP.staffNames.length === 0) {
    staffSelect.innerHTML = '<option value="">-- لا يوجد موظفون مضافون بعد (تتم إضافتهم من لوحة الإدارة) --</option>';
  } else {
    staffSelect.innerHTML = '<option value="">-- اختر اسمك من القائمة --</option>';
    BOOTSTRAP.staffNames.forEach(name => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      staffSelect.appendChild(opt);
    });
  }

  const savedStaff = localStorage.getItem('myStaffName');
  if (savedStaff && BOOTSTRAP.staffNames.includes(savedStaff)) {
    staffSelect.value = savedStaff;
  }

  const dateInput = document.getElementById('staffDate');
  if (!dateInput.value) dateInput.value = BOOTSTRAP.today;

  onStaffChanged();
  renderFormsCards('staff');
}

async function onStaffChanged() {
  const staff = document.getElementById('staffSelect').value;
  const date = document.getElementById('staffDate').value;
  const greeting = document.getElementById('staffGreeting');

  if (staff) {
    localStorage.setItem('myStaffName', staff);
    localStorage.setItem('myName', staff);
    greeting.innerHTML = `أهلاً بك <strong>${escapeHtml(staff)}</strong> 👋 يمكنك أدناه تدوين ملخص إنجازك اليومي ومهامك، أو الانتقال لتبويب «النماذج التشغيلية» لتعبئة النماذج الرسمية وتنزيلها.`;
    greeting.classList.remove('hidden');
  } else {
    greeting.classList.add('hidden');
  }

  loadStaffDataForDay(date, staff);
}

function onStaffDateChanged() {
  const staff = document.getElementById('staffSelect').value;
  const date = document.getElementById('staffDate').value;
  loadStaffDataForDay(date, staff);
}

async function loadStaffDataForDay(date, staff) {
  const readonlyBanner = document.getElementById('staffSlotsReadonlyBanner');
  if (!staff || !date) {
    readonlyBanner.classList.add('hidden');
    resetAchInputs();
    return;
  }

  try {
    const res = await api(`/api/staff/day?date=${encodeURIComponent(date)}&staff=${encodeURIComponent(staff)}`);
    const myItem = res.data;

    // Show read-only status of slots recorded by Admin/Supervisor
    readonlyBanner.classList.remove('hidden');
    if (myItem && myItem.attendance && myItem.attendance.total_slots > 0) {
      const att = myItem.attendance;
      const activeNames = [];
      (att.slots || []).forEach((on, idx) => {
        if (on) activeNames.push(BOOTSTRAP.slotNames[idx] || `الفترة ${idx + 1}`);
      });
      readonlyBanner.innerHTML = `
        <span>🗓️ <strong>فترات الدوام المسجلة لك اليوم:</strong> ${escapeHtml(activeNames.join(' ، '))}</span>
        <span class="badge badge-success">المجموع: ${formatSlotsCount(att.total_slots)}</span>
      `;
    } else if (myItem && myItem.attendance && (myItem.attendance.status === 'leave' || myItem.attendance.status === 'absent')) {
      const stTxt = myItem.attendance.status === 'leave' ? 'إجازة مسبقة' : 'غياب';
      readonlyBanner.innerHTML = `
        <span>🗓️ <strong>حالة الدوام المسجلة لك اليوم:</strong></span>
        <span class="badge badge-warning">${stTxt}</span>
      `;
    } else {
      readonlyBanner.innerHTML = `
        <span>ℹ️ يتم اعتماد جدول فترات الدوام اليومي من قِبل المشرف / الإدارة.</span>
        <span class="badge badge-neutral">لم تُسجّل فترات اليوم بعد</span>
      `;
    }

    if (myItem && myItem.achievement) {
      const ach = myItem.achievement;
      document.getElementById('achChallenges').value = ach.challenges || '';
      const prog = ach.rating_or_progress ?? 100;
      document.getElementById('achProgress').value = prog;
      document.getElementById('progressValBadge').textContent = `${prog}%`;

      if (Array.isArray(ach.summary_items) && ach.summary_items.length > 0) {
        renderAchItems(ach.summary_items);
      } else if (ach.summary) {
        const lines = String(ach.summary).split('\n').map(l => l.replace(/^[•\-\*]\s*/, '').trim()).filter(Boolean);
        if (lines.length > 0) {
          const parsed = lines.map(line => {
            const m = line.match(/\(([\d\.]+)\s*س.*?\)/);
            const hrs = m ? parseFloat(m[1]) : 0;
            const cleanText = line.replace(/\([\d\.]+\s*س.*?\)/, '').trim();
            return { text: cleanText || line, hours: hrs || Math.round(((ach.hours || 0) / lines.length) * 10) / 10 || 1 };
          });
          renderAchItems(parsed);
        } else {
          renderAchItems([{ text: ach.summary, hours: ach.hours || 1 }]);
        }
      } else {
        renderAchItems([]);
      }

      renderTaskItems(Array.isArray(ach.tasks) ? ach.tasks : []);
    } else {
      const draftKey = `draft_ach_${date}_${staff}`;
      const draftRaw = localStorage.getItem(draftKey);
      if (draftRaw) {
        try {
          const draft = JSON.parse(draftRaw);
          document.getElementById('achChallenges').value = draft.challenges || '';
          document.getElementById('achProgress').value = draft.rating_or_progress ?? 100;
          document.getElementById('progressValBadge').textContent = `${draft.rating_or_progress ?? 100}%`;
          renderAchItems(Array.isArray(draft.summary_items) ? draft.summary_items : []);
          renderTaskItems(draft.tasks || []);
        } catch (_) {
          resetAchInputs();
        }
      } else {
        resetAchInputs();
      }
    }
  } catch (err) {
    console.error('Error loading staff day:', err);
  }
}

function resetAchInputs() {
  const hiddenHours = document.getElementById('achHours');
  if (hiddenHours) hiddenHours.value = 0;
  renderAchItems([]);
  document.getElementById('achChallenges').value = '';
  document.getElementById('achProgress').value = 100;
  document.getElementById('progressValBadge').textContent = '100%';
  document.getElementById('tasksContainer').innerHTML = '';
  addTaskRow();
}

function onProgressSlider(val) {
  document.getElementById('progressValBadge').textContent = `${val}%`;
}

// ==============================================
// 1.1 ACHIEVEMENT ITEMS
// ==============================================
function addAchItemRow(data = {}) {
  const container = document.getElementById('achItemsContainer');
  if (!container) return;
  const idx = container.children.length + 1;

  const row = document.createElement('div');
  row.className = 'ach-item-card';

  const textVal = data.text || data.title || '';
  const hoursVal = (data.hours !== undefined && data.hours !== null && data.hours !== '') ? Number(data.hours) : '';

  const predefined = ['0.5', '1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5', '6', '7', '8'];
  const isPredefined = predefined.includes(String(hoursVal));
  const selectVal = isPredefined ? String(hoursVal) : (hoursVal ? 'custom' : '');

  row.innerHTML = `
    <div class="ach-item-main">
      <span class="ach-item-idx">${idx}.</span>
      <input type="text" class="form-control ach-item-text" placeholder="اكتب ما أنجزته هنا (مثال: تجهيز التقرير التشغيلي ومراجعة المخرجات)..." value="${escapeHtml(textVal)}" required>
      <div class="ach-hours-picker-wrap" title="اختر أو حدد عدد الساعات المستغرقة">
        <span class="ach-hours-icon">⏱️</span>
        <select class="form-control ach-hours-select" onchange="onAchItemSelectHours(this)">
          <option value="">اختر الساعات *</option>
          <option value="0.5" ${selectVal === '0.5' ? 'selected' : ''}>0.5 ساعة (30 د)</option>
          <option value="1" ${selectVal === '1' ? 'selected' : ''}>1 ساعة</option>
          <option value="1.5" ${selectVal === '1.5' ? 'selected' : ''}>1.5 ساعة</option>
          <option value="2" ${selectVal === '2' ? 'selected' : ''}>2 ساعة</option>
          <option value="2.5" ${selectVal === '2.5' ? 'selected' : ''}>2.5 ساعة</option>
          <option value="3" ${selectVal === '3' ? 'selected' : ''}>3 ساعات</option>
          <option value="3.5" ${selectVal === '3.5' ? 'selected' : ''}>3.5 ساعة</option>
          <option value="4" ${selectVal === '4' ? 'selected' : ''}>4 ساعات</option>
          <option value="4.5" ${selectVal === '4.5' ? 'selected' : ''}>4.5 ساعة</option>
          <option value="5" ${selectVal === '5' ? 'selected' : ''}>5 ساعات</option>
          <option value="6" ${selectVal === '6' ? 'selected' : ''}>6 ساعات</option>
          <option value="7" ${selectVal === '7' ? 'selected' : ''}>7 ساعات</option>
          <option value="8" ${selectVal === '8' ? 'selected' : ''}>8 ساعات</option>
          <option value="custom" ${selectVal === 'custom' ? 'selected' : ''}>أخرى (يدوي)...</option>
        </select>
        <input type="number" step="0.25" min="0.1" max="24" class="form-control ach-hours-custom ${selectVal === 'custom' ? '' : 'hidden'}" placeholder="ساعات *" value="${selectVal === 'custom' ? hoursVal : ''}" oninput="recalcAchItemsTotalHours()">
        <span class="ach-hours-unit">س</span>
      </div>
      <button type="button" class="ach-item-delete-btn" onclick="removeAchItemRow(this)" title="حذف هذا الإنجاز">&times;</button>
    </div>
  `;

  container.appendChild(row);
  reIndexAchItems();
  recalcAchItemsTotalHours();
}

function onAchItemSelectHours(selectEl) {
  const wrap = selectEl.closest('.ach-hours-picker-wrap');
  const customInp = wrap.querySelector('.ach-hours-custom');
  if (selectEl.value === 'custom') {
    customInp.classList.remove('hidden');
    customInp.focus();
  } else {
    customInp.classList.add('hidden');
    customInp.value = '';
  }
  recalcAchItemsTotalHours();
  saveLocalAchDraft();
}

function removeAchItemRow(btn) {
  const row = btn.closest('.ach-item-card');
  if (row) row.remove();
  const container = document.getElementById('achItemsContainer');
  if (container && container.children.length === 0) {
    addAchItemRow();
  } else {
    reIndexAchItems();
    recalcAchItemsTotalHours();
  }
  saveLocalAchDraft();
}

function reIndexAchItems() {
  const container = document.getElementById('achItemsContainer');
  if (!container) return;
  Array.from(container.children).forEach((child, i) => {
    const idxEl = child.querySelector('.ach-item-idx');
    if (idxEl) idxEl.textContent = `${i + 1}.`;
  });
}

function recalcAchItemsTotalHours() {
  const container = document.getElementById('achItemsContainer');
  if (!container) return;
  let total = 0;
  container.querySelectorAll('.ach-item-card').forEach(row => {
    const sel = row.querySelector('.ach-hours-select');
    const customInp = row.querySelector('.ach-hours-custom');
    let hrs = 0;
    if (sel && sel.value === 'custom') {
      hrs = parseFloat(customInp ? customInp.value : 0) || 0;
    } else if (sel) {
      hrs = parseFloat(sel.value) || 0;
    }
    total += hrs;
  });
  total = Math.round(total * 100) / 100;

  const hiddenHours = document.getElementById('achHours');
  if (hiddenHours) hiddenHours.value = total;
  const badge = document.getElementById('achTotalHoursBadge');
  if (badge) badge.textContent = `الإجمالي: ${total} س`;
}

function collectAchItemsData() {
  const container = document.getElementById('achItemsContainer');
  if (!container) return [];
  const items = [];
  container.querySelectorAll('.ach-item-card').forEach(row => {
    const text = (row.querySelector('.ach-item-text')?.value || '').trim();
    const sel = row.querySelector('.ach-hours-select');
    const customInp = row.querySelector('.ach-hours-custom');
    let hours = 0;
    if (sel && sel.value === 'custom') {
      hours = parseFloat(customInp ? customInp.value : 0) || 0;
    } else if (sel) {
      hours = parseFloat(sel.value) || 0;
    }
    if (text || hours > 0) {
      items.push({ text, hours });
    }
  });
  return items;
}

function renderAchItems(items) {
  const container = document.getElementById('achItemsContainer');
  if (!container) return;
  container.innerHTML = '';
  if (!items || items.length === 0) {
    addAchItemRow();
    return;
  }
  items.forEach(it => addAchItemRow(it));
  recalcAchItemsTotalHours();
}

function addTaskRow(data = {}) {
  const container = document.getElementById('tasksContainer');
  const idx = container.children.length + 1;
  const item = document.createElement('div');
  item.className = 'task-item';
  const defaultStatus = data.status || 'completed';
  const hoursVal = (data.hours !== undefined && data.hours !== null && data.hours !== '') ? data.hours : '';

  item.innerHTML = `
    <div class="task-top-row">
      <span class="task-idx">${idx}.</span>
      <input type="text" class="form-control task-input" placeholder="اسم المهمة أو البند المنجز..." value="${escapeHtml(data.title || '')}">
      <div class="task-hours-wrap" title="عدد ساعات المهمة">
        <span class="task-hours-icon">⏱️</span>
        <input type="number" step="0.25" min="0.1" max="24" class="form-control task-hours-input" placeholder="الساعات" value="${hoursVal}">
        <span class="task-hours-unit">س</span>
      </div>
      <button type="button" class="task-delete-btn" onclick="removeTaskRow(this)" title="حذف المهمة">&times;</button>
    </div>
    <div class="task-bottom-row">
      <div class="status-chips-group">
        <button type="button" class="status-chip completed ${defaultStatus === 'completed' ? 'active' : ''}" onclick="pickStatus(this)">✓ مكتمل</button>
        <button type="button" class="status-chip in_progress ${defaultStatus === 'in_progress' ? 'active' : ''}" onclick="pickStatus(this)">⏳ قيد التنفيذ</button>
        <button type="button" class="status-chip pending ${defaultStatus === 'pending' ? 'active' : ''}" onclick="pickStatus(this)">⚠️ معلق</button>
      </div>
      <input type="text" class="form-control task-note-input" placeholder="ملاحظة إضافية عن البند (اختياري)..." value="${escapeHtml(data.notes || '')}">
    </div>
  `;

  container.appendChild(item);
  reIndexTasks();
}

function removeTaskRow(btn) {
  const row = btn.closest('.task-item');
  if (row) row.remove();
  reIndexTasks();
  saveLocalAchDraft();
}

function reIndexTasks() {
  const container = document.getElementById('tasksContainer');
  Array.from(container.children).forEach((child, i) => {
    const idxEl = child.querySelector('.task-idx');
    if (idxEl) idxEl.textContent = `${i + 1}.`;
  });
}

function pickStatus(btn) {
  const group = btn.closest('.status-chips-group');
  group.querySelectorAll('.status-chip').forEach(c => c.classList.remove('active'));
  btn.classList.add('active');
  saveLocalAchDraft();
}

function renderTaskItems(tasks) {
  const container = document.getElementById('tasksContainer');
  container.innerHTML = '';
  if (!tasks || tasks.length === 0) {
    addTaskRow();
    return;
  }
  tasks.forEach(t => addTaskRow(t));
}

function collectTasksData() {
  const container = document.getElementById('tasksContainer');
  const tasks = [];
  container.querySelectorAll('.task-item').forEach(item => {
    const title = item.querySelector('.task-input').value.trim();
    if (!title) return;
    const hours = parseFloat(item.querySelector('.task-hours-input')?.value) || 0;
    const activeChip = item.querySelector('.status-chip.active');
    const status = activeChip
      ? activeChip.classList.contains('completed')
        ? 'completed'
        : activeChip.classList.contains('in_progress')
        ? 'in_progress'
        : 'pending'
      : 'completed';
    const notes = item.querySelector('.task-note-input').value.trim();
    tasks.push({ title, hours, status, notes });
  });
  return tasks;
}

async function saveStaffAchievementOnly() {
  const staff = document.getElementById('staffSelect').value;
  const date = document.getElementById('staffDate').value;
  const challenges = document.getElementById('achChallenges').value.trim();
  const rating_or_progress = parseInt(document.getElementById('achProgress').value, 10);

  const achItems = collectAchItemsData();
  const tasks = collectTasksData() || [];

  if (!staff) {
    toast('يرجى اختيار اسم الموظف أولاً', true);
    document.getElementById('staffSelect').focus();
    return;
  }
  if (!date) {
    toast('يرجى تحديد التاريخ', true);
    return;
  }
  if (!achItems || achItems.length === 0) {
    toast('يرجى إضافة بند إنجاز واحد على الأقل', true);
    return;
  }
  for (let i = 0; i < achItems.length; i++) {
    const it = achItems[i];
    if (!it.text) {
      toast(`يرجى كتابة نص الإنجاز للبند رقم ${i + 1}`, true);
      return;
    }
    if (!it.hours || it.hours <= 0) {
      toast(`يرجى اختيار أو كتابة عدد الساعات للبند رقم ${i + 1} ("${it.text}")`, true);
      return;
    }
  }

  const totalAchHours = Math.round(achItems.reduce((acc, it) => acc + it.hours, 0) * 100) / 100;

  for (let i = 0; i < tasks.length; i++) {
    if (tasks[i].title && (!tasks[i].hours || tasks[i].hours <= 0)) {
      toast(`يرجى تحديد عدد الساعات للمهمة: "${tasks[i].title}"`, true);
      return;
    }
  }

  const btn = document.getElementById('saveStaffAchBtn');
  btn.disabled = true;
  btn.innerHTML = '<span>⏳</span> جاري الحفظ...';

  try {
    await api('/api/achievement', {
      method: 'POST',
      body: {
        date,
        staff_name: staff,
        summary_items: achItems,
        challenges,
        rating_or_progress,
        hours: totalAchHours,
        tasks
      }
    });

    localStorage.removeItem(`draft_ach_${date}_${staff}`);
    toast('تم حفظ الإنجاز اليومي والمهام بنجاح! ✓');
  } catch (err) {
    toast(err.message || 'فشل الحفظ', true);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span>💾</span> حفظ الإنجاز اليومي والمهام';
  }
}

function setupAutosaveAchDraft() {
  ['achChallenges', 'achProgress'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', saveLocalAchDraft);
  });
  const achCont = document.getElementById('achItemsContainer');
  if (achCont) {
    achCont.addEventListener('input', () => {
      recalcAchItemsTotalHours();
      saveLocalAchDraft();
    });
  }
  const tc = document.getElementById('tasksContainer');
  if (tc) tc.addEventListener('input', saveLocalAchDraft);
}

function saveLocalAchDraft() {
  const staff = document.getElementById('staffSelect').value;
  const date = document.getElementById('staffDate').value;
  if (!staff || !date) return;
  const draft = {
    summary_items: collectAchItemsData(),
    challenges: document.getElementById('achChallenges').value,
    rating_or_progress: document.getElementById('achProgress').value,
    tasks: collectTasksData()
  };
  try {
    localStorage.setItem(`draft_ach_${date}_${staff}`, JSON.stringify(draft));
  } catch (_) {}
}

// =========================================================================
// 2. ADMIN & SUPERVISOR PORTAL
// =========================================================================
async function checkAdminAccess() {
  try {
    const res = await api('/api/me');
    if (res.isAdmin) {
      BOOTSTRAP.isAdmin = true;
      BOOTSTRAP.defaultPassword = Boolean(res.defaultPassword);
      showAdminContent();
    } else {
      showAdminGate();
    }
  } catch (_) {
    showAdminGate();
  }
}

function showAdminGate() {
  document.getElementById('adminLoginGate').classList.remove('hidden');
  document.getElementById('adminContent').classList.add('hidden');
  setTimeout(() => document.getElementById('adminPasswordInput').focus(), 50);
}

function showAdminContent() {
  document.getElementById('adminLoginGate').classList.add('hidden');
  document.getElementById('adminContent').classList.remove('hidden');
  document.getElementById('defaultPwWarning').classList.toggle('hidden', !BOOTSTRAP.defaultPassword);

  const mPicker = document.getElementById('adminMonthPicker');
  if (!mPicker.value) mPicker.value = BOOTSTRAP.thisMonth;

  const exPicker = document.getElementById('exportMonthPicker');
  if (!exPicker.value) exPicker.value = BOOTSTRAP.thisMonth;

  const prPicker = document.getElementById('printDatePicker');
  if (!prPicker.value) prPicker.value = BOOTSTRAP.today;

  loadAdminSchedule();
  renderFormsCards('supervisor');
}

async function handleAdminLogin(e) {
  e.preventDefault();
  const pw = document.getElementById('adminPasswordInput').value;
  if (!pw) return;

  try {
    const res = await api('/api/login', {
      method: 'POST',
      body: { password: pw }
    });
    if (res.token) {
      localStorage.setItem('adminToken', res.token);
      BOOTSTRAP.isAdmin = true;
      BOOTSTRAP.defaultPassword = Boolean(res.defaultPassword);
      document.getElementById('adminPasswordInput').value = '';
      toast('مرحباً بك في لوحة المشرف والإدارة 👋');
      showAdminContent();
    }
  } catch (err) {
    toast(err.message || 'كلمة المرور غير صحيحة', true);
  }
}

async function handleAdminLogout() {
  try {
    await api('/api/logout', { method: 'POST' });
  } catch (_) {}
  localStorage.removeItem('adminToken');
  BOOTSTRAP.isAdmin = false;
  showAdminGate();
  toast('تم تسجيل الخروج بنجاح');
}

function switchAdminTab(subTab) {
  document.querySelectorAll('.admin-subtab').forEach(b => {
    b.classList.toggle('active', b.dataset.sub === subTab);
  });
  document.querySelectorAll('.subtab-content').forEach(c => {
    c.classList.remove('active');
  });

  if (subTab === 'sched') {
    document.getElementById('subTabSched').classList.add('active');
    loadAdminSchedule();
  } else if (subTab === 'ach') {
    document.getElementById('subTabAch').classList.add('active');
    loadAdminAchievements();
  } else if (subTab === 'sup-forms') {
    document.getElementById('subTabSupForms').classList.add('active');
    closeFormRunner('supervisor');
    renderFormsCards('supervisor');
  } else if (subTab === 'archive') {
    document.getElementById('subTabArchive').classList.add('active');
    loadArchiveSubmissions();
  } else if (subTab === 'settings') {
    document.getElementById('subTabSettings').classList.add('active');
    loadSettingsTab();
  }
}

// =========================================================================
// ADMIN TAB 1: Monthly Slot Attendance Schedule
// =========================================================================
async function loadAdminSchedule() {
  const month = document.getElementById('adminMonthPicker').value || BOOTSTRAP.thisMonth;
  try {
    const data = await api(`/api/schedule?month=${encodeURIComponent(month)}`, { requireAuth: true });
    currentAdminSchedule = data;
    BOOTSTRAP.staffNames = data.staffNames || BOOTSTRAP.staffNames;
    BOOTSTRAP.offDays = data.offDays || BOOTSTRAP.offDays;

    const daySelect = document.getElementById('adminDaySelect');
    daySelect.innerHTML = '';

    const workingDays = (data.days || []).filter(d => !data.offDays.includes(d.dayIndex));
    workingDays.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.iso;
      const attMap = data.attendance[d.iso] || {};
      const attendedStaffCount = Object.values(attMap).filter(a => a.total_slots > 0).length;
      const totalSlotsOnDay = Object.values(attMap).reduce((sum, a) => sum + (a.total_slots || 0), 0);
      opt.textContent = `${d.dayName} ${d.iso}${attendedStaffCount > 0 ? ` — ✓ (${attendedStaffCount} موظفين • ${formatSlotsCount(totalSlotsOnDay)})` : ''}`;
      daySelect.appendChild(opt);
    });

    if (!currentAdminDay || !workingDays.some(d => d.iso === currentAdminDay)) {
      const hasToday = workingDays.some(d => d.iso === BOOTSTRAP.today);
      currentAdminDay = hasToday ? BOOTSTRAP.today : (workingDays[0] ? workingDays[0].iso : null);
    }

    if (currentAdminDay) {
      daySelect.value = currentAdminDay;
    }

    renderAdminDaySlotsTable();
    renderMonthTotals(data.totals);
  } catch (err) {
    toast(err.message, true);
  }
}

function changeAdminMonth(step) {
  const picker = document.getElementById('adminMonthPicker');
  const [y, m] = picker.value.split('-').map(Number);
  const dt = new Date(y, m - 1 + step, 1);
  picker.value = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
  loadAdminSchedule();
}

function stepAdminDay(step) {
  const select = document.getElementById('adminDaySelect');
  const nextIdx = select.selectedIndex + step;
  if (nextIdx >= 0 && nextIdx < select.options.length) {
    select.selectedIndex = nextIdx;
    onAdminDayChanged();
  }
}

function onAdminDayChanged() {
  currentAdminDay = document.getElementById('adminDaySelect').value;
  renderAdminDaySlotsTable();
}

function renderAdminDaySlotsTable() {
  if (!currentAdminSchedule || !currentAdminDay) return;
  const slotCount = BOOTSTRAP.slotCount || 6;
  const dayObj = currentAdminSchedule.days.find(d => d.iso === currentAdminDay);
  document.getElementById('currentDayTitle').textContent = `جدول فترات الدوام اليومي: ${dayObj ? dayObj.dayName : ''} (${currentAdminDay})`;

  const tbody = document.getElementById('dayAttendanceTbody');
  tbody.innerHTML = '';

  if (!currentAdminSchedule.staffNames || currentAdminSchedule.staffNames.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align:center;padding:30px;color:var(--text-muted)">
          لا يوجد موظفون مضافون بعد. اضغط على زر <strong>«✏️ تعديل قائمة الأسماء»</strong> بأعلى الجدول لإضافة أسماء الموظفين.
        </td>
      </tr>
    `;
    updateDaySummaryFooter();
    return;
  }

  const dayAttMap = currentAdminSchedule.attendance[currentAdminDay] || {};

  currentAdminSchedule.staffNames.forEach(name => {
    const att = dayAttMap[name] || {
      slots: Array(slotCount).fill(false),
      total_slots: 0,
      notes: '',
      status: 'present'
    };
    const slots = Array.isArray(att.slots) && att.slots.length === slotCount
      ? [...att.slots]
      : Array.from({ length: slotCount }, (_, i) => Boolean(att.slots && att.slots[i]));
    const isOffStatus = att.status === 'leave' || att.status === 'absent';

    const tr = document.createElement('tr');
    tr.dataset.staff = name;

    const slotButtonsHtml = slots.map((isOn, idx) => {
      const sNum = idx + 1;
      const sName = BOOTSTRAP.slotNames[idx] || `الفترة ${sNum}`;
      const sShort = BOOTSTRAP.slotShortNames[idx] || `${sNum}`;
      const activeClass = isOn && !isOffStatus ? 'active' : '';
      return `
        <button
          type="button"
          class="slot-btn ${activeClass}"
          data-slot="${idx}"
          title="${escapeHtml(sName)}"
          ${isOffStatus ? 'disabled' : ''}
          onclick="toggleStaffSlotBtn(this)"
        >
          <span class="p-num">${isOn && !isOffStatus ? '✓ ' : ''}${sNum}</span>
          <span class="p-lbl">${escapeHtml(sShort)}</span>
        </button>
      `;
    }).join('');

    const count = isOffStatus ? 0 : slots.filter(Boolean).length;
    const chipClass = count === slotCount ? 'full-day' : count > 0 ? 'has-slots' : '';

    tr.innerHTML = `
      <td><strong>${escapeHtml(name)}</strong></td>
      <td>
        <div class="slots-grid-row">
          ${slotButtonsHtml}
        </div>
      </td>
      <td>
        <div class="row-quick-actions">
          <button type="button" class="btn-mini" onclick="setRowAllSlots(this, true)" title="تحديد جميع الفترات">الكل (${slotCount})</button>
          <button type="button" class="btn-mini" onclick="setRowAllSlots(this, false)" title="مسح الفترات">مسح</button>
        </div>
      </td>
      <td style="text-align:center">
        <span class="slots-count-chip ${chipClass}">${formatSlotsCount(count)}</span>
      </td>
      <td>
        <select class="form-control att-status" style="padding:6px 8px;font-size:13px" onchange="onRowStatusChanged(this)">
          <option value="present" ${att.status === 'present' ? 'selected' : ''}>حاضر</option>
          <option value="late" ${att.status === 'late' ? 'selected' : ''}>تأخير مبرر</option>
          <option value="leave" ${att.status === 'leave' ? 'selected' : ''}>إجازة</option>
          <option value="absent" ${att.status === 'absent' ? 'selected' : ''}>غياب</option>
        </select>
      </td>
      <td>
        <input type="text" class="form-control att-note" style="padding:6px 10px;font-size:13px" placeholder="ملاحظة..." value="${escapeHtml(att.notes || '')}">
      </td>
    `;
    tbody.appendChild(tr);
  });

  updateDaySummaryFooter();
}

function toggleStaffSlotBtn(btn) {
  if (btn.disabled) return;
  const isNowActive = !btn.classList.contains('active');
  btn.classList.toggle('active', isNowActive);
  const idx = Number(btn.dataset.slot);
  const sNum = idx + 1;
  const numSpan = btn.querySelector('.p-num');
  if (numSpan) numSpan.textContent = `${isNowActive ? '✓ ' : ''}${sNum}`;

  recalcRowSlots(btn.closest('tr'));
}

function setRowAllSlots(btn, checkAll) {
  const tr = btn.closest('tr');
  const statusSel = tr.querySelector('.att-status');
  if (checkAll && (statusSel.value === 'leave' || statusSel.value === 'absent')) {
    statusSel.value = 'present';
  }
  tr.querySelectorAll('.slot-btn').forEach((sBtn, idx) => {
    sBtn.disabled = false;
    sBtn.classList.toggle('active', checkAll);
    const numSpan = sBtn.querySelector('.p-num');
    if (numSpan) numSpan.textContent = `${checkAll ? '✓ ' : ''}${idx + 1}`;
  });
  recalcRowSlots(tr);
}

function onRowStatusChanged(selectEl) {
  const tr = selectEl.closest('tr');
  const status = selectEl.value;
  const isOff = status === 'leave' || status === 'absent';
  tr.querySelectorAll('.slot-btn').forEach((sBtn, idx) => {
    if (isOff) {
      sBtn.classList.remove('active');
      sBtn.disabled = true;
      const numSpan = sBtn.querySelector('.p-num');
      if (numSpan) numSpan.textContent = `${idx + 1}`;
    } else {
      sBtn.disabled = false;
    }
  });
  recalcRowSlots(tr);
}

function recalcRowSlots(tr) {
  const slotCount = BOOTSTRAP.slotCount || 6;
  const count = tr.querySelectorAll('.slot-btn.active').length;
  const chip = tr.querySelector('.slots-count-chip');
  chip.textContent = formatSlotsCount(count);
  chip.className = 'slots-count-chip ' + (count === slotCount ? 'full-day' : count > 0 ? 'has-slots' : '');
  updateDaySummaryFooter();
}

function markAllStaffAllSlots(checkAll) {
  const tbody = document.getElementById('dayAttendanceTbody');
  tbody.querySelectorAll('tr[data-staff]').forEach(tr => {
    const statusSel = tr.querySelector('.att-status');
    if (checkAll && (statusSel.value === 'leave' || statusSel.value === 'absent')) {
      statusSel.value = 'present';
    }
    tr.querySelectorAll('.slot-btn').forEach((sBtn, idx) => {
      sBtn.disabled = false;
      sBtn.classList.toggle('active', checkAll);
      const numSpan = sBtn.querySelector('.p-num');
      if (numSpan) numSpan.textContent = `${checkAll ? '✓ ' : ''}${idx + 1}`;
    });
    recalcRowSlots(tr);
  });
}

function updateDaySummaryFooter() {
  const tbody = document.getElementById('dayAttendanceTbody');
  let totalStaffPresent = 0;
  let totalSlotsDay = 0;
  tbody.querySelectorAll('tr[data-staff]').forEach(tr => {
    const c = tr.querySelectorAll('.slot-btn.active').length;
    if (c > 0) totalStaffPresent++;
    totalSlotsDay += c;
  });
  const el = document.getElementById('daySummaryStats');
  if (el) {
    el.innerHTML = `إجمالي اليوم المحدد: <strong>${totalStaffPresent}</strong> موظفين حاضرين — مجموع الفترات المنفذة اليوم: <strong>${formatSlotsCount(totalSlotsDay)}</strong>`;
  }
}

async function saveAdminDayAttendance() {
  if (!currentAdminDay) return;
  const tbody = document.getElementById('dayAttendanceTbody');
  const entries = [];

  tbody.querySelectorAll('tr[data-staff]').forEach(tr => {
    const staff_name = tr.dataset.staff;
    const slots = Array.from(tr.querySelectorAll('.slot-btn')).map(b => b.classList.contains('active'));
    const status = tr.querySelector('.att-status').value;
    const notes = tr.querySelector('.att-note').value.trim();
    entries.push({ staff_name, slots, status, notes });
  });

  try {
    await api('/api/attendance/bulk', {
      method: 'POST',
      body: { date: currentAdminDay, entries },
      requireAuth: true
    });
    toast('تم حفظ جدول فترات اليوم وتحديث المجاميع بنجاح! ✓');
    loadAdminSchedule();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderMonthTotals(totals) {
  const container = document.getElementById('monthTotalsContainer');
  container.innerHTML = '';
  const month = document.getElementById('adminMonthPicker').value || BOOTSTRAP.thisMonth;
  document.getElementById('monthTotalsBadge').textContent = `شهر ${month}`;

  const entries = Object.entries(totals || {});
  if (entries.length === 0) {
    container.innerHTML = '<p class="muted">لا توجد بيانات دوام مسجلة لهذا الشهر بعد.</p>';
    return;
  }

  entries.forEach(([name, data]) => {
    const card = document.createElement('div');
    card.className = 'total-chip-card';
    card.innerHTML = `
      <div>
        <strong>${escapeHtml(name)}</strong>
        <div style="font-size:12px;color:var(--text-muted)">داوم ${data.days_attended || 0} يوم عمل</div>
      </div>
      <span class="tot-val">${formatSlotsCount(data.total_slots || 0)}</span>
    `;
    container.appendChild(card);
  });
}

function downloadMonthlyScheduleExcel() {
  const month = document.getElementById('adminMonthPicker').value || BOOTSTRAP.thisMonth;
  const tok = localStorage.getItem('adminToken') || '';
  window.location.href = `/api/export/excel?month=${encodeURIComponent(month)}&adminToken=${encodeURIComponent(tok)}`;
}

// =========================================================================
// ADMIN TAB 2: Daily Achievements Log
// =========================================================================
async function loadAdminAchievements() {
  const date = document.getElementById('achFilterDate').value;
  const staff = document.getElementById('achFilterStaff').value;
  const month = document.getElementById('adminMonthPicker').value || BOOTSTRAP.thisMonth;

  const filterSel = document.getElementById('achFilterStaff');
  const currentVal = filterSel.value || 'all';
  filterSel.innerHTML = '<option value="all">كل الموظفين</option>';
  BOOTSTRAP.staffNames.forEach(name => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    filterSel.appendChild(opt);
  });
  filterSel.value = currentVal;

  let url = `/api/achievements?month=${encodeURIComponent(month)}`;
  if (date) url += `&date=${encodeURIComponent(date)}`;
  if (staff && staff !== 'all') url += `&staff=${encodeURIComponent(staff)}`;

  const printSub = document.getElementById('printHeaderSub');
  if (printSub) {
    printSub.textContent = date ? `التاريخ: ${date}` : `الشهر: ${month}`;
  }

  try {
    const res = await api(url, { requireAuth: true });
    renderAchievementsList(res.data || []);
  } catch (err) {
    toast(err.message, true);
  }
}

function clearAchFilters() {
  document.getElementById('achFilterDate').value = '';
  document.getElementById('achFilterStaff').value = 'all';
  loadAdminAchievements();
}

function renderAchievementsList(list) {
  const container = document.getElementById('achievementsListContainer');
  container.innerHTML = '';

  if (!list || list.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align:center;padding:40px;">
        <span style="font-size:38px">📭</span>
        <h4 style="margin-top:10px;">لا توجد سجلات إنجاز مطابقة للبحث</h4>
        <p class="muted">لم يتم إدخال إنجازات في الفترة المحددة بعد.</p>
      </div>
    `;
    return;
  }

  list.forEach(ach => {
    const dt = new Date(`${ach.date}T12:00:00`);
    const dayName = WEEKDAYS[dt.getDay()] || '';
    const att = ach.attendance;
    const slotsBadge = att && att.total_slots > 0
      ? `<span class="badge badge-success">🗓️ الدوام: ${formatSlotsCount(att.total_slots)} (الفترات: ${att.slots_numbers})</span>`
      : `<span class="badge badge-neutral">🗓️ لم تُسجّل فترات</span>`;

    let summaryHtml = '';
    if (Array.isArray(ach.summary_items) && ach.summary_items.length > 0) {
      summaryHtml = `
        <div class="ach-summary-text">
          <strong>بنود الإنجاز لليوم:</strong>
          <ul class="ach-summary-items-list" style="margin:6px 0 0 0; padding-right:20px; list-style-type:circle;">
            ${ach.summary_items.map(it => `
              <li style="margin-bottom:4px;">
                <strong>${escapeHtml(it.text)}</strong>
                <span class="badge badge-neutral" style="font-weight:700;font-size:11px;margin-right:6px;">⏱️ ${it.hours} س</span>
              </li>
            `).join('')}
          </ul>
        </div>
      `;
    } else {
      summaryHtml = `
        <div class="ach-summary-text">
          <strong>الملخص العام:</strong> ${escapeHtml(ach.summary || '-')}
        </div>
      `;
    }

    let tasksHtml = '';
    if (Array.isArray(ach.tasks) && ach.tasks.length > 0) {
      tasksHtml = `
        <div style="margin-top:10px;">
          <strong style="font-size:12px;color:var(--text-muted);display:block;margin-bottom:4px;">المهام التفصيلية:</strong>
          <ul class="ach-tasks-list">
            ${ach.tasks.map(t => {
              const stMap = {
                completed: '<span class="badge badge-success">✓ مكتمل</span>',
                in_progress: '<span class="badge badge-primary">⏳ قيد التنفيذ</span>',
                pending: '<span class="badge badge-warning">⚠️ معلق</span>'
              };
              const hoursBadge = (t.hours !== undefined && t.hours !== null && t.hours !== '')
                ? `<span class="badge badge-neutral" style="font-weight:700;font-size:11px;">⏱️ ${t.hours} س</span>`
                : '';
              return `
                <li class="ach-task-row">
                  ${stMap[t.status] || ''}
                  <strong>${escapeHtml(t.title)}</strong>
                  ${hoursBadge}
                  ${t.notes ? `<span class="muted">(${escapeHtml(t.notes)})</span>` : ''}
                </li>
              `;
            }).join('')}
          </ul>
        </div>
      `;
    }

    const card = document.createElement('div');
    card.className = 'ach-card';
    card.innerHTML = `
      <div class="ach-card-header">
        <div class="ach-card-staff">
          <h4>${escapeHtml(ach.staff_name)}</h4>
          <span class="badge badge-neutral">📅 ${dayName} ${ach.date}</span>
          ${slotsBadge}
        </div>
        <div class="ach-card-meta">
          <span class="badge badge-primary">إنجاز الخطة: ${ach.rating_or_progress ?? 100}%</span>
          <button class="btn btn-outline small no-print" style="color:var(--danger);border-color:transparent" onclick="deleteAchRecord(${ach.id})">حذف 🗑️</button>
        </div>
      </div>
      ${summaryHtml}
      ${tasksHtml}
      ${ach.challenges ? `
        <div class="ach-challenges-box">
          <strong>معوقات أو ملاحظات:</strong> ${escapeHtml(ach.challenges)}
        </div>
      ` : ''}
    `;
    container.appendChild(card);
  });
}

async function deleteAchRecord(id) {
  if (!confirm('هل أنت متأكد من حذف سجل الإنجاز هذا نهائياً؟')) return;
  try {
    await api(`/api/achievements/${id}`, { method: 'DELETE', requireAuth: true });
    toast('تم حذف السجل');
    loadAdminAchievements();
  } catch (err) {
    toast(err.message, true);
  }
}

// =========================================================================
// 3. ADMINISTRATIVE FORMS (Staff Forms & Supervisor Forms)
// =========================================================================
function renderFormsCards(group) {
  const containerId = group === 'staff' ? 'staffFormsCards' : 'supFormsCards';
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';

  const formsList = (BOOTSTRAP.forms || []).filter(f => f.group === group);

  if (group === 'supervisor') {
    const schedCard = h('div', {
      class: 'fcard sup',
      onclick: () => switchAdminTab('sched')
    },
      h('div', { class: 'ic' }, '🗓️'),
      h('h3', {}, 'جدول الدوام الشهري بالفترات'),
      h('p', {}, 'تسجيل حضور الموظفين بنظام الفترات اليومية التفاعلي وتصدير تقارير Excel الشهرية.'),
      h('div', { class: 'fcard-foot' },
        h('span', { class: 'badge badge-sup' }, 'جدول الدوام المباشر'),
        h('span', {}, 'فتح الجدول ←')
      )
    );
    container.appendChild(schedCard);
  }

  formsList.forEach(f => {
    const card = h('div', {
      class: `fcard ${f.group === 'supervisor' ? 'sup' : 'staff'}`,
      onclick: () => openFormRunner(f.id, group)
    },
      h('div', { class: 'ic' }, f.icon),
      h('h3', {}, f.title),
      h('p', {}, f.desc),
      h('div', { class: 'fcard-foot' },
        h('span', { class: `badge ${f.group === 'supervisor' ? 'badge-sup' : 'badge-primary'}` }, f.group === 'supervisor' ? 'نموذج إشرافي' : 'متاح للموظفين'),
        h('span', {}, 'تعبئة وتنزيل Excel ←')
      )
    );
    container.appendChild(card);
  });
}

function closeFormRunner(group) {
  if (group === 'staff') {
    document.getElementById('staffFormsGridWrap').classList.remove('hidden');
    const runner = document.getElementById('staffFormRunner');
    runner.classList.add('hidden');
    runner.innerHTML = '';
  } else {
    document.getElementById('supFormsGridWrap').classList.remove('hidden');
    const runner = document.getElementById('supFormRunner');
    runner.classList.add('hidden');
    runner.innerHTML = '';
  }
}

function initFormData(form) {
  const d = {};
  for (const f of form.fields) {
    if (f.default === 'today') d[f.key] = BOOTSTRAP.today;
    else if (f.default === 'thisMonth') d[f.key] = BOOTSTRAP.thisMonth;
    else if (f.default !== undefined) d[f.key] = f.default;

    if (f.type === 'statusTable') d[f.key] = f.rows.map(() => ({ v: '', n: '' }));
    if (f.type === 'dayGrid') d[f.key] = f.rows.map(() => Array(f.days).fill(false));
    if (f.type === 'textTable') d[f.key] = f.rows.map(() => ({}));
    if (f.type === 'repeatTable') d[f.key] = [{}];
    if (f.type === 'multicheck') d[f.key] = [];
    if (f.type === 'participants') d[f.key] = [];
  }
  return d;
}

function openFormRunner(formId, targetGroup, editSubmission = null) {
  const form = (BOOTSTRAP.forms || []).find(f => f.id === formId);
  if (!form) return;

  const isStaffView = targetGroup === 'staff';
  const gridWrap = document.getElementById(isStaffView ? 'staffFormsGridWrap' : 'supFormsGridWrap');
  const runner = document.getElementById(isStaffView ? 'staffFormRunner' : 'supFormRunner');

  gridWrap.classList.add('hidden');
  runner.classList.remove('hidden');
  runner.innerHTML = '';

  const draftKey = editSubmission ? null : `unified_draft:${form.id}`;
  let data = null;
  let restored = false;
  let savedDraftName = '';

  if (editSubmission) {
    data = Object.assign(initFormData(form), editSubmission.data || {});
  } else {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) || 'null');
      if (saved && saved.data) {
        data = Object.assign(initFormData(form), saved.data);
        savedDraftName = saved.name || '';
        restored = true;
      }
    } catch (_) {}
    if (!data) data = initFormData(form);
  }

  const initialName = editSubmission
    ? editSubmission.name
    : savedDraftName ||
      localStorage.getItem('myStaffName') ||
      localStorage.getItem('myName') ||
      '';

  renderInteractiveForm(runner, form, {
    data,
    name: initialName,
    draftKey,
    restored,
    targetGroup,
    editId: editSubmission ? editSubmission.id : null
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderInteractiveForm(container, form, ctx) {
  const { data } = ctx;
  container.innerHTML = '';

  let saveTimer = null;
  const saveDraft = () => {
    if (!ctx.draftKey) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(ctx.draftKey, JSON.stringify({ name: nameInput.value, data }));
      } catch (_) {}
    }, 350);
  };

  const visEls = [];
  const updateVisibility = () => {
    for (const [f, el] of visEls) {
      const ok = Object.entries(f.showIf).every(([k, v]) => data[k] === v);
      el.classList.toggle('hidden', !ok);
    }
  };
  const changed = () => {
    saveDraft();
    updateVisibility();
  };

  const head = h('div', { class: 'form-runner-head' },
    h('div', { class: 'form-runner-title' },
      h('span', { class: 'ic' }, form.icon),
      h('div', {},
        h('h2', {}, form.title, ctx.editId ? ` (تعديل سجل #${ctx.editId})` : ''),
        h('span', { class: 'muted', style: 'font-size:13px' }, form.desc)
      )
    ),
    h('button', {
      type: 'button',
      class: 'btn btn-outline small',
      onclick: () => {
        if (ctx.editId) {
          switchAdminTab('archive');
        } else {
          closeFormRunner(ctx.targetGroup);
        }
      }
    }, '→ رجوع للقائمة')
  );
  container.appendChild(head);

  if (ctx.restored) {
    container.appendChild(h('div', { class: 'alert-banner info' },
      h('span', {}, '💾 تم استرجاع المسودة المحفوظة تلقائياً لهذا النموذج.'),
      h('button', {
        type: 'button',
        class: 'btn btn-outline small',
        onclick: () => {
          localStorage.removeItem(ctx.draftKey);
          openFormRunner(form.id, ctx.targetGroup);
        }
      }, 'بدء نموذج فارغ جديد')
    ));
  }

  const listId = `staff-dl-${form.id}`;
  const nameInput = h('input', {
    type: 'text',
    class: 'form-control',
    list: listId,
    value: ctx.name || '',
    placeholder: 'اختر الاسم أو اكتبه...',
    oninput: saveDraft
  });
  const staffDatalist = h('datalist', { id: listId },
    (BOOTSTRAP.staffNames || []).map(n => h('option', { value: n }))
  );

  let currentPanel = h('div', { class: 'form-panel' }, h('div', { class: 'form-grid' }));
  let currentGrid = currentPanel.querySelector('.form-grid');
  currentGrid.appendChild(
    h('div', { class: 'form-group' },
      h('label', {}, form.nameLabel || 'الاسم', ' ', h('span', { class: 'req' }, '*')),
      nameInput,
      staffDatalist
    )
  );
  container.appendChild(currentPanel);

  for (const f of form.fields) {
    if (f.type === 'section') {
      currentPanel = h('div', { class: 'form-panel' }, h('h3', {}, f.label), h('div', { class: 'form-grid' }));
      currentGrid = currentPanel.querySelector('.form-grid');
      container.appendChild(currentPanel);
      continue;
    }

    const el = renderFormField(f, data, changed, form, container, ctx);
    if (!el) continue;

    const isBlockTable = ['statusTable', 'dayGrid', 'textTable', 'repeatTable', 'participants'].includes(f.type);
    const isWide = (['textarea', 'multicheck'].includes(f.type) || isBlockTable) && !f.half;

    if (isBlockTable) {
      const p = h('div', { class: 'form-panel' }, h('h3', {}, f.label), el);
      container.appendChild(p);
      if (f.showIf) visEls.push([f, p]);
      currentPanel = null;
      currentGrid = null;
      continue;
    }

    if (!currentGrid) {
      currentPanel = h('div', { class: 'form-panel' }, h('div', { class: 'form-grid' }));
      currentGrid = currentPanel.querySelector('.form-grid');
      container.appendChild(currentPanel);
    }

    if (isWide) el.classList.add('full');
    currentGrid.appendChild(el);
    if (f.showIf) visEls.push([f, el]);
  }

  updateVisibility();

  const submitDownloadBtn = h('button', { type: 'button', class: 'btn btn-primary big' }, '💾 حفظ وتنزيل ملف Excel');
  const submitOnlyBtn = h('button', { type: 'button', class: 'btn btn-outline big' }, 'حفظ في الأرشيف فقط');

  submitDownloadBtn.addEventListener('click', () => submitForm(true));
  submitOnlyBtn.addEventListener('click', () => submitForm(false));

  container.appendChild(
    h('div', { class: 'sticky-form-actions' },
      h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, submitDownloadBtn, submitOnlyBtn),
      h('span', { class: 'muted', style: 'font-size:12.5px' }, 'يتم حفظ نسخة تلقائياً في أرشيف الإدارة عند الحفظ.')
    )
  );

  async function submitForm(downloadExcelFlag) {
    container.querySelectorAll('.invalid').forEach(x => x.classList.remove('invalid'));
    const name = nameInput.value.trim();
    const missing = [];
    if (!name) {
      nameInput.classList.add('invalid');
      missing.push(form.nameLabel || 'الاسم');
    }
    for (const f of form.fields) {
      if (f.required && !String(data[f.key] || '').trim()) {
        missing.push(f.label);
        const inp = container.querySelector(`[data-key="${f.key}"]`);
        if (inp) inp.classList.add('invalid');
      }
    }
    if (missing.length) {
      toast('يرجى تعبئة الحقول المطلوبة: ' + missing.join('، '), true);
      const first = container.querySelector('.invalid');
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (form.id === 'participant_eval') {
      data.participants = (data.participants || []).filter(p => (p.name || '').trim());
    }

    submitDownloadBtn.disabled = true;
    submitOnlyBtn.disabled = true;

    try {
      localStorage.setItem('myName', name);
      const res = ctx.editId
        ? await api(`/api/submissions/${ctx.editId}`, { method: 'PUT', body: { name, data }, requireAuth: true })
        : await api('/api/submissions', { method: 'POST', body: { formId: form.id, name, data } });

      if (ctx.draftKey) localStorage.removeItem(ctx.draftKey);
      const excelUrl = `/api/submissions/${res.id}/excel?token=${encodeURIComponent(res.token || '')}`;

      if (downloadExcelFlag) {
        const a = h('a', { href: excelUrl, download: '' });
        document.body.appendChild(a);
        a.click();
        a.remove();
      }

      toast(ctx.editId ? 'تم حفظ التعديلات بنجاح! ✓' : 'تم حفظ النموذج بنجاح! ✓');

      container.innerHTML = '';
      container.appendChild(
        h('div', { class: 'card', style: 'text-align:center;padding:42px 24px' },
          h('div', { style: 'font-size:56px;margin-bottom:10px' }, '✅'),
          h('h2', {}, ctx.editId ? 'تم حفظ التعديل بنجاح' : 'تم حفظ النموذج بنجاح'),
          h('p', { class: 'muted', style: 'margin:8px 0 20px' },
            downloadExcelFlag
              ? 'جاري تنزيل ملف الـ Excel المنسق، وتم حفظ نسخة في أرشيف الإدارة.'
              : 'تم حفظ النموذج في أرشيف الإدارة بنجاح.'
          ),
          h('div', { style: 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap' },
            h('a', { class: 'btn btn-primary', href: excelUrl, download: '' }, '📥 تنزيل ملف Excel'),
            h('button', {
              type: 'button',
              class: 'btn btn-secondary',
              onclick: () => openFormRunner(form.id, ctx.targetGroup)
            }, `➕ تعبئة «${form.title}» جديد`),
            h('button', {
              type: 'button',
              class: 'btn btn-outline',
              onclick: () => {
                if (ctx.editId) switchAdminTab('archive');
                else closeFormRunner(ctx.targetGroup);
              }
            }, '→ رجوع للقائمة')
          )
        )
      );
    } catch (err) {
      toast(err.message, true);
      submitDownloadBtn.disabled = false;
      submitOnlyBtn.disabled = false;
    }
  }
}

function optVal(o) { return typeof o === 'object' ? o.value : o; }
function optLbl(o) { return typeof o === 'object' ? o.label : o; }

function renderFormField(f, data, changed, form, container, ctx) {
  const lbl = () => h('label', {},
    f.label,
    f.required ? h('span', { class: 'req' }, ' *') : null,
    f.hint ? h('span', { class: 'hint' }, f.hint) : null
  );

  const bind = (el, key = f.key) => {
    el.dataset.key = key;
    el.addEventListener('input', () => { data[key] = el.value; changed(); });
    el.addEventListener('change', () => { data[key] = el.value; changed(); });
    return el;
  };

  switch (f.type) {
    case 'text': {
      if (f.key === 'employee') {
        const dlId = `dl-emp-${Math.random().toString(36).slice(2, 7)}`;
        return h('div', { class: 'form-group' },
          lbl(),
          bind(h('input', { type: 'text', class: 'form-control', list: dlId, value: data[f.key] || '', placeholder: f.placeholder || 'اختر أو اكتب اسم الموظف...' })),
          h('datalist', { id: dlId }, (BOOTSTRAP.staffNames || []).map(n => h('option', { value: n })))
        );
      }
      return h('div', { class: 'form-group' }, lbl(), bind(h('input', { type: 'text', class: 'form-control', value: data[f.key] || '', placeholder: f.placeholder || '' })));
    }
    case 'number':
      return h('div', { class: 'form-group' }, lbl(), bind(h('input', { type: 'number', min: 0, class: 'form-control', value: data[f.key] ?? '' })));
    case 'date':
      return h('div', { class: 'form-group' }, lbl(), bind(h('input', { type: 'date', class: 'form-control', value: data[f.key] || '' })));
    case 'month': {
      const el = bind(h('input', { type: 'month', class: 'form-control', value: data[f.key] || '' }));
      el.addEventListener('change', () => {
        if (form.id === 'supervisor_monthly') {
          renderInteractiveForm(container, form, { ...ctx, data, restored: false });
        }
      });
      return h('div', { class: 'form-group' }, lbl(), el);
    }
    case 'textarea':
      return h('div', { class: 'form-group' }, lbl(), bind(h('textarea', { class: 'form-control', rows: f.rows || 3 }, data[f.key] || '')));
    case 'select': {
      if (f.allowOther) {
        const listId = 'dl-' + f.key;
        return h('div', { class: 'form-group' }, lbl(),
          bind(h('input', { type: 'text', class: 'form-control', list: listId, value: data[f.key] || '', placeholder: 'اختر أو اكتب...' })),
          h('datalist', { id: listId }, f.options.map(o => h('option', { value: optVal(o) })))
        );
      }
      const sel = bind(h('select', { class: 'form-control' },
        h('option', { value: '' }, '— اختر —'),
        f.options.map(o => h('option', { value: optVal(o) }, optLbl(o)))
      ));
      sel.value = data[f.key] || '';
      return h('div', { class: 'form-group' }, lbl(), sel);
    }
    case 'multicheck': {
      const set = new Set(data[f.key] || []);
      const wrap = h('div', { class: 'chips' });
      f.options.forEach(o => {
        const c = h('span', { class: 'chip' + (set.has(o) ? ' on' : '') }, o);
        c.addEventListener('click', () => {
          if (set.has(o)) set.delete(o); else set.add(o);
          c.classList.toggle('on');
          data[f.key] = [...set];
          changed();
        });
        wrap.appendChild(c);
      });
      return h('div', { class: 'form-group' }, lbl(), wrap);
    }
    case 'statusTable': return renderStatusTable(f, data, changed);
    case 'dayGrid': return renderDayGrid(f, data, changed);
    case 'textTable': return renderTextTable(f, data, changed);
    case 'repeatTable': return renderRepeatTable(f, data, changed);
    case 'participants': return renderParticipantsEval(f, data, changed);
    default: return null;
  }
}

function createSegmentedButtons(options, value, onPick) {
  const wrap = h('div', { class: 'seg' });
  const btns = options.map((o, i) => {
    const b = h('button', { type: 'button', class: `c${Math.min(i, 4)}` + (value === o ? ' on' : '') }, o);
    b.addEventListener('click', () => {
      const nv = b.classList.contains('on') ? '' : o;
      btns.forEach(x => x.classList.remove('on'));
      if (nv) b.classList.add('on');
      onPick(nv);
    });
    return b;
  });
  wrap.append(...btns);
  wrap.setValue = v => btns.forEach(b => b.classList.toggle('on', b.textContent === v));
  return wrap;
}

function renderStatusTable(f, data, changed) {
  const vals = (data[f.key] =
    data[f.key] && data[f.key].length === f.rows.length
      ? data[f.key]
      : f.rows.map((_, i) => data[f.key]?.[i] || { v: '', n: '' }));
  const segs = [];
  const fillBar = h('div', { class: 'fill-all' },
    'تعبئة سريعة للكل بـ:',
    f.options.map(o =>
      h('button', {
        type: 'button',
        class: 'btn btn-outline small',
        onclick: () => {
          vals.forEach(v => (v.v = o));
          segs.forEach(s => s.setValue(o));
          changed();
        }
      }, o)
    ),
    h('button', {
      type: 'button',
      class: 'btn btn-outline small',
      onclick: () => {
        vals.forEach(v => (v.v = ''));
        segs.forEach(s => s.setValue(''));
        changed();
      }
    }, 'مسح الكل')
  );

  const rows = f.rows.map((label, i) => {
    const s = createSegmentedButtons(f.options, vals[i].v, v => {
      vals[i].v = v;
      changed();
    });
    segs.push(s);
    const row = h('div', { class: 'srow' },
      h('div', { class: 'lbl' }, h('span', { class: 'num' }, `${i + 1}.`), label),
      s
    );
    if (!f.noRowNotes) {
      const n = h('input', {
        type: 'text',
        class: 'form-control',
        style: 'padding:6px 10px;font-size:13px',
        placeholder: 'ملاحظة (اختياري)...',
        value: vals[i].n || ''
      });
      n.addEventListener('input', () => {
        vals[i].n = n.value;
        changed();
      });
      row.appendChild(h('div', { class: 'note' }, n));
    }
    return row;
  });

  return h('div', {}, fillBar, rows);
}

function renderDayGrid(f, data, changed) {
  const vals = (data[f.key] = f.rows.map((_, i) => {
    const r = data[f.key]?.[i] || [];
    return Array.from({ length: f.days }, (_, k) => !!r[k]);
  }));
  const nDays = daysInMonthCount(data.month);
  const head = h('tr', {},
    h('th', { class: 'task' }, 'المهمة اليومية'),
    Array.from({ length: nDays }, (_, k) => h('th', {}, k + 1))
  );
  const body = f.rows.map((label, i) =>
    h('tr', {},
      h('td', { class: 'task' }, label),
      Array.from({ length: nDays }, (_, k) => {
        const td = h('td', { class: 'cell' + (vals[i][k] ? ' on' : '') }, vals[i][k] ? '✓' : '');
        td.addEventListener('click', () => {
          vals[i][k] = !vals[i][k];
          td.classList.toggle('on', vals[i][k]);
          td.textContent = vals[i][k] ? '✓' : '';
          changed();
        });
        return td;
      })
    )
  );
  return h('div', {},
    h('div', { class: 'muted', style: 'font-size:13px;margin-bottom:8px' }, 'انقر على مربع اليوم لوضع علامة ✓ (وانقر مرة أخرى لإزالتها):'),
    h('div', { class: 'daygrid-wrap' }, h('table', { class: 'daygrid' }, h('thead', {}, head), h('tbody', {}, body)))
  );
}

function renderTextTable(f, data, changed) {
  const vals = (data[f.key] = f.rows.map((_, i) => data[f.key]?.[i] || {}));
  return h('div', {}, f.rows.map((label, i) =>
    h('div', { class: 'trow' },
      h('div', { class: 'lbl' }, `${i + 1}. ${label}`),
      h('div', { class: 'tcols' }, f.columns.map(c => {
        const t = h('textarea', { class: 'form-control', rows: 2, placeholder: c.label }, vals[i][c.key] || '');
        t.addEventListener('input', () => {
          vals[i][c.key] = t.value;
          changed();
        });
        return h('div', {}, f.columns.length > 1 ? h('label', {}, c.label) : null, t);
      }))
    )
  ));
}

function renderRepeatTable(f, data, changed) {
  if (!Array.isArray(data[f.key]) || !data[f.key].length) data[f.key] = [{}];
  const wrap = h('div', {});
  const addBtn = h('button', { type: 'button', class: 'btn btn-secondary small' }, `➕ إضافة ${f.itemLabel || 'سطر'}`);

  function draw() {
    wrap.innerHTML = '';
    data[f.key].forEach((item, i) => {
      const box = h('div', { class: 'ritem' },
        h('div', { class: 'ritem-head' },
          `${f.itemLabel || 'سطر'} ${i + 1}`,
          data[f.key].length > (f.min || 0)
            ? h('button', {
                type: 'button',
                class: 'btn btn-danger small',
                onclick: () => {
                  data[f.key].splice(i, 1);
                  changed();
                  draw();
                }
              }, 'حذف')
            : null
        ),
        h('div', { class: 'form-grid' }, f.columns.map(c => {
          const inp = c.type === 'date'
            ? h('input', { type: 'date', class: 'form-control', value: item[c.key] || '' })
            : h('textarea', { class: 'form-control', rows: 2 }, item[c.key] || '');
          inp.addEventListener('input', () => { item[c.key] = inp.value; changed(); });
          inp.addEventListener('change', () => { item[c.key] = inp.value; changed(); });
          return h('div', { class: 'form-group' }, h('label', {}, c.label), inp);
        }))
      );
      wrap.appendChild(box);
    });
    addBtn.disabled = data[f.key].length >= (f.max || 99);
  }

  addBtn.addEventListener('click', () => {
    data[f.key].push({});
    changed();
    draw();
  });
  draw();
  return h('div', {}, wrap, addBtn);
}

function renderParticipantsEval(f, data, changed) {
  const list = (data[f.key] = Array.isArray(data[f.key]) ? data[f.key] : []);
  const allItems = f.groups.flatMap(g => g.items);
  const wrap = h('div', {});
  const counter = h('span', { class: 'badge badge-primary' });
  const bulk = h('textarea', { class: 'form-control', rows: 4, placeholder: 'الصق أسماء المشاركين هنا (كل اسم في سطر مستقل)...' });
  const bulkBox = h('div', { class: 'ritem hidden' },
    h('div', { class: 'form-group' }, h('label', {}, 'إضافة مجموعة أسماء دفعة واحدة'), bulk),
    h('div', { style: 'display:flex;gap:8px' },
      h('button', {
        type: 'button',
        class: 'btn btn-primary small',
        onclick: () => {
          const names = bulk.value.split(/\n+/).map(x => x.trim()).filter(Boolean);
          names.forEach(n => list.push(newParticipant(n)));
          bulk.value = '';
          bulkBox.classList.add('hidden');
          changed();
          draw();
        }
      }, 'إضافة القائمة'),
      h('button', { type: 'button', class: 'btn btn-outline small', onclick: () => bulkBox.classList.add('hidden') }, 'إلغاء')
    )
  );

  function newParticipant(name = '') {
    return {
      name,
      notes: '',
      outputs: Array(f.outputs.length).fill(''),
      skills: Array(allItems.length).fill('')
    };
  }

  function progress(p) {
    const n = (p.skills || []).filter(Boolean).length;
    return `${n}/${allItems.length}`;
  }

  function draw(openIdx) {
    wrap.innerHTML = '';
    counter.textContent = `عدد المشاركين: ${list.length}`;
    list.forEach((p, i) => {
      p.skills = p.skills || Array(allItems.length).fill('');
      p.outputs = p.outputs || Array(f.outputs.length).fill('');
      const prog = h('span', { class: 'prog' }, progress(p));
      const nameIn = h('input', { type: 'text', class: 'form-control', value: p.name, placeholder: 'اسم المشارك...' });
      nameIn.addEventListener('input', () => { p.name = nameIn.value; changed(); });
      nameIn.addEventListener('click', e => e.stopPropagation());

      const card = h('div', { class: 'participant' + (openIdx === i ? ' open' : '') });
      const head = h('div', { class: 'participant-head' },
        h('span', { class: 'n' }, i + 1),
        nameIn,
        prog,
        h('button', {
          type: 'button',
          class: 'btn btn-danger small',
          onclick: e => {
            e.stopPropagation();
            if (confirm(`حذف المشارك «${p.name || ''}»؟`)) {
              list.splice(i, 1);
              changed();
              draw();
            }
          }
        }, '✕')
      );
      head.addEventListener('click', () => card.classList.toggle('open'));

      const segs = [];
      const notes = h('input', { type: 'text', class: 'form-control', value: p.notes || '', placeholder: 'ملاحظات عن المشارك...' });
      notes.addEventListener('input', () => { p.notes = notes.value; changed(); });

      let k = 0;
      const groups = f.groups.map(g =>
        h('div', { class: 'sgroup' },
          h('h4', {}, g.label),
          g.items.map(item => {
            const idx = k++;
            const sg = createSegmentedButtons(f.options, p.skills[idx], v => {
              p.skills[idx] = v;
              prog.textContent = progress(p);
              changed();
            });
            segs.push([idx, sg]);
            return h('div', { class: 'skill' }, h('span', {}, item), sg);
          })
        )
      );

      const body = h('div', { class: 'participant-body' },
        h('div', { class: 'form-group' }, h('label', {}, 'ملاحظات'), notes),
        f.outputs.length
          ? h('div', { class: 'form-group' },
              h('label', {}, 'المخرجات'),
              h('div', { class: 'outputs' }, f.outputs.map((o, j) => {
                const inp = h('input', { type: 'text', class: 'form-control', value: p.outputs[j] || '' });
                inp.addEventListener('input', () => { p.outputs[j] = inp.value; changed(); });
                return h('div', {}, h('label', {}, o), inp);
              }))
            )
          : null,
        h('div', { class: 'fill-all', style: 'margin-top:10px' },
          'تحديد كل مهارات المشارك بـ:',
          f.options.map(o =>
            h('button', {
              type: 'button',
              class: 'btn btn-outline small',
              onclick: () => {
                p.skills = p.skills.map(() => o);
                segs.forEach(([, sg]) => sg.setValue(o));
                prog.textContent = progress(p);
                changed();
              }
            }, o)
          )
        ),
        groups
      );

      card.append(head, body);
      wrap.appendChild(card);
    });

    if (!list.length) {
      wrap.appendChild(h('div', { class: 'muted', style: 'text-align:center;padding:24px' }, 'لا يوجد مشاركون مضافون بعد. اضغط «إضافة مشارك» أو «لصق قائمة أسماء».'));
    }
  }

  draw();
  return h('div', {},
    h('div', { class: 'fill-all', style: 'justify-content:space-between' },
      counter,
      h('button', { type: 'button', class: 'btn btn-outline small', onclick: () => bulkBox.classList.remove('hidden') }, '📋 لصق قائمة أسماء')
    ),
    bulkBox,
    wrap,
    h('button', {
      type: 'button',
      class: 'btn btn-secondary small',
      style: 'margin-top:8px',
      onclick: () => {
        list.push(newParticipant());
        changed();
        draw(list.length - 1);
      }
    }, '➕ إضافة مشارك')
  );
}

// =========================================================================
// ADMIN TAB 4: Archive & Excel Exports
// =========================================================================
function downloadExcelFromArchive() {
  const month = document.getElementById('exportMonthPicker').value || BOOTSTRAP.thisMonth;
  const tok = localStorage.getItem('adminToken') || '';
  window.location.href = `/api/export/excel?month=${encodeURIComponent(month)}&adminToken=${encodeURIComponent(tok)}`;
}

function printSelectedDate() {
  const date = document.getElementById('printDatePicker').value || BOOTSTRAP.today;
  switchAdminTab('ach');
  document.getElementById('achFilterDate').value = date;
  loadAdminAchievements().then(() => {
    setTimeout(() => window.print(), 300);
  });
}

async function loadArchiveSubmissions() {
  try {
    const [statsRes, subsRes] = await Promise.all([
      api('/api/stats', { requireAuth: true }),
      api(`/api/submissions?formId=${encodeURIComponent(archiveFilterState.formId)}&q=${encodeURIComponent(archiveFilterState.q)}`, { requireAuth: true })
    ]);

    const stats = statsRes.data || [];
    const rows = subsRes.data || [];
    const countMap = Object.fromEntries(stats.map(s => [s.form_id, s.n]));
    const totalCount = stats.reduce((acc, s) => acc + s.n, 0);

    const formSelect = document.getElementById('archiveFormSelect');
    formSelect.innerHTML = '<option value="">كل النماذج الإدارية</option>';
    (BOOTSTRAP.forms || []).forEach(f => {
      const opt = document.createElement('option');
      opt.value = f.id;
      opt.textContent = `${f.icon} ${f.title}`;
      formSelect.appendChild(opt);
    });
    formSelect.value = archiveFilterState.formId;

    const statsBox = document.getElementById('archiveStatsBox');
    statsBox.innerHTML = '';
    const makeStatCard = (id, label, count) => h('div', {
      class: 'stat-card' + (archiveFilterState.formId === id ? ' active' : ''),
      onclick: () => {
        archiveFilterState.formId = id;
        formSelect.value = id;
        loadArchiveSubmissions();
      }
    },
      h('div', { class: 'v' }, count),
      h('div', { class: 'k' }, label)
    );
    statsBox.appendChild(makeStatCard('', '🗂️ إجمالي التعبئات', totalCount));
    (BOOTSTRAP.forms || []).forEach(f => {
      statsBox.appendChild(makeStatCard(f.id, `${f.icon} ${f.title}`, countMap[f.id] || 0));
    });

    const tbody = document.getElementById('archiveTableTbody');
    tbody.innerHTML = '';
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:30px;color:var(--text-muted)">لا توجد نماذج محفوظة مطابقة للبحث.</td></tr>';
      return;
    }

    const formsById = Object.fromEntries((BOOTSTRAP.forms || []).map(f => [f.id, f]));
    rows.forEach(r => {
      const f = formsById[r.form_id] || { title: r.form_id, icon: '📄', group: 'staff' };
      const tr = h('tr', {},
        h('td', { class: 'muted' }, r.id),
        h('td', {}, h('span', { class: `badge ${f.group === 'supervisor' ? 'badge-sup' : 'badge-primary'}` }, `${f.icon} ${f.title}`)),
        h('td', {}, h('strong', {}, r.name)),
        h('td', {}, r.summary || '—'),
        h('td', { class: 'muted', style: 'font-size:12.5px' }, formatDateTime(r.updated_at)),
        h('td', { style: 'text-align:left;white-space:nowrap' },
          h('a', {
            class: 'btn btn-primary small',
            style: 'margin-left:6px',
            href: `/api/submissions/${r.id}/excel`,
            download: ''
          }, '⬇️ Excel'),
          h('button', {
            type: 'button',
            class: 'btn btn-outline small',
            style: 'margin-left:6px',
            onclick: () => editSubmissionFromArchive(r.id)
          }, '✏️ فتح / تعديل'),
          h('button', {
            type: 'button',
            class: 'btn btn-danger small',
            onclick: () => deleteSubmissionFromArchive(r.id, `${f.title} - ${r.name}`)
          }, '🗑️')
        )
      );
      tbody.appendChild(tr);
    });
  } catch (err) {
    toast(err.message, true);
  }
}

function onArchiveFilterChange() {
  archiveFilterState.formId = document.getElementById('archiveFormSelect').value;
  loadArchiveSubmissions();
}

function onArchiveSearchInput() {
  clearTimeout(archiveSearchTimer);
  archiveSearchTimer = setTimeout(() => {
    archiveFilterState.q = document.getElementById('archiveSearchInput').value.trim();
    loadArchiveSubmissions();
  }, 250);
}

async function editSubmissionFromArchive(subId) {
  try {
    const res = await api(`/api/submissions/${subId}`, { requireAuth: true });
    const sub = res.data;
    if (!sub) return;
    switchAdminTab('sup-forms');
    openFormRunner(sub.form_id, 'supervisor', sub);
  } catch (err) {
    toast(err.message, true);
  }
}

async function deleteSubmissionFromArchive(subId, label) {
  if (!confirm(`هل أنت متأكد من حذف «${label}» نهائياً؟`)) return;
  try {
    await api(`/api/submissions/${subId}`, { method: 'DELETE', requireAuth: true });
    toast('تم حذف النموذج من الأرشيف');
    loadArchiveSubmissions();
  } catch (err) {
    toast(err.message, true);
  }
}

// =========================================================================
// ADMIN TAB 5: Settings, Organization Name, Fixed Staff Names & QR Poster
// =========================================================================
function loadSettingsTab() {
  const orgInp = document.getElementById('orgNameInput');
  if (orgInp) orgInp.value = BOOTSTRAP.orgName || '';
  renderSettingsNames();
  renderOffDaysChips();
  renderAdminQrCard();
}

async function saveOrgNameSettings() {
  const inp = document.getElementById('orgNameInput');
  const orgName = (inp?.value || '').trim();
  if (!orgName) {
    toast('يرجى إدخال اسم المؤسسة', true);
    return;
  }
  try {
    const res = await api('/api/settings/org', {
      method: 'PUT',
      body: { orgName },
      requireAuth: true
    });
    BOOTSTRAP.orgName = res.data;
    applyOrgBranding();
    toast('تم تحديث اسم المؤسسة بنجاح! ✓');
  } catch (err) {
    toast(err.message, true);
  }
}

function renderAdminQrCard() {
  const card = document.getElementById('adminQrCard');
  if (!card) return;
  card.innerHTML = '<span class="muted">جاري جلب رابط الشبكة المحلية...</span>';

  api('/api/network').then(net => {
    const opts = [
      ...(net.urls || []).map(u => ({ url: u.url, label: `${u.url} (${u.name})` })),
      { url: net.hostUrl, label: `${net.hostUrl} (باسم الجهاز)` }
    ];
    if (!opts.length) opts.push({ url: window.location.origin, label: window.location.origin });
    let cur = opts[0].url;

    const img = h('img', { class: 'qr-admin-img', alt: 'QR Code' });
    const urlDiv = h('div', { class: 'qr-admin-url' });
    const sel = h('select', { class: 'form-control', style: 'max-width:320px' },
      opts.map(o => h('option', { value: o.url }, o.label))
    );

    const refresh = () => {
      img.src = `/api/qr.svg?url=${encodeURIComponent(cur)}`;
      urlDiv.textContent = cur;
    };
    sel.addEventListener('change', () => {
      cur = sel.value;
      refresh();
    });

    card.innerHTML = '';
    card.append(
      img,
      h('div', { class: 'qr-admin-info' },
        h('div', { style: 'font-weight:800;font-size:15px' }, '📱 رابط ورمز الدخول السريع للموظفين عبر الواي فاي (QR Code)'),
        urlDiv,
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          h('button', {
            type: 'button',
            class: 'btn btn-primary small',
            onclick: () => copyTextToClipboard(cur)
          }, '📋 نسخ الرابط'),
          h('button', {
            type: 'button',
            class: 'btn btn-secondary small',
            onclick: () => printQrPoster(cur)
          }, '🖨️ طباعة ملصق الرمز للمكتب')
        ),
        opts.length > 1 ? h('div', { style: 'margin-top:6px' }, sel) : null
      )
    );
    refresh();
  }).catch(() => {
    card.innerHTML = '<span class="muted">تعذر جلب عنوان الشبكة.</span>';
  });
}

function renderSettingsNames() {
  const container = document.getElementById('settingsNamesList');
  container.innerHTML = '';
  if (!BOOTSTRAP.staffNames || BOOTSTRAP.staffNames.length === 0) {
    container.innerHTML = '<p class="muted" style="font-size:13px;">لا يوجد موظفون مسجلون حالياً. أضف الأسماء أدناه ثم اضغط «حفظ قائمة الأسماء».</p>';
    return;
  }
  BOOTSTRAP.staffNames.forEach((name, idx) => {
    const row = document.createElement('div');
    row.className = 'name-item-row';
    row.innerHTML = `
      <span>${idx + 1}.</span>
      <input type="text" value="${escapeHtml(name)}" class="form-control settings-name-val">
      <button type="button" class="btn btn-danger small" onclick="this.closest('.name-item-row').remove()">&times;</button>
    `;
    container.appendChild(row);
  });
}

function addStaffNameFromSettings() {
  const inp = document.getElementById('newStaffNameInput');
  const val = inp.value.trim();
  if (!val) return;
  const container = document.getElementById('settingsNamesList');
  const emptyMsg = container.querySelector('p.muted');
  if (emptyMsg) emptyMsg.remove();
  const idx = container.children.length + 1;
  const row = document.createElement('div');
  row.className = 'name-item-row';
  row.innerHTML = `
    <span>${idx}.</span>
    <input type="text" value="${escapeHtml(val)}" class="form-control settings-name-val">
    <button type="button" class="btn btn-danger small" onclick="this.closest('.name-item-row').remove()">&times;</button>
  `;
  container.appendChild(row);
  inp.value = '';
  inp.focus();
}

async function saveStaffNamesSettings() {
  const container = document.getElementById('settingsNamesList');
  const names = [];
  container.querySelectorAll('.settings-name-val').forEach(input => {
    const v = input.value.trim();
    if (v) names.push(v);
  });

  try {
    const res = await api('/api/settings/names', {
      method: 'PUT',
      body: { names },
      requireAuth: true
    });
    BOOTSTRAP.staffNames = res.data;
    initStaffPortal();
    renderSettingsNames();
    toast('تم حفظ وتحديث قائمة الموظفين بنجاح! ✓');
  } catch (err) {
    toast(err.message, true);
  }
}

function renderOffDaysChips() {
  const container = document.getElementById('offDaysChips');
  container.innerHTML = '';
  WEEKDAYS.forEach((w, i) => {
    const isOff = BOOTSTRAP.offDays.includes(i);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn ${isOff ? 'active' : ''}`;
    btn.textContent = `${w} ${isOff ? '(عطلة)' : '(دوام)'}`;
    btn.onclick = () => toggleOffDay(i);
    container.appendChild(btn);
  });
}

async function toggleOffDay(dayIdx) {
  let off = [...BOOTSTRAP.offDays];
  if (off.includes(dayIdx)) {
    off = off.filter(x => x !== dayIdx);
  } else {
    off.push(dayIdx);
  }

  try {
    const res = await api('/api/settings/off-days', {
      method: 'PUT',
      body: { offDays: off },
      requireAuth: true
    });
    BOOTSTRAP.offDays = res.data;
    applyOrgBranding();
    renderOffDaysChips();
    toast('تم تحديث أيام العطلة الأسبوعية بنجاح');
  } catch (err) {
    toast(err.message, true);
  }
}

async function updateAdminPassword() {
  const cur = document.getElementById('curPasswordInput').value;
  const next = document.getElementById('newPasswordInput').value;
  if (!cur || !next) {
    toast('يرجى ملء حقلي كلمة المرور الحالية والجديدة', true);
    return;
  }
  try {
    await api('/api/settings/password', {
      method: 'PUT',
      body: { currentPassword: cur, newPassword: next },
      requireAuth: true
    });
    BOOTSTRAP.defaultPassword = next === '1234';
    document.getElementById('defaultPwWarning').classList.toggle('hidden', !BOOTSTRAP.defaultPassword);
    toast('تم تغيير كلمة المرور بنجاح! 🔒');
    document.getElementById('curPasswordInput').value = '';
    document.getElementById('newPasswordInput').value = '';
  } catch (err) {
    toast(err.message, true);
  }
}

// =========================================================================
// Modals & Utilities
// =========================================================================
async function openQrModal() {
  const modal = document.getElementById('qrModal');
  modal.classList.remove('hidden');
  try {
    const net = await api('/api/network');
    const primary = net.urls && net.urls[0] ? net.urls[0].url : window.location.origin;
    document.getElementById('qrUrlInput').value = primary;
    document.getElementById('qrImg').src = `/api/qr.svg?url=${encodeURIComponent(primary)}`;
  } catch (_) {
    document.getElementById('qrUrlInput').value = window.location.origin;
  }
}

function closeQrModal() {
  document.getElementById('qrModal').classList.add('hidden');
}

function copyQrUrl() {
  const val = document.getElementById('qrUrlInput').value;
  copyTextToClipboard(val);
}

function printQrPosterFromModal() {
  const val = document.getElementById('qrUrlInput').value || window.location.origin;
  printQrPoster(val);
}

async function copyTextToClipboard(txt) {
  try {
    await navigator.clipboard.writeText(txt);
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('تم نسخ الرابط إلى الحافظة! ✓');
}

async function printQrPoster(url) {
  try {
    const svg = await (await fetch('/api/qr.svg?url=' + encodeURIComponent(url))).text();
    const org = escapeHtml(BOOTSTRAP.orgName || 'Unified Admin Portal');
    const w = window.open('', '_blank');
    if (!w) return toast('المتصفح منع فتح نافذة الطباعة', true);
    w.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>رمز البوابة الإدارية الموحدة</title>
      <style>body{font-family:'Cairo',Tahoma,Arial,sans-serif;text-align:center;padding:40px;color:#0f172a}
      h1{font-size:32px;margin:0 0 6px}h2{font-size:20px;color:#475569;margin:0 0 18px}p{font-size:19px;margin:6px 0}.qr svg{width:380px;height:380px}
      .url{direction:ltr;font-size:26px;font-weight:bold;margin-top:14px;color:#1e40af}</style></head><body>
      <h1>البوابة الإدارية الموحدة</h1>
      <h2>${org}</h2>
      <p>امسح الرمز بكاميرا الموبايل لتسجيل الإنجاز اليومي وتعبئة النماذج الرسمية</p>
      <div class="qr">${svg}</div><div class="url">${escapeHtml(url)}</div>
      <p style="font-size:15px;color:#64748b;margin-top:20px">تأكد من اتصالك بشبكة الواي فاي المحلية</p>
      <script>onload=()=>setTimeout(()=>print(),300)<\/script></body></html>`);
    w.document.close();
  } catch (err) {
    toast('تعذر فتح نافذة طباعة الرمز', true);
  }
}

function openStaffNamesModal() {
  const modal = document.getElementById('staffModal');
  modal.classList.remove('hidden');
  const container = document.getElementById('modalNamesList');
  container.innerHTML = '';
  if (!BOOTSTRAP.staffNames || BOOTSTRAP.staffNames.length === 0) {
    container.innerHTML = '<p class="muted" style="font-size:13px;">لا يوجد موظفون مسجلون حالياً. أضف الأسماء أدناه ثم اضغط «حفظ الأسماء».</p>';
  }
  BOOTSTRAP.staffNames.forEach((name, idx) => {
    const row = document.createElement('div');
    row.className = 'name-item-row';
    row.innerHTML = `
      <span>${idx + 1}.</span>
      <input type="text" value="${escapeHtml(name)}" class="form-control modal-name-val">
      <button type="button" class="btn btn-danger small" onclick="this.closest('.name-item-row').remove()">&times;</button>
    `;
    container.appendChild(row);
  });
}

function closeStaffModal() {
  document.getElementById('staffModal').classList.add('hidden');
}

function addModalName() {
  const inp = document.getElementById('modalNewName');
  const val = inp.value.trim();
  if (!val) return;
  const container = document.getElementById('modalNamesList');
  const emptyMsg = container.querySelector('p.muted');
  if (emptyMsg) emptyMsg.remove();
  const idx = container.children.length + 1;
  const row = document.createElement('div');
  row.className = 'name-item-row';
  row.innerHTML = `
    <span>${idx}.</span>
    <input type="text" value="${escapeHtml(val)}" class="form-control modal-name-val">
    <button type="button" class="btn btn-danger small" onclick="this.closest('.name-item-row').remove()">&times;</button>
  `;
  container.appendChild(row);
  inp.value = '';
  inp.focus();
}

async function saveModalNames() {
  const container = document.getElementById('modalNamesList');
  const names = [];
  container.querySelectorAll('.modal-name-val').forEach(input => {
    const v = input.value.trim();
    if (v) names.push(v);
  });

  try {
    const res = await api('/api/settings/names', {
      method: 'PUT',
      body: { names },
      requireAuth: true
    });
    BOOTSTRAP.staffNames = res.data;
    closeStaffModal();
    initStaffPortal();
    loadAdminSchedule();
    toast('تم تحديث قائمة الأسماء بنجاح! ✓');
  } catch (err) {
    toast(err.message, true);
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeQrModal();
    closeStaffModal();
  }
});

// =========================================================================
// Application Boot
// =========================================================================
(async function boot() {
  initTheme();
  setupAutosaveAchDraft();

  try {
    const res = await api('/api/bootstrap');
    if (res.data) {
      BOOTSTRAP = Object.assign(BOOTSTRAP, res.data);
    }
  } catch (err) {
    console.warn('Bootstrap error:', err);
  }

  applyOrgBranding();
  initStaffPortal();
})();
