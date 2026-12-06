const $ = id => document.getElementById(id);
const LOGIN_SRC = $('schoolFrame').dataset.loginSrc;

let schedule = null;
let unavailable = { weekly: [], weeks: {} };
let availabilityRevision = 0;
const DUTY_PERIODS = [{ label: '第 3–4 节', start: 3, end: 4 }, { label: '第 5–6 节', start: 5, end: 6 }, { label: '第 7–8 节', start: 7, end: 8 }];
$('dept').value = localStorage.getItem('memberDept') || '';
// 姓名只由当前教务会话读取；本地缓存不得决定提交身份。
$('memberName').readOnly = true;

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function status(id, text, type = '') {
  const el = $(id);
  el.textContent = text;
  el.className = `status ${type}`;
}
async function api(url, options) {
  const res = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) } });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

function showStep(rawStep) {
  const n = Number(rawStep);
  document.querySelectorAll('.step').forEach(el => el.classList.toggle('active', el.dataset.panel === String(n)));
  document.querySelectorAll('.step-item').forEach(el => {
    const active = el.dataset.step === String(n);
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'step');
    else el.removeAttribute('aria-current');
  });
  // 直接跳到顶部：上一页可能停在课表位置，平滑滚动会让人落在半页，
  // 结果看不到当前页底部的提交按钮。
  window.scrollTo({ top: 0, behavior: 'auto' });
  // 手机端内嵌窗口按桌面版宽度渲染再缩放，保证学校给的是桌面版页面。
  if (IS_MOBILE) layoutMobileFrame();
  if (n === 2 && schedule) showScheduleGuide({ scroll: true });
  if (n === 3) {
    detectName();
    updateSubmitState();
  }
}

// 从当前教务会话读取姓名，输入框始终只读。
let namePromise = null;
async function detectName() {
  if (namePromise) return namePromise;
  namePromise = (async () => {
    const input = $('memberName');
    input.value = '';
    updateSubmitState();
    status('memberStatus', '正在从教务系统读取姓名…');
    try {
      let name = '';
      try {
        const result = await api('/api/profile');
        name = result.name || '';
      } catch { /* 服务端会话不可用时回退到浏览器会话 */ }
      if (!name) {
        const res = await fetch('/school/jsxsd/framework/xsMainV.htmlx', { cache: 'no-store' });
        const html = await res.text();
        const parsed = await api('/api/profile/parse', { method: 'POST', body: JSON.stringify({ html }) });
        name = parsed.name || '';
      }
      if (!name) throw new Error('教务系统尚未返回姓名');
      input.value = name;
      status('memberStatus', '已读取教务系统姓名，提交时将使用该姓名。', 'success');
    } catch {
      status('memberStatus', '未读取到教务系统姓名，请确认已登录，然后返回课表重新进入本页。', 'error');
    } finally {
      updateSubmitState();
    }
  })();
  try { await namePromise; } finally { namePromise = null; }
}

document.querySelectorAll('[data-next]').forEach(b => { b.onclick = () => showStep(b.dataset.next); });
document.querySelectorAll('[data-prev]').forEach(b => { b.onclick = () => showStep(b.dataset.prev); });

async function refreshSession() {
  try {
    const data = await api('/api/session');
    $('sessionBadge').textContent = data.schoolCookieCount ? '已登录' : '未登录';
  } catch {
    $('sessionBadge').textContent = '连接失败';
  }
}

// 按钮忙碌态：防重复点击，并给出明确反馈。
async function withBusy(button, busyText, task) {
  if (!button) return task();
  const original = button.textContent;
  button.disabled = true;
  button.textContent = busyText;
  button.dataset.busy = '1';
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.textContent = original;
    delete button.dataset.busy;
  }
}

/* ------------------------------ 登录 ------------------------------ */

// 服务端在 HTML 里注入 __MOBILE_CLIENT__；同时保留 UA 兜底，二者任一命中即视为手机。
const IS_MOBILE = window.__MOBILE_CLIENT__ === true
  || document.body.classList.contains('client-mobile')
  || /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger/i.test(navigator.userAgent);

// 手机端内嵌窗口的布局宽度：必须 > 768（学校据此判断桌面版），
// 同时尽量小，这样缩放到手机屏幕后输入框和二维码更大。
const MOBILE_LAYOUT_WIDTH = 560;

function layoutMobileFrame() {
  if (!IS_MOBILE) return;
  const wrap = $('frameWrap');
  const frame = $('schoolFrame');
  if (!wrap || !frame) return;
  const width = wrap.clientWidth || window.innerWidth || 360;
  // 面板刚切换时可能量到 0 宽，兜一下，避免把 iframe 缩成 0 导致读不到页面。
  const scale = Math.min(1, Math.max(0.15, width / MOBILE_LAYOUT_WIDTH));
  // 视口高度按缩放比例放大，屏幕上仍显示约 60vh
  const height = Math.round((window.innerHeight * 0.6) / scale);
  frame.style.width = `${MOBILE_LAYOUT_WIDTH}px`;
  frame.style.height = `${height}px`;
  frame.style.transform = `scale(${scale})`;
  frame.style.transformOrigin = 'top left';
  wrap.style.height = `${Math.round(height * scale)}px`;
  wrap.style.overflow = 'hidden';
}

function loadLoginFrame(force) {
  const frame = $('schoolFrame');
  if (!force && frame.dataset.loaded === '1') return;
  frame.dataset.loaded = '1';
  // 手机上内嵌窗口只有几百像素宽，学校会判定为移动端而不给登录表单，
  // 因此手机上改为整页打开桌面版登录页（.frame-wrap 会按 1280 宽渲染再缩放）。
  frame.src = `${LOGIN_SRC}${LOGIN_SRC.includes('?') ? '&' : '?'}t=${Date.now()}`;
}

if (IS_MOBILE) {
  $('mobileLoginBox').hidden = false;
  document.body.classList.add('is-mobile');
  // 手机上把登录窗口和整页登录按钮提到最前面，安全提示放后面
  const panel = document.querySelector('.panel[data-panel="1"]');
  const box = $('mobileLoginBox');
  const wrap = $('frameWrap');
  const anchor = panel.querySelector('.security');
  if (anchor) {
    panel.insertBefore(box, anchor);
    panel.insertBefore(wrap, anchor);
  }
  const hint = panel.querySelector('.hint');
  if (hint) hint.hidden = true;
  $('reloadLogin').hidden = true;
  $('openLogin').hidden = true;
  window.addEventListener('resize', layoutMobileFrame);
  layoutMobileFrame();
}

$('reloadLogin').onclick = () => loadLoginFrame(true);
$('openLogin').onclick = () => window.open(LOGIN_SRC, 'neepu-login', 'width=1100,height=760');

$('completeLogin').onclick = async () => {
  const btn = $('completeLogin');
  await withBusy(btn, '正在确认…', async () => {
    try {
      status('loginStatus', '正在确认登录状态…');
      // 用一次轻量请求把浏览器里的代理 Cookie 回填到服务端会话（不会触发重新登录）。
      await fetch('/school/framework/images/chucuole.gif', { cache: 'no-store' }).catch(() => {});
      const data = await api('/api/login/complete', { method: 'POST' }).catch(() => ({ ok: false }));
      if (data.ok) $('sessionBadge').textContent = '已登录';
      showStep(2);
      status(
        'scheduleStatus',
        data.ok ? '登录成功，请点击右上角「读取课表」。' : '还没检测到登录。如果已经登录，直接点「读取课表」；否则回到第 1 步完成登录。',
        data.ok ? 'success' : ''
      );
    } catch (e) {
      status('loginStatus', `登录确认失败：${e.message}`, 'error');
    }
  });
};

/* ------------------------------ 课表 ------------------------------ */

const sleep = ms => new Promise(r => setTimeout(r, ms));

function docHtml(doc) {
  if (!doc || !doc.documentElement) return '';
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

function hasTimetable(html) {
  return ['星期一', '星期二', '星期三', '星期四', '星期五'].every(d => html.includes(d)) && /<table/i.test(html);
}

function looksLikeLogin(html) {
  return /<title[^>]*>\s*登录/.test(html) || /用户没有登录|请重新登录|id=["']?loginForm/.test(html);
}

// 课表页可能是异步渲染的，也可能嵌在同源的子框架里。
// 关键：先确认 iframe 真的跳到了课表页（地址变化 / 文档已换），再判断内容是课表还是登录页；
// 否则会读到跳转前的旧页面，误判成“登录过期”，或者一直等到超时。
async function waitForScheduleHtml(frame, timeoutMs = 20000, onTick) {
  const started = Date.now();
  let lastHtml = '';
  let lastTitle = '';
  let committed = false;
  let sawLogin = false;

  while (Date.now() - started < timeoutMs) {
    const elapsed = Date.now() - started;
    let href = '';
    try { href = frame.contentWindow.location.href; } catch { /* ignore */ }
    if (!committed && (href.includes('xskb_list.do') || /Logon\.do|sso\/login|oauth2\/authorize/i.test(href))) {
      committed = true;
    }

    let doc = null;
    try { doc = frame.contentDocument; } catch { /* ignore */ }
    if (doc) {
      lastHtml = docHtml(doc);
      lastTitle = doc.title || lastTitle;
      for (const child of doc.querySelectorAll('iframe, frame')) {
        try {
          const childDoc = child.contentDocument;
          if (!childDoc) continue;
          const childHtml = docHtml(childDoc);
          if (childHtml.length > lastHtml.length * 0.2) lastHtml = childHtml;
        } catch { /* 跨域子框架忽略 */ }
      }
      // 已经出现课表表格就立刻收工（地址未必变化，例如服务端直接渲染）
      if (hasTimetable(lastHtml) && (committed || elapsed > 1200)) {
        return { status: 'ok', html: lastHtml };
      }
      if (committed && looksLikeLogin(lastHtml)) {
        sawLogin = true;
        // 已经跳转过、并且稳定看到登录页超过 2.5 秒，就可以下结论，不必耗到超时。
        if (elapsed > 2500) return { status: 'login', html: lastHtml };
      }
    }

    if (onTick) onTick(elapsed);
    await sleep(300);
  }
  return { status: sawLogin ? 'login' : 'timeout', html: lastHtml, title: lastTitle };
}

// 同一时间只允许一次读取：连点或自动触发都复用同一个 Promise。
let loadPromise = null;

async function loadSchedule() {
  // 单次加载：并发的调用共享同一个 Promise，避免两次 iframe 跳转互相打断。
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const btn = $('loadSchedule');
    await withBusy(btn, '读取中…', async () => {
      const q = $('semester').value.trim();
      let serverError = null;

      // 方案 A：后端直接抓课表页再解析。不依赖 iframe 渲染，最稳。
      status('scheduleStatus', '正在读取课表…');
      try {
        const data = await api(`/api/schedule${q ? `?semester=${encodeURIComponent(q)}` : ''}`);
        if (data.courses && data.courses.length) {
          applySchedule(data);
          return;
        }
        serverError = new Error('后端返回的课表是空的');
      } catch (e) {
        serverError = e;
      }

      // 方案 B：用浏览器内嵌窗口的会话读取（后端会话不可用时兜底）。
      status('scheduleStatus', '后端没读到，正在用内嵌窗口的会话再试一次…');
      try {
        const frame = $('schoolFrame');
        const url = `/school/jsxsd/xskb/xskb_list.do${q ? `?xnxq01id=${encodeURIComponent(q)}` : ''}`;

        // 如果内嵌窗口已经在课表页，加个时间戳强制重新导航，否则浏览器可能不触发跳转。
        let current = '';
        try { current = frame.contentWindow.location.href; } catch { /* ignore */ }
        frame.dataset.loaded = '1';
        frame.src = current.includes('xskb_list.do')
          ? `${url}${url.includes('?') ? '&' : '?'}_t=${Date.now()}`
          : url;

        const result = await waitForScheduleHtml(frame, 15000, elapsed => {
          if (elapsed > 3000) {
            status('scheduleStatus', `正在读取课表…（已等待 ${Math.round(elapsed / 1000)} 秒）`);
          }
        });
        if (result.status === 'ok') {
          const data = await api('/api/schedule/parse', { method: 'POST', body: JSON.stringify({ html: result.html }) });
          applySchedule(data);
          return;
        }

        // 两条路都失败，把现场信息显示出来。
        let href = '';
        try { href = frame.contentWindow.location.href; } catch { href = '(跨域)'; }
        const size = (result.html || '').length;
        const hasDays = ['星期一', '星期二', '星期三', '星期四', '星期五'].every(d => (result.html || '').includes(d));
        const reason = result.status === 'login' ? '窗口显示的是登录页' : `窗口页面：${result.title || '无标题'}｜${size} 字符｜${hasDays ? '有星期表头' : '无星期表头'}`;
        status('scheduleStatus', `读取失败：${serverError ? `后端（${serverError.message}）` : '后端无结果'}；${reason}｜地址：${href.slice(-50)}`, 'error');
        console.warn('[读取课表失败]', { serverError: serverError?.message, status: result.status, href, size, hasDays });
      } catch (e) {
        status('scheduleStatus', `读取失败：${serverError ? serverError.message + ' / ' : ''}${e.message}`, 'error');
      }
    });
  })();
  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}
$('loadSchedule').onclick = loadSchedule;

function applySchedule(data) {
  schedule = data;
  unavailable = { weekly: [], weeks: {} };
  availabilityRevision++;
  $('availabilitySaveStatus').textContent = '标记会在第 3 步提交后保存。';
  renderCourses();
  restoreAvailability();
  $('sessionBadge').textContent = '已登录';
  status('scheduleStatus', `已读取 ${schedule.semester || '当前学期'} 的 ${schedule.courses.length} 门课程，核对无误后点「课表正确，下一步」。`, 'success');
  updateSubmitState();
  refreshSession();
  showScheduleGuide({ scroll: true });
}

// 手机端容易只看状态提示就直接点下一步：读取后直接把页面移到课表，并给一段高亮提示。
function isNarrowScreen() {
  return window.matchMedia('(max-width: 760px)').matches;
}

function scrollToScheduleGrid() {
  const anchor = document.querySelector('.week-tools') || document.querySelector('.availability-wrap');
  if (!anchor) return;
  anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const wrap = document.querySelector('.availability-wrap');
  if (!wrap) return;
  wrap.classList.remove('flash');
  void wrap.offsetWidth;
  wrap.classList.add('flash');
  setTimeout(() => wrap.classList.remove('flash'), 1900);
}

function showScheduleGuide({ scroll = false } = {}) {
  const guide = $('scheduleGuide');
  if (!guide) return;
  guide.hidden = false;
  const hint = $('scheduleGuideHint');
  const narrow = isNarrowScreen();
  if (hint) {
    hint.textContent = narrow
      ? '逐天确认上面的「有课 / 空闲」，没问题再点下一步。'
      : '逐天确认上面的「有课 / 空闲」，没问题再点「课表正确，下一步」。';
  }
  if (scroll) setTimeout(scrollToScheduleGrid, 280);
}

$('jumpToGridFooter').onclick = () => scrollToScheduleGrid();
// 桌面端默认展开「快速标记」，手机端默认收起，把课表往上顶。
if (isNarrowScreen()) $('quickMarkPanel').open = false;

function slotKey(day, start) { return `${day}-${start}`; }
function isClassBusy(course, day, week, period) {
  if (course.day !== day || !course.weeks?.includes(week)) return false;
  if (!course.startPeriod || !course.endPeriod) return true;
  return course.startPeriod <= period.end && course.endPeriod >= period.start;
}
function sortedKeys(keys) { return [...new Set(keys)].sort((a, b) => Number(a.split('-')[0]) - Number(b.split('-')[0]) || Number(a.split('-')[1]) - Number(b.split('-')[1])); }
function toggleKey(keys, key) { return keys.includes(key) ? keys.filter(item => item !== key) : sortedKeys([...keys, key]); }
// 2026-2027-1 第一周从 2026-09-07（周一）起算；日期用 UTC 计算，避免用户所在时区偏移。
function weekMonday(week) {
  if (schedule?.semester !== '2026-2027-1') return null;
  return new Date(Date.UTC(2026, 8, 7 + (week - 1) * 7));
}
function dayDate(monday, day) {
  const date = new Date(monday.getTime() + (day - 1) * 86400000);
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
}
function weekDateLabel(week) {
  const monday = weekMonday(week);
  if (!monday) return '';
  return `${dayDate(monday, 1)}—${dayDate(monday, 7)}`;
}
function dateInputValue(monday, day) {
  return new Date(monday.getTime() + (day - 1) * 86400000).toISOString().slice(0, 10);
}
// 仅支持已知开学日期的学期；日期解析采用 UTC，避免跨时区时选错周。
function teachingDayFromDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !weekMonday(1)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  const firstDay = weekMonday(1).getTime();
  const offset = Math.round((date.getTime() - firstDay) / 86400000);
  const week = Math.floor(offset / 7) + 1;
  const day = offset % 7 + 1;
  if (offset < 0 || week > $('quickWeek').options.length || day < 1 || day > 5) return null;
  return { week, day };
}
function syncQuickDate() {
  const monday = weekMonday(Number($('quickWeek').value) || 1);
  $('quickDate').value = monday ? dateInputValue(monday, Number($('quickDay').value) || 1) : '';
  $('quickDateHint').textContent = monday ? `第 ${$('quickWeek').value} 周 · 周${'一二三四五'[Number($('quickDay').value) - 1]}` : '本学期尚未设置开学日期，请使用周次与星期';
}
function renderCourses() {
  const weeks = schedule.courses.flatMap(course => course.weeks || []);
  const maxWeek = Math.max(20, ...weeks);
  const picker = $('viewWeek');
  const lastWeek = Number(picker.value) || 1;
  picker.innerHTML = Array.from({ length: Math.min(maxWeek, 60) }, (_, index) => {
    const week = index + 1;
    return `<option value="${week}">第 ${week} 周${weekDateLabel(week) ? ` · ${weekDateLabel(week)}` : ''}</option>`;
  }).join('');
  picker.value = String(Math.min(lastWeek, maxWeek));
  $('quickWeek').innerHTML = picker.innerHTML;
  $('quickWeek').value = picker.value;
  $('quickPeriod').value = '3';
  const firstMonday = weekMonday(1);
  $('quickDate').disabled = !firstMonday;
  $('quickDate').min = firstMonday ? dateInputValue(firstMonday, 1) : '';
  const lastMonday = weekMonday(picker.options.length);
  $('quickDate').max = lastMonday ? dateInputValue(lastMonday, 5) : '';
  updateQuickDays();
  if (schedule.semester && !$('semester').value) $('semester').value = schedule.semester;
  renderAvailability();
}
async function restoreAvailability() {
  const revision = availabilityRevision;
  const currentSchedule = schedule;
  const token = localStorage.getItem('memberToken');
  if (!token) return;
  try {
    const saved = await api('/api/members/mine', { headers: { 'X-Member-Token': token } });
    if (schedule !== currentSchedule || revision !== availabilityRevision || saved.semester !== schedule.semester) return;
    unavailable = saved.unavailable || { weekly: [], weeks: {} };
    $('availabilitySaveStatus').textContent = '已恢复你上次提交的有事标记。';
    renderAvailability();
  } catch { /* 未提交或教务会话失效时保持当前课表的空闲草稿 */ }
}
function updateQuickDays() {
  const week = Number($('quickWeek').value) || 1;
  const monday = weekMonday(week);
  const picker = $('quickDay');
  const selected = picker.value || '1';
  picker.innerHTML = [1, 2, 3, 4, 5].map(day => `<option value="${day}">周${'一二三四五'[day - 1]}${monday ? ` · ${dayDate(monday, day)}` : ''}</option>`).join('');
  picker.value = selected;
  syncQuickDate();
}
function updateQuickControls() {
  const enabled = Boolean(schedule);
  for (const id of ['quickWeek', 'quickDay', 'quickPeriod', 'quickAddBusy', 'quickClearBusy']) $(id).disabled = !enabled;
}
function renderAvailability() {
  updateQuickControls();
  if (!schedule) return;
  const week = Number($('viewWeek').value) || 1;
  const monday = weekMonday(week);
  for (let day = 1; day <= 5; day++) $('date' + day).textContent = monday ? dayDate(monday, day) : '';
  const weekKeys = unavailable.weeks[String(week)] || [];
  let classes = 0;
  let personal = 0;
  $('availabilityGrid').innerHTML = DUTY_PERIODS.map(period => `<tr><th scope="row">${period.label}</th>${[1, 2, 3, 4, 5].map(day => {
    const key = slotKey(day, period.start);
    const courses = schedule.courses.filter(course => isClassBusy(course, day, week, period));
    const weekly = unavailable.weekly.includes(key);
    const once = weekKeys.includes(key);
    const state = courses.length ? 'class' : (weekly || once ? 'personal' : 'free');
    if (state === 'class') classes++;
    if (state === 'personal') personal++;
    const label = state === 'class' ? '有课' : state === 'personal' ? '有事' : '空闲';
    const subtitle = state === 'class' ? courses.map(course => course.name).join('、') : weekly ? '每周' : once ? `仅第 ${week} 周` : '';
    return `<td><div class="availability-cell is-${state}" data-day="${day}" data-start="${period.start}"><strong>${label}</strong>${subtitle ? `<small title="${escapeHtml(subtitle)}">${escapeHtml(subtitle)}</small>` : ''}${state !== 'class' ? `<button type="button" class="repeat-toggle" data-repeat="${key}" aria-label="${weekly ? '取消' : '设为'}每周有事">${weekly ? '取消每周' : '设为每周有事'}</button>` : ''}</div></td>`;
  }).join('')}</tr>`).join('');
  $('weekSummary').textContent = `第 ${week} 周${weekDateLabel(week) ? `（${weekDateLabel(week)}）` : ''}：有课 ${classes} 格 · 有事 ${personal} 格 · 空闲 ${15 - classes - personal} 格`;
}
$('viewWeek').addEventListener('change', () => {
  $('quickWeek').value = $('viewWeek').value;
  updateQuickDays();
  renderAvailability();
});
$('quickWeek').addEventListener('change', () => {
  $('viewWeek').value = $('quickWeek').value;
  updateQuickDays();
  renderAvailability();
});
$('quickDay').addEventListener('change', syncQuickDate);
$('quickDate').addEventListener('change', () => {
  const selected = teachingDayFromDate($('quickDate').value);
  if (!selected) {
    $('quickMarkStatus').textContent = '请选择本学期周一至周五的日期；周末暂不安排值班。';
    return;
  }
  $('quickWeek').value = String(selected.week);
  $('viewWeek').value = String(selected.week);
  updateQuickDays();
  $('quickDay').value = String(selected.day);
  syncQuickDate();
  renderAvailability();
  $('quickMarkStatus').textContent = `${$('quickDate').value} 是第 ${selected.week} 周周${'一二三四五'[selected.day - 1]}，选好节次后点“标记有事”。`;
});
function markSelectedSlot(busy) {
  if (!schedule) return;
  const selectedDate = $('quickDate').value;
  const mapped = teachingDayFromDate(selectedDate);
  if (!$('quickDate').disabled && (!mapped || mapped.week !== Number($('quickWeek').value) || mapped.day !== Number($('quickDay').value))) {
    $('quickMarkStatus').textContent = '请从日历选择本学期周一至周五的日期。';
    return;
  }
  const week = String($('quickWeek').value);
  const day = Number($('quickDay').value);
  const start = Number($('quickPeriod').value);
  const period = DUTY_PERIODS.find(item => item.start === start);
  if (!week || !day || !period) return;
  $('viewWeek').value = week;
  const monday = weekMonday(Number(week));
  const slotLabel = `第 ${week} 周${monday ? ` ${dayDate(monday, day)}` : ''}第 ${start}–${period.end} 节`;
  if (schedule.courses.some(course => isClassBusy(course, day, Number(week), period))) {
    $('quickMarkStatus').textContent = `${slotLabel}已有课程，保持“有课”，无需再标记。`;
    renderAvailability();
    return;
  }
  const key = slotKey(day, start);
  if (!busy && unavailable.weekly.includes(key)) unavailable.weekly = unavailable.weekly.filter(item => item !== key);
  const keys = unavailable.weeks[week] || [];
  const next = busy ? sortedKeys([...keys, key]) : keys.filter(item => item !== key);
  if (next.length) unavailable.weeks[week] = next;
  else delete unavailable.weeks[week];
  availabilityRevision++;
  $('availabilitySaveStatus').textContent = '标记已更新，请在第 3 步提交保存。';
  $('quickMarkStatus').textContent = `${slotLabel}已${busy ? '标记有事' : '恢复空闲'}，下方已跳到第 ${week} 周。`;
  renderAvailability();
  $('viewWeek').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$('quickAddBusy').addEventListener('click', () => markSelectedSlot(true));
$('quickClearBusy').addEventListener('click', () => markSelectedSlot(false));
$('availabilityGrid').addEventListener('click', event => {
  if (!schedule) return;
  const cell = event.target.closest('.availability-cell');
  if (!cell || cell.classList.contains('is-class')) return;
  const week = String($('viewWeek').value || 1);
  const key = slotKey(Number(cell.dataset.day), Number(cell.dataset.start));
  if (event.target.closest('[data-repeat]')) {
    unavailable.weekly = toggleKey(unavailable.weekly, key);
    if (unavailable.weekly.includes(key)) {
      unavailable.weeks[week] = (unavailable.weeks[week] || []).filter(item => item !== key);
      if (!unavailable.weeks[week].length) delete unavailable.weeks[week];
    }
  } else if (unavailable.weekly.includes(key)) {
    unavailable.weekly = toggleKey(unavailable.weekly, key);
  } else {
    const changed = toggleKey(unavailable.weeks[week] || [], key);
    if (changed.length) unavailable.weeks[week] = changed;
    else delete unavailable.weeks[week];
  }
  availabilityRevision++;
  $('availabilitySaveStatus').textContent = '标记已更新，请在第 3 步提交保存。';
  renderAvailability();
});

/* ------------------------------ 成员 ------------------------------ */

// 姓名必须已从教务系统读取，且课表和部门齐全后才可提交。
// 按钮保持可点：未选部门时点一下直接提示，比灰掉更不容易让人以为“没有提交按钮”。
function updateSubmitState() {
  const ready = Boolean(schedule) && Boolean($('memberName').value.trim()) && Boolean($('dept').value);
  const btn = $('saveMember');
  btn.classList.toggle('is-ready', ready);
  btn.title = ready ? '' : (!schedule ? '请先读取课表' : (!$('memberName').value.trim() ? '请先从教务系统读取姓名' : '请选择部门'));
}

$('dept').addEventListener('change', updateSubmitState);

$('saveMember').onclick = async () => {
  if (!schedule) return status('memberStatus', '请先回到第 2 步读取课表。', 'error');
  const name = $('memberName').value.trim();
  const dept = $('dept').value;
  if (!name) {
    status('memberStatus', '请先从教务系统读取姓名（回到第 2 步读取课表会自动带出）。', 'error');
    return $('memberName').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  if (!dept) {
    status('memberStatus', '请先选择所属部门，再点「提交我的课表」。', 'error');
    $('dept').focus();
    return $('dept').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  await withBusy($('saveMember'), '提交中…', async () => {
    try {
      const previousName = localStorage.getItem('memberName');
      const token = previousName === name ? localStorage.getItem('memberToken') : null;
      const data = await api('/api/members', {
        method: 'POST',
        body: JSON.stringify({
          dept, semester: schedule.semester, courses: schedule.courses,
          unavailable,
          token: token || undefined
        })
      });
      localStorage.setItem('memberName', name);
      localStorage.setItem('memberDept', dept);
      if (data.memberToken) localStorage.setItem('memberToken', data.memberToken);
      $('availabilitySaveStatus').textContent = '本次有事标记已保存，可返回第 2 步查看。';
      status('memberStatus', '提交成功。管理员排好班后会统一发布值班表。', 'success');
      $('memberStatus').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      const message = e.status === 403
        ? e.message
        : `提交失败：${e.message}`;
      status('memberStatus', message, 'error');
    }
  });
};

/* ------------------------------ 启动 ------------------------------ */

refreshSession();
updateSubmitState();
updateQuickControls();

// 登录状态只看内嵌窗口自己有没有进到教务系统。
// 浏览器里的学校 Cookie 存在 /school 路径下，/api/* 请求带不过去，
// 所以不能用服务端探测判断，否则刷新页面就会误判成“未登录”。
let loginWatcher = null;
let escapeRecoveries = 0;

function frameHref() {
  const frame = $('schoolFrame');
  try { return frame.contentWindow.location.href; } catch { return null; }
}

function isFrameInSchool() {
  const href = frameHref();
  return Boolean(href) && /\/school\/jsxsd\//i.test(href) && !/Logon\.do/i.test(href);
}

function startLoginWatcher() {
  if (loginWatcher) return;
  loginWatcher = setInterval(() => {
    const href = frameHref();
    // 读不到地址 = iframe 跳到了别的域名（登录成功后 SSO 用了绝对地址）。
    // 把窗口拉回代理登录入口，浏览器带着站内 Cookie 会被 SSO 自动放行。
    if (href === null) {
      if (escapeRecoveries < 3) {
        escapeRecoveries += 1;
        status('loginStatus', '登录已完成，正在回到站内…');
        loadLoginFrame(true);
      }
      return;
    }
    if (!/\/school\/jsxsd\//i.test(href) || /Logon\.do/i.test(href)) return;
    escapeRecoveries = 0;
    $('sessionBadge').textContent = '已登录';
    if (document.querySelector('.panel.active')?.dataset.panel === '1') {
      showStep(2);
      // 登录后自动读一次（走后端抓取，不再动 iframe），失败再提示手动点。
      if (!schedule && !loadPromise) {
        status('scheduleStatus', '已登录，正在自动读取课表…');
        loadSchedule();
      }
    }
  }, 1500);
}

(async () => {
  // 先打一次 /school 请求，让浏览器把已有的学校 Cookie 带到服务端会话里（读取时用得到）。
  await fetch('/school/framework/images/chucuole.gif', { cache: 'no-store' }).catch(() => {});

  showStep(1);
  $('sessionBadge').textContent = '未登录';
  status('loginStatus', IS_MOBILE
    ? '登录成功后会自动进入下一步；看不清可以点「全屏打开登录页」。'
    : '在下面窗口登录成功后会自动进入下一步。');
  loadLoginFrame();
  startLoginWatcher();
})();

// 从整页登录返回本页（手机端）时，重新加载内嵌窗口，交给上面的监视器判断。
window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  if (isFrameInSchool()) return;
  loadLoginFrame(true);
});
