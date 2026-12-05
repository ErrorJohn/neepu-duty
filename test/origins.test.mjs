import test from 'node:test';
import assert from 'node:assert/strict';
import { rewriteOriginsInText, navigationGuard } from '../lib/proxy.mjs';

test('重写 JSON 里的学校绝对地址', () => {
  const input = JSON.stringify({ redirect: 'https://my.neepu.edu.cn/sso/oauth2/authorize?client_id=x', back: 'https://jwxt.neepu.edu.cn/Logon.do?code=1' });
  const out = rewriteOriginsInText(input);
  assert.match(out, /"\/idp\/sso\/oauth2\/authorize\?client_id=x"/);
  assert.match(out, /"\/school\/Logon\.do\?code=1"/);
  assert.doesNotMatch(out, /https:\/\/my\.neepu\.edu\.cn/);
});

test('重写 JSON 里转义斜杠形式', () => {
  const input = '{"url":"https:\\/\\/my.neepu.edu.cn\\/sso\\/login"}';
  const out = rewriteOriginsInText(input);
  assert.match(out, /"\/idp\\?\/?sso\\?\/?login"/);
  assert.doesNotMatch(out, /my\.neepu\.edu\.cn/);
});

test('不改写外部地址', () => {
  const input = '{"url":"https://www.baidu.com/x"}';
  assert.equal(rewriteOriginsInText(input), input);
});

test('跳转拦截脚本存在且只处理校内域名', () => {
  const guard = navigationGuard();
  assert.match(guard, /neepu\\\.edu\\\.cn/);
  assert.match(guard, /location/);
  assert.match(guard, /\/school/);
});
