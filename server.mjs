import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localSimulationData = path.join(__dirname, 'data', 'simulation-groups.json');
const dataFile = process.env.DATA_FILE || (process.env.NODE_ENV === 'production' || !fs.existsSync(localSimulationData) ? undefined : localSimulationData);

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

const { server, adminPassword, adminPasswordGenerated } = createApp({ ...(dataFile ? { dataFile } : {}) });

function localAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) out.push(info.address);
    }
  }
  return out;
}

server.listen(PORT, HOST, () => {
  console.log(`NEEPU duty scheduler listening on ${HOST}:${PORT}`);
  if (HOST === '0.0.0.0' || HOST === '::') {
    for (const address of localAddresses()) console.log(`  成员入口: http://${address}:${PORT}/`);
    for (const address of localAddresses()) console.log(`  管理后台: http://${address}:${PORT}/admin`);
  } else {
    console.log(`  成员入口: http://127.0.0.1:${PORT}/`);
    console.log(`  管理后台: http://127.0.0.1:${PORT}/admin`);
    console.log('  提示：手机或局域网访问需设置 HOST=0.0.0.0 后重启。');
  }
  if (adminPasswordGenerated) {
    console.warn(`  本次随机生成的管理密码: ${adminPassword}`);
    console.warn('  建议设置环境变量 ADMIN_PASSWORD 固定密码，否则每次重启都会变。');
  } else {
    console.log('  管理密码: 已通过 ADMIN_PASSWORD 配置');
  }
  if (process.env.ALLOW_INSECURE_SCHOOL_TLS === '1') {
    console.warn('警告：已关闭教务系统 TLS 证书校验（ALLOW_INSECURE_SCHOOL_TLS=1），仅建议在本地调试使用。');
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
