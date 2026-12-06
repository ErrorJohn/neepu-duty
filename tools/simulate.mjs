// 用本地复制的真实成员数据模拟 18 周排班，不读取或写入服务器。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRoster, DEPARTMENTS } from '../lib/schedule.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const inputPath = path.join(here, '..', 'data', 'simulation-groups.json');
const outputPath = path.join(here, '..', 'data', 'simulation-report.json');
const saved = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const group = saved.org || Object.values(saved)[0];
const members = Object.values(group.members || {});
const weeks = [];

for (let week = 1; week <= 18; week += 1) {
  const result = generateRoster(members, week, { overrides: group.overrides?.[week] || {} });
  const coveredSlots = result.roster.filter(slot => slot.assignees.length > 0).length;
  weeks.push({
    week,
    summary: result.summary,
    coverage: {
      coveredSlots,
      totalSlots: result.roster.length,
      coverageRate: Number((coveredSlots / result.roster.length).toFixed(4))
    },
    maxPerMember: Math.max(0, ...Object.values(result.counts)),
    counts: result.counts,
    // 空班时记录当时可选人数：0 表示确实无人空闲，否则是额度用尽。
    shortSlots: result.roster
      .filter(slot => slot.status === 'short')
      .map(slot => ({ day: slot.day, shift: slot.shift, assigned: 0, available: slot.available.length })),
    partialSlots: result.roster.filter(slot => slot.status === 'partial').map(slot => ({ day: slot.day, shift: slot.shift, assigned: slot.assignees.length }))
  });
}
const report = {
  source: path.basename(inputPath),
  generatedAt: new Date().toISOString(),
  members: members.length,
  departments: DEPARTMENTS.map(dept => ({ name: dept, count: members.filter(member => member.dept === dept).length })),
  weeklyLimit: 2,
  weeks
};
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ outputPath, members: report.members, departments: report.departments, weeks: weeks.map(({ week, summary, maxPerMember, coverage }) => ({ week, totalDuties: summary.totalDuties, coveredSlots: coverage.coveredSlots, fullSlots: summary.fullSlots, belowMinimum: summary.belowMinimum, unscheduled: summary.unscheduled, maxPerMember })) }, null, 2));
