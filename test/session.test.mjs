import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../lib/app.mjs';

// 验证：服务重启后，用浏览器仍持有的代理路径 Cookie 重新填充服务端会话。

const TIMETABLE = `<!DOCTYPE html><html><head><title>学期理论课表</title></head><body>
<select name="xnxq01id"><option value="2026-2027-2">x</option><option value="2026-2027-1" selected>2026-2027-1</option></select>
<table><tr><th>节次</th><th>星期一</th><th>星期二</th><th>星期三</th><th>星期四</th><th>星期五</th></tr>
<tr><td>第一大节</td><td><div>电路原理</div><div>王老师</div><div>1-16(周)[01-02节]</div><div>教三101</div></td>
<td></td><td></td><td></td><td></td></tr></table></body></html>`;

const LOGIN_PAGE = '<html><head><title>登录</title></head><body>用户没有登录，请重新登录！</body></html>';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neepu-duty-session-'));

const { server } = createApp({
  dataFile: path.join(tmpDir, 'groups.json'),
  logger: { warn() {}, error() {} },
  upstream: async (session, targetValue) => {
    const target = new URL(targetValue);
    // 只有服务端会话里存在 JSESSIONID 才认为已登录。
    const jar = session.jars.get(target.hostname);
    const loggedIn = Boolean(jar && jar.get('JSESSIONID'));
    const body = target.pathname.endsWith('xskb_list.do')
      ? (loggedIn ? TIMETABLE : LOGIN_PAGE)
      : LOGIN_PAGE;
    return {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: Buffer.from(body),
      setCookies: [],
      target
    };
  }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('没有 Cookie 时未登录', async () => {
  const res = await fetch(`${base}/api/schedule`);
  assert.equal(res.status, 401);
});

test('浏览器残留的代理 Cookie 可以恢复服务端会话', async () => {
  const res = await fetch(`${base}/api/schedule`, {
    headers: { Cookie: 'JSESSIONID=restored-session; other=1' }
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.semester, '2026-2027-1');
  assert.equal(data.courses.length, 1);
  assert.equal(data.courses[0].name, '电路原理');
});

test('恢复后同一会话继续可用', async () => {
  const first = await fetch(`${base}/api/schedule`, {
    headers: { Cookie: 'JSESSIONID=another-session' }
  });
  const cookie = first.headers.get('set-cookie')?.split(';')[0] || '';
  assert.match(cookie, /^duty_sid=/);
  const second = await fetch(`${base}/api/schedule`, { headers: { Cookie: cookie } });
  assert.equal(second.status, 200);
});
