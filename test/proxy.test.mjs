import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isAllowedHost, prefixFor, proxyUrl, proxyLocation, rewriteHtml,
  splitSetCookie, forwardSetCookie, isLoginResponse, encodeOrigin, decodeOrigin
} from '../lib/proxy.mjs';

test('白名单只允许东北电力大学域名', () => {
  assert.equal(isAllowedHost('jwxt.neepu.edu.cn'), true);
  assert.equal(isAllowedHost('neepu.edu.cn'), true);
  assert.equal(isAllowedHost('my.neepu.edu.cn'), true);
  assert.equal(isAllowedHost('neepu.edu.cn.evil.com'), false);
  assert.equal(isAllowedHost('evilneepu.edu.cn'), false);
  assert.equal(isAllowedHost('example.com'), false);
  assert.equal(isAllowedHost(''), false);
});

test('校区内站点映射到固定前缀', () => {
  assert.equal(prefixFor('https://jwxt.neepu.edu.cn'), '/school');
  assert.equal(prefixFor('https://my.neepu.edu.cn'), '/idp');
  assert.match(prefixFor('https://cas.neepu.edu.cn'), /^\/gateway\/[A-Za-z0-9_-]+$/);
  assert.throws(() => prefixFor('https://example.com'), /拒绝代理/);
});

test('proxyUrl 保留路径、查询与锚点', () => {
  assert.equal(
    proxyUrl('https://jwxt.neepu.edu.cn/jsxsd/xskb/xskb_list.do?xnxq01id=2026-2027-1#top'),
    '/school/jsxsd/xskb/xskb_list.do?xnxq01id=2026-2027-1#top'
  );
  assert.equal(proxyUrl('/Logon.do?method=logout'), '/school/Logon.do?method=logout');
});

test('proxyLocation 只重写校内跳转', () => {
  assert.equal(
    proxyLocation('/Logon.do?method=logonByDBDLOauth2'),
    '/school/Logon.do?method=logonByDBDLOauth2'
  );
  assert.match(proxyLocation('https://my.neepu.edu.cn/sso/oauth2/authorize?x=1'), /^\/idp\/sso\/oauth2\/authorize\?x=1$/);
  assert.equal(proxyLocation('https://www.example.com/x'), 'https://www.example.com/x');
});

test('gateway token 可往返且拒绝校外域名', () => {
  const token = encodeOrigin('https://cas.neepu.edu.cn');
  assert.equal(decodeOrigin(token), 'https://cas.neepu.edu.cn');
  assert.equal(decodeOrigin(encodeOrigin('https://evil.com')), null);
  assert.equal(decodeOrigin('%%%'), null);
});

test('HTML 重写：属性、绝对地址、base target', () => {
  const html = `<html><head><title>t</title></head><body>
    <a href="/jsxsd/main.jsp">主页</a>
    <img src="/framework/images/a.gif">
    <form action="/Logon.do" method="post"></form>
    <a href="https://jwxt.neepu.edu.cn/jsxsd/xkgl/xx.do">选课</a>
    <a href="https://www.baidu.com/">外链</a>
    <script>window.location.href="/Logon.do?method=logout";</script>
  </body></html>`;
  const out = rewriteHtml(html, 'https://jwxt.neepu.edu.cn');
  assert.match(out, /href="\/school\/jsxsd\/main\.jsp"/);
  assert.match(out, /src="\/school\/framework\/images\/a\.gif"/);
  assert.match(out, /action="\/school\/Logon\.do"/);
  assert.match(out, /href="\/school\/jsxsd\/xkgl\/xx\.do"/);
  assert.match(out, /href="https:\/\/www\.baidu\.com\/"/, '校外链接不应被改写');
  assert.match(out, /window\.location\.href="\/school\/Logon\.do\?method=logout"/);
  assert.match(out, /<base target="_self">/);
  assert.match(out, /__DUTY_PROXY__="\/school"/);
});

test('HTML 重写不会重复加前缀', () => {
  const out = rewriteHtml('<a href="/school/jsxsd/a.do">a</a>', 'https://jwxt.neepu.edu.cn');
  assert.match(out, /href="\/school\/jsxsd\/a\.do"/);
  assert.doesNotMatch(out, /\/school\/school\//);
});

test('HTML 重写支持统一认证域名', () => {
  const out = rewriteHtml(
    '<link href="/sso/resources/a.css"><img src="/sso/img/logo.png"><a href="/oauth2/authorize">x</a>',
    'https://my.neepu.edu.cn'
  );
  // 统一认证站自身路径以 /sso 开头，不能当成代理前缀剥掉，必须加上 /idp。
  assert.match(out, /href="\/idp\/sso\/resources\/a\.css"/);
  assert.match(out, /src="\/idp\/sso\/img\/logo\.png"/);
  assert.match(out, /href="\/idp\/oauth2\/authorize"/);
  assert.doesNotMatch(out, /\/idp\/idp\//);
});

test('跨子域名绝对地址指向各自前缀', () => {
  const out = rewriteHtml('<a href="https://my.neepu.edu.cn/sso/x">sso</a>', 'https://jwxt.neepu.edu.cn');
  assert.match(out, /href="\/idp\/sso\/x"/);
});

test('注入 UA 覆写脚本，让手机也看到桌面登录表单', () => {
  const out = rewriteHtml('<html><head><title>t</title></head><body>x</body></html>', 'https://my.neepu.edu.cn');
  assert.match(out, /defineProperty\(Navigator\.prototype/);
  assert.match(out, /'userAgent'/);
  assert.match(out, /Windows NT 10\.0/);
  // 必须出现在 </head> 之前、页面脚本之前
  const shimAt = out.indexOf('defineProperty');
  const headEnd = out.indexOf('</head>');
  assert.ok(shimAt > 0 && shimAt < headEnd, 'UA 脚本应位于 head 内靠前位置');
});

test('splitSetCookie 拆分多条 Cookie', () => {
  assert.deepEqual(
    splitSetCookie('a=1; Path=/, b=2; Path=/; HttpOnly'),
    ['a=1; Path=/', 'b=2; Path=/; HttpOnly']
  );
  assert.deepEqual(splitSetCookie(''), []);
});

test('forwardSetCookie 限定路径并移除 Domain/HttpOnly', () => {
  const out = forwardSetCookie([
    'JSESSIONID=abc; Path=/; Domain=.neepu.edu.cn; HttpOnly; Secure',
    'token=xyz; Path=/; Max-Age=3600'
  ], '/school');
  assert.equal(out.length, 2);
  assert.match(out[0], /^JSESSIONID=abc; Path=\/school;/);
  assert.doesNotMatch(out[0], /Domain=/i);
  assert.doesNotMatch(out[0], /HttpOnly/i);
  assert.match(out[0], /Secure/);
  assert.match(out[1], /Max-Age=3600/);
});

test('登录状态识别', () => {
  assert.equal(isLoginResponse({ status: 302, headers: { location: '/Logon.do?method=logonByDBDLOauth2' } }), true);
  assert.equal(isLoginResponse({ status: 200, bodyText: '<title>登录</title>' }), true);
  assert.equal(isLoginResponse({ status: 200, bodyText: '<title>学期理论课表</title><table></table>' }), false);
});
