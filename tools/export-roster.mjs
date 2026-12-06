// 直接导出某一周的值班表 Excel（不经过服务器，方便本地核对版式）。
// 用法：node tools/export-roster.mjs <周次> [输出路径] [数据文件] [compact|comfortable]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateRoster } from '../lib/schedule.mjs';
import { buildDutyXlsx } from '../lib/roster-xlsx.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const week = Math.max(1, Number(process.argv[2] || 1) || 1);
const outPath = process.argv[3] || path.join(root, 'data', `值班表-第${week}周.xlsx`);
const dataPath = process.argv[4] || path.join(root, 'data', 'simulation-groups.json');
const layout = process.argv[5] === 'comfortable' ? 'comfortable' : 'compact';
const profilesPath = path.join(path.dirname(dataPath), 'member-profiles.json');

const saved = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const group = saved.org || Object.values(saved)[0];
const members = Object.values(group.members || {});
const profiles = fs.existsSync(profilesPath) ? JSON.parse(fs.readFileSync(profilesPath, 'utf8')) : {};
const result = generateRoster(members, week, { overrides: group.overrides?.[week] || {} });
const buffer = buildDutyXlsx(result.roster, profiles, { layout });
fs.writeFileSync(outPath, buffer);
console.log(JSON.stringify({
  output: outPath,
  week,
  layout,
  bytes: buffer.length,
  duties: result.summary.totalDuties,
  covered: result.summary.coveredSlots,
  missingProfiles: result.roster.flatMap(slot => slot.assignees.map(a => a.name)).filter(name => !profiles[name])
}, null, 2));
