# 把「团队名单」Excel 转成 data/member-profiles.json（姓名 -> 组别/职位/班级）。
# 值班表 Excel 导出会用它补齐「职位 / 班级」两列。
# 用法：python tools/import-roster.py <名单.xlsx> [输出.json]
import json
import sys
from pathlib import Path

import openpyxl


def norm(value) -> str:
    return str(value or "").strip()


def main():
    if len(sys.argv) < 2:
        raise SystemExit("usage: import-roster.py <roster.xlsx> [member-profiles.json]")
    source = Path(sys.argv[1])
    target = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / "data" / "member-profiles.json"

    workbook = openpyxl.load_workbook(source, data_only=True)
    profiles = {}
    for sheet in workbook.worksheets:
        rows = list(sheet.iter_rows(values_only=True))
        if not rows:
            continue
        header = [norm(cell) for cell in rows[0]]
        try:
            name_col = next(i for i, head in enumerate(header) if "姓名" in head)
        except StopIteration:
            continue
        group_col = next((i for i, head in enumerate(header) if "组别" in head or "部门" in head), None)
        role_col = next((i for i, head in enumerate(header) if "职位" in head or "岗位" in head), None)
        class_col = next((i for i, head in enumerate(header) if "班级" in head), None)
        for row in rows[1:]:
            if not row:
                continue
            name = norm(row[name_col] if name_col < len(row) else "")
            if not name:
                continue
            profiles[name] = {
                "group": norm(row[group_col]) if group_col is not None and group_col < len(row) else "",
                "position": norm(row[role_col]) if role_col is not None and role_col < len(row) else "",
                "className": norm(row[class_col]) if class_col is not None and class_col < len(row) else "",
            }

    target.write_text(json.dumps(profiles, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(target), "profiles": len(profiles)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
