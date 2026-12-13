// 生成与原表排版一致的值班表 .xlsx（零第三方依赖）。
//
// 复刻「网数中心值班表」模板：
// - 工作表名「值班表」
// - 6 列：星期 / 时间段 / 部门 / 职位 / 班级 / 值班人员
// - 列宽 11.58 / 14.5 / 17.91 / 10.66 / 19.08 / 20.75
// - 楷体、细黑边框、按时段合并星期与时间段、底部合并说明
// - 两种版式：compact（默认，缩到一页 A4）与 comfortable（大字号，按天分页）
import zlib from 'node:zlib';

export const XLSX_DAYS = ['周一', '周二', '周三', '周四', '周五'];
export const XLSX_SLOT_NAMES = ['三四节', '五六节', '七八节'];
export const XLSX_COL_WIDTHS = [11.58, 14.5, 17.91, 10.66, 19.08, 20.75];
const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const FOOTER_NOTE =
  '1. 如遇特殊情况无法按时值班，请自行与其他值班人员协商换班；' +
  '若无法协调，须向所在部门部长请假。\n' +
  '2. 值班地点为信息中心502室。';

// compact：14pt / 26pt 行高，A4 一页打完；comfortable：18pt / 40pt，按天分页。
export const XLSX_LAYOUTS = {
  compact: { font: 14, header: 26, data: 26, footer: 46, fitToHeight: 1, breakOnDay: false, margins: 0.35 },
  comfortable: { font: 18, header: 40, data: 40, footer: 72, fitToHeight: 0, breakOnDay: true, margins: 0.5 }
};
export const DEFAULT_LAYOUT = 'compact';

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>
`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>
`;

const WORKBOOK_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="值班表" sheetId="1" r:id="rId1"/>
  </sheets>
  <definedNames>
    <definedName name="_xlnm.Print_Titles" localSheetId="0">值班表!$1:$1</definedName>
  </definedNames>
</workbook>
`;

const WORKBOOK_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>
`;

// 0 = 默认；1 = 楷体 + 四边细线；2 = 楷体 + 仅上边框（底部说明行）
const stylesXml = (fontSize) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><sz val="${fontSize}"/><name val="楷体"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FF000000"/></left>
      <right style="thin"><color rgb="FF000000"/></right>
      <top style="thin"><color rgb="FF000000"/></top>
      <bottom style="thin"><color rgb="FF000000"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left/>
      <right/>
      <top style="thin"><color rgb="FF000000"/></top>
      <bottom/>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" wrapText="1"/>
    </xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>
`;

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cellXml(ref, text, style) {
  if (text) {
    return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
  }
  return `<c r="${ref}" s="${style}"/>`;
}

function rowXml(rowIndex, height, values, style) {
  const cells = values.map((value, index) => cellXml(`${COL_LETTERS[index]}${rowIndex}`, value || '', style)).join('');
  return `<row r="${rowIndex}" ht="${height}" customHeight="1">${cells}</row>`;
}

export function deptLabel(group) {
  const text = String(group || '').trim();
  if (!text) return '';
  return text.endsWith('组') ? text : `${text}组`;
}

const SHIFT_TO_SLOT = new Map([['第二大节', 1], ['第三大节', 2], ['第四大节', 3]]);
const DAY_NAME_TO_INDEX = new Map(XLSX_DAYS.map((name, index) => [`星期${['一', '二', '三', '四', '五'][index]}`, index + 1]));

// 把 generateRoster() 的结果转成模板需要的 { "天-时段序号": [成员] } 结构。
export function rosterToAssign(roster, profiles = {}) {
  const assign = {};
  for (const slot of roster) {
    const day = DAY_NAME_TO_INDEX.get(slot.dayName) ?? slot.day;
    const slotIndex = SHIFT_TO_SLOT.get(slot.shift);
    if (!day || !slotIndex) continue;
    const people = slot.assignees.map(person => {
      const profile = profiles[person.name] || {};
      return {
        name: person.name,
        group: person.dept || profile.group || '',
        position: profile.position || '',
        className: profile.className || ''
      };
    });
    if (people.length) assign[`${day}-${slotIndex}`] = people;
  }
  return assign;
}

// 纯函数：生成 sheet1.xml，便于单测断言单元格、合并区与说明行。
// layout 决定字号、行高、页边距与分页方式（compact 一页打完 / comfortable 按天分页）。
export function buildDutySheetXml(assign, { includeEmptySlots = true, layout = XLSX_LAYOUTS[DEFAULT_LAYOUT] } = {}) {
  const rows = [];
  const merges = [];
  const rowBreaks = [];
  const headerHeight = layout.header;
  const dataHeight = layout.data;
  const footerHeight = layout.footer;
  const A4_CONTENT_HEIGHT = 842 - layout.margins * 72 * 2;
  rows.push(rowXml(1, headerHeight, ['星期', '时间段', '部门', '职位', '班级', '值班人员'], 1));
  let rowIndex = 2;
  let pageHeight = headerHeight;
  const rowsOfSlot = (dayOffset, slotOffset) => {
    const people = assign[`${dayOffset + 1}-${slotOffset + 1}`] || [];
    if (people.length) return people.length;
    return includeEmptySlots ? 1 : 0;
  };

  XLSX_DAYS.forEach((dayName, dayOffset) => {
    const dayRows = XLSX_SLOT_NAMES.reduce((sum, _slot, slotOffset) => sum + rowsOfSlot(dayOffset, slotOffset), 0);
    // 舒适版换页只发生在“天”的边界，避免一个时段的合并单元格被拆到两页。
    if (layout.breakOnDay && pageHeight > headerHeight && pageHeight + dayRows * dataHeight > A4_CONTENT_HEIGHT) {
      rowBreaks.push(rowIndex - 1);
      pageHeight = headerHeight;
    }
    // 星期整列按“天”合并：当天所有时段的行共用一个星期单元格。
    const dayStartRow = rowIndex;
    XLSX_SLOT_NAMES.forEach((slotName, slotOffset) => {
      const people = assign[`${dayOffset + 1}-${slotOffset + 1}`] || [];
      if (!people.length) {
        if (!includeEmptySlots) return;
        rows.push(rowXml(rowIndex, dataHeight, [rowIndex === dayStartRow ? dayName : '', slotName, '轮空', '', '', '轮空'], 1));
        rowIndex += 1;
        pageHeight += dataHeight;
        return;
      }
      const startRow = rowIndex;
      people.forEach((person, position) => {
        rows.push(rowXml(rowIndex, dataHeight, [
          rowIndex === dayStartRow ? dayName : '',
          position === 0 ? slotName : '',
          deptLabel(person.group),
          person.position || '',
          person.className || '',
          person.name || ''
        ], 1));
        rowIndex += 1;
        pageHeight += dataHeight;
      });
      const endRow = rowIndex - 1;
      if (endRow > startRow) {
        merges.push(`B${startRow}:B${endRow}`);
      }
    });
    const dayEndRow = rowIndex - 1;
    if (dayEndRow > dayStartRow) merges.push(`A${dayStartRow}:A${dayEndRow}`);
  });

  rows.push(rowXml(rowIndex, footerHeight, [FOOTER_NOTE, '', '', '', '', ''], 2));
  merges.push(`A${rowIndex}:F${rowIndex}`);

  const cols = XLSX_COL_WIDTHS
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join('');
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
    : '';
  const breakXml = rowBreaks.length
    ? `<rowBreaks count="${rowBreaks.length}" manualBreakCount="${rowBreaks.length}">`
      + rowBreaks.map(id => `<brk id="${id}" max="16383" man="1"/>`).join('')
      + '</rowBreaks>'
    : '';
  const margin = layout.margins;

  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    // 打印：A4 纵向、按宽度缩放到 1 页、水平居中、每页重复表头。
    + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
    + `<dimension ref="A1:F${rowIndex}"/>`
    + '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
    + '<sheetFormatPr defaultRowHeight="14.25"/>'
    + `<cols>${cols}</cols>`
    + `<sheetData>${rows.join('')}</sheetData>`
    + mergeXml
    + '<printOptions horizontalCentered="1"/>'
    + `<pageMargins left="${margin}" right="${margin}" top="${margin}" bottom="${margin}" header="0.2" footer="0.2"/>`
    + `<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="${layout.fitToHeight}"/>`
    + breakXml
    + '</worksheet>';
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

// 最小 zip 打包器（deflate），避免引入第三方依赖。
export function zipFiles(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const dosTime = 0;
  const dosDate = 0x21; // 1980-01-01
  for (const { name, data } of files) {
    const nameBuffer = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const deflated = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuffer, deflated);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(dosTime, 12);
    entry.writeUInt16LE(dosDate, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(deflated.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBuffer.length, 28);
    entry.writeUInt16LE(0, 30);
    entry.writeUInt16LE(0, 32);
    entry.writeUInt16LE(0, 34);
    entry.writeUInt16LE(0, 36);
    entry.writeUInt32LE(0, 38);
    entry.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([entry, nameBuffer]));

    offset += local.length + nameBuffer.length + deflated.length;
  }
  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuffer, end]);
}

// 生成完整的 .xlsx 文件内容。options.layout 可选 'compact'（默认，一页 A4）或 'comfortable'。
export function buildDutyXlsx(roster, profiles = {}, options = {}) {
  const layout = XLSX_LAYOUTS[options.layout] || XLSX_LAYOUTS[DEFAULT_LAYOUT];
  const assign = Array.isArray(roster) ? rosterToAssign(roster, profiles) : roster;
  const sheet = buildDutySheetXml(assign, { ...options, layout });
  return zipFiles([
    { name: '[Content_Types].xml', data: CONTENT_TYPES_XML },
    { name: '_rels/.rels', data: RELS_XML },
    { name: 'xl/workbook.xml', data: WORKBOOK_XML },
    { name: 'xl/_rels/workbook.xml.rels', data: WORKBOOK_RELS_XML },
    { name: 'xl/styles.xml', data: stylesXml(layout.font) },
    { name: 'xl/worksheets/sheet1.xml', data: sheet }
  ]);
}

export function dutyXlsxFilename(week) {
  return `值班表-第${week}周.xlsx`;
}
