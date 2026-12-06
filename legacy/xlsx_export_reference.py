"""纯 Python3 标准库值班表 .xlsx 生成器（无第三方依赖）。

复刻网数中心原表排版：
- 工作表名「值班表」
- 6 列：星期 / 时间段 / 部门 / 职位 / 班级 / 值班人员
- 列宽：11.58 / 14.5 / 17.91 / 10.66 / 19.08 / 20.75
- 楷体 18pt、行高 33、细黑边框、按时段合并星期与时间段、底部 66pt 合并说明
"""
from __future__ import annotations

import io
import zipfile
from xml.sax.saxutils import escape

DAYS = ["周一", "周二", "周三", "周四", "周五"]
SLOT_NAMES = ["三四节", "五六节", "七八节"]
COL_WIDTHS = [11.58, 14.5, 17.91, 10.66, 19.08, 20.75]
COL_LETTERS = ["A", "B", "C", "D", "E", "F"]

FOOTER_NOTE = (
    "1. 如遇特殊情况无法按时值班，请自行与其他值班人员协商换班；"
    "若无法协调，须向所在部门部长请假。\n"
    "2. 值班地点为信息中心502室。"
)

CONTENT_TYPES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.styles+xml"/>
</Types>
"""

RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>
"""

WORKBOOK_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="值班表" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>
"""

WORKBOOK_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>
"""

# style index:
# 0 = default
# 1 = Kaiti 18pt + thin all borders + left/middle/wrapText
# 2 = Kaiti 18pt + thin top border only + left/middle/wrapText (footer row)
STYLES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><sz val="18"/><name val="楷体"/></font>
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
"""


def _xml_cell(ref: str, text: str, style_idx: int) -> str:
    if text:
        return (
            f'<c r="{ref}" t="inlineStr" s="{style_idx}">'
            f'<is><t xml:space="preserve">{escape(text)}</t></is></c>'
        )
    return f'<c r="{ref}" s="{style_idx}"/>'


def _xml_row(row_idx: int, height: float, values: list[str], style_idx: int) -> str:
    cells = "".join(
        _xml_cell(f"{COL_LETTERS[i]}{row_idx}", values[i], style_idx)
        for i in range(6)
    )
    return f'<row r="{row_idx}" ht="{height}" customHeight="1">{cells}</row>'


def _dept_label(group: str) -> str:
    g = (group or "").strip()
    if not g:
        return ""
    return g if g.endswith("组") else f"{g}组"


def build_duty_xlsx(
    assign: dict[str, list[dict]],
    roster_map: dict[tuple[str, str], dict] | None = None,
    include_empty_slots: bool = True,
) -> bytes:
    """生成复刻原表样式的定稿值班表 .xlsx 字节流。"""
    roster_map = roster_map or {}
    rows_xml: list[str] = []
    merges: list[str] = []

    rows_xml.append(_xml_row(1, 33, ["星期", "时间段", "部门", "职位", "班级", "值班人员"], 1))
    row_idx = 2

    for d_idx, day_name in enumerate(DAYS, start=1):
        for s_idx, slot_name in enumerate(SLOT_NAMES, start=1):
            key = f"{d_idx}-{s_idx}"
            slot_members = assign.get(key) or []

            if not slot_members:
                if not include_empty_slots:
                    continue
                rows_xml.append(
                    _xml_row(row_idx, 33, [day_name, slot_name, "轮空", "", "", "轮空"], 1)
                )
                row_idx += 1
                continue

            start_row = row_idx
            for pos_in_slot, member in enumerate(slot_members):
                cls = (member.get("className") or "").strip()
                name = (member.get("name") or "").strip()
                meta = roster_map.get((cls, name), {})
                group = (member.get("group") or meta.get("group") or "").strip()
                position = (member.get("position") or meta.get("position") or "").strip()
                vals = [
                    day_name if pos_in_slot == 0 else "",
                    slot_name if pos_in_slot == 0 else "",
                    _dept_label(group),
                    position,
                    cls,
                    name,
                ]
                rows_xml.append(_xml_row(row_idx, 33, vals, 1))
                row_idx += 1

            end_row = row_idx - 1
            if end_row > start_row:
                merges.append(f"A{start_row}:A{end_row}")
                merges.append(f"B{start_row}:B{end_row}")

    # 底部合并说明行
    rows_xml.append(_xml_row(row_idx, 66, [FOOTER_NOTE, "", "", "", "", ""], 2))
    merges.append(f"A{row_idx}:F{row_idx}")

    cols_xml = "".join(
        f'<col min="{i}" max="{i}" width="{w}" customWidth="1"/>'
        for i, w in enumerate(COL_WIDTHS, start=1)
    )
    merges_xml = (
        f'<mergeCells count="{len(merges)}">'
        + "".join(f'<mergeCell ref="{m}"/>' for m in merges)
        + "</mergeCells>"
        if merges
        else ""
    )

    sheet1_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<cols>{cols_xml}</cols>"
        f'<sheetData>{"".join(rows_xml)}</sheetData>'
        f"{merges_xml}"
        "</worksheet>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", CONTENT_TYPES_XML)
        zf.writestr("_rels/.rels", RELS_XML)
        zf.writestr("xl/workbook.xml", WORKBOOK_XML)
        zf.writestr("xl/_rels/workbook.xml.rels", WORKBOOK_RELS_XML)
        zf.writestr("xl/styles.xml", STYLES_XML)
        zf.writestr("xl/worksheets/sheet1.xml", sheet1_xml)
    return buf.getvalue()
