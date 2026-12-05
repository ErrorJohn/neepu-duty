const $ = id => document.getElementById(id);
const LOGIN_SRC = $('schoolFrame').dataset.loginSrc;

let schedule = null;
const state = {
  memberName: localStorage.getItem('memberName') || '',
  dept: localStorage.getItem('memberDept') || ''
};
$('memberName').value = state.memberName;
$('dept').value = state.dept;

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
  window.scrollTo({ top: 0, behavior: 'smooth' });
  // 手机端内嵌窗口按桌面版宽度渲染再缩放，保证学校给的是桌面版页面。
  if (IS_MOBILE) layoutMobileFrame();
  if (n === 3) {
    refreshMembers();
    detectName();
    updateSubmitState();
  }
}

// 从教务系统首页读取姓名，省去手动填写。
async function detectName() {
  const input = $('memberName');
  if (!input || input.value.trim()) return;
  const apply = name => {
    input.value = name;
    localStorage.setItem('memberName', name);
    input.dataset.auto = '1';
    status('memberStatus', `姓名已从教务系统自动读取：${name}（可以修改）`, 'success');
  };
  try {
    const result = await api('/api/profile');
    if (result.name) return apply(result.name);
  } catch { /* 服务端会话不可用时回退到浏览器会话 */ }
  try {
    const res = await fetch('/school/jsxsd/framework/xsMainV.htmlx', { cache: 'no-store' });
    const html = await res.text();
    const parsed = await api('/api/profile/parse', { method: 'POST', body: JSON.stringify({ html }) });
    if (parsed.name) apply(parsed.name);
  } catch { /* 读不到就留空让用户自己填 */ }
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
  renderCourses();
  $('sessionBadge').textContent = '已登录';
  status('scheduleStatus', `已读取 ${schedule.semester || '当前学期'} 的 ${schedule.courses.length} 门课程，核对无误后点「课表正确，下一步」。`, 'success');
  updateSubmitState();
  refreshSession();
}

function renderCourses() {
  const rows = schedule?.courses || [];
  $('courseRows').innerHTML = rows.length
    ? rows.map(c => `<tr><td>${escapeHtml(c.dayName)}</td><td>${escapeHtml(c.name)}${c.group ? `<br><small>${escapeHtml(c.group)}</small>` : ''}</td><td>${escapeHtml(c.weeksText)}</td><td>${c.startPeriod}-${c.endPeriod}</td><td>${escapeHtml(c.location)}</td></tr>`).join('')
    : '<tr><td colspan="5" class="empty">没有课程</td></tr>';
  if (schedule?.semester && !$('semester').value) $('semester').value = schedule.semester;
}

/* ------------------------------ 成员 ------------------------------ */

// 三个条件齐了才允许提交，避免提交后才发现缺东西。
function updateSubmitState() {
  const ready = Boolean(schedule) && Boolean($('memberName').value.trim()) && Boolean($('dept').value);
  const btn = $('saveMember');
  btn.disabled = !ready;
  btn.title = ready ? '' : (!schedule ? '请先读取课表' : (!$('memberName').value.trim() ? '请填写姓名' : '请选择部门'));
}

$('memberName').addEventListener('input', updateSubmitState);
$('dept').addEventListener('change', updateSubmitState);

$('saveMember').onclick = async () => {
  if (!schedule) return status('memberStatus', '请先回到第 2 步读取课表。', 'error');
  const name = $('memberName').value.trim();
  const dept = $('dept').value;
  if (!name) return status('memberStatus', '请填写姓名。', 'error');
  if (!dept) return status('memberStatus', '请选择所属部门。', 'error');

  await withBusy($('saveMember'), '提交中…', async () => {
    try {
      const data = await api('/api/members', {
        method: 'POST',
        body: JSON.stringify({
          name, dept, semester: schedule.semester, courses: schedule.courses,
          token: localStorage.getItem('memberToken') || undefined
        })
      });
      localStorage.setItem('memberName', name);
      localStorage.setItem('memberDept', dept);
      if (data.memberToken) localStorage.setItem('memberToken', data.memberToken);
      status('memberStatus', `提交成功，你已是第 ${data.memberCount} 位提交的成员。管理员排好班后会统一发布值班表。`, 'success');
      refreshMembers();
    } catch (e) {
      const message = e.status === 403
        ? '这个名字已经被提交过了。如果就是你本人，请换用当时提交的那台手机/浏览器，或让管理员移除旧记录。'
        : `提交失败：${e.message}`;
      status('memberStatus', message, 'error');
    }
  });
};

async function refreshMembers() {
  $('members').innerHTML = '<span class="empty">正在读取…</span>';
  try {
    const data = await api('/api/members');
    $('members').innerHTML = data.members.length
      ? data.members.map(m => `<div class="member"><strong>${escapeHtml(m.name)}</strong>${m.dept ? `<span class="tag">${escapeHtml(m.dept)}</span>` : '<span class="tag warn">未选部门</span>'}<br><small>${m.courseCount} 门课</small></div>`).join('')
      : '<span class="empty">还没有人提交</span>';
  } catch (e) {
    $('members').textContent = e.message;
  }
}

/* ------------------------------ 启动 ------------------------------ */

refreshSession();
updateSubmitState();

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
