import test from 'node:test';
import assert from 'node:assert/strict';
import { extractStudentName, extractClassFromHtml, extractClassFromJson, isClassLike } from '../lib/profile.mjs';

// 模拟页面片段：用户菜单里 <li class="user"></li><li><span>张三</span></li>
const REAL_SNIPPET = `
  <ul class="user-menu">
    <li class="over" title="修改密码"><span class="over-span">修改密码</span></li>
    <li class="exit over" title="注销" onclick="tcdl()"><span class="over-span" style="left:-40%">注销</span></li>
    <li class="user"></li>
    <li><span>张三</span></li>
  </ul>
  <div class="welcome"><span class="zk">强智科技教务系统欢迎<br>您！</span></div>`;

test('从模拟首页结构提取姓名', () => {
  assert.equal(extractStudentName(REAL_SNIPPET), '张三');
});

test('支持 name 属性顺序不同与额外 class', () => {
  const html = '<li class="nav user over"></li><li class="x"><span class="n">张三</span></li>';
  assert.equal(extractStudentName(html), '张三');
});

test('找不到姓名时返回空字符串', () => {
  assert.equal(extractStudentName('<html><body>登录</body></html>'), '');
  assert.equal(extractStudentName(''), '');
});

test('不会把菜单项当成姓名', () => {
  const html = '<li class="user"></li><li><span>修改密码</span></li>';
  assert.equal(extractStudentName(html), '');
});

test('多个候选时取第一个合理的姓名', () => {
  const html = '<li class="user"></li><li><span>李四</span></li><li><span>王五</span></li>';
  assert.equal(extractStudentName(html), '李四');
});

test('包含少数民族姓名的间隔号', () => {
  const html = '<li class="user"></li><li><span>阿依古丽·买买提</span></li>';
  assert.equal(extractStudentName(html), '阿依古丽·买买提');
});

test('班级：字面量识别', () => {
  assert.equal(isClassLike('热动2512'), true);
  assert.equal(isClassLike('信安261'), true);
  assert.equal(isClassLike('电自2614班'), true);
  assert.equal(isClassLike('计算机'), false);
  assert.equal(isClassLike('1-16'), false);
});

test('从教务系统首页按“班级：”取班级', () => {
  const html = '<div>学号：2025302011226</div><div>班级：热动2512班</div>';
  assert.equal(extractClassFromHtml(html), '热动2512');
  assert.equal(extractClassFromHtml('<div>没有这个字段</div>'), '');
});

test('从融合门户 /api/user/info 的 JSON 里取班级', () => {
  const payload = { code: 0, data: { user: { xm: '任麒嘉', xh: '2025302011226', bjmc: '热动2512' } } };
  assert.equal(extractClassFromJson(payload), '热动2512');
  const graphql = { data: { v_xsbjxx: { edges: [{ node: { bjm: '2512', bjmc: '热动2512', xh: '2025302011226', xm: '任麒嘉' } }] } } };
  assert.equal(extractClassFromJson(graphql), '热动2512');
  assert.equal(extractClassFromJson({ data: { xm: '任麒嘉' } }), '');
});
