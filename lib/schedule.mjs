// 课表 HTML 解析与值班表生成。纯函数，便于单元测试。
//
// 兼容两种真实页面结构：
// 1) 东北电力大学 jwxt 当前结构：每个格子内多个 <div class="kbcontent1">，
//    内部用 <font title="周次(节次)">1-9(周)</font>、<font title="教室">二东201</font> 标注。
// 2) 旧式纯文本结构：课程名 / 教师 / 1-16(周)[01-02节] / 教室 各占一行。

const DAY_NAMES = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

export function stripHtml(value = '') {
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|tr|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\r/g, '')
    .split('\n')
    .map(line => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

// 单行文本化：保留空格，不产生换行，用于解析 <font> 内部的短文本。
function inlineText(html = '') {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
}

function attrInt(attrs, name) {
  const m = attrs.match(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, 'i'));
  return m ? Math.max(1, Number(m[1])) : 1;
}

// 把周次数组压缩成 “1-9,11-18周” 形式，便于显示。
export function formatWeeks(weeks = []) {
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (!sorted.length) return '';
  const parts = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (const week of sorted.slice(1)) {
    if (week === prev + 1) { prev = week; continue; }
    parts.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = week;
    prev = week;
  }
  parts.push(start === prev ? `${start}` : `${start}-${prev}`);
  return `${parts.join(',')}周`;
}

export function expandWeeks(value) {
  const weeks = new Set();
  // 真实页面周次带单位，如 “1-9(周)”“第1-16周”，先只保留数字与分隔符。
  const cleaned = String(value).replace(/[^\d,，\-–~]/g, ' ');
  for (const part of cleaned.replace(/ /g, ',').split(/[,，]+/)) {
    const range = part.trim().match(/^(\d+)\s*[-–~]\s*(\d+)$/);
    const single = part.trim().match(/^(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      for (let n = Math.min(start, end); n <= Math.max(start, end); n++) weeks.add(n);
    } else if (single) {
      weeks.add(Number(single[1]));
    }
  }
  return [...weeks].sort((a, b) => a - b);
}

// “第一大节” -> 1-2 节；“第3节” -> 3-3 节。
export function sectionPeriods(label = '') {
  const big = label.match(/第\s*([一二三四五六七八九十])\s*大节/);
  if (big) {
    const n = CN_NUM[big[1]];
    if (n) return { start: 2 * n - 1, end: 2 * n };
  }
  const numericBig = label.match(/第\s*(\d{1,2})\s*大节/);
  if (numericBig) {
    const n = Number(numericBig[1]);
    if (n >= 1 && n <= 10) return { start: 2 * n - 1, end: 2 * n };
  }
  const single = label.match(/第\s*([一二三四五六七八九十\d]{1,2})\s*节/);
  if (single) {
    const raw = single[1];
    const n = /^\d+$/.test(raw) ? Number(raw) : CN_NUM[raw];
    if (n) return { start: n, end: n };
  }
  return null;
}

const PERIOD_RANGE = /(\d{1,2})\s*[-–~]\s*(\d{1,2})\s*节/;

// 解析结构化 <font> 课程块（东北电力大学当前页面）。
export function parseFontBlocks(cellHtml = '') {
  const fonts = [...String(cellHtml).matchAll(/<font\b([^>]*)>([\s\S]*?)<\/font>/gi)]
    .map(m => ({
      attrs: m[1] || '',
      text: inlineText(m[2])
    }))
    .filter(f => f.text);

  const blocks = [];
  let current = null;
  const flush = () => { if (current && current.weeksText) blocks.push(current); current = null; };

  for (const font of fonts) {
    const title = (font.attrs.match(/title\s*=\s*["']([^"']*)["']/i) || [])[1] || '';
    const nameAttr = (font.attrs.match(/\bname\s*=\s*["']([^"']*)["']/i) || [])[1] || '';

    if (nameAttr === 'wkxx') continue;
    if (/周次|节次/.test(title)) {
      if (current) current.weeksText = (current.weeksText ? `${current.weeksText},` : '') + font.text;
      continue;
    }
    if (/教室/.test(title)) { if (current) current.room = font.text; continue; }
    if (/教师|老师/.test(title)) { if (current) current.teacher = font.text; continue; }
    if (title) continue;
    // 隐藏的“完整信息”块会把 通知单/班级/备注/讲课学时 也塞进 font，这里过滤掉。
    if (/^(?:[（(]|讲课|备注|通知单|班级|周次|节次)/.test(font.text)) continue;
    if (/通知单编号|备注[:：]|讲课[:：]/.test(font.text)) continue;

    // 无 title 的 font 视为课程名；若上一门课已完整则收尾。
    if (current && (current.weeksText || current.room)) flush();
    if (!current) current = { name: font.text };
    else current.name = `${current.name} ${font.text}`.trim();
  }
  flush();
  return blocks;
}

const TEXT_TIMINGS = [
  { re: /(\d[\d,，\-–~]*)\s*\(\s*周\s*\)\s*\[?\s*(\d{1,2})\s*[-–~]\s*(\d{1,2})\s*节?\s*\]?/, weeks: 1, from: 2, to: 3 },
  { re: /\[?\s*(\d{1,2})\s*[-–~]\s*(\d{1,2})\s*节\s*\]?\s*[（(]?\s*(\d[\d,，\-–~]*)\s*周/, weeks: 3, from: 1, to: 2 },
  { re: /第?\s*(\d[\d,，\-–~]*)\s*周/, weeks: 1, from: 0, to: 0 }
];

function parseTextBlocks(text = '') {
  const blocks = [];
  const segments = String(text).split(/\n?[-=—─_]{4,}\n?/).map(v => v.trim()).filter(Boolean);
  for (const segment of segments) {
    let timing = null;
    for (const pattern of TEXT_TIMINGS) {
      const m = segment.match(pattern.re);
      if (!m) continue;
      timing = {
        weeksText: m[pattern.weeks],
        matchText: m[0],
        startPeriod: pattern.from === 0 ? null : Math.min(Number(m[pattern.from]), Number(m[pattern.to])),
        endPeriod: pattern.from === 0 ? null : Math.max(Number(m[pattern.from]), Number(m[pattern.to]))
      };
      break;
    }
    if (!timing) continue;
    const lines = segment.split('\n').map(v => v.trim()).filter(Boolean);
    const compact = timing.matchText.replace(/\s+/g, '');
    const index = lines.findIndex(line => line.replace(/\s+/g, '').includes(compact));
    const at = index >= 0 ? index : lines.length - 1;
    const before = lines.slice(0, at);
    blocks.push({
      name: before[0] || '未命名课程',
      teacher: before.length > 1 ? before.slice(1).join(' ') : '',
      room: lines.slice(at + 1).join(' ').replace(/^@\s*/, '').trim(),
      weeksText: timing.weeksText,
      startPeriod: timing.startPeriod,
      endPeriod: timing.endPeriod
    });
  }
  return blocks;
}

// 统一入口：优先按结构化块解析，失败再退回纯文本。
export function parseCellCourses(text = '', cellHtml = text, fallbackPeriods = null) {
  const structured = parseFontBlocks(cellHtml);
  const raw = structured.length ? structured : parseTextBlocks(text);
  const courses = [];

  for (const block of raw) {
    const periods = block.startPeriod
      ? { start: block.startPeriod, end: block.endPeriod }
      : (fallbackPeriods || null);
    if (!periods) continue;

    const weeksSource = block.weeksText || (text.match(/([\d,，\-–~]+)\s*\(?\s*周\s*\)?/) || [])[1] || '';
    let weeks = expandWeeks(weeksSource);
    if (!weeks.length) continue;
    const scopeText = `${block.name} ${block.weeksText || ''} ${text}`;
    if (/单周/.test(scopeText)) weeks = weeks.filter(w => w % 2 === 1);
    else if (/双周/.test(scopeText)) weeks = weeks.filter(w => w % 2 === 0);
    if (!weeks.length) continue;

    // 名称里可能带班级分组，如“大学英语(25级A7)”。
    const name = String(block.name || '未命名课程').trim();
    const group = (name.match(/[（(]([^（）()]{2,20})[）)]\s*$/) || [])[1] || '';

    courses.push({
      name: group ? name.replace(/[（(][^（）()]{2,20}[）)]\s*$/, '').trim() : name,
      group,
      teacher: String(block.teacher || '').trim(),
      location: String(block.room || '').trim(),
      weeksText: formatWeeks(weeks),
      weeks,
      startPeriod: periods.start,
      endPeriod: periods.end
    });
  }
  return courses;
}

export function extractSemester(html) {
  // 优先取被选中的 <option>：真实页面是 value="2026-2027-1" selected，属性顺序不定。
  for (const match of html.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
    const attrs = match[1];
    if (!/selected/i.test(attrs)) continue;
    const value = attrs.match(/value\s*=\s*["']([^"']*)["']/i)?.[1] ?? match[2].trim();
    if (/^\d{4}-\d{4}-[12]$/.test(value)) return value;
  }
  const assigned = html.match(/xnxq01id\s*=\s*["'](\d{4}-\d{4}-[12])["']/i);
  if (assigned) return assigned[1];
  return '';
}

// 课表页每个课程块都带“班级：热动2512班”。成员提交时在服务端读出来存档，
// 只用于值班表导出的「班级」列，不在成员页面上显示。
export function extractStudentClass(html) {
  const text = String(html || '').replace(/<[^>]*>/g, ' ');
  const counts = new Map();
  for (const match of text.matchAll(/班级[:：]\s*([^\s<>，,。;；、]{2,20})/g)) {
    const name = match[1].replace(/班$/, '').trim();
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  if (!counts.size) return '';
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  return best[0];
}

export function extractSchedule(html) {
  const tables = [...html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)].map(m => m[0]);
  const table = tables.find(t => DAY_NAMES.slice(0, 5).every(day => t.includes(day)));
  const title = (String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim() || '';
  if (!table) {
    throw Object.assign(
      new Error(`课表页面已打开，但没有找到课表表格（页面标题：${title || '未知'}）`),
      { code: 'NO_TIMETABLE', title }
    );
  }

  const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => m[1]);
  const records = [];
  const rowPeriods = new Map();

  rows.forEach((rowHtml, rowIndex) => {
    let col = 0;
    const cells = [...rowHtml.matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi)];
    for (const cell of cells) {
      const colspan = attrInt(cell[2], 'colspan');
      const rowspan = attrInt(cell[2], 'rowspan');
      const text = stripHtml(cell[3]);
      records.push({ row: rowIndex, col, colspan, rowspan, text, html: cell[3] });
      col += colspan;

      const periods = sectionPeriods(text);
      if (periods && !rowPeriods.has(rowIndex)) rowPeriods.set(rowIndex, periods);
    }
  });

  // 星期表头所在列
  const dayByCol = new Map();
  for (const record of records) {
    if (record.row > 4) continue;
    for (let d = 0; d < DAY_NAMES.length; d++) {
      if (record.text.includes(DAY_NAMES[d]) && !dayByCol.has(record.col)) dayByCol.set(record.col, d + 1);
    }
  }
  if (!dayByCol.size) throw Object.assign(new Error('课表表格缺少星期表头'), { code: 'NO_TIMETABLE' });

  const courses = [];
  for (const record of records) {
    let day = dayByCol.get(record.col);
    if (!day) {
      for (let offset = 1; offset <= 3 && !day; offset++) {
        day = dayByCol.get(record.col - offset) || dayByCol.get(record.col + offset) || 0;
      }
    }
    if (!day) continue;

    // 跨行合并的课按首尾行推算节次范围
    const startPeriods = rowPeriods.get(record.row) || null;
    const endPeriods = rowPeriods.get(record.row + record.rowspan - 1) || startPeriods;
    const fallback = startPeriods ? { start: startPeriods.start, end: (endPeriods || startPeriods).end } : null;

    // 单元格内若出现显式 “[01-02节]”，优先使用
    const explicit = record.text.match(PERIOD_RANGE);
    const periods = explicit
      ? { start: Math.min(Number(explicit[1]), Number(explicit[2])), end: Math.max(Number(explicit[1]), Number(explicit[2])) }
      : fallback;

    for (const course of parseCellCourses(record.text, record.html, periods)) {
      courses.push({ ...course, day, dayName: DAY_NAMES[day - 1] });
    }
  }

  if (!courses.length) throw Object.assign(new Error('找到课表表格，但没有识别到课程时间'), { code: 'NO_COURSES' });

  // 同一门课可能同时出现在可见块与隐藏的“完整信息”块里，按 天+节次+课名+地点 合并周次。
  const merged = new Map();
  for (const course of courses) {
    const key = `${course.day}|${course.startPeriod}|${course.endPeriod}|${course.name}|${course.location}`;
    const existing = merged.get(key);
    if (!existing) { merged.set(key, { ...course }); continue; }
    existing.weeks = [...new Set([...existing.weeks, ...course.weeks])].sort((a, b) => a - b);
    existing.weeksText = existing.weeksText.length >= course.weeksText.length ? existing.weeksText : course.weeksText;
    if (!existing.teacher && course.teacher) existing.teacher = course.teacher;
    if (!existing.group && course.group) existing.group = course.group;
  }
  const unique = [...merged.values()];
  unique.sort((a, b) => a.day - b.day || a.startPeriod - b.startPeriod || a.name.localeCompare(b.name, 'zh-CN'));
  return { semester: extractSemester(html), courses: unique, className: extractStudentClass(html) };
}

export const SHIFTS = [
  { name: '第一大节', start: 1, end: 2 },
  { name: '第二大节', start: 3, end: 4 },
  { name: '第三大节', start: 5, end: 6 },
  { name: '第四大节', start: 7, end: 8 },
  { name: '第五大节', start: 9, end: 10 }
];

export function isBusy(course, day, week, shift) {
  if (course.day !== day) return false;
  if (Array.isArray(course.weeks) && !course.weeks.includes(week)) return false;
  // 节次缺失时保守处理：整天视为有课，避免把可能在课上的人排进值班。
  if (!course.startPeriod || !course.endPeriod) return true;
  return course.startPeriod <= shift.end && course.endPeriod >= shift.start;
}

// 组织架构与值班时段：只排第二、三、四大节。
export const DEPARTMENTS = ['网安组', '智创组', '媒体组'];

export const DUTY_SHIFTS = [
  { name: '第二大节', start: 3, end: 4 },
  { name: '第三大节', start: 5, end: 6 },
  { name: '第四大节', start: 7, end: 8 }
];

export const DUTY_DAYS = [1, 2, 3, 4, 5];
export function unavailableKey(day, shift) { return `${day}-${shift.start}`; }
export function isUnavailable(member, day, week, shift) {
  const key = unavailableKey(day, shift);
  return Boolean(member.unavailable?.weekly?.includes(key) || member.unavailable?.weeks?.[String(week)]?.includes(key));
}
export const TARGET_PER_SLOT = 3;
export const MIN_PER_SLOT = 1;
export const MAX_PER_WEEK = 2;

// 硬规则：每人每周最多两次、同一天最多一次。
// 目标顺序：
//   1) 每个人这一周都要排到（客观排不出的人会在 summary.unscheduled 里报告）；
//   2) 在满足 1 的前提下让人次最少：先一人一次，实在覆盖不到的空班才动用第二次机会；
//   3) 一个班有多人时，优先凑齐不同部门（第二、第三人尽量来自缺的组）。
// 没有选择部门的成员不参与自动排班，只在汇总里报告。
// options.overrides: { "1-第二大节": ["张三", "李四"] } —— 管理员手动指定的结果优先。

export function generateRoster(members, week = 1, options = {}) {
  const eligible = members.filter(member => DEPARTMENTS.includes(member.dept));
  const unassigned = members.length - eligible.length;
  const counts = Object.fromEntries(eligible.map(m => [m.name, 0]));
  const roster = [];
  const overrides = options.overrides && typeof options.overrides === 'object' ? options.overrides : {};
  const memberOrder = new Map(eligible.map((member, index) => [member.name, index]));

  for (const day of DUTY_DAYS) {
    for (const shift of DUTY_SHIFTS) {
      const available = eligible.filter(member =>
        !isUnavailable(member, day, week, shift) &&
        !(member.courses || []).some(course => isBusy(course, day, week, shift))
      );
      roster.push({
        day,
        dayName: DAY_NAMES[day - 1],
        shift: shift.name,
        assignees: [],
        available: available.map(m => ({ name: m.name, dept: m.dept })),
        manual: false
      });
    }
  }

  const manualSlots = roster.filter(slot => Array.isArray(overrides[slotKey(slot)]));
  const fixedManualSlots = manualSlots.filter(slot => overrides[slotKey(slot)].some(name => eligible.some(member => member.name === name)));
  const fixedManualSlotKeys = new Set(fixedManualSlots.map(slotKey));
  const manualAssignmentCounts = new Map();
  const manualMembersBySlot = new Map();
  for (const slot of manualSlots) {
    const selected = [];
    for (const name of new Set(overrides[slotKey(slot)])) {
      const member = eligible.find(candidate => candidate.name === name);
      if (!member || selected.some(person => person.name === name)) continue;
      selected.push({ name, dept: member.dept });
    }
    manualMembersBySlot.set(slotKey(slot), selected);
  }
  const manualUsage = new Map();
  const assignedManualByDay = new Map(DUTY_DAYS.map(day => [day, new Set()]));
  for (const slot of manualSlots) {
    const accepted = [];
    for (const person of manualMembersBySlot.get(slotKey(slot)) || []) {
      const used = manualUsage.get(person.name) || 0;
      const sameDay = assignedManualByDay.get(slot.day).has(person.name);
      if (used >= MAX_PER_WEEK || sameDay) continue;
      accepted.push(person);
      manualUsage.set(person.name, used + 1);
      assignedManualByDay.get(slot.day).add(person.name);
    }
    manualMembersBySlot.set(slotKey(slot), accepted);
    slot.assignees = accepted;
    slot.manual = true;
  }
  for (const [name, used] of manualUsage) manualAssignmentCounts.set(name, used);
  const automaticRoster = roster.filter(slot => !fixedManualSlotKeys.has(slotKey(slot)));
  const workCounts = Object.fromEntries(eligible.map(member => [member.name, manualAssignmentCounts.get(member.name) || 0]));
  const workDays = new Map(DUTY_DAYS.map(day => [day, new Set(assignedManualByDay.get(day))]));
  for (const slot of automaticRoster) slot.assignees = [];
  const assign = (slot, member) => {
    slot.assignees.push({ name: member.name, dept: member.dept });
    workCounts[member.name] += 1;
    workDays.get(slot.day).add(member.name);
  };
  const shiftIndex = slot => DUTY_SHIFTS.findIndex(shift => shift.name === slot.shift);
  const dayOrderedSlots = automaticRoster.slice().sort((a, b) => a.day - b.day || shiftIndex(a) - shiftIndex(b));
  const memberByName = new Map(eligible.map(member => [member.name, member]));

  // 分配顺序：先让“每人最多一次”覆盖尽量多的时段，再保证每个人都排到，
  // 最后才用第二次机会填补仍然没人且客观上能补的时段。
  const canWork = (member, slot) =>
    workCounts[member.name] < MAX_PER_WEEK &&
    !workDays.get(slot.day).has(member.name) &&
    slot.available.some(item => item.name === member.name);
  const openSlotsOf = member => automaticRoster.filter(slot => canWork(member, slot)).length;
  const slotOptions = slot => slot.available
    .map(item => memberByName.get(item.name))
    .filter(member => member && canWork(member, slot))
    .sort((a, b) => openSlotsOf(a) - openSlotsOf(b) || memberOrder.get(a.name) - memberOrder.get(b.name));
  const hasDept = (slot, dept) => slot.assignees.some(person => person.dept === dept);

  // 1) 时段与人一一配对：最大匹配让有人的时段数最多，同时这 15 个人各只排一次。
  const slotOfMember = new Map();
  const memberOfSlot = new Map();
  const augment = (slot, seen) => {
    for (const member of slotOptions(slot)) {
      if (seen.has(member.name)) continue;
      seen.add(member.name);
      const held = slotOfMember.get(member.name);
      if (!held || augment(held, seen)) {
        slotOfMember.set(member.name, slot);
        memberOfSlot.set(slotKey(slot), member);
        return true;
      }
    }
    return false;
  };
  for (const slot of automaticRoster.slice().sort((a, b) => a.available.length - b.available.length || a.day - b.day || shiftIndex(a) - shiftIndex(b))) {
    augment(slot, new Set());
  }
  for (const slot of dayOrderedSlots) {
    const member = memberOfSlot.get(slotKey(slot));
    if (member && canWork(member, slot)) assign(slot, member);
  }

  // 2) 还有空班时，用每天最多一班、每周最多两次的剩余机会补上（顺带让没排到的人排上）。
  while (true) {
    const ranked = automaticRoster
      .filter(slot => !slot.assignees.length)
      .map(slot => ({ slot, candidates: eligible.filter(member => canWork(member, slot)) }))
      .filter(item => item.candidates.length)
      .sort((a, b) => a.candidates.length - b.candidates.length || a.slot.day - b.slot.day || shiftIndex(a.slot) - shiftIndex(b.slot));
    if (!ranked.length) break;
    const { slot, candidates } = ranked[0];
    candidates.sort((a, b) => workCounts[a.name] - workCounts[b.name] || memberOrder.get(a.name) - memberOrder.get(b.name));
    assign(slot, candidates[0]);
  }

  // 3) 仍有人一次都没排到时，优先塞进“正好缺他这个组”的班，让一个班尽量凑齐三个组。
  const unscheduledMembers = eligible.filter(member => workCounts[member.name] === 0)
    .sort((a, b) => openSlotsOf(a) - openSlotsOf(b) || memberOrder.get(a.name) - memberOrder.get(b.name));
  for (const member of unscheduledMembers) {
    const options = automaticRoster.filter(slot => canWork(member, slot) && slot.assignees.length < TARGET_PER_SLOT);
    if (!options.length) continue;
    options.sort((a, b) =>
      Number(hasDept(a, member.dept)) - Number(hasDept(b, member.dept)) ||
      a.assignees.length - b.assignees.length ||
      a.day - b.day || shiftIndex(a) - shiftIndex(b));
    assign(options[0], member);
  }

  // 4) 交换微调：同一个班里尽量不出现两个同组的人，尽量让一个班凑齐不同组。
  const isDistinct = slot => new Set(slot.assignees.map(person => person.dept)).size === slot.assignees.length;
  const worksElsewhereOnDay = (name, day, skipSlot) => roster.some(slot =>
    slot !== skipSlot && slot.day === day && slot.assignees.some(person => person.name === name));
  let duplicates = automaticRoster.filter(slot => !isDistinct(slot)).length;
  for (let round = 0; round < 8 && duplicates > 0; round++) {
    let swapped = false;
    for (const slot of automaticRoster) {
      if (isDistinct(slot)) continue;
      for (const other of automaticRoster) {
        if (other === slot || swapped) continue;
        for (const first of slot.assignees.slice()) {
          for (const second of other.assignees.slice()) {
            if (first.dept === second.dept) continue;
            const slotDepts = [...slot.assignees.filter(person => person !== first).map(person => person.dept), second.dept];
            const otherDepts = [...other.assignees.filter(person => person !== second).map(person => person.dept), first.dept];
            if (new Set(slotDepts).size !== slotDepts.length) continue;
            if (new Set(otherDepts).size !== otherDepts.length) continue;
            if (!slot.available.some(item => item.name === second.name)) continue;
            if (!other.available.some(item => item.name === first.name)) continue;
            if (worksElsewhereOnDay(second.name, slot.day, other)) continue;
            if (worksElsewhereOnDay(first.name, other.day, slot)) continue;
            slot.assignees = slot.assignees.filter(person => person !== first).concat(second);
            other.assignees = other.assignees.filter(person => person !== second).concat(first);
            swapped = true;
            break;
          }
          if (swapped) break;
        }
      }
    }
    if (!swapped) break;
    duplicates = automaticRoster.filter(slot => !isDistinct(slot)).length;
  }

  // 手动格按有效指定成员整体覆盖自动结果。
  for (const slot of manualSlots) {
    slot.assignees = manualMembersBySlot.get(slotKey(slot)) || [];
    slot.manual = true;
  }


  // 按最终结果重新统计次数与状态
  for (const name of Object.keys(counts)) counts[name] = 0;
  for (const slot of roster) {
    for (const person of slot.assignees) counts[person.name] = (counts[person.name] || 0) + 1;
    const depts = new Set(slot.assignees.map(p => p.dept));
    slot.missingDepts = DEPARTMENTS.filter(d => !depts.has(d));
    slot.status = slot.assignees.length >= TARGET_PER_SLOT && slot.missingDepts.length === 0
      ? 'full'
      : slot.assignees.length >= MIN_PER_SLOT ? 'partial' : 'short';
  }

  const shortSlots = roster.filter(slot => slot.status !== 'full');
  const belowMinimum = roster.filter(slot => slot.status === 'short');
  const unscheduled = eligible.filter(member => counts[member.name] === 0).map(member => member.name);
  return {
    week,
    departments: [...DEPARTMENTS],
    roster,
    counts,
    unassigned,
    unscheduled,
    manualSlots: roster.filter(slot => slot.manual).length,
    rules: { oneShiftPerDay: true, maxPerWeek: MAX_PER_WEEK, targetPerSlot: TARGET_PER_SLOT, minPerSlot: MIN_PER_SLOT },
    summary: {
      slots: roster.length,
      coveredSlots: roster.filter(s => s.assignees.length > 0).length,
      fullSlots: roster.filter(s => s.status === 'full').length,
      partialSlots: shortSlots.length - belowMinimum.length,
      belowMinimum: belowMinimum.length,
      totalDuties: roster.reduce((sum, slot) => sum + slot.assignees.length, 0),
      memberCount: members.length,
      scheduledCount: eligible.length,
      scheduledMembers: eligible.filter(member => counts[member.name] > 0).length,
      unscheduled: unscheduled.length,
      unassigned,
      manualSlots: roster.filter(slot => slot.manual).length
    }
  };
}

export function slotKey(slot) {
  return `${slot.day}-${slot.shift}`;
}

export function isKnownShift(name) {
  return DUTY_SHIFTS.some(shift => shift.name === name);
}
