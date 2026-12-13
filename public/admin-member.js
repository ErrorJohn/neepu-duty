// 管理员代成员查看课表与请假时段；只调用需要后台会话的接口。
const memberEditor = { member: null };
const memberDays = ['周一', '周二', '周三', '周四', '周五'];
const memberShifts = [
  { label: '第 3–4 节', start: 3, end: 4 },
  { label: '第 5–6 节', start: 5, end: 6 },
  { label: '第 7–8 节', start: 7, end: 8 }
];
function memberEditStatus(message, type = '') {
  $('memberEditStatus').textContent = message;
  $('memberEditStatus').className = `status ${type}`;
}
function memberSlotKey(day, start) { return `${day}-${start}`; }
function memberCoursesFor(day, week, shift) {
  return memberEditor.member.courses.filter(course => course.day === day
    && course.weeks.includes(week)
    && (!course.startPeriod || !course.endPeriod || course.startPeriod <= shift.end && course.endPeriod >= shift.start));
}
function memberHasUnsavedCourses() {
  try { collectMemberCourses(); return false; }
  catch { return true; }
}
function memberUnavailable() {
  return memberEditor.member.unavailable;
}
function renderMemberGrid() {
  if (!memberEditor.member) return;
  const week = String($('memberWeek').value || 1);
  const unavailable = memberUnavailable();
  const monday = new Date(Date.UTC(2026, 8, 7 + (Number(week) - 1) * 7));
  const dateLabel = day => {
    const date = new Date(monday.getTime() + (day - 1) * 86400000);
    return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
  };
  const headings = $('memberDialog').querySelectorAll('.member-grid thead th');
  memberDays.forEach((label, index) => { headings[index + 1].textContent = `${label} ${dateLabel(index + 1)}`; });
  $('memberWeek').title = `第 ${week} 周：${dateLabel(1)}—${dateLabel(5)}`;
  $('memberGrid').innerHTML = memberShifts.map(shift => `<tr><th scope="row">${shift.label}</th>${memberDays.map((dayName, index) => {
    const day = index + 1;
    const key = memberSlotKey(day, shift.start);
    const courses = memberCoursesFor(day, Number(week), shift);
    const weekly = unavailable.weekly.includes(key);
    const once = unavailable.weeks[week]?.includes(key);
    const state = courses.length ? 'class' : weekly || once ? 'personal' : 'free';
    const detail = courses.length ? courses.map(course => course.name).join('、') : weekly ? '每周有事' : once ? '仅本周' : '';
    return `<td><button type="button" class="is-${state}" data-day="${day}" data-start="${shift.start}" aria-label="${dayName}${shift.label} ${state === 'class' ? '有课' : state === 'personal' ? '有事' : '空闲'}"><strong>${state === 'class' ? '有课' : state === 'personal' ? '有事' : '空闲'}</strong>${detail ? `<small title="${escapeHtml(detail)}">${escapeHtml(detail)}</small>` : ''}${state !== 'class' ? `<span class="member-repeat" data-repeat="1">${weekly ? '取消每周' : '设为每周有事'}</span>` : ''}</button></td>`;
  }).join('')}</tr>`).join('');
}
function memberCourseRow(course = {}) {
  const row = document.createElement('div');
  row.className = 'member-course-row';
  row.dataset.original = JSON.stringify(course);
  row.innerHTML = `<label>课程名称<input data-field="name" maxlength="120" value="${escapeHtml(course.name || '')}" placeholder="课程名称"></label>
    <label>星期<select data-field="day">${Array.from({ length: 7 }, (_, index) => `<option value="${index + 1}" ${course.day === index + 1 ? 'selected' : ''}>周${'一二三四五六日'[index]}</option>`).join('')}</select></label>
    <label>节次<input data-field="period" value="${course.startPeriod && course.endPeriod ? `${course.startPeriod}-${course.endPeriod}` : ''}" placeholder="如 3-4"></label>
    <label>教学周<input data-field="weeks" value="${escapeHtml((course.weeks || []).join(','))}" placeholder="如 1-8,10,12-16"></label>
    <button type="button" class="secondary" data-delete-course>删除</button>`;
  row.querySelector('[data-delete-course]').onclick = () => { row.remove(); updateMemberCourseDraft(); };
  for (const field of row.querySelectorAll('[data-field]')) field.addEventListener('change', updateMemberCourseDraft);
  return row;
}
function renderMemberCourses() {
  $('memberCourses').replaceChildren(...memberEditor.member.courses.map(memberCourseRow));
}
function parseMemberWeeks(value) {
  const result = new Set();
  for (const part of String(value).split(/[,，、]/)) {
    const match = part.trim().match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/);
    if (!match) throw new Error('教学周请填写如 1-8,10,12-16');
    const from = Number(match[1]);
    const to = Number(match[2] || match[1]);
    if (from < 1 || to > 60 || from > to) throw new Error('教学周须在 1–60 周内');
    for (let week = from; week <= to; week++) result.add(week);
  }
  if (!result.size) throw new Error('请填写课程的教学周');
  return [...result].sort((a, b) => a - b);
}
function collectMemberCourses() {
  return [...$('memberCourses').querySelectorAll('.member-course-row')].map(row => {
    const previous = JSON.parse(row.dataset.original || '{}');
    const name = row.querySelector('[data-field="name"]').value.trim();
    if (!name) throw new Error('课程名称不能为空');
    const day = Number(row.querySelector('[data-field="day"]').value);
    const periodText = row.querySelector('[data-field="period"]').value.trim();
    const periodMatch = periodText.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
    if (!periodMatch) throw new Error('节次请填写如 3-4');
    const startPeriod = Number(periodMatch[1]);
    const endPeriod = Number(periodMatch[2]);
    if (startPeriod < 1 || endPeriod > 20 || startPeriod > endPeriod) throw new Error('节次范围无效');
    const weeks = parseMemberWeeks(row.querySelector('[data-field="weeks"]').value);
    return { ...previous, name, day, dayName: `星期${'一二三四五六日'[day - 1]}`,
      startPeriod, endPeriod, weeks, weeksText: `${weeks.join(',')}周` };
  });
}
function updateMemberCourseDraft() {
  try {
    const courses = collectMemberCourses();
    memberEditor.member.courses = courses;
    memberEditStatus('课表已修改，点击保存后生效。');
    renderMemberGrid();
  } catch (error) { memberEditStatus(error.message, 'error'); }
}
async function openMemberEditor(name) {
  try {
    const { member } = await api(`/api/admin/member?name=${encodeURIComponent(name)}`);
    memberEditor.member = member;
    $('memberDialogTitle').textContent = `${member.name} · 课表和空闲时段`;
    const maxWeek = Math.min(60, Math.max(20, Number($('week').value) || 1,
      ...member.courses.flatMap(course => course.weeks || []), ...Object.keys(member.unavailable.weeks).map(Number)));
    $('memberWeek').innerHTML = Array.from({ length: maxWeek }, (_, index) => `<option value="${index + 1}">第 ${index + 1} 周</option>`).join('');
    $('memberWeek').value = String(Math.min(Number($('week').value) || 1, maxWeek));
    $('memberPosition').value = member.position || '';
    $('memberClass').value = member.className || '';
    renderMemberCourses();
    renderMemberGrid();
    memberEditStatus('更改会在保存后参与重新排班。');
    $('memberDialog').showModal();
  } catch (error) { status(`读取成员课表失败：${error.message}`, 'error'); }
}
function closeMemberEditor() { $('memberDialog').close(); memberEditor.member = null; }
$('closeMemberDialog').onclick = closeMemberEditor;
$('cancelMemberEdit').onclick = closeMemberEditor;
$('memberDialog').addEventListener('cancel', () => { memberEditor.member = null; });
$('memberWeek').addEventListener('change', () => {
  if (memberHasUnsavedCourses()) {
    memberEditStatus('先把课程信息填写完整，再切换教学周。', 'error');
    return;
  }
  renderMemberGrid();
});
$('memberGrid').addEventListener('click', event => {
  const button = event.target.closest('button[data-day]');
  if (!button || button.classList.contains('is-class')) return;
  if (memberHasUnsavedCourses()) return memberEditStatus('先把课程信息填写完整，再标记有事。', 'error');
  const week = String($('memberWeek').value);
  const key = memberSlotKey(Number(button.dataset.day), Number(button.dataset.start));
  const unavailable = memberUnavailable();
  if (event.target.closest('[data-repeat]')) {
    unavailable.weekly = unavailable.weekly.includes(key) ? unavailable.weekly.filter(item => item !== key) : [...unavailable.weekly, key];
    if (unavailable.weekly.includes(key)) unavailable.weeks[week] = (unavailable.weeks[week] || []).filter(item => item !== key);
  } else if (unavailable.weekly.includes(key)) unavailable.weekly = unavailable.weekly.filter(item => item !== key);
  else {
    const current = unavailable.weeks[week] || [];
    unavailable.weeks[week] = current.includes(key) ? current.filter(item => item !== key) : [...current, key];
  }
  if (!unavailable.weeks[week]?.length) delete unavailable.weeks[week];
  memberEditStatus('空闲状态已修改，点击保存后生效。');
  renderMemberGrid();
});
$('addMemberCourse').onclick = () => { $('memberCourses').append(memberCourseRow()); memberEditStatus('请填写新课程，保存后生效。'); };
$('saveMemberEdit').onclick = async () => {
  if (!memberEditor.member) return;
  try {
    const courses = collectMemberCourses();
    const member = memberEditor.member;
    if (!confirm(`保存「${member.name}」的课表和有事时段，并重新计算排班？`)) return;
    $('saveMemberEdit').disabled = true;
    const result = await api('/api/admin/member', { method: 'PUT', body: JSON.stringify({
      name: member.name, updatedAt: member.updatedAt, courses, unavailable: member.unavailable,
      position: $('memberPosition').value.trim(), className: $('memberClass').value.trim()
    }) });
    member.updatedAt = result.updatedAt;
    closeMemberEditor();
    try {
      await showAdmin();
      if (roster) {
        roster = await api(`/api/admin/roster?week=${encodeURIComponent(roster.week)}`);
        renderRoster();
      }
      status(`已保存成员「${member.name}」的课表和空闲时段；值班表已重新计算。`, 'success');
    } catch (error) { status(`已保存成员数据，请重新生成值班表：${error.message}`, 'warn'); }
  } catch (error) { memberEditStatus(`保存失败：${error.message}`, 'error'); }
  finally { $('saveMemberEdit').disabled = false; }
};
