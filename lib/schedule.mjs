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
  return { semester: extractSemester(html), courses: unique };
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
export const MIN_PER_SLOT = 2;

// 每个时段尽量凑齐三个部门各一人，至少两人；同时尽量平均分配总次数。
// 没有选择部门的成员不参与自动排班，只在汇总里报告数量。
// options.overrides: { "1-第二大节": ["张三", "李四"] } —— 管理员手动指定的结果优先。
export function generateRoster(members, week = 1, options = {}) {
  const eligible = members.filter(member => DEPARTMENTS.includes(member.dept));
  const unassigned = members.length - eligible.length;
  const deptOf = name => members.find(m => m.name === name)?.dept || '未分组';
  const nameSet = new Set(members.map(m => m.name));
  const counts = Object.fromEntries(eligible.map(m => [m.name, 0]));
  const dayCounts = {}; // `${name}|${day}` -> 当天已排次数
  const roster = [];
  const overrides = options.overrides && typeof options.overrides === 'object' ? options.overrides : {};

  const dayKey = (name, day) => `${name}|${day}`;
  const score = (member, day) => [
    dayCounts[dayKey(member.name, day)] || 0, // 尽量不让人一天值两次
    counts[member.name],
    member.name
  ];
  const byFairness = (day) => (a, b) => {
    const [a1, a2, a3] = score(a, day);
    const [b1, b2, b3] = score(b, day);
    return a1 - b1 || a2 - b2 || a3.localeCompare(b3, 'zh-CN');
  };

  for (const day of DUTY_DAYS) {
    // 硬规则：同一个人一天只能值一个班（自然也避免了连续大节）。
    const assignedToday = new Set();
    for (const shift of DUTY_SHIFTS) {
      const available = eligible.filter(member =>
        !isUnavailable(member, day, week, shift) &&
        !(member.courses || []).some(course => isBusy(course, day, week, shift))
      );
      const picked = [];
      const pickedNames = new Set();
      const take = member => {
        picked.push({ name: member.name, dept: member.dept });
        pickedNames.add(member.name);
        assignedToday.add(member.name);
        counts[member.name] += 1;
        dayCounts[dayKey(member.name, day)] = (dayCounts[dayKey(member.name, day)] || 0) + 1;
      };
      // 当天已经排过的人不再进入候选
      const fresh = available.filter(m => !assignedToday.has(m.name));

      // 第一轮：三个部门各挑一个最闲的人
      for (const dept of DEPARTMENTS) {
        const candidates = fresh.filter(m => m.dept === dept && !pickedNames.has(m.name)).sort(byFairness(day));
        if (candidates.length) take(candidates[0]);
      }

      // 第二轮：不足 3 人时用其余部门的人补齐（人数优先于部门配比）
      while (picked.length < TARGET_PER_SLOT) {
        const candidates = fresh.filter(m => !pickedNames.has(m.name)).sort(byFairness(day));
        if (!candidates.length) break;
        take(candidates[0]);
      }

      roster.push({
        day,
        dayName: DAY_NAMES[day - 1],
        shift: shift.name,
        assignees: picked,
        available: available.map(m => ({ name: m.name, dept: m.dept })),
        manual: false
      });
    }
  }

  // 应用管理员的手动调整（只认当前名单里的人）
  for (const slot of roster) {
    const key = slotKey(slot);
    const names = overrides[key];
    if (!Array.isArray(names) || !names.length) continue;
    slot.assignees = names
      .filter(name => nameSet.has(name))
      .map(name => ({ name, dept: deptOf(name) }));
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
  return {
    week,
    departments: [...DEPARTMENTS],
    roster,
    counts,
    unassigned,
    manualSlots: roster.filter(slot => slot.manual).length,
    rules: { oneShiftPerDay: true, targetPerSlot: TARGET_PER_SLOT, minPerSlot: MIN_PER_SLOT },
    summary: {
      slots: roster.length,
      fullSlots: roster.filter(s => s.status === 'full').length,
      partialSlots: shortSlots.length - belowMinimum.length,
      belowMinimum: belowMinimum.length,
      totalDuties: roster.reduce((sum, slot) => sum + slot.assignees.length, 0),
      memberCount: members.length,
      scheduledCount: eligible.length,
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
