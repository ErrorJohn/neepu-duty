# 对比“团队名单 Excel”与本地已提交成员数据，列出谁还没提交课表。
# 用法：python tools/check-submissions.py <名单.xlsx> [data/simulation-groups.json]
import json
import re
import sys
from pathlib import Path

import openpyxl

GROUP_TO_DEPT = {"网络安全": "网安组", "智创应用": "智创组", "媒体宣传": "媒体组"}


def norm(name: str) -> str:
    return re.sub(r"\s+", "", str(name or "")).strip()


def load_roster(xlsx_path: Path):
    wb = openpyxl.load_workbook(xlsx_path, data_only=True)
    people = []
    for ws in wb.worksheets:
        rows = list(ws.iter_rows(values_only=True))
        if not rows:
            continue
        header = [norm(c) for c in rows[0]]
        try:
            name_col = next(i for i, h in enumerate(header) if "姓名" in h)
        except StopIteration:
            continue
        group_col = next((i for i, h in enumerate(header) if "组别" in h or "部门" in h), None)
        role_col = next((i for i, h in enumerate(header) if "职位" in h or "岗位" in h), None)
        class_col = next((i for i, h in enumerate(header) if "班级" in h), None)
        for row in rows[1:]:
            if not row:
                continue
            name = norm(row[name_col] if name_col < len(row) else "")
            if not name:
                continue
            group = norm(row[group_col]) if group_col is not None and group_col < len(row) else ""
            people.append({
                "name": name,
                "sheet": ws.title,
                "group": group,
                "expectedDept": GROUP_TO_DEPT.get(group, ""),
                "role": norm(row[role_col]) if role_col is not None and role_col < len(row) else "",
                "className": norm(row[class_col]) if class_col is not None and class_col < len(row) else "",
            })
    return people


def load_submitted(data_path: Path):
    raw = json.loads(data_path.read_text(encoding="utf-8"))
    group = raw.get("org") or next(iter(raw.values()))
    members = group.get("members") or {}
    return [{**value, "name": value.get("name") or key} for key, value in members.items()]


def main():
    if len(sys.argv) < 2:
        raise SystemExit("usage: check-submissions.py <roster.xlsx> [submissions.json]")
    xlsx = Path(sys.argv[1])
    data = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / "data" / "simulation-groups.json"

    roster = load_roster(xlsx)
    submitted = load_submitted(data)

    roster_names = {person["name"] for person in roster}
    submitted_names = {person["name"] for person in submitted}
    by_name = {person["name"]: person for person in roster}

    dept_mismatch = []
    for person in submitted:
        entry = by_name.get(person["name"])
        if not entry or not entry["expectedDept"]:
            continue
        actual = person.get("dept", "")
        if actual != entry["expectedDept"]:
            dept_mismatch.append({
                "name": person["name"],
                "rosterGroup": entry["group"],
                "expectedDept": entry["expectedDept"],
                "submittedDept": actual,
            })

    report = {
        "rosterFile": xlsx.name,
        "submissionFile": data.name,
        "rosterCount": len(roster),
        "submittedCount": len(submitted),
        "missing": [person for person in roster if person["name"] not in submitted_names],
        "extra": sorted(submitted_names - roster_names),
        "deptMismatch": dept_mismatch,
        "roster": roster,
        "submitted": sorted(submitted_names),
        "submittedMembers": sorted(
            ({"name": person["name"], "dept": person.get("dept", "")} for person in submitted),
            key=lambda item: item["name"],
        ),
    }
    out = Path(__file__).resolve().parent.parent / "data" / "submission-check.json"
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "output": str(out),
        "rosterCount": report["rosterCount"],
        "submittedCount": report["submittedCount"],
        "missing": [person["name"] for person in report["missing"]],
        "extra": report["extra"],
        "deptMismatch": report["deptMismatch"],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
