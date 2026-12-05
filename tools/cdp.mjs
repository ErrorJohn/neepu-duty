// 开发调试用：通过 Chrome DevTools Protocol 在本机页面上下文执行表达式。
// 用法: node tools/cdp.mjs <urlContains> "<js expression>"
import http from 'node:http';

const PORT = process.env.CDP_PORT || 9333;

function httpJson(pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: pathname, timeout: 8000 }, res => {
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('CDP 超时')));
  });
}

async function evaluate(urlContains, expression, screenshotPath, mobile) {
  const targets = await httpJson('/json/list');
  const pages = targets.filter(t => t.type === 'page' && String(t.url).includes(urlContains));
  if (!pages.length) throw new Error(`找不到匹配 ${urlContains} 的标签页`);
  const ws = new WebSocket(pages[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')), { once: true });
  });

  let nextId = 1;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => reject(new Error(`${method} 超时`)), 60000);
    const onMessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      resolve(msg);
    };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });

  if (mobile) {
    await call('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 3, mobile: true
    });
    await call('Emulation.setUserAgentOverride', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      platform: 'iPhone'
    });
  }

  if (screenshotPath) {
    const clip = process.env.CDP_CLIP;
    const params = { format: 'png', captureBeyondViewport: true };
    if (clip) {
      const [x, y, width, height] = clip.split(',').map(Number);
      params.clip = { x, y, width, height, scale: 1 };
    }
    const shot = await call('Page.captureScreenshot', params);
    ws.close();
    if (!shot.result?.data) throw new Error('截图失败');
    const fs = await import('node:fs');
    fs.writeFileSync(screenshotPath, Buffer.from(shot.result.data, 'base64'));
    return `screenshot saved: ${screenshotPath}`;
  }

  const result = await call('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, userGesture: true
  });
  ws.close();
  if (result.result?.exceptionDetails) {
    throw new Error(result.result.exceptionDetails.exception?.description || '页面执行出错');
  }
  return result.result?.result?.value;
}

const args = process.argv.slice(2);
const shotIndex = args.indexOf('--screenshot');
const screenshotPath = shotIndex >= 0 ? args.splice(shotIndex, 2)[1] : '';
const exprFileIndex = args.indexOf('--expr-file');
const exprFile = exprFileIndex >= 0 ? args.splice(exprFileIndex, 2)[1] : '';
const mobileIndex = args.indexOf('--mobile');
const mobile = mobileIndex >= 0 ? (args.splice(mobileIndex, 1), true) : false;
const [urlContains, inlineExpression] = args;
let expression = inlineExpression;
if (exprFile) {
  const fs = await import('node:fs');
  expression = fs.readFileSync(exprFile, 'utf8');
}
if (!urlContains) {
  console.error('用法: node tools/cdp.mjs <urlContains> "<expression>" [--expr-file f.js] [--screenshot out.png] [--mobile]');
  process.exit(2);
}
try {
  const value = await evaluate(urlContains, expression || '1', screenshotPath, mobile);
  if (value !== undefined) console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
} catch (error) {
  console.error('ERR:', error.message);
  process.exit(1);
}
