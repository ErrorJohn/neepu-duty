// 用 32 人三部门的模拟数据检查排班结果，不写入真实小组数据。
import { generateRoster, DEPARTMENTS, DUTY_SHIFTS, DUTY_DAYS } from '../lib/schedule.mjs';

const members = [];
for (let i = 0; i < 32; i++) {
  const dept = DEPARTMENTS[i % 3];
  // 让每人随机有 1~2 门课，制造真实冲突
  const courses = [];
  const day = (i % 5) + 1;
  const start = [3, 5, 7][(i + 1) % 3];
  courses.push({ day, weeks: [1], startPeriod: start, endPeriod: start + 1 });
  if (i % 4 === 0) {
    const d2 = ((i + 2) % 5) + 1;
    courses.push({ day: d2, weeks: [1], startPeriod: 5, endPeriod: 6 });
  }
  members.push({ name: `成员${String(i + 1).padStart(2, '0')}`, dept, courses });
}

const result = generateRoster(members, 1);
const counts = Object.entries(result.counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));

console.log('部门:', DEPARTMENTS.join(' / '));
console.log('时段:', DUTY_DAYS.length, '天 ×', DUTY_SHIFTS.length, '节 =', result.roster.length);
console.log('汇总:', JSON.stringify(result.summary));
console.log('');
for (const slot of result.roster) {
  const cells = DEPARTMENTS.map(d => {
    const p = slot.assignees.find(a => a.dept === d);
    return `${d.replace('组', '')}=${p ? p.name : '—'}`;
  });
  console.log(`${slot.dayName} ${slot.shift}  ${cells.join('  ')}  [${slot.assignees.length}人 ${slot.status}]`);
}
console.log('');
console.log('每人次数分布:', counts.map(([n, c]) => `${n}:${c}`).join(' '));
const values = Object.values(result.counts);
console.log(`最少 ${Math.min(...values)} 次 / 最多 ${Math.max(...values)} 次`);
