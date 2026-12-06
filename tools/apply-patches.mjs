// 把「本地手工补录」重新盖到同步下来的课表上，避免每次从生产同步就被覆盖。
// 补丁文件：data/manual-course-patches.json
//   { "姓名": [ { "name": "...", "day": 1, "weeks": [14], "startPeriod": 3, "endPeriod": 4, "weeksText": "14周" } ] }
// 用法：node tools/apply-patches.mjs [数据文件] [补丁文件]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const dataPath = process.argv[2] || path.join(root, 'data', 'simulation-groups.json');
const patchPath = process.argv[3] || path.join(root, 'data', 'manual-course-patches.json');

if (!fs.existsSync(patchPath)) {
  console.log(JSON.stringify({ applied: 0, reason: '没有补丁文件' }));
  process.exit(0);
}

const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const group = data.org || Object.values(data)[0];
const patches = JSON.parse(fs.readFileSync(patchPath, 'utf8'));
const applied = [];
const missingMembers = [];

for (const [name, courses] of Object.entries(patches)) {
  const member = group.members?.[name];
  if (!member) {
    missingMembers.push(name);
    continue;
  }
  for (const course of courses) {
    const weeks = [...new Set(course.weeks || [])].sort((a, b) => a - b);
    const same = (entry) => entry.day === course.day
      && entry.startPeriod === course.startPeriod
      && entry.endPeriod === course.endPeriod
      && JSON.stringify([...(entry.weeks || [])].sort((a, b) => a - b)) === JSON.stringify(weeks);
    if (member.courses.some(same)) continue;
    member.courses.push({
      name: course.name || '手工补录课程',
      teacher: course.teacher || '',
      location: course.location || '',
      weeksText: course.weeksText || `${weeks.join(',')}周`,
      weeks,
      day: course.day,
      dayName: course.dayName || ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'][course.day - 1],
      startPeriod: course.startPeriod,
      endPeriod: course.endPeriod
    });
    member.courses.sort((a, b) => a.day - b.day || a.startPeriod - b.startPeriod || a.name.localeCompare(b.name, 'zh-CN'));
    applied.push(`${name} 第${weeks.join('/')}周 ${course.dayName || ''} 第${course.startPeriod}-${course.endPeriod}节`);
  }
}

fs.writeFileSync(dataPath, `${JSON.stringify(data, null, 2)}\n`);
console.log(JSON.stringify({ applied: applied.length, details: applied, missingMembers }, null, 2));
