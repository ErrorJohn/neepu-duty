import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSchedule, extractSemester, expandWeeks, parseCellCourses,
  generateRoster, isBusy, stripHtml, sectionPeriods, formatWeeks, DEPARTMENTS, MAX_PER_WEEK
} from '../lib/schedule.mjs';

function timetablePage(body) {
  return `<!DOCTYPE html><html><head><title>学期理论课表</title></head><body>
  <select name="xnxq01id"><option value="2026-2027-1" selected>2026-2027-1</option></select>
  <table id="kbtable" class="Nsb_r_list">
    <tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th><th>星期六</th><th>星期日</th></tr>
    ${body}
  </table></body></html>`;
}

const cell = (html) => `<td>${html}</td>`;
const emptyCells = (n) => '<td></td>'.repeat(n);

test('stripHtml 保留换行并解码实体', () => {
  assert.equal(stripHtml('<div>A&amp;B</div><div>C&nbsp;D</div>'), 'A&B\nC D');
  assert.equal(stripHtml('第一行<br/>第二行'), '第一行\n第二行');
});

test('expandWeeks 支持区间、逗号与乱序', () => {
  assert.deepEqual(expandWeeks('1-3'), [1, 2, 3]);
  assert.deepEqual(expandWeeks('1-2,5,8-9'), [1, 2, 5, 8, 9]);
  assert.deepEqual(expandWeeks('3-1'), [1, 2, 3]);
});

test('单格单课：名称/教师/周次/节次/地点', () => {
  const courses = parseCellCourses('高等数学A\n张伟\n1-16(周)[01-02节]\n教一101');
  assert.equal(courses.length, 1);
  assert.equal(courses[0].name, '高等数学A');
  assert.equal(courses[0].teacher, '张伟');
  assert.equal(courses[0].location, '教一101');
  assert.deepEqual(courses[0].weeks.slice(0, 3), [1, 2, 3]);
  assert.equal(courses[0].startPeriod, 1);
  assert.equal(courses[0].endPeriod, 2);
});

test('单格多课：短横线分隔可拆成两门课', () => {
  const courses = parseCellCourses(
    '大学物理\n李娜\n1-8(周)[03-04节]\n教二203\n----------------------\n体育\n王强\n1-16(周)[03-04节]\n田径场'
  );
  assert.equal(courses.length, 2);
  assert.deepEqual(courses.map(c => c.name), ['大学物理', '体育']);
  assert.equal(courses[1].location, '田径场');
});

test('单双周过滤', () => {
  const odd = parseCellCourses('形势与政策\n赵敏\n1-16(周)[09-10节]\n单周\n教三301');
  assert.deepEqual(odd[0].weeks, [1, 3, 5, 7, 9, 11, 13, 15]);
  const even = parseCellCourses('创新创业\n赵敏\n1-16(周)[09-10节]\n双周\n教三301');
  assert.deepEqual(even[0].weeks, [2, 4, 6, 8, 10, 12, 14, 16]);
});

test('节次在前、周次在后的写法也能识别', () => {
  const courses = parseCellCourses('工程力学\n孙浩\n[05-06节]1-12周\n教四401');
  assert.equal(courses[0].startPeriod, 5);
  assert.equal(courses[0].endPeriod, 6);
  assert.deepEqual(courses[0].weeks.slice(0, 2), [1, 2]);
});

test('完整课表：星期列定位、合并行、空单元格', () => {
  const html = timetablePage(`
    <tr>
      <td rowspan="2">第一大节<br>01-02节</td>
      ${cell('<div>高等数学A</div><div>张伟</div><div>1-16(周)[01-02节]</div><div>教一101</div>')}
      <td></td>
      ${cell('<div>大学英语</div><div>刘芳</div><div>1-8(周)[01-02节]</div><div>外语楼201</div>')}
      ${emptyCells(4)}
    </tr>
    <tr>${emptyCells(7)}</tr>
    <tr>
      <td rowspan="2">第二大节<br>03-04节</td>
      ${emptyCells(1)}
      ${cell('<div>线性代数</div><div>陈明</div><div>1-16(周)[03-04节]</div><div>教一202</div>')}
      ${emptyCells(5)}
    </tr>
    <tr>${emptyCells(7)}</tr>
    <tr>
      <td>第三大节<br>05-06节</td>
      ${emptyCells(4)}
      ${cell('<div>大学物理</div><div>李娜</div><div>3-14(周)[05-06节]</div><div>教二203</div>')}
      ${emptyCells(2)}
    </tr>
  `);
  const { semester, courses } = extractSchedule(html);
  assert.equal(semester, '2026-2027-1');
  assert.equal(courses.length, 4);

  const math = courses.find(c => c.name === '高等数学A');
  assert.equal(math.day, 1);
  assert.equal(math.dayName, '星期一');
  assert.equal(math.startPeriod, 1);

  const english = courses.find(c => c.name === '大学英语');
  assert.equal(english.day, 3, '星期三列应对应 day=3');

  const algebra = courses.find(c => c.name === '线性代数');
  assert.equal(algebra.day, 2);
  assert.equal(algebra.startPeriod, 3);

  const physics = courses.find(c => c.name === '大学物理');
  assert.equal(physics.day, 5);
  assert.equal(physics.startPeriod, 5);
});

test('东北电力大学真实结构：font[title] 课程块', () => {
  const cellHtml = `
    <div class="kbcontent1">
      <font onmouseover="kbtc(this)">大学英语<br>(25级A7)</font><br>
      <font title="周次(节次)">1-9(周)</font><br>
      <font title="教室">二东201</font><br>
      <font name="wkxx" style="display:none;"><br></font><br>
    </div>
    <div class="kbcontent1">
      <font>电工电子学</font><br>
      <font title="周次(节次)">11-18(周)</font><br>
      <font title="教室">东阶7合</font><br>
    </div>`;
  const courses = parseCellCourses('', cellHtml, { start: 1, end: 2 });
  assert.equal(courses.length, 2);
  assert.equal(courses[0].name, '大学英语');
  assert.equal(courses[0].group, '25级A7');
  assert.equal(courses[0].location, '二东201');
  assert.deepEqual(courses[0].weeks.slice(0, 2), [1, 2]);
  assert.equal(courses[0].startPeriod, 1);
  assert.equal(courses[1].name, '电工电子学');
  assert.equal(courses[1].location, '东阶7合');
  assert.deepEqual(courses[1].weeks.slice(0, 2), [11, 12]);
});

test('真实结构：整页解析并按时段落位', () => {
  const html = `<html><body>
  <select name="xnxq01id"><option value="2026-2027-2">x</option><option value="2026-2027-1" selected>2026-2027-1</option></select>
  <table>
    <tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th><th>星期六</th><th>星期日</th></tr>
    <tr>
      <th>第一大节</th>
      <td><div class="kbcontent1"><font>大学英语<br>(25级A7)</font><br><font title="周次(节次)">1-9(周)</font><br><font title="教室">二东201</font><br></div></td>
      <td></td><td></td><td></td><td></td><td></td><td></td>
    </tr>
    <tr>
      <th>第二大节</th>
      <td></td>
      <td><div class="kbcontent1"><font>工程力学</font><br><font title="周次(节次)">1-8(周)</font><br><font title="教室">三教阶202</font><br></div></td>
      <td></td><td></td><td></td><td></td><td></td>
    </tr>
  </table></body></html>`;
  const { semester, courses } = extractSchedule(html);
  assert.equal(semester, '2026-2027-1');
  assert.equal(courses.length, 2);
  const english = courses.find(c => c.name === '大学英语');
  assert.equal(english.day, 1);
  assert.equal(english.startPeriod, 1);
  assert.equal(english.endPeriod, 2);
  const mechanics = courses.find(c => c.name === '工程力学');
  assert.equal(mechanics.day, 2);
  assert.equal(mechanics.startPeriod, 3);
  assert.equal(mechanics.endPeriod, 4);
});

test('formatWeeks 压缩连续与间断周次', () => {
  assert.equal(formatWeeks([1, 2, 3, 4, 5, 6, 7, 8, 9]), '1-9周');
  assert.equal(formatWeeks([1, 3, 5, 7]), '1,3,5,7周');
  assert.equal(formatWeeks([1, 2, 5, 6, 7, 9]), '1-2,5-7,9周');
  assert.equal(formatWeeks([4]), '4周');
  assert.equal(formatWeeks([]), '');
});

test('sectionPeriods 解析节次标签', () => {
  assert.deepEqual(sectionPeriods('第一大节\n01-02节'), { start: 1, end: 2 });
  assert.deepEqual(sectionPeriods('第五大节'), { start: 9, end: 10 });
  assert.deepEqual(sectionPeriods('第3节'), { start: 3, end: 3 });
  assert.equal(sectionPeriods('节次'), null);
});

test('重复课程（可见块 + 隐藏完整信息块）合并为一条并合并周次', () => {
  const html = `<html><body>
  <table>
    <tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th></tr>
    <tr>
      <th>第一大节</th>
      <td>
        <div class="kbcontent1">
          <font>大学英语<br>(25级A7)</font><br>
          <font title="周次(节次)">1-4(周)</font><br>
          <font title="教室">二东201</font><br>
        </div>
        <div class="kbcontent" style="display:none">
          <font>大学英语(25级A7)</font><br>
          <font title="周次(节次)">3-9(周)[01-02节]</font><br>
          <font title="教室">二东201</font><br>
          <font>通知单编号：202620271002056 班级：热动2512班 备注：(讲课:36)</font>
        </div>
      </td>
      <td></td><td></td><td></td><td></td>
    </tr>
  </table></body></html>`;
  const { courses } = extractSchedule(html);
  assert.equal(courses.length, 1, '同一门课不应重复计数');
  assert.equal(courses[0].name, '大学英语');
  assert.deepEqual(courses[0].weeks, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('隐藏块里的学时/通知单不会变成课程名', () => {
  const cellHtml = `
    <div class="kbcontent1">
      <font>工程热力学</font><br>
      <font title="周次(节次)">7-18(周)</font><br>
      <font title="教室">二东502</font><br>
    </div>
    <font>(讲课:32)</font><br>
    <font>7-18(周)[07-08节]</font><br>
    <font>【第二教学楼】二东502 通知单编号：202620271002670 备注：(讲课:32)</font><br>`;
  const courses = parseCellCourses('', cellHtml, { start: 7, end: 8 });
  assert.equal(courses.length, 1);
  assert.equal(courses[0].name, '工程热力学');
});

test('非课表页面抛出可识别错误', () => {
  assert.throws(() => extractSchedule('<html><body>登录</body></html>'), /没有找到课表表格/);
  assert.throws(() => extractSchedule(timetablePage('')), /没有识别到课程时间/);
});

test('extractSemester 兼容真实页面结构', () => {
  // 东北电力大学真实页面：value 在前、selected 在后。
  assert.equal(
    extractSemester('<option value="2026-2027-2">2026-2027-2</option><option value="2026-2027-1" selected>2026-2027-1</option>'),
    '2026-2027-1'
  );
  // 只有文本被选中。
  assert.equal(extractSemester('<option selected>2025-2026-2</option>'), '2025-2026-2');
  // 没有 selected 时不能把下拉框第一项当成当前学期。
  assert.equal(extractSemester('<option value="2026-2027-2">x</option><option value="2026-2027-1">y</option>'), '');
  assert.equal(extractSemester('xnxq01id="2024-2025-1"'), '2024-2025-1');
});

test('isBusy 按周与节次判断，未知节次整天占用', () => {
  const course = { day: 1, weeks: [1, 2], startPeriod: 1, endPeriod: 2 };
  assert.equal(isBusy(course, 1, 1, { start: 1, end: 2 }), true);
  assert.equal(isBusy(course, 1, 3, { start: 1, end: 2 }), false, '第3周无课');
  assert.equal(isBusy(course, 2, 1, { start: 1, end: 2 }), false, '不同天');
  assert.equal(isBusy(course, 1, 1, { start: 3, end: 4 }), false, '时段不重叠');
  const unknown = { day: 1, weeks: [1], startPeriod: null, endPeriod: null };
  assert.equal(isBusy(unknown, 1, 1, { start: 9, end: 10 }), true);
});

test('排班：只排第二至四大节，共 15 个时段', () => {
  const members = [
    { name: '甲', dept: '网安组', courses: [] },
    { name: '乙', dept: '智创组', courses: [] },
    { name: '丙', dept: '媒体组', courses: [] }
  ];
  const result = generateRoster(members, 1);
  assert.equal(result.roster.length, 15);
  assert.deepEqual([...new Set(result.roster.map(r => r.shift))], ['第二大节', '第三大节', '第四大节']);
  assert.equal(result.summary.slots, 15);
});

test('排班：人比班多时每人只排一次，多出来的人进不同组的班', () => {
  const members = [];
  for (let i = 0; i < 24; i++) members.push({ name: `成员${i + 1}`, dept: DEPARTMENTS[i % 3], courses: [] });
  const result = generateRoster(members, 1);
  assert.equal(result.summary.totalDuties, 24, '24 人各排一次，就是最少的 24 人次');
  assert.ok(Object.values(result.counts).every(count => count === 1), '每个人这一周只排一次');
  assert.equal(result.roster.filter(slot => slot.assignees.length === 0).length, 0, '15 个时段都有人');
  assert.equal(result.roster.filter(slot => slot.assignees.length === 2).length, 9, '多出的 9 人两人一班');
  for (const slot of result.roster) {
    assert.equal(new Set(slot.assignees.map(a => a.dept)).size, slot.assignees.length, '同一个班不重复部门');
  }
});

test('排班：某部门全员有课时用其他部门补到 3 人', () => {
  const busyAll = [{ day: 1, weeks: [1], startPeriod: 3, endPeriod: 8 }];
  const members = [
    { name: '乙', dept: '智创组', courses: busyAll },
    { name: '甲', dept: '网安组', courses: [] },
    { name: '丙', dept: '媒体组', courses: [] },
    { name: '丁', dept: '网安组', courses: [] }
  ];
  const result = generateRoster(members, 1);
  const mondaySecond = result.roster[0];
  assert.equal(mondaySecond.assignees.length, 1, '先覆盖其他可排班时段');
  assert.ok(mondaySecond.missingDepts.includes('智创组'));
  assert.equal(mondaySecond.status, 'partial');
});

test('排班：优先让更多时段有人，剩余额度再补人数', () => {
  const busyAll = [{ day: 1, weeks: [1], startPeriod: 3, endPeriod: 8 }];
  const members = [
    { name: '甲', dept: '网安组', courses: [] },
    { name: '乙', dept: '智创组', courses: busyAll },
    { name: '丙', dept: '媒体组', courses: busyAll }
  ];
  const result = generateRoster(members, 1);
  // 周一只有甲可用，且同一天只能排一次：周一最多覆盖 1 个时段。
  const mondaySlots = result.roster.filter(s => s.day === 1);
  assert.equal(mondaySlots.reduce((sum, s) => sum + s.assignees.length, 0), 1);
  // 3 人 × 每周 2 次 = 6 人次，先一人一班铺开，所以共覆盖 6 个时段。
  const covered = result.roster.filter(s => s.assignees.length > 0).length;
  assert.equal(covered, 6);
  assert.equal(result.summary.totalDuties, 6);
  assert.equal(result.summary.belowMinimum, 9);
  assert.ok(Object.values(result.counts).every(count => count <= MAX_PER_WEEK));
});

test('排班：先保证每个时段有人，再考虑每班三组人', () => {
  const members = [];
  for (let i = 0; i < 6; i++) members.push({ name: `成员${i + 1}`, dept: DEPARTMENTS[i % 3], courses: [] });
  const result = generateRoster(members, 1);
  // 6 人 × 2 次 = 12 人次：应铺满 12 个时段（每班 1 人），而不是把 4 个时段凑成 3 人。
  assert.equal(result.summary.totalDuties, 12);
  assert.equal(result.roster.filter(s => s.assignees.length > 0).length, 12);
  assert.ok(result.roster.every(s => s.assignees.length <= 1), '额度不足时不应先凑人数');
});

test('排班：人比班少时优先让每个班有人，再动第二次机会', () => {
  const members = [];
  for (let i = 0; i < 12; i++) members.push({ name: `成员${i + 1}`, dept: DEPARTMENTS[i % 3], courses: [] });
  const result = generateRoster(members, 1);
  assert.ok(Object.values(result.counts).every(count => count <= MAX_PER_WEEK), '每人每周最多两次');
  const perDay = new Map();
  for (const slot of result.roster) {
    for (const person of slot.assignees) {
      const key = `${slot.day}|${person.name}`;
      perDay.set(key, (perDay.get(key) || 0) + 1);
    }
  }
  assert.equal([...perDay.values()].filter(v => v > 1).length, 0, '同一天不能排两班');
  // 12 人 × 1 次只能铺 12 个班，为让 15 个班都有人，多出 3 人次。
  assert.equal(result.roster.filter(s => s.assignees.length === 0).length, 0, '15 个时段都有人');
  assert.equal(result.summary.totalDuties, 15, '最少人次 = 班次数 15');
  assert.equal(Object.values(result.counts).filter(count => count === 2).length, 3, '只有 3 个人需要排第二次');
});

test('排班：人手多于班次时每人只排一次', () => {
  const members = [];
  for (let i = 0; i < 18; i++) members.push({ name: `成员${i + 1}`, dept: DEPARTMENTS[i % 3], courses: [] });
  const result = generateRoster(members, 1);
  assert.equal(result.rules.maxPerWeek, MAX_PER_WEEK);
  assert.equal(result.summary.totalDuties, 18, '18 人各一次就是最少人次');
  assert.ok(Object.values(result.counts).every(count => count === 1));
  assert.equal(result.summary.coveredSlots, 15);
  assert.equal(result.summary.unscheduled, 0);
});

test('排班：人手充足时同一天不重复排同一人', () => {
  const members = [];
  for (let i = 0; i < 9; i++) members.push({ name: `成员${i + 1}`, dept: DEPARTMENTS[i % 3], courses: [] });
  const result = generateRoster(members, 1);
  const seen = new Map();
  for (const slot of result.roster) {
    for (const person of slot.assignees) {
      const key = `${slot.day}-${person.name}`;
      seen.set(key, (seen.get(key) || 0) + 1);
    }
  }
  assert.equal([...seen.values()].filter(v => v > 1).length, 0, '同一天同一人不应被排两次');
});

test('排班：24 人时每人一次、各班尽量不同组', () => {
  const members = [];
  for (let i = 0; i < 24; i++) {
    members.push({ name: `成员${i + 1}`, dept: DEPARTMENTS[i % 3], courses: [] });
  }
  const result = generateRoster(members, 1);
  assert.equal(result.roster.length, 15);
  assert.equal(result.summary.totalDuties, 24);
  const counts = Object.values(result.counts);
  assert.equal(Math.max(...counts), 1, '每人只排一次');
  assert.equal(result.summary.unscheduled, 0, '每个人都被安排到');
  for (const slot of result.roster) {
    assert.ok(slot.assignees.length <= 3, '单班最多 3 人');
    assert.equal(new Set(slot.assignees.map(a => a.dept)).size, slot.assignees.length, '同一个班不重复部门');
  }
});

test('排班：没有部门的成员不参与排班，只报告数量', () => {
  const members = [
    { name: '甲', dept: '网安组', courses: [] },
    { name: '乙', dept: '智创组', courses: [] },
    { name: '丙', dept: '媒体组', courses: [] },
    { name: '丁', courses: [] }
  ];
  const result = generateRoster(members, 1);
  assert.deepEqual(result.departments, ['网安组', '智创组', '媒体组']);
  assert.equal(result.unassigned, 1);
  assert.equal(result.summary.unassigned, 1);
  assert.equal(result.summary.scheduledCount, 3);
  const scheduled = result.roster.flatMap(slot => slot.assignees.map(a => a.name));
  assert.ok(!scheduled.includes('丁'), '未选部门的人不应被排班');
  for (const slot of result.roster) {
    assert.ok(slot.assignees.every(a => ['网安组', '智创组', '媒体组'].includes(a.dept)));
  }
});

test('手动调整：指定成员覆盖自动结果并标记 manual', () => {
  const members = [
    { name: '甲', dept: '网安组', courses: [] },
    { name: '乙', dept: '智创组', courses: [] },
    { name: '丙', dept: '媒体组', courses: [] }
  ];
  const auto = generateRoster(members, 1);
  const slot = auto.roster[0];
  // 人少时每班只排一个人：3 个人一共 6 人次，先铺 3 个班再补第二次。
  assert.equal(slot.assignees.length, 1);
  assert.equal(slot.manual, false);

  const manual = generateRoster(members, 1, { overrides: { '1-第二大节': ['丙'] } });
  const edited = manual.roster[0];
  assert.deepEqual(edited.assignees.map(a => a.name), ['丙']);
  assert.equal(edited.manual, true);
  assert.equal(edited.status, 'partial', '只留 1 人时已满足最低覆盖要求');
  assert.equal(manual.summary.manualSlots, 1);
  const totalDuties = manual.roster.reduce((sum, s) => sum + s.assignees.length, 0);
  assert.equal(Object.values(manual.counts).reduce((a, b) => a + b, 0), totalDuties, '次数统计应与最终安排一致');
  assert.ok(Object.values(manual.counts).every(count => count <= MAX_PER_WEEK), '手动调整也应遵守每周上限');
});

test('手动调整：忽略不在名单里的名字', () => {
  const members = [{ name: '甲', dept: '网安组', courses: [] }];
  const result = generateRoster(members, 1, { overrides: { '1-第二大节': ['查无此人'] } });
  assert.deepEqual(result.roster[0].assignees, []);
});

test('手动调整：整体重排时也保持每人每周上限', () => {
  const members = Array.from({ length: 3 }, (_, i) => ({
    name: `成员${i + 1}`, dept: DEPARTMENTS[i], courses: []
  }));
  const overrides = Object.fromEntries(
    Array.from({ length: 15 }, (_, i) => [`${Math.floor(i / 3) + 1}-${['第二大节', '第三大节', '第四大节'][i % 3]}`, ['成员1', '成员2', '成员3']])
  );
  const result = generateRoster(members, 1, { overrides });
  assert.ok(Object.values(result.counts).every(count => count <= MAX_PER_WEEK));
  assert.equal(result.summary.totalDuties, 6);
});

test('两人小组优先覆盖更多班次（同一天不重复）', () => {
  const members = [
    { name: '甲', dept: '网安组', courses: [] },
    { name: '乙', dept: '媒体组', courses: [] }
  ];
  const result = generateRoster(members, 1);
  // 两人且每天最多一班、每周最多两班：共 4 人次，铺到 4 个不同时段。
  assert.equal(result.summary.totalDuties, 4, '两人且每人每周最多两次，共排 4 人次');
  assert.equal(result.roster.filter(s => s.assignees.length === 0).length, 11);
  assert.equal(result.roster.filter(s => s.assignees.length === 1).length, 4);
  assert.equal(result.roster.filter(s => s.assignees.length === 2).length, 0);
  for (const slot of result.roster) {
    assert.ok(slot.assignees.every(a => ['甲', '乙'].includes(a.name)));
  }
  // 同一天同一人不重复
  const perDay = new Map();
  for (const slot of result.roster) {
    for (const a of slot.assignees) {
      const key = `${slot.day}|${a.name}`;
      perDay.set(key, (perDay.get(key) || 0) + 1);
    }
  }
  assert.equal([...perDay.values()].filter(v => v > 1).length, 0);
});

test('硬规则：同一天绝不排第二班', () => {
  const members = [];
  for (let i = 0; i < 4; i++) members.push({ name: `成员${i + 1}`, dept: DEPARTMENTS[i % 3], courses: [] });
  const result = generateRoster(members, 1);
  const seen = new Map();
  for (const slot of result.roster) {
    for (const person of slot.assignees) {
      const key = `${slot.day}-${person.name}`;
      seen.set(key, (seen.get(key) || 0) + 1);
    }
  }
  assert.equal([...seen.values()].filter(v => v > 1).length, 0, '同一天同一人最多一次');
  // 每天 3 个时段、同一天不重复：4 个人最多填满周一 3 个时段。
  const mondayTotal = result.roster.filter(s => s.day === 1).reduce((sum, s) => sum + s.assignees.length, 0);
  assert.equal(mondayTotal, 3);
});

test('手动调整：清空后恢复自动结果', () => {
  const members = [
    { name: '甲', dept: '网安组', courses: [] },
    { name: '乙', dept: '智创组', courses: [] }
  ];
  const manual = generateRoster(members, 2, { overrides: { '1-第二大节': ['乙'] } });
  assert.deepEqual(manual.roster[0].assignees.map(a => a.name), ['乙']);
  const cleared = generateRoster(members, 2, { overrides: {} });
  assert.equal(cleared.roster[0].manual, false);
  // 覆盖优先：两人共 4 人次，铺到 4 个不同时段，第一格只排 1 人。
  assert.equal(cleared.roster[0].assignees.length, 1);
});

test('自定义有事：固定每周与指定周均不排班，其他周恢复可用', () => {
  const members = [{ name: '甲', dept: '网安组', courses: [], unavailable: {
    weekly: ['1-5'], weeks: { '3': ['1-3'] }
  } }];
  const week3 = generateRoster(members, 3);
  assert.equal(week3.roster[0].available.length, 0, '第 3 周第二大节有事');
  assert.equal(week3.roster[1].available.length, 0, '每周第三大节有事');
  assert.equal(week3.roster[2].available.length, 1, '第四大节仍可排');
  const week4 = generateRoster(members, 4);
  assert.equal(week4.roster[0].available.length, 1, '第 4 周第二大节恢复空闲');
  assert.equal(week4.roster[1].available.length, 0, '固定每周有事仍生效');
});

test('排班：周次切换后成员恢复可用', () => {
  const members = [{ name: '甲', dept: '网安组', courses: [{ day: 1, weeks: [1], startPeriod: 3, endPeriod: 4 }] }];
  const week1 = generateRoster(members, 1);
  assert.equal(week1.roster[0].assignees.length, 0, '第1周该时段有课');
  const week2 = generateRoster(members, 2);
  assert.equal(week2.roster[0].assignees.length, 1, '第2周恢复可用');
});
