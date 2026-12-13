import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  buildDutyXlsx, buildDutySheetXml, deptLabel, dutyXlsxFilename, rosterToAssign, FOOTER_NOTE,
  XLSX_LAYOUTS
} from '../lib/roster-xlsx.mjs';

// 极简 zip 读取器：只处理本模块写出的 deflate 条目，供测试断言内容。
function readZip(buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, '应能读到 zip 结束记录');
  const count = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.slice(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.slice(dataStart, dataStart + compressedSize);
    entries.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw);
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

const sampleRoster = [
  { dayName: '星期一', day: 1, shift: '第二大节', assignees: [{ name: '甲同学', dept: '网安组' }, { name: '乙同学', dept: '智创组' }] },
  { dayName: '星期一', day: 1, shift: '第三大节', assignees: [{ name: '丙同学', dept: '网安组' }] },
  { dayName: '星期一', day: 1, shift: '第四大节', assignees: [] },
  { dayName: '星期二', day: 2, shift: '第二大节', assignees: [{ name: '丁同学', dept: '智创组' }] }
];

const profiles = {
  甲同学: { group: '网络安全', position: '干事', className: '信安261' },
  乙同学: { group: '智创应用', position: '干事', className: '电自2614' }
};

test('值班表 Excel：表头、部门/职位/班级列与轮空', () => {
  const xml = buildDutySheetXml(rosterToAssign(sampleRoster, profiles));
  assert.match(xml, /<sheetData>/);
  for (const header of ['星期', '时间段', '部门', '职位', '班级', '值班人员']) {
    assert.ok(xml.includes(header), `缺少表头 ${header}`);
  }
  assert.ok(xml.includes('甲同学'));
  assert.ok(xml.includes('信安261'), '班级应来自成员档案');
  assert.ok(xml.includes('网安组'), '部门应使用提交的组别');
  assert.ok(xml.includes('轮空'), '空时段默认显示轮空');
  assert.ok(xml.includes(FOOTER_NOTE.slice(0, 12)), '应包含底部说明');
});

test('值班表 Excel：星期按天整列合并、时间段按班次合并', () => {
  const xml = buildDutySheetXml(rosterToAssign(sampleRoster, profiles));
  assert.ok(xml.includes('<mergeCell ref="A2:A5"/>'), '周一 4 行（含轮空）应共用一个星期单元格');
  assert.ok(xml.includes('<mergeCell ref="A6:A8"/>'), '周二 3 行应共用一个星期单元格');
  assert.ok(xml.includes('<mergeCell ref="B2:B3"/>'), '同一时段两人应合并时间段列');
  assert.ok(!xml.includes('<mergeCell ref="A2:A3"/>'), '星期不应只按单个班次合并');
  const merges = xml.match(/<mergeCell ref="[^"]+"\/>/g) || [];
  assert.ok(merges.some(ref => ref.includes(':F')), '底部说明应整行合并');
});

test('值班表 Excel：星期只写在当天第一行', () => {
  const xml = buildDutySheetXml(rosterToAssign(sampleRoster, profiles));
  const dayCells = [...xml.matchAll(/<c r="A\d+"[^>]*>(.*?)<\/c>/g)].map(match => match[1]);
  assert.equal(dayCells.filter(cell => cell.includes('周一')).length, 1, '周一应只在首行出现一次');
  assert.equal(dayCells.filter(cell => cell.includes('周二')).length, 1, '周二应只在首行出现一次');
});
test('值班表 Excel：不显示空时段时不留轮空行', () => {
  const xml = buildDutySheetXml(rosterToAssign(sampleRoster, profiles), { includeEmptySlots: false });
  assert.ok(!xml.includes('轮空'));
  assert.ok(xml.includes('甲同学'));
});

test('值班表 Excel：zip 结构与工作表内容', () => {
  const buffer = buildDutyXlsx(sampleRoster, profiles);
  assert.equal(buffer.slice(0, 2).toString('latin1'), 'PK');
  const entries = readZip(buffer);
  assert.deepEqual([...entries.keys()].sort(), [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/workbook.xml',
    'xl/worksheets/sheet1.xml'
  ]);
  const workbook = entries.get('xl/workbook.xml').toString('utf8');
  assert.ok(workbook.includes('name="值班表"'), '工作表名应为 值班表');
  const sheet = entries.get('xl/worksheets/sheet1.xml').toString('utf8');
  assert.ok(sheet.includes('乙同学'));
  assert.ok(sheet.includes('width="11.58"'), '列宽应与原表一致');
  const styles = entries.get('xl/styles.xml').toString('utf8');
  assert.ok(styles.includes('楷体'), '字体应为楷体');
  assert.ok(styles.includes(`<sz val="${XLSX_LAYOUTS.compact.font}"/>`), '默认 14pt 以缩到一页');
});

test('值班表 Excel：文件名与部门后缀', () => {
  assert.equal(dutyXlsxFilename(3), '值班表-第3周.xlsx');
  assert.equal(deptLabel('网安组'), '网安组');
  assert.equal(deptLabel('网络安全'), '网络安全组');
  assert.equal(deptLabel(''), '');
});

test('值班表 Excel：默认一页 A4、行高与页边距', () => {
  const xml = buildDutySheetXml(rosterToAssign(sampleRoster, profiles));
  assert.ok(xml.includes('<pageSetUpPr fitToPage="1"/>'), '应启用按页缩放');
  assert.ok(xml.includes('paperSize="9"'), '纸张应为 A4');
  assert.ok(xml.includes('orientation="portrait"'), '应为纵向');
  assert.ok(xml.includes('fitToWidth="1"'), '宽度应压到 1 页');
  assert.ok(xml.includes('fitToHeight="1"'), '高度也应压到 1 页');
  assert.ok(xml.includes('horizontalCentered="1"'), '内容应水平居中');
  assert.ok(xml.includes('top="0.35"'), '上下留 0.35 英寸页边距');
  const heights = [...xml.matchAll(/<row r="\d+" ht="([\d.]+)"/g)].map(match => Number(match[1]));
  assert.ok(heights.filter(height => height === XLSX_LAYOUTS.compact.data).length >= 4, '数据行 26pt');
  assert.equal(heights.at(-1), XLSX_LAYOUTS.compact.footer, '说明行 46pt');
});

test('值班表 Excel：紧凑版不再插入分页', () => {
  const many = {};
  for (let day = 1; day <= 5; day += 1) {
    for (let slot = 1; slot <= 3; slot += 1) {
      many[`${day}-${slot}`] = [1, 2, 3].map(index => ({
        name: `成员${day}${slot}${index}`, group: '网安组', position: '干事', className: '信安261'
      }));
    }
  }
  const compact = buildDutySheetXml(many);
  assert.ok(!compact.includes('<rowBreaks'), '一页版不应有手动分页');
  const comfortable = buildDutySheetXml(many, { layout: XLSX_LAYOUTS.comfortable });
  assert.ok(comfortable.includes('<rowBreaks'), '舒适版仍按天分页');
  assert.ok(comfortable.includes('fitToHeight="0"'), '舒适版高度自然分页');
});

test('值班表 Excel：字号随版式变化', () => {
  const compact = buildDutyXlsx(sampleRoster, profiles);
  const compactStyles = readZip(compact).get('xl/styles.xml').toString('utf8');
  assert.ok(compactStyles.includes(`<sz val="${XLSX_LAYOUTS.compact.font}"/>`), '紧凑版字号 14');
  const comfortable = buildDutyXlsx(sampleRoster, profiles, { layout: 'comfortable' });
  const comfortableStyles = readZip(comfortable).get('xl/styles.xml').toString('utf8');
  assert.ok(comfortableStyles.includes(`<sz val="${XLSX_LAYOUTS.comfortable.font}"/>`), '舒适版字号 18');
});

test('值班表 Excel：工作簿设置每页重复表头', () => {
  const entries = readZip(buildDutyXlsx(sampleRoster, profiles));
  const workbook = entries.get('xl/workbook.xml').toString('utf8');
  assert.ok(workbook.includes('_xlnm.Print_Titles'), '应设置打印标题');
  assert.ok(workbook.includes('值班表!$1:$1'), '每页重复第 1 行');
});
