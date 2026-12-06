import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../lib/app.mjs';

// 用假上游模拟学校统一认证与课表页面，验证完整链路：
// 内嵌登录 -> 会话 Cookie -> 自动读取课表 -> 保存成员 -> 生成值班表。

const TIMETABLE_HTML = `<!DOCTYPE html>
<html><head><title>学期理论课表</title></head><body>
<select name="xnxq01id"><option value="2026-2027-1" selected>2026-2027-1</option></select>
<table id="kbtable">
  <tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th><th>星期六</th><th>星期日</th></tr>
  <tr>
    <td rowspan="2">第一大节<br>01-02节</td>
    <td><div>高等数学A</div><div>张伟</div><div>1-16(周)[01-02节]</div><div>教一101</div></td>
    <td></td><td></td><td></td><td></td><td></td><td></td>
  </tr>
  <tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
  <tr>
    <td rowspan="2">第二大节<br>03-04节</td>
    <td></td>
    <td><div>线性代数</div><div>陈明</div><div>1-16(周)[03-04节]</div><div>教一202</div></td>
    <td></td><td></td><td></td><td></td><td></td>
  </tr>
  <tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
</table></body></html>`;

const LOGIN_HTML = `<!DOCTYPE html><html><head><title>统一身份认证</title>
<link href="/sso/resources/login.css" rel="stylesheet"></head>
<body><form action="/sso/apis/v1/login" method="post">
<input name="username"><input name="password" type="password"><button>登录</button>
</form><a href="/sso/findpwd">找回密码</a></body></html>`;

const LOGGED_OUT_HTML = `<!DOCTYPE html><html><head><title>登录</title></head><body>
<div>用户没有登录，请重新登录！</div><a href="/Logon.do?method=logout">重新登录</a></body></html>`;

function response(target, overrides = {}) {
  return {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: Buffer.from(''),
    setCookies: [],
    target,
    ...overrides
  };
}

function fakeUpstream() {
  // session -> 是否已登录
  function loginState(session) {
    if (!session.fake) session.fake = { loggedIn: false, credentials: null };
    return session.fake;
  }
  return async (session, targetValue, { method = 'GET', body } = {}) => {
    const target = new URL(targetValue);
    const state = loginState(session);
    const pathname = target.pathname;
    const isSchool = target.hostname === 'jwxt.neepu.edu.cn';

    if (isSchool && pathname === '/Logon.do' && target.searchParams.get('method') === 'logonByDBDLOauth2') {
      return response(target, {
        status: 302,
        headers: { location: 'https://my.neepu.edu.cn/sso/oauth2/authorize?client_id=test&response_type=code' }
      });
    }
    if (!isSchool && pathname === '/sso/oauth2/authorize') {
      // 已建立统一认证会话时直接下发授权码，否则显示登录页（与真实 SSO 一致）。
      if (state.ssoAuthed) {
        return response(target, {
          status: 302,
          headers: { location: 'https://jwxt.neepu.edu.cn/Logon.do?code=ticket-123', 'content-type': 'text/plain' }
        });
      }
      return response(target, { body: Buffer.from(LOGIN_HTML) });
    }
    if (!isSchool && pathname === '/sso/apis/v1/login' && method === 'POST') {
      const form = new URLSearchParams((body || Buffer.alloc(0)).toString('utf8'));
      // 没有账号密码时视为登录失败，仍返回登录页（与真实统一认证一致）。
      if (!form.get('username') || !form.get('password')) {
        return response(target, { body: Buffer.from(LOGIN_HTML) });
      }
      state.credentials = { username: form.get('username'), filled: Boolean(form.get('password')) };
      state.ssoAuthed = true;
      return response(target, {
        status: 302,
        headers: {
          location: 'https://jwxt.neepu.edu.cn/Logon.do?code=ticket-123',
          'content-type': 'text/plain'
        },
        setCookies: ['SSO_TOKEN=abc123; Path=/; Domain=.neepu.edu.cn; HttpOnly; Secure']
      });
    }
    if (isSchool && pathname === '/Logon.do' && target.searchParams.get('code')) {
      state.loggedIn = target.searchParams.get('code') === 'ticket-123';
      return response(target, {
        status: 302,
        headers: { location: '/jsxsd/framework/xsMain.jsp', 'content-type': 'text/plain' },
        setCookies: ['JSESSIONID=school-session-1; Path=/; Domain=.neepu.edu.cn; HttpOnly']
      });
    }
    if (isSchool && pathname === '/jsxsd/xskb/xskb_list.do') {
      return response(target, { body: Buffer.from(state.loggedIn ? TIMETABLE_HTML : LOGGED_OUT_HTML) });
    }
    if (isSchool && pathname === '/jsxsd/framework/xsMainV.htmlx') {
      return response(target, { body: Buffer.from(state.loggedIn
        ? '<html><body><li class="user"></li><li><span>张三</span></li></body></html>'
        : LOGGED_OUT_HTML) });
    }
    if (isSchool && pathname === '/jsxsd/framework/xsMain.jsp') {
      return response(target, { body: Buffer.from('<html><body><a href="/jsxsd/xskb/xskb_list.do">我的课表</a></body></html>') });
    }
    return response(target, { status: 404, body: Buffer.from('not found'), headers: { 'content-type': 'text/plain' } });
  };
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neepu-duty-e2e-'));
const { server } = createApp({
  adminPassword: 'e2e-pass-123',
  dataFile: path.join(tmpDir, 'groups.json'),
  logger: { warn() {}, error() {} },
  upstream: fakeUpstream()
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

let cookie = '';

test('第一步：登录入口重定向到本站内的统一认证地址', async () => {
  const res = await fetch(`${base}/school/Logon.do?method=logonByDBDLOauth2`, { redirect: 'manual' });
  assert.equal(res.status, 302);
  cookie = res.headers.get('set-cookie').split(';')[0];
  const location = res.headers.get('location');
  assert.match(location, /^\/idp\//, `应重写为本站路径，实际: ${location}`);
  assert.doesNotMatch(location, /^https:\/\/my\.neepu\.edu\.cn/);
});

test('第二步：内嵌统一认证页面加载并重写资源与表单', async () => {
  const res = await fetch(`${base}/idp/sso/oauth2/authorize?client_id=test`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /统一身份认证/);
  assert.match(html, /action="\/idp\/sso\/apis\/v1\/login"/, '表单 action 应被重写到代理路径');
  assert.match(html, /href="\/idp\/sso\/resources\/login\.css"/);
  assert.match(html, /__DUTY_PROXY__/);
});

test('第三步：登录前读取课表被识别为未登录', async () => {
  const res = await fetch(`${base}/api/schedule`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.ok, false);
});

test('第四步：提交登录后学校会话只保存在服务端 Cookie Jar', async () => {
  const res = await fetch(`${base}/idp/sso/apis/v1/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'username=2025001&password=demo-pass'
  });
  assert.equal(res.status, 302);
  const location = res.headers.get('location');
  assert.match(location, /^\/school\/Logon\.do\?code=ticket-123/, `登录回调应回到本站代理，实际: ${location}`);

  const forwarded = res.headers.getSetCookie?.() || [];
  assert.ok(forwarded.length >= 1, '应把上游 Cookie 限定路径后转发给浏览器');
  assert.ok(forwarded.every(line => /Path=\/idp/i.test(line) || /Path=\/school/i.test(line)));

  const session = await (await fetch(`${base}/api/session`, { headers: { Cookie: cookie } })).json();
  assert.ok(session.schoolCookieCount >= 1, '服务端应已记录学校 Cookie');
});

test('第五步：完成 OAuth 回调后自动解析真实结构课表', async () => {
  const callback = await fetch(`${base}/school/Logon.do?code=ticket-123`, {
    headers: { Cookie: cookie }, redirect: 'manual'
  });
  assert.equal(callback.status, 302);
  assert.match(callback.headers.get('location'), /^\/school\/jsxsd\/framework\/xsMain\.jsp/);

  // 关键点：这里不再携带任何学校 Cookie，只带本站 duty_sid。
  const res = await fetch(`${base}/api/schedule`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.semester, '2026-2027-1');
  assert.equal(data.courses.length, 2);

  const math = data.courses.find(c => c.name === '高等数学A');
  assert.equal(math.day, 1);
  assert.equal(math.startPeriod, 1);
  assert.equal(math.endPeriod, 2);
  assert.equal(math.teacher, '张伟');
  assert.equal(math.location, '教一101');

  const algebra = data.courses.find(c => c.name === '线性代数');
  assert.equal(algebra.day, 2);
  assert.equal(algebra.startPeriod, 3);
});

test('第六步：成员提交课表，管理员链接生成值班表', async () => {
  const schedule = await (await fetch(`${base}/api/schedule`, { headers: { Cookie: cookie } })).json();

  const profile = await (await fetch(`${base}/api/profile`, { headers: { Cookie: cookie } })).json();
  assert.equal(profile.name, '张三');
  const save = await fetch(`${base}/api/members`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '伪造姓名', dept: '网安组', semester: schedule.semester, courses: schedule.courses
    })
  });
  assert.equal(save.status, 200);
  const saved = await save.json();
  assert.equal(saved.memberCount, 1);
  assert.equal(saved.adminKey, undefined);
  const unauthenticatedList = await fetch(`${base}/api/members`);
  assert.equal(unauthenticatedList.status, 403);
  // 公开接口不可用
  const publicRoster = await fetch(`${base}/api/roster?week=1`);
  assert.equal(publicRoster.status, 403);

  // 后台需要密码
  const denied = await fetch(`${base}/api/admin/roster?week=1`);
  assert.equal(denied.status, 401);
  const login = await fetch(`${base}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'e2e-pass-123' })
  });
  assert.equal(login.status, 200);
  const adminCookie = login.headers.get('set-cookie').split(';')[0];
  const info = await (await fetch(`${base}/api/admin/info`, { headers: { Cookie: adminCookie } })).json();
  assert.ok(info.members.some(member => member.name === '张三'));
  assert.ok(info.members.every(member => member.name !== '伪造姓名'));

  const roster = await (await fetch(`${base}/api/admin/roster?week=1`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(roster.roster.length, 15);
  assert.deepEqual([...new Set(roster.roster.map(s => s.shift))], ['第二大节', '第三大节', '第四大节']);

  // 该成员周一第一大节、周二第二大节有课
  const mondaySecond = roster.roster.find(r => r.day === 1 && r.shift === '第二大节');
  assert.equal(mondaySecond.assignees.length, 1, '周一第二大节没课，应排上他');
  assert.equal(mondaySecond.assignees[0].name, '张三');
  assert.equal(mondaySecond.assignees[0].dept, '网安组');
  assert.equal(mondaySecond.status, 'partial', '只排到 1 人时先保证有人，标为 partial');

  const tuesdaySecond = roster.roster.find(r => r.day === 2 && r.shift === '第二大节');
  assert.equal(tuesdaySecond.assignees.length, 0, '周二第二大节有课，不能排');

  const laterWeek = await (await fetch(`${base}/api/admin/roster?week=17`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(laterWeek.roster.length, 15);
});

test('第八步：用户只在页面登录后，服务端自动补完 OAuth 跳转', async () => {
  // 新会话：模拟用户只在内嵌页面完成统一认证，浏览器没有跳到教务系统。
  const entry = await fetch(`${base}/school/Logon.do?method=logonByDBDLOauth2`, { redirect: 'manual' });
  const freshCookie = entry.headers.get('set-cookie').split(';')[0];
  assert.equal(entry.status, 302);

  const login = await fetch(`${base}/idp/sso/apis/v1/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: freshCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'username=2025002&password=demo-pass'
  });
  assert.equal(login.status, 302);

  // 不访问回调地址，直接读取课表：服务端应自行完成 authorize -> code -> 教务会话。
  const schedule = await fetch(`${base}/api/schedule`, { headers: { Cookie: freshCookie } });
  assert.equal(schedule.status, 200, '服务端应自动补完 OAuth 跳转');
  const data = await schedule.json();
  assert.equal(data.courses.length, 2);
  assert.equal(data.courses[0].name, '高等数学A');
});

test('第九步：已经登录时「继续」不应误报未登录', async () => {
  const res = await fetch(`${base}/api/login/complete`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true, '已登录状态下必须返回 ok:true');
  assert.ok(Array.isArray(body.trail));
});

test('第十步：没有任何登录凭据时不会误判为已登录', async () => {
  const entry = await fetch(`${base}/school/Logon.do?method=logonByDBDLOauth2`, { redirect: 'manual' });
  const anonymousCookie = entry.headers.get('set-cookie').split(';')[0];
  const res = await fetch(`${base}/api/schedule`, { headers: { Cookie: anonymousCookie } });
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.ok, false);
});

test('第七步：整个过程没有出现课表导出参数或文件上传', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.doesNotMatch(html, /kbjcmsid/);
  assert.doesNotMatch(html, /xskb_print/);
  assert.doesNotMatch(html, /type="file"/);
});
