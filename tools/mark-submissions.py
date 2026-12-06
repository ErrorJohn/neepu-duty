# 用 submission-check.json 的结果，在名单 Excel 末尾标注「提交状态 / 部门」。
# 用法：python tools/mark-submissions.py <名单.xlsx> <submission-check.json> <输出.xlsx>
import json
import sys
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

SUBMITTED_FILL = PatternFill("solid", fgColor="E7F6E7")
MISSING_FILL = PatternFill("solid", fgColor="FDE8E8")


def main():
    if len(sys.argv) < 4:
        raise SystemExit("usage: mark-submissions.py <roster.xlsx> <submission-check.json> <output.xlsx>")
    xlsx = Path(sys.argv[1])
    check = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
    out = Path(sys.argv[3])

    status = {name: "已提交" for name in check["submitted"]}
    dept = {person["name"]: person.get("dept", "") for person in check.get("submittedMembers", [])}

    wb = openpyxl.load_workbook(xlsx)
    ws = wb.worksheets[0]
    header_row = 1
    headers = [str(c.value or "").strip() for c in ws[header_row]]
    name_col = next(i for i, h in enumerate(headers, start=1) if "姓名" in h)
    status_col = ws.max_column + 1
    dept_col = status_col + 1
    ws.cell(row=header_row, column=status_col, value="提交状态").font = Font(bold=True)
    ws.cell(row=header_row, column=dept_col, value="排班部门").font = Font(bold=True)
    ws.column_dimensions[openpyxl.utils.get_column_letter(status_col)].width = 12
    ws.column_dimensions[openpyxl.utils.get_column_letter(dept_col)].width = 12

    for row in range(header_row + 1, ws.max_row + 1):
        name = str(ws.cell(row=row, column=name_col).value or "").strip()
        if not name:
            continue
        state = status.get(name, "未提交")
        cell = ws.cell(row=row, column=status_col, value=state)
        cell.alignment = Alignment(horizontal="center")
        cell.fill = SUBMITTED_FILL if state == "已提交" else MISSING_FILL
        ws.cell(row=row, column=dept_col, value=dept.get(name, ""))

    wb.save(out)
    print(json.dumps({"output": str(out), "missing": len(check["missing"])}, ensure_ascii=False))


if __name__ == "__main__":
    main()
