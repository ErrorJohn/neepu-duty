const $ = id => document.getElementById(id);
let roster = null;

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function status(text, type = '') {
  const el = $('status');
  el.textContent = text;
  el.className = `status ${type}`;
}
function loginStatus(text, type = '') {
  const el = $('loginStatus');
  el.textContent = text;
  el.className = `status ${type}`;
}
async function api(url, options) {
  const res = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) } });
  const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

function showLogin() {
  $('login').hidden = false;
  $('admin').hidden = true;
  $('groupBadge').textContent = '未登录';
  $('password').focus();
}

async function showAdmin() {
  $('login').hidden = true;
  $('admin').hidden = false;
  const info = await api('/api/admin/info');
  $('groupBadge').textContent = `${info.memberCount} 人已提交`;
  $('memberUrl').value = `${location.origin}/`;
  renderMembers(info.members);
}

async function boot() {
  try {
    const session = await api('/api/admin/session');
    if (session.ok) { await showAdmin(); return; }
  } catch { /* 未登录 */ }
  showLogin();
}

$('doLogin').onclick = async () => {
  const password = $('password').value;
  if (!password) return loginStatus('请输入密码', 'error');
  $('doLogin').disabled = true;
  $('doLogin').textContent = '登录中…';
  try {
    await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
    loginStatus('');
    $('password').value = '';
    await showAdmin();
  } catch (e) {
    loginStatus(e.status === 429 ? '尝试次数过多，请 10 分钟后再试。' : '密码不正确，请重新输入。', 'error');
  } finally {
    $('doLogin').disabled = false;
    $('doLogin').textContent = '登录';
  }
};

$('password').addEventListener('keydown', event => {
  if (event.key === 'Enter') $('doLogin').click();
});

$('logout').onclick = async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  roster = null;
  $('rosterRows').innerHTML = '<tr><td colspan="5" class="empty">还没有生成</td></tr>';
  $('summary').innerHTML = '';
  $('counts').innerHTML = '';
  $('members').innerHTML = '';
  $('status').textContent = '选择教学周，点「生成值班表」。';
  $('status').className = 'status';
  showLogin();
};

function renderMembers(members) {
  $('members').innerHTML = members.length
    ? members.map(m => `<div class="member"><strong>${escapeHtml(m.name)}</strong>${m.dept ? `<span class="tag">${escapeHtml(m.dept)}</span>` : '<span class="tag warn">未分组</span>'}<br><small>${escapeHtml(m.semester || '当前学期')} · ${m.courseCount} 门课${m.position ? ` · ${escapeHtml(m.position)}` : ''}${m.className ? ` · ${escapeHtml(m.className)}` : ''}</small><br><button class="mini" data-member="${escapeHtml(m.name)}">查看 / 修改</button> <button class="mini danger" data-remove="${escapeHtml(m.name)}">移除</button></div>`).join('')
    : '<span class="empty">还没有成员</span>';
  document.querySelectorAll('[data-member]').forEach(btn => {
    btn.onclick = () => openMemberEditor(btn.dataset.member);
  });
  document.querySelectorAll('[data-remove]').forEach(btn => {
    btn.onclick = async () => {
      const name = btn.dataset.remove;
      if (!confirm(`移除成员「${name}」的课表？对方可以重新提交。`)) return;
      try {
        await api('/api/admin/reset-member', { method: 'POST', body: JSON.stringify({ name }) });
        await showAdmin();
        status(`已移除「${name}」，对方可重新提交课表。`, 'success');
      } catch (e) {
        status(`移除失败：${e.message}`, 'error');
      }
    };
  });
}

$('generate').onclick = async () => {
  const week = $('week').value || '1';
  const btn = $('generate');
  btn.disabled = true;
  btn.textContent = '生成中…';
  status('正在按课表排班…');
  try {
    roster = await api(`/api/admin/roster?week=${encodeURIComponent(week)}`);
    renderRoster();
    const s = roster.summary;
    const tips = [];
    if (s.belowMinimum) tips.push(`${s.belowMinimum} 个时段没人，课表冲突无法覆盖`);
    if (s.unscheduled) tips.push(`${s.unscheduled} 人这周没排到`);
    if (s.unassigned) tips.push(`${s.unassigned} 人还没选部门`);
    status(`第 ${roster.week} 周已生成：${s.slots} 个时段、共 ${s.totalDuties} 人次${tips.length ? '；' + tips.join('；') : ''}。`, tips.length ? 'warn' : 'success');
  } catch (e) {
    status(e.status === 404 ? '还没有成员提交课表，先把链接发给成员吧。' : `生成失败：${e.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '生成值班表';
  }
};

function renderRoster() {
  $('rosterRows').innerHTML = roster.roster.map(slot => {
    const people = slot.assignees.length
      ? slot.assignees.map(a => `<span class="person">${escapeHtml(a.name)}<span class="tag">${escapeHtml(a.dept)}</span></span>`).join('')
      : '<span class="miss">无人空闲</span>';
    const flag = slot.status === 'full'
      ? '<span class="tag ok">满编</span>'
      : slot.status === 'partial'
        ? `<span class="tag warn">${slot.assignees.length} 人${slot.missingDepts?.length ? `·缺${slot.missingDepts.map(d => d.replace('组', '')).join('/')}` : ''}</span>`
        : '<span class="tag danger">无人</span>';
    const manual = slot.manual ? '<span class="tag manual">手动</span>' : '';
    const index = roster.roster.indexOf(slot);
    return `<tr class="${slot.status === 'short' ? 'row-short' : ''}">
      <td>${slot.dayName}</td><td>${slot.shift}</td>
      <td>${people}${manual}</td>
      <td>${flag}</td>
      <td><button class="mini" data-edit="${index}">调整</button></td>
    </tr>`;
  }).join('');

  document.querySelectorAll('[data-edit]').forEach(btn => {
    btn.onclick = () => openEditor(Number(btn.dataset.edit));
  });

  const s = roster.summary;
  $('summary').innerHTML = [
    `<span class="count">时段 ${s.slots}</span>`,
    `<span class="count">有人 ${s.coveredSlots}</span>`,
    `<span class="count">三组齐全 ${s.fullSlots}</span>`,
    `<span class="count ${s.belowMinimum ? 'bad' : ''}">无人 ${s.belowMinimum}</span>`,
    `<span class="count">总人次 ${s.totalDuties}</span>`,
    `<span class="count ${s.unscheduled ? 'bad' : ''}">已排 ${s.scheduledMembers}/${s.scheduledCount} 人</span>`,
    s.manualSlots ? `<span class="count">手动调整 ${s.manualSlots} 个时段</span>` : '',
    s.unassigned ? `<span class="count bad">未选部门 ${s.unassigned} 人（未参与排班）</span>` : ''
  ].join('');
  $('counts').innerHTML = Object.entries(roster.counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([name, count]) => `<span class="count">${escapeHtml(name)}：${count} 次</span>`).join('');
}

/* --------------------------- 手动调整 --------------------------- */

let editingIndex = -1;

function openEditor(index) {
  editingIndex = index;
  const slot = roster.roster[index];
  const availableNames = new Set((slot.available || []).map(a => a.name));
  const current = new Set(slot.assignees.map(a => a.name));
  const depts = roster.departments || ['网安组', '智创组', '媒体组'];

  $('editTitle').textContent = `第 ${roster.week} 周 · ${slot.dayName} ${slot.shift}`;
  $('editList').innerHTML = depts.map(dept => {
    const people = (roster.members || []).filter(m => m.dept === dept);
    if (!people.length) return '';
    const rows = people.map(person => {
      const busy = !availableNames.has(person.name);
      return `<label class="pick">
        <input type="checkbox" value="${escapeHtml(person.name)}" ${current.has(person.name) ? 'checked' : ''}>
        <span>${escapeHtml(person.name)}</span>
        ${busy ? '<span class="tag danger">有课</span>' : '<span class="tag ok">空闲</span>'}
      </label>`;
    }).join('');
    return `<div class="pick-group"><div class="pick-head">${escapeHtml(dept)}</div>${rows}</div>`;
  }).join('') || '<p class="empty">还没有成员</p>';

  $('editHint').textContent = '';
  $('editHint').className = 'status';
  updateEditCount();
  document.querySelectorAll('#editList input[type=checkbox]').forEach(box => {
    box.onchange = () => {
      const checked = document.querySelectorAll('#editList input:checked');
      if (checked.length > 3) {
        box.checked = false;
        $('editHint').textContent = '一个时段最多 3 人';
        $('editHint').className = 'status error';
      }
      updateEditCount();
    };
  });

  if (typeof $('editDialog').showModal === 'function') $('editDialog').showModal();
  else $('editDialog').setAttribute('open', '');
}

function selectedNames() {
  return [...document.querySelectorAll('#editList input:checked')].map(box => box.value);
}

function updateEditCount() {
  const n = selectedNames().length;
  $('editSave').textContent = `保存（${n} 人）`;
}

$('editCancel').onclick = () => closeEditor();
$('editDialog').addEventListener('cancel', event => { event.preventDefault(); closeEditor(); });

function closeEditor() {
  if (typeof $('editDialog').close === 'function') $('editDialog').close();
  else $('editDialog').removeAttribute('open');
  editingIndex = -1;
}

async function applyOverride(names) {
  const slot = roster.roster[editingIndex];
  if (!slot) return;
  try {
    roster = await api('/api/admin/roster/override', {
      method: 'POST',
      body: JSON.stringify({ week: roster.week, day: slot.day, shift: slot.shift, names })
    });
    closeEditor();
    renderRoster();
    status(names.length ? `已调整 ${slot.dayName} ${slot.shift} 的值班人员。` : `已恢复 ${slot.dayName} ${slot.shift} 的自动排班。`, 'success');
  } catch (e) {
    $('editHint').textContent = `保存失败：${e.message}`;
    $('editHint').className = 'status error';
  }
}

$('editSave').onclick = () => applyOverride(selectedNames());
$('editClear').onclick = () => applyOverride([]);

$('resetManual').onclick = async () => {
  if (!roster) return status('请先生成值班表。', 'error');
  if (!confirm(`清除第 ${roster.week} 周的全部手动调整？`)) return;
  try {
    roster = await api('/api/admin/roster/reset', { method: 'POST', body: JSON.stringify({ week: roster.week }) });
    renderRoster();
    status(`已清除第 ${roster.week} 周的手动调整，恢复自动排班。`, 'success');
  } catch (e) {
    status(`清除失败：${e.message}`, 'error');
  }
};

function rosterLines() {
  const lines = [`第 ${roster.week} 周值班表`, ''];
  let lastDay = '';
  for (const slot of roster.roster) {
    if (slot.dayName !== lastDay) { lines.push(''); lastDay = slot.dayName; lines.push(`【${slot.dayName}】`); }
    const who = slot.assignees.length
      ? slot.assignees.map(a => `${a.name}(${a.dept.replace('组', '')})`).join(' ')
      : '无人空闲';
    lines.push(`  ${slot.shift}  ${who}`);
  }
  return lines.join('\n');
}

$('copyText').onclick = async () => {
  if (!roster) return status('请先生成值班表。', 'error');
  const text = rosterLines();
  try {
    await navigator.clipboard.writeText(text);
    status('已复制到剪贴板，可以直接粘贴到群里。', 'success');
  } catch {
    const area = document.createElement('textarea');
    area.value = text; document.body.appendChild(area); area.select();
    document.execCommand('copy'); area.remove();
    status('已复制到剪贴板。', 'success');
  }
};

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('exportXlsx').onclick = () => {
  if (!roster) return status('请先生成值班表。', 'error');
  status('正在生成 Excel…');
  window.location.href = `/api/admin/roster.xlsx?week=${encodeURIComponent(roster.week)}`;
};

$('exportCsv').onclick = () => {
  if (!roster) return status('请先生成值班表。', 'error');
  const rows = [['星期', '时段', '值班成员', '部门', '人数', '来源']];
  for (const slot of roster.roster) {
    rows.push([
      slot.dayName,
      slot.shift,
      slot.assignees.map(a => a.name).join('、'),
      slot.assignees.map(a => a.dept).join('、'),
      slot.assignees.length,
      slot.manual ? '手动' : '自动'
    ]);
  }
  const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  download(`值班表-第${roster.week}周.csv`, csv, 'text/csv;charset=utf-8');
};

$('exportJson').onclick = () => {
  if (!roster) return status('请先生成值班表。', 'error');
  download(`值班表-第${roster.week}周.json`, JSON.stringify(roster, null, 2), 'application/json');
};

$('print').onclick = () => {
  if (!roster) return status('请先生成值班表。', 'error');
  window.print();
};

$('copyMemberUrl').onclick = async () => {
  const value = $('memberUrl').value;
  try { await navigator.clipboard.writeText(value); status('成员地址已复制。', 'success'); }
  catch { $('memberUrl').select(); document.execCommand('copy'); status('成员地址已复制。', 'success'); }
};

boot();
