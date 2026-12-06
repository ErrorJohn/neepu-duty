// 用 Chrome DevTools Protocol 在手机视口下渲染成员页第 2 步，输出截图用于核对引导效果。
// 用法：node tools/mobile-preview.mjs <url> <输出.png> [宽] [高]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:8787/';
const out = process.argv[3] || 'data/.mobile-preview.png';
const width = Number(process.argv[4] || 390);
const height = Number(process.argv[5] || 844);
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'neepu-cdp-'));
const port = 9533 + Math.floor(Math.random() * 200);

const child = spawn(chrome, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, url
], { stdio: 'ignore' });

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getTarget() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find(item => item.type === 'page');
      if (page) return page;
    } catch { /* 尚未启动 */ }
    await sleep(250);
  }
  throw new Error('没有拿到调试目标');
}

function send(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e6);
    const onMessage = event => {
      const data = JSON.parse(event.data);
      if (data.id !== id) return;
      ws.removeEventListener('message', onMessage);
      if (data.error) return reject(new Error(`${method}: ${data.error.message}`));
      resolve(data.result);
    };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

const fakeSchedule = {
  semester: '2026-2027-1',
  courses: [
    { name: '高等数学A', teacher: '张伟', location: '教一101', weeksText: '1-16周', weeks: Array.from({ length: 16 }, (_, i) => i + 1), day: 1, dayName: '星期一', startPeriod: 3, endPeriod: 4 },
    { name: '线性代数', teacher: '陈明', location: '教一202', weeksText: '1-16周', weeks: Array.from({ length: 16 }, (_, i) => i + 1), day: 2, dayName: '星期二', startPeriod: 5, endPeriod: 6 },
    { name: '大学物理', teacher: '李强', location: '教二305', weeksText: '3-14周', weeks: Array.from({ length: 12 }, (_, i) => i + 3), day: 4, dayName: '星期四', startPeriod: 7, endPeriod: 8 }
  ]
};

try {
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  await send(ws, 'Page.enable');
  await send(ws, 'Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
  await send(ws, 'Page.navigate', { url });
  await sleep(1800);
  await send(ws, 'Runtime.evaluate', {
    expression: `(() => {
      const fake = ${JSON.stringify(fakeSchedule)};
      showStep(2);
      applySchedule(fake);
      showStep(3);
      return true;
    })()`,
    returnByValue: true
  });
  await sleep(1400);
  const metrics = await send(ws, 'Runtime.evaluate', {
    expression: `JSON.stringify({
      innerWidth: window.innerWidth,
      scrollY: Math.round(window.scrollY),
      scrollWidth: document.documentElement.scrollWidth,
      guideVisible: !document.getElementById('scheduleGuide').hidden,
      gridTop: Math.round(document.querySelector('.availability-wrap').getBoundingClientRect().top),
      quickMarkOpen: document.getElementById('quickMarkPanel').open,
      quickMarkHeight: Math.round(document.getElementById('quickMarkPanel').getBoundingClientRect().height)
    })`,
    returnByValue: true
  });
  console.log(metrics.result.value);
  const shot = await send(ws, 'Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log(`saved ${out} (${fs.statSync(out).size} bytes)`);

  // 再滚回顶部，确认「返回课表核对」悬浮按钮会出现。
  await send(ws, 'Runtime.evaluate', { expression: 'window.scrollTo({ top: 0, behavior: "instant" })' });
  await sleep(400);
  const topState = await send(ws, 'Runtime.evaluate', {
    expression: `JSON.stringify({
      scrollY: Math.round(window.scrollY),
      scrollHeight: document.documentElement.scrollHeight,
      footerJumpVisible: Boolean(document.getElementById('jumpToGridFooter')),
      blocks: ['.quick-mark-panel', '.week-tools', '.availability-wrap', '.footer-actions'].map(sel => {
        const el = document.querySelector('.panel[data-panel="2"] ' + sel);
        if (!el) return [sel, 'missing'];
        const rect = el.getBoundingClientRect();
        return [sel, Math.round(rect.top), Math.round(rect.height)];
      })
    })`,
    returnByValue: true
  });
  console.log(topState.result.value);
  const topShot = await send(ws, 'Page.captureScreenshot', { format: 'png' });
  const topPath = out.replace(/\.png$/i, '-top.png');
  fs.writeFileSync(topPath, Buffer.from(topShot.data, 'base64'));
  console.log(`saved ${topPath} (${fs.statSync(topPath).size} bytes)`);
  ws.close();
} finally {
  child.kill();
  await sleep(300);
  fs.rmSync(profile, { recursive: true, force: true });
}
