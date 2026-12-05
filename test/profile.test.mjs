import test from 'node:test';
import assert from 'node:assert/strict';
import { extractStudentName } from '../lib/profile.mjs';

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
