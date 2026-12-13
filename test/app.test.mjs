import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createApp } from '../lib/app.mjs';

// 读取 xlsx 里某个条目的解压后内容（只处理本模块写出的 deflate 条目）。
function unzipEntry(buffer, wanted) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  for (let index = 0; index < count; index += 1) {
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const entryName = buffer.slice(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (entryName === wanted) {
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const raw = buffer.slice(start, start + compressedSize);
      return method === 8 ? zlib.inflateRawSync(raw) : raw;
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`xlsx 缺少 ${wanted}`);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neepu-duty-test-'));
const dataFile = path.join(tmpDir, 'groups.json');

const app = createApp({
  dataFile,
  logger: { warn() {}, error() {} },
  sessionTtl: 60_000,
  adminPassword: 'test-pass-123',
  upstream: async (session, targetValue) => {
    const target = new URL(targetValue);
    const name = session.testName || '甲';
    if (target.pathname === '/jsxsd/framework/xsMainV.htmlx') {
      return { status: 200, headers: { 'content-type': 'text/html' }, setCookies: [],
        body: Buffer.from(`<li class="user"></li><li><span>${name}</span></li>`) };
    }
    // 模拟真实课表页：可解析的课程块 + 隐藏信息块里的“班级：热动2512班”。
    const timetable = `<html><body>已登录：学期理论课表
      <table>
        <tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th></tr>
        <tr><th>第一大节</th><td>
          <div class="kbcontent1"><font>高等数学</font><br><font title="周次(节次)">1-16(周)</font><br><font title="教室">二东201</font><br></div>
          <div class="kbcontent" style="display:none"><font>通知单编号：202620271002056 班级：热动2512班 备注：(讲课:36)</font></div>
        </td><td></td><td></td><td></td><td></td></tr>
      </table></body></html>`;
    return { status: 200, headers: { 'content-type': 'text/html' }, setCookies: [],
      body: Buffer.from(session.testLoggedIn ? timetable : '用户没有登录，请重新登录！') };
  }
});
const { server } = app;
const ADMIN_PASSWORD = 'test-pass-123';

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

async function adminLogin(password = ADMIN_PASSWORD) {
  const res = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const cookie = res.headers.get('set-cookie')?.split(';')[0] || '';
  return { res, cookie, body: await res.json().catch(() => ({})) };
}

test.after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function withSession(name = '甲') {
  const res = await fetch(`${base}/api/session`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const json = await res.json();
  const session = app.sessions.get(cookie.split('=')[1]);
  session.testName = name;
  session.testLoggedIn = true;
  return { json, cookie };
}

function post(pathname, body, cookie, contentType = 'application/json') {
  return fetch(`${base}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, ...(cookie ? { Cookie: cookie } : {}) },
    body
  });
}

test('首页返回排班界面', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const html = await res.text();
  assert.match(html, /课表值班排班/);
  assert.match(html, /\/school\/Logon\.do\?method=logonByDBDLOauth2/);
  assert.doesNotMatch(html, /kbjcmsid/);
  assert.doesNotMatch(html, /type="file"/);
});

test('静态资源可访问且带正确类型', async () => {
  const css = await fetch(`${base}/style.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  const js = await fetch(`${base}/app.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
});

test('成员页有课表引导与定位按钮（手机端防漏看）', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /id="scheduleGuide"/);
  assert.match(html, /id="jumpToGridFooter"/);
  assert.match(html, /id="quickMarkPanel"/);
  assert.match(html, /availability-scroll-hint/);
  assert.doesNotMatch(html, /id="jumpToGrid"/, '读取后应自动跳转，不再要求点击定位');
  const js = await (await fetch(`${base}/app.js`)).text();
  assert.match(js, /scrollToScheduleGrid/);
  assert.match(js, /showScheduleGuide/);
  const css = await (await fetch(`${base}/availability.css`)).text();
  assert.match(css, /\.schedule-guide\{/);
  assert.match(css, /\.availability-scroll-hint\{/);
});

test('会话接口下发 HttpOnly 站点 Cookie', async () => {
  const { json, cookie } = await withSession();
  assert.equal(json.ok, true);
  assert.equal(json.schoolCookieCount, 0);
  assert.match(cookie, /^duty_sid=/);
});

test('/api/schedule 未登录时返回 401 或上游不可达时不泄露细节', async () => {
  const { cookie } = await withSession();
  app.sessions.get(cookie.split('=')[1]).testLoggedIn = false;
  const res = await fetch(`${base}/api/schedule`, { headers: { Cookie: cookie } });
  const body = await res.json();
  assert.ok([401, 422, 500, 502, 504].includes(res.status), `意外状态码 ${res.status}`);
  assert.equal(body.ok, false);
  assert.equal(typeof body.error, 'string');
});

test('/api/schedule/parse 解析浏览器取到的课表 HTML', async () => {
  const html = `<html><body><select name="xnxq01id"><option value="2026-2027-1" selected>x</option></select>
  <table><tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th></tr>
  <tr><th>第一大节</th><td><div class="kbcontent1"><font>大学物理B</font><br><font title="周次(节次)">1-11(周)</font><br><font title="教室">东阶2合</font><br></div></td>
  <td></td><td></td><td></td><td></td></tr></table>
  <p>${'课表页面填充内容。'.repeat(20)}</p></body></html>`;
  const { cookie } = await withSession();
  const res = await post('/api/schedule/parse', JSON.stringify({ html }), cookie);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.semester, '2026-2027-1');
  assert.equal(body.courses.length, 1);
  assert.equal(body.courses[0].name, '大学物理B');
  assert.equal(body.courses[0].location, '东阶2合');
});

test('/api/schedule/parse 识别登录页而不是当成课表', async () => {
  const { cookie } = await withSession();
  const res = await post('/api/schedule/parse', JSON.stringify({ html: '<html><head><title>登录</title></head><body>用户没有登录，请重新登录！</body></html>' }), cookie);
  assert.equal(res.status, 401);
});

test('成员保存拒绝非 JSON 请求', async () => {
  const { cookie } = await withSession();
  const res = await post('/api/members', 'name=abc', cookie, 'application/x-www-form-urlencoded');
  assert.equal(res.status, 415);
});

test('成员保存校验姓名与课表', async () => {
  const { cookie } = await withSession('张三');
  const badCode = await post('/api/members', JSON.stringify({
    name: '甲', courses: []
  }), cookie);
  assert.equal(badCode.status, 400);

  const badCourses = await post('/api/members', JSON.stringify({
    name: '甲', dept: '网安组', courses: [{ day: 9, weeks: [1] }]
  }), cookie);
  assert.equal(badCourses.status, 400);
});

test('完整流程：成员提交课表，管理员生成 15 个时段的值班表', async () => {
  const { cookie } = await withSession('张三');
  const alice = {
    name: '张三',
    dept: '网安组',
    semester: '2026-2027-1',
    courses: [{ day: 1, weeks: [1, 2], startPeriod: 3, endPeriod: 4, name: '高等数学A', teacher: '张伟', location: '教一101' }]
  };
  const bob = {
    name: '李四',
    dept: '智创组',
    semester: '2026-2027-1',
    courses: [{ day: 1, weeks: [1, 2], startPeriod: 5, endPeriod: 6, name: '线性代数', teacher: '陈明', location: '教一202' }]
  };

  const first = await post('/api/members', JSON.stringify(alice), cookie);
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.equal(firstBody.memberCount, 1);
  assert.match(firstBody.memberToken, /^[A-Za-z0-9_-]{10,}$/);
  assert.equal(firstBody.adminKey, undefined, '成员端不应再拿到任何管理凭据');

  const { cookie: bobCookie } = await withSession('李四');
  const second = await post('/api/members', JSON.stringify(bob), bobCookie);
  const secondBody = await second.json();
  assert.equal(secondBody.memberCount, 2);
  assert.equal(secondBody.adminKey, undefined);

  const publicMembers = await fetch(`${base}/api/members`);
  assert.equal(publicMembers.status, 403);
  assert.doesNotMatch(await publicMembers.text(), /甲|乙|网安组|智创组/);

  const { cookie: adminCookie } = await adminLogin();
  const members = await (await fetch(`${base}/api/admin/info`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(members.members.length, 2);
  assert.deepEqual(members.members.map(m => m.name).sort(), ['张三', '李四'].sort());
  assert.deepEqual(members.members.map(m => m.dept).sort(), ['智创组', '网安组'].sort());
  const roster = await (await fetch(`${base}/api/admin/roster?week=1`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(roster.roster.length, 15, '5 天 × 3 个时段');
  assert.deepEqual([...new Set(roster.roster.map(s => s.shift))], ['第二大节', '第三大节', '第四大节']);

  const mondaySecond = roster.roster[0];
  assert.equal(mondaySecond.day, 1);
  assert.equal(mondaySecond.shift, '第二大节');
  // 甲第二大节有课，只剩乙（智创组）可用；优先保证时段有人，只有 1 人即为 partial
  assert.equal(mondaySecond.assignees.length, 1);
  assert.equal(mondaySecond.assignees[0].name, '李四');
  assert.equal(mondaySecond.status, 'partial');

  const mondayThird = roster.roster[1];
  assert.equal(mondayThird.shift, '第三大节');
  // 乙第三大节有课，只剩甲（网安组）
  assert.equal(mondayThird.assignees.length, 1);
  assert.equal(mondayThird.assignees[0].name, '张三');

  for (const slot of roster.roster) {
    for (const person of slot.assignees) {
      assert.ok(slot.available.some(a => a.name === person.name), '值班成员必须在可选列表中');
    }
    assert.ok(slot.assignees.length <= 3, '单时段最多 3 人');
  }

  const week3 = await (await fetch(`${base}/api/admin/roster?week=3`, { headers: { Cookie: adminCookie } })).json();
  // 只有两人：优先每人每天一个时段、铺满更多时段（两天各两班），而不是把同一班凑成两人
  const mondayWeek3 = week3.roster.filter(s => s.day === 1);
  assert.equal(mondayWeek3.filter(s => s.assignees.length > 0).length, 2);
  assert.ok(mondayWeek3.every(s => s.assignees.length <= 1));
  assert.equal(week3.summary.totalDuties, 4);
  const perDay = new Map();
  for (const slot of week3.roster) {
    for (const person of slot.assignees) perDay.set(`${slot.day}|${person.name}`, true);
  }
  assert.equal(perDay.size, week3.summary.totalDuties, '同一天同一人不重复');
});

test('成员无法通过公开接口生成值班表', async () => {
  const res = await fetch(`${base}/api/roster?week=1`);
  assert.equal(res.status, 403);
});

test('导出值班表 Excel：需要管理员登录，返回 xlsx', async () => {
  const denied = await fetch(`${base}/api/admin/roster.xlsx?week=1`);
  assert.equal(denied.status, 401);

  const { cookie } = await adminLogin();
  const res = await fetch(`${base}/api/admin/roster.xlsx?week=1`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /spreadsheetml\.sheet/);
  assert.match(res.headers.get('content-disposition') || '', /\.xlsx/);
  const body = Buffer.from(await res.arrayBuffer());
  assert.equal(body.slice(0, 2).toString('latin1'), 'PK', '应是 zip 结构的 xlsx');
  assert.ok(body.length > 1000, '文件不应为空');
});

test('管理员填写的职位与班级写进导出的 Excel', async () => {
  const { cookie } = await withSession('档案同学');
  await post('/api/members', JSON.stringify({ dept: '媒体组', courses: [] }), cookie);
  const { cookie: adminCookie } = await adminLogin();
  const auth = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  const detail = await (await fetch(`${base}/api/admin/member?name=${encodeURIComponent('档案同学')}`, { headers: { Cookie: adminCookie } })).json();
  const saved = await fetch(`${base}/api/admin/member`, {
    method: 'PUT', headers: auth,
    body: JSON.stringify({
      name: '档案同学', updatedAt: detail.member.updatedAt,
      courses: [], unavailable: { weekly: [], weeks: {} },
      position: '干事', className: '信安261'
    })
  });
  assert.equal(saved.status, 200);
  const info = await (await fetch(`${base}/api/admin/info`, { headers: { Cookie: adminCookie } })).json();
  const row = info.members.find(m => m.name === '档案同学');
  assert.equal(row.position, '干事');
  assert.equal(row.className, '信安261');

  const res = await fetch(`${base}/api/admin/roster.xlsx?week=1`, { headers: { Cookie: adminCookie } });
  assert.equal(res.status, 200);
  const sheet = unzipEntry(Buffer.from(await res.arrayBuffer()), 'xl/worksheets/sheet1.xml').toString('utf8');
  assert.ok(sheet.includes('干事'), 'Excel 应带职位');
  assert.ok(sheet.includes('信安261'), 'Excel 应带班级');

  // 成员重新提交课表时，职位与班级不能被清空。
  await post('/api/members', JSON.stringify({ dept: '媒体组', courses: [] }), cookie);
  const reloaded = await (await fetch(`${base}/api/admin/member?name=${encodeURIComponent('档案同学')}`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(reloaded.member.position, '干事');
  assert.equal(reloaded.member.className, '信安261');
});

test('班级从课表页服务端读取，不返回给成员，导出可见', async () => {
  const { cookie } = await withSession('班级同学');
  const schedule = await fetch(`${base}/api/schedule`, { headers: { Cookie: cookie } });
  assert.equal(schedule.status, 200);
  const scheduleBody = await schedule.json();
  assert.deepEqual(Object.keys(scheduleBody).sort(), ['courses', 'ok', 'semester'], '成员接口不应回传班级');

  const saved = await post('/api/members', JSON.stringify({ dept: '智创组', semester: scheduleBody.semester, courses: scheduleBody.courses }), cookie);
  assert.equal(saved.status, 200);
  const record = JSON.parse(fs.readFileSync(dataFile, 'utf8')).org.members['班级同学'];
  assert.equal(record.className, '热动2512', '班级由服务端从课表页读出');
  assert.equal(record.classNameSource, 'school');

  const { cookie: adminCookie } = await adminLogin();
  const res = await fetch(`${base}/api/admin/roster.xlsx?week=1`, { headers: { Cookie: adminCookie } });
  const sheet = unzipEntry(Buffer.from(await res.arrayBuffer()), 'xl/worksheets/sheet1.xml').toString('utf8');
  assert.ok(sheet.includes('热动2512'), '导出应带自动读到的班级');

  // 管理员改成别的班级后，成员再提交也不会被课表页的值覆盖。
  const detail = await (await fetch(`${base}/api/admin/member?name=${encodeURIComponent('班级同学')}`, { headers: { Cookie: adminCookie } })).json();
  await fetch(`${base}/api/admin/member`, {
    method: 'PUT', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '班级同学', updatedAt: detail.member.updatedAt, courses: detail.member.courses, unavailable: detail.member.unavailable, position: '干事', className: '信安261' })
  });
  await post('/api/members', JSON.stringify({ dept: '智创组', semester: scheduleBody.semester, courses: scheduleBody.courses }), cookie);
  const after = JSON.parse(fs.readFileSync(dataFile, 'utf8')).org.members['班级同学'];
  assert.equal(after.className, '信安261', '管理员填写的班级优先');
  assert.equal(after.position, '干事');
});

test('未登录无法访问后台接口', async () => {
  const info = await fetch(`${base}/api/admin/info`);
  assert.equal(info.status, 401);
  const roster = await fetch(`${base}/api/admin/roster?week=1`);
  assert.equal(roster.status, 401);
  const reset = await fetch(`${base}/api/admin/reset-member`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '甲' })
  });
  assert.equal(reset.status, 401);
});

test('密码错误无法登录后台', async () => {
  const { res, cookie } = await adminLogin('definitely-wrong');
  assert.equal(res.status, 401);
  assert.ok(!cookie.includes('duty_admin'), '失败时不应下发管理会话');
});

test('正确密码登录后可读取成员信息', async () => {
  const { cookie } = await withSession('测试同学');
  await post('/api/members', JSON.stringify({
    name: '管理员', dept: '媒体组',
    courses: [{ day: 3, weeks: [1], startPeriod: 1, endPeriod: 2 }]
  }), cookie);
  const { cookie: adminCookie } = await adminLogin();
  const info = await (await fetch(`${base}/api/admin/info`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(info.ok, true);
  assert.ok(info.memberCount >= 1);
  assert.ok(info.members.some(m => m.name === '测试同学'));
});

test('管理员可查看并修改成员课程和有事时段，排班随之更新', async () => {
  const { cookie } = await withSession('代改同学');
  const initial = await post('/api/members', JSON.stringify({
    dept: '网安组', semester: '2026-2027-1',
    courses: [{ name: '线性代数', day: 1, weeks: [1], startPeriod: 3, endPeriod: 4 }],
    unavailable: { weekly: [], weeks: {} }
  }), cookie);
  assert.equal(initial.status, 200);
  const endpoint = `${base}/api/admin/member?name=${encodeURIComponent('代改同学')}`;
  const anonymous = await fetch(endpoint);
  assert.equal(anonymous.status, 401);
  const unauthenticatedUpdate = await fetch(`${base}/api/admin/member`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '代改同学', courses: [], unavailable: { weekly: [], weeks: {} } })
  });
  assert.equal(unauthenticatedUpdate.status, 401);
  const { cookie: adminCookie } = await adminLogin();
  const detail = await (await fetch(endpoint, { headers: { Cookie: adminCookie } })).json();
  assert.equal(detail.member.courses[0].name, '线性代数');
  assert.equal(detail.member.unavailable.weekly.length, 0);
  assert.equal(detail.member.token, undefined, '管理员查看课表也不返回成员令牌');
  const auth = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  const update = payload => fetch(`${base}/api/admin/member`, {
    method: 'PUT', headers: auth,
    body: JSON.stringify({ name: '代改同学', updatedAt: detail.member.updatedAt, ...payload })
  });
  const invalid = await update({ courses: [], unavailable: { weekly: ['7-3'], weeks: {} } });
  assert.equal(invalid.status, 400);
  const invalidPeriod = await update({
    courses: [{ name: '无效节次', day: 1, weeks: [1], startPeriod: 8, endPeriod: 3 }],
    unavailable: { weekly: [], weeks: {} }
  });
  assert.equal(invalidPeriod.status, 400);
  const changed = await update({ courses: [], unavailable: { weekly: ['1-3'], weeks: { '2': ['1-5'] } } });
  assert.equal(changed.status, 200);
  const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8')).org.members['代改同学'];
  assert.equal(saved.courses.length, 0);
  assert.equal(saved.unavailable.weeks['2'][0], '1-5');
  assert.ok(saved.token, '原成员令牌保留');
  const week1 = await (await fetch(`${base}/api/admin/roster?week=1`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(week1.roster[0].available.some(person => person.name === '代改同学'), false);
  assert.equal(week1.roster[1].available.some(person => person.name === '代改同学'), true);
  const week2 = await (await fetch(`${base}/api/admin/roster?week=2`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(week2.roster[1].available.some(person => person.name === '代改同学'), false);
  const stale = await update({ courses: [], unavailable: { weekly: [], weeks: {} } });
  assert.equal(stale.status, 409);
  const latest = await (await fetch(endpoint, { headers: { Cookie: adminCookie } })).json();
  const restoredCourse = await fetch(`${base}/api/admin/member`, {
    method: 'PUT', headers: auth,
    body: JSON.stringify({
      name: '代改同学', updatedAt: latest.member.updatedAt,
      courses: [{ name: '新课程', day: 2, weeks: [2], startPeriod: 5, endPeriod: 6 }],
      unavailable: { weekly: [], weeks: {} }
    })
  });
  assert.equal(restoredCourse.status, 200);
  const week2WithCourse = await (await fetch(`${base}/api/admin/roster?week=2`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(week2WithCourse.roster.find(slot => slot.day === 2 && slot.shift === '第三大节').available.some(person => person.name === '代改同学'), false);
  const onDisk = JSON.parse(fs.readFileSync(dataFile, 'utf8')).org.members['代改同学'];
  assert.equal(onDisk.semester, '2026-2027-1');
  assert.equal(onDisk.courses[0].name, '新课程');
});

test('教务姓名相同即直接覆盖，不再要求原浏览器令牌', async () => {
  const { cookie } = await withSession('王小明');
  const first = await post('/api/members', JSON.stringify({
    name: '小王', dept: '网安组',
    courses: [{ day: 1, weeks: [1], startPeriod: 1, endPeriod: 2 }]
  }), cookie);
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.equal(firstBody.updated, false);

  // 换设备、换浏览器：没有任何令牌也应覆盖成功。
  const overwrite = await post('/api/members', JSON.stringify({
    name: '小王', dept: '智创组',
    courses: [{ day: 2, weeks: [1], startPeriod: 3, endPeriod: 4 }]
  }), cookie);
  assert.equal(overwrite.status, 200);
  const overwriteBody = await overwrite.json();
  assert.equal(overwriteBody.updated, true, '应标记为覆盖更新');
  assert.equal(overwriteBody.memberCount, firstBody.memberCount, '覆盖不新增成员');
  const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8')).org.members['王小明'];
  assert.equal(saved.dept, '智创组');
  assert.equal(saved.courses[0].day, 2);

  const wrongToken = await post('/api/members', JSON.stringify({
    name: '小王', dept: '媒体组', token: 'not-the-right-token',
    courses: [{ day: 5, weeks: [1], startPeriod: 7, endPeriod: 8 }]
  }), cookie);
  assert.equal(wrongToken.status, 200, '错误的旧令牌也不再阻挡覆盖');

  const renamed = await post('/api/members', JSON.stringify({
    name: '王小明改名', dept: '网安组', token: firstBody.memberToken,
    courses: [{ day: 2, weeks: [1], startPeriod: 3, endPeriod: 4 }]
  }), cookie);
  assert.equal(renamed.status, 200, '客户端填写的姓名应被忽略');
  const { cookie: adminCookie } = await adminLogin();
  const info = await (await fetch(`${base}/api/admin/info`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(info.members.some(m => m.name === '王小明改名'), false);
  assert.equal(info.memberCount, overwriteBody.memberCount, '改名不会产生新成员');
});

test('单周与固定有事设置持久化并影响后台排班', async () => {
  const { cookie } = await withSession('有事同学');
  const saved = await post('/api/members', JSON.stringify({
    dept: '网安组', courses: [], unavailable: { weekly: ['1-5'], weeks: { '3': ['1-3'] } }
  }), cookie);
  assert.equal(saved.status, 200);
  const { memberToken } = await saved.json();
  // 只带教务会话即可读回自己的记录，不需要成员令牌。
  const mine = await fetch(`${base}/api/members/mine`, { headers: { Cookie: cookie } });
  assert.equal(mine.status, 200);
  assert.deepEqual((await mine.json()).unavailable, { weekly: ['1-5'], weeks: { '3': ['1-3'] } });
  // 另一教务账号去读，看到的是自己的（未提交）状态，而不是这份记录。
  const { cookie: differentUser } = await withSession('另一同学');
  const mismatched = await fetch(`${base}/api/members/mine`, { headers: { Cookie: differentUser, 'X-Member-Token': memberToken } });
  assert.equal(mismatched.status, 404);
  const persisted = JSON.parse(fs.readFileSync(dataFile, 'utf8')).org.members['有事同学'];
  assert.deepEqual(persisted.unavailable, { weekly: ['1-5'], weeks: { '3': ['1-3'] } });
  const { cookie: adminCookie } = await adminLogin();
  const week3 = await (await fetch(`${base}/api/admin/roster?week=3`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(week3.roster[0].available.some(person => person.name === '有事同学'), false);
  assert.equal(week3.roster[1].available.some(person => person.name === '有事同学'), false);
  const week4 = await (await fetch(`${base}/api/admin/roster?week=4`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(week4.roster[0].available.some(person => person.name === '有事同学'), true);
  assert.equal(week4.roster[1].available.some(person => person.name === '有事同学'), false);
  const bad = await post('/api/members', JSON.stringify({
    dept: '网安组', courses: [], unavailable: { weekly: ['9-99'], weeks: {} }
  }), cookie);
  assert.equal(bad.status, 400);
});

test('成员数据持久化到磁盘并可重新加载', async () => {
  const { cookie } = await withSession('赵同学');
  await post('/api/members', JSON.stringify({
    name: '丙', dept: '媒体组',
    courses: [{ day: 2, weeks: [1], startPeriod: 5, endPeriod: 6 }]
  }), cookie);
  const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.ok(saved.org.members['赵同学']);
  assert.equal(saved.org.members['赵同学'].courses[0].startPeriod, 5);
  assert.equal(saved.org.adminKey, undefined, '数据里不再保存管理密钥');
});

test('未登录时生成值班表返回 401', async () => {
  const publicMembers = await fetch(`${base}/api/members`);
  assert.equal(publicMembers.status, 403);
  const other = await fetch(`${base}/api/admin/roster?week=1`);
  assert.equal(other.status, 401);
});

test('管理员可以移除成员，成员随后可重新提交', async () => {
  const { cookie } = await withSession('小李');
  const created = await (await post('/api/members', JSON.stringify({
    name: '小李', dept: '智创组',
    courses: [{ day: 4, weeks: [1], startPeriod: 1, endPeriod: 2 }]
  }), cookie)).json();

  const { cookie: adminCookie } = await adminLogin();
  const before = (await (await fetch(`${base}/api/admin/info`, { headers: { Cookie: adminCookie } })).json()).memberCount;

  const remove = await fetch(`${base}/api/admin/reset-member`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
    body: JSON.stringify({ name: '小李' })
  });
  assert.equal(remove.status, 200);
  assert.equal((await remove.json()).memberCount, before - 1);

  const staleToken = await post('/api/members', JSON.stringify({
    name: '小李改名', dept: '智创组', token: created.memberToken,
    courses: [{ day: 4, weeks: [1], startPeriod: 3, endPeriod: 4 }]
  }), cookie);
  assert.equal(staleToken.status, 200, '姓名只取自教务系统，旧令牌不影响写入');
  assert.equal((await staleToken.json()).updated, false, '移除后重新提交按新增处理');

  const again = await post('/api/members', JSON.stringify({
    name: '小李', dept: '智创组',
    courses: [{ day: 4, weeks: [1], startPeriod: 3, endPeriod: 4 }]
  }), cookie);
  assert.equal(again.status, 200);

  const bad = await fetch(`${base}/api/admin/reset-member`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '小李' })
  });
  assert.equal(bad.status, 401, '没有后台会话时不能移除成员');
});

test('管理员可以手动调整某个时段的值班人员', async () => {
  const { cookie } = await withSession('张三');
  await post('/api/members', JSON.stringify({ dept: '网安组', courses: [] }), cookie);
  await post('/api/members', JSON.stringify({ name: '李四', dept: '智创组', courses: [] }), cookie);
  await post('/api/members', JSON.stringify({ name: '王五', dept: '媒体组', courses: [] }), cookie);
  const { cookie: adminCookie } = await adminLogin();
  const auth = { 'Content-Type': 'application/json', Cookie: adminCookie };

  const base0 = await (await fetch(`${base}/api/admin/roster?week=4`, { headers: { Cookie: adminCookie } })).json();
  const slot = base0.roster[0];
  const someone = '李四';

  const saved = await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ week: 4, day: slot.day, shift: slot.shift, names: [someone] })
  });
  assert.equal(saved.status, 200);
  const updated = await saved.json();
  const edited = updated.roster.find(s => s.day === slot.day && s.shift === slot.shift);
  assert.deepEqual(edited.assignees.map(a => a.name), [someone]);
  assert.ok(Object.values(updated.counts).every(count => count <= 2), '手动安排也必须满足每人每周上限');
  assert.equal(edited.manual, true);
  assert.ok(updated.summary.manualSlots >= 1);

  // 重新读取仍然保留
  const again = await (await fetch(`${base}/api/admin/roster?week=4`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(again.roster.find(s => s.day === slot.day && s.shift === slot.shift).manual, true);

  // 清除后恢复自动
  const cleared = await (await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ week: 4, day: slot.day, shift: slot.shift, names: [] })
  })).json();
  assert.equal(cleared.roster.find(s => s.day === slot.day && s.shift === slot.shift).manual, false);
});

test('手动调整会校验人数、成员与登录状态', async () => {
  const { cookie } = await withSession('限制同学');
  await post('/api/members', JSON.stringify({ dept: '智创组', courses: [] }), cookie);
  const { cookie: adminCookie } = await adminLogin();
  const auth = { 'Content-Type': 'application/json', Cookie: adminCookie };

  const tooMany = await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ week: 4, day: 1, shift: '第二大节', names: ['甲', '乙', '丙', '丁'] })
  });
  assert.equal(tooMany.status, 400);

  const unknown = await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ week: 4, day: 1, shift: '第二大节', names: ['查无此人'] })
  });
  assert.equal(unknown.status, 400);

  const badShift = await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ week: 4, day: 1, shift: '第一大节', names: ['甲'] })
  });
  assert.equal(badShift.status, 400);

  await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ week: 4, day: 1, shift: '第二大节', names: ['甲'] })
  });
  const tooFrequent = await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ week: 4, day: 2, shift: '第二大节', names: ['甲'] })
  });
  assert.equal(tooFrequent.status, 400, '每人每周超过两次必须拒绝保存');

  const anonymous = await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ week: 4, day: 1, shift: '第二大节', names: ['甲'] })
  });
  assert.equal(anonymous.status, 401);
});

test('清除整周手动调整', async () => {
  const { cookie: adminCookie } = await adminLogin();
  const auth = { 'Content-Type': 'application/json', Cookie: adminCookie };
  const before = await (await fetch(`${base}/api/admin/roster?week=5`, { headers: { Cookie: adminCookie } })).json();
  const slot = before.roster[1];
  await fetch(`${base}/api/admin/roster/override`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ week: 5, day: slot.day, shift: slot.shift, names: [before.members[0].name] })
  });
  const reset = await (await fetch(`${base}/api/admin/roster/reset`, {
    method: 'POST', headers: auth, body: JSON.stringify({ week: 5 })
  })).json();
  assert.equal(reset.summary.manualSlots, 0);
});

test('阻挡目录穿越读取源码', async () => {
  const res = await fetch(`${base}/..%2fserver.mjs`);
  assert.ok([404, 400].includes(res.status), `状态码 ${res.status}`);
  const text = await res.text();
  assert.doesNotMatch(text, /createApp|duty_sid/);
});

test('未知接口返回 JSON 404', async () => {
  const res = await fetch(`${base}/api/nope`);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, '页面不存在');
});

test('健康检查可用', async () => {
  const res = await fetch(`${base}/api/health`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(typeof body.groups, 'number');
});
