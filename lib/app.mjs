import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extractSchedule, generateRoster, DEPARTMENTS, DUTY_DAYS, DUTY_SHIFTS, MAX_PER_WEEK, isKnownShift } from './schedule.mjs';
import { buildDutyXlsx, dutyXlsxFilename } from './roster-xlsx.mjs';
import { extractStudentName, extractClassFromHtml, extractClassFromJson } from './profile.mjs';
import {
  SCHOOL_ORIGIN, IDP_ORIGIN, SCHOOL_PREFIX, IDP_PREFIX,
  isAllowedHost, decodeOrigin, prefixFor, proxyLocation, rewriteHtml,
  splitSetCookie, forwardSetCookie, isLoginResponse, DESKTOP_UA
} from './proxy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DEFAULT_DATA_FILE = path.join(__dirname, '..', 'data', 'groups.json');

const MAX_BODY = 2_000_000;
const UPSTREAM_TIMEOUT = 25_000;
const DAY_PROBE = ['星期一', '星期二', '星期三', '星期四', '星期五'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

export function createApp(options = {}) {
  const publicDir = options.publicDir || DEFAULT_PUBLIC_DIR;
  // 数据文件位置可通过 DATA_FILE 指定，方便部署时把数据放在 /var/lib 而不是程序目录。
  const dataFile = options.dataFile || process.env.DATA_FILE || DEFAULT_DATA_FILE;
  const sessionTtl = options.sessionTtl ?? Number(process.env.SESSION_TTL_MS || 2 * 60 * 60 * 1000);
  // 学校 *.neepu.edu.cn 证书在 2025-07-22 过期，严格校验会导致代理完全不可用。
  // 默认仅对校内域名放宽校验；学校续签后设置 SCHOOL_TLS_STRICT=1 即可恢复严格模式。
  const strictTls = options.strictTls
    ?? (process.env.SCHOOL_TLS_STRICT === '1'
      ? true
      : process.env.ALLOW_INSECURE_SCHOOL_TLS === '1' ? false : false);
  const cookieSecure = options.cookieSecure ?? process.env.COOKIE_SECURE === '1';
  const debug = options.debug ?? process.env.DEBUG_PROXY === '1';
  const logger = options.logger || console;

  const sessions = new Map();
  // 单一组织：不再区分小组码。内部仍保留一个默认分组对象，管理密钥用于区分后台。
  const DEFAULT_GROUP = 'org';
  const groups = new Map([[DEFAULT_GROUP, emptyGroup()]]);

  function emptyGroup() {
    // overrides: { [week]: { "1-第二大节": ["姓名", ...] } } —— 管理员手动调整
    return { createdAt: new Date().toISOString(), members: new Map(), overrides: {} };
  }

  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  try {
    const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    const merged = migrateToSingleGroup(saved);
    if (merged) groups.set(DEFAULT_GROUP, merged);
  } catch (error) {
    if (error.code !== 'ENOENT') logger.warn?.('无法读取已有数据:', error.message);
  }

  function normalizeGroup(value) {
    if (value && typeof value === 'object' && value.members && typeof value.members === 'object') {
      return {
        createdAt: value.createdAt || new Date().toISOString(),
        members: new Map(Object.entries(value.members)),
        overrides: normalizeOverrides(value.overrides)
      };
    }
    const members = new Map(Object.entries(value || {}));
    for (const member of members.values()) {
      // 旧数据没有令牌，留空让本人下次提交时自动获得。
      if (!member.token) delete member.token;
      delete member.owner;
    }
    return { createdAt: new Date().toISOString(), members, overrides: {} };
  }

  // overrides 结构校验：{ "9": { "1-第二大节": ["甲","乙"] } }
  function normalizeOverrides(value) {
    const out = {};
    if (!value || typeof value !== 'object') return out;
    for (const [week, slots] of Object.entries(value)) {
      if (!/^\d{1,2}$/.test(week) || !slots || typeof slots !== 'object') continue;
      const cleaned = {};
      for (const [key, names] of Object.entries(slots)) {
        if (!Array.isArray(names)) continue;
        const list = names.filter(n => typeof n === 'string').slice(0, 3);
        if (list.length) cleaned[key] = list;
      }
      if (Object.keys(cleaned).length) out[week] = cleaned;
    }
    return out;
  }

  // 兼容历史数据：多小组 / 无小组 的旧结构统一合并成一个组织，保留最早的管理密钥。
  function migrateToSingleGroup(saved) {
    const entries = Object.entries(saved || {});
    if (!entries.length) return null;
    const members = new Map();
    const overrides = {};
    let createdAt = '';
    for (const value of entries.map(([, v]) => normalizeGroup(v))) {
      if (!createdAt) createdAt = value.createdAt;
      for (const [name, member] of value.members) {
        if (!members.has(name)) members.set(name, member);
      }
      for (const [week, slots] of Object.entries(value.overrides || {})) {
        overrides[week] = { ...(overrides[week] || {}), ...slots };
      }
    }
    return { createdAt: createdAt || new Date().toISOString(), members, overrides };
  }

  function persistGroups() {
    const group = groups.get(DEFAULT_GROUP);
    const saved = {
      [DEFAULT_GROUP]: {
        createdAt: group.createdAt,
        members: Object.fromEntries(group.members),
        overrides: group.overrides || {}
      }
    };
    const temp = `${dataFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(saved, null, 2));
    fs.renameSync(temp, dataFile);
  }

  /* --------------------------- 管理端认证 --------------------------- */

  // 后台用密码保护：登录成功后发一个 HttpOnly 的管理会话 Cookie，不再依赖链接里的密钥。
  const adminPassword = options.adminPassword ?? process.env.ADMIN_PASSWORD ?? crypto.randomBytes(9).toString('base64url');
  const adminSessions = new Map(); // token -> expiresAt
  const ADMIN_TTL = Number(process.env.ADMIN_TTL_MS || 8 * 60 * 60 * 1000);
  const loginAttempts = new Map(); // ip -> { count, resetAt }
  const MAX_ATTEMPTS = 8;
  const ATTEMPT_WINDOW = 10 * 60 * 1000;

  function passwordMatches(input) {
    const a = Buffer.from(String(input || ''));
    const b = Buffer.from(adminPassword);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  function adminToken(req) {
    return parseCookies(req.headers.cookie).duty_admin || '';
  }

  function isAdmin(req) {
    const token = adminToken(req);
    if (!token) return false;
    const expires = adminSessions.get(token);
    if (!expires) return false;
    if (Date.now() > expires) { adminSessions.delete(token); return false; }
    return true;
  }

  function adminCookie(token, maxAgeSeconds) {
    return `duty_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${cookieSecure ? '; Secure' : ''}`;
  }

  function clientIp(req) {
    return (req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
  }

  function tooManyAttempts(ip) {
    const record = loginAttempts.get(ip);
    if (!record) return false;
    if (Date.now() > record.resetAt) { loginAttempts.delete(ip); return false; }
    return record.count >= MAX_ATTEMPTS;
  }

  function recordFailure(ip) {
    const record = loginAttempts.get(ip);
    if (!record || Date.now() > record.resetAt) {
      loginAttempts.set(ip, { count: 1, resetAt: Date.now() + ATTEMPT_WINDOW });
      return;
    }
    record.count += 1;
  }

  /* ----------------------------- 会话 ----------------------------- */

  function parseCookies(header = '') {
    const out = {};
    for (const part of String(header).split(';')) {
      const item = part.trim();
      if (!item) continue;
      const i = item.indexOf('=');
      if (i < 1) continue;
      const name = item.slice(0, i).trim();
      try { out[name] = decodeURIComponent(item.slice(i + 1)); }
      catch { out[name] = item.slice(i + 1); }
    }
    return out;
  }

  function sessionCookie(id) {
    return `duty_sid=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(sessionTtl / 1000)}${cookieSecure ? '; Secure' : ''}`;
  }

  function getSession(req, res) {
    const incoming = parseCookies(req.headers.cookie).duty_sid;
    let session = incoming ? sessions.get(incoming) : null;
    if (!session || Date.now() - session.touched > sessionTtl) {
      session = { id: crypto.randomBytes(24).toString('base64url'), touched: Date.now(), jars: new Map() };
      sessions.set(session.id, session);
      res.setHeader('Set-Cookie', [sessionCookie(session.id)]);
    }
    // 教务系统可能把会话绑定在 User-Agent 上，服务端请求必须沿用浏览器的 UA。
    if (req.headers['user-agent']) session.userAgent = req.headers['user-agent'];
    session.touched = Date.now();
    return session;
  }

  function jarFor(session, hostname) {
    if (!session.jars.has(hostname)) session.jars.set(hostname, new Map());
    return session.jars.get(hostname);
  }

  function storeUpstreamCookies(session, hostname, lines) {
    const jar = jarFor(session, hostname);
    for (const line of lines) {
      const first = line.split(';', 1)[0];
      const i = first.indexOf('=');
      if (i < 1) continue;
      const name = first.slice(0, i).trim();
      const value = first.slice(i + 1).trim();
      if (!value) jar.delete(name);
      else jar.set(name, value);
    }
  }

  function cookieHeader(session, hostname) {
    return [...jarFor(session, hostname)].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  // 服务重启或会话重建后，用浏览器本次请求携带的代理路径 Cookie 重新填充服务端会话，
  // 这样用户不需要为了重启而重新登录。
  function seedJarFromRequest(session, req, hostname) {
    const jar = jarFor(session, hostname);
    if (jar.size) return;
    for (const [name, value] of Object.entries(parseCookies(req.headers.cookie))) {
      if (name === 'duty_sid' || !value) continue;
      jar.set(name, value);
    }
  }

  // 代理转发时以浏览器实际持有的 Cookie 为准（浏览器发来的覆盖服务端副本），
  // 避免服务端副本过期后把用户的实时会话顶掉。
  function syncJarFromRequest(session, req, hostname) {
    const jar = jarFor(session, hostname);
    for (const [name, value] of Object.entries(parseCookies(req.headers.cookie))) {
      if (name === 'duty_sid') continue;
      if (value) jar.set(name, value);
    }
  }

  /* --------------------------- 上游请求 --------------------------- */

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error('请求体过大'), { status: 413 }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  function upstreamRequest(session, targetValue, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const target = new URL(targetValue, SCHOOL_ORIGIN);
      if (!isAllowedHost(target.hostname)) {
        reject(Object.assign(new Error('拒绝代理非东北电力大学域名'), { status: 400 }));
        return;
      }
      const request = https.request({
        protocol: 'https:',
        hostname: target.hostname,
        port: target.port || 443,
        path: target.pathname + target.search,
        method,
        rejectUnauthorized: strictTls,
        timeout: UPSTREAM_TIMEOUT,
        headers: {
          'User-Agent': process.env.SCHOOL_UA || DESKTOP_UA,
          Accept: headers.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': headers['accept-language'] || 'zh-CN,zh;q=0.9',
          'Accept-Encoding': 'identity',
          Referer: target.origin + '/',
          Origin: target.origin,
          Cookie: cookieHeader(session, target.hostname),
          ...(headers['content-type'] ? { 'Content-Type': headers['content-type'] } : {}),
          ...(body && body.length ? { 'Content-Length': body.length } : {})
        }
      }, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => {
          const setCookies = splitSetCookie(response.headers['set-cookie'] || '');
          storeUpstreamCookies(session, target.hostname, setCookies);
          resolve({
            status: response.statusCode || 502,
            headers: response.headers,
            body: Buffer.concat(chunks),
            setCookies,
            target
          });
        });
      });
      request.on('timeout', () => request.destroy(Object.assign(new Error('教务系统响应超时'), { status: 504 })));
      request.on('error', reject);
      if (body && body.length) request.write(body);
      request.end();
    });
  }

  /* ----------------------------- 响应 ----------------------------- */

  // 允许测试注入假上游，生产环境走真实网络。
  const requestUpstream = options.upstream || upstreamRequest;

  function sendJson(res, status, data) {
    const body = Buffer.from(JSON.stringify(data), 'utf8');
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(body);
  }

  const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger/i;

  // 成员档案（班级/职位/名单组别）来自名单 Excel，导入后与排班结果一起导出。
  // 文件不存在时导出仍可用，只是班级、职位两列留空。
  const profilesFile = path.join(path.dirname(dataFile), 'member-profiles.json');
  let profilesCache = { mtime: -1, data: {} };
  function getMemberProfiles() {
    try {
      const stat = fs.statSync(profilesFile);
      if (stat.mtimeMs !== profilesCache.mtime) {
        const parsed = JSON.parse(fs.readFileSync(profilesFile, 'utf8'));
        profilesCache = {
          mtime: stat.mtimeMs,
          data: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
        };
      }
    } catch (error) {
      if (error.code !== 'ENOENT') logger.warn?.('无法读取成员档案:', error.message);
      profilesCache = { mtime: -1, data: {} };
    }
    return profilesCache.data;
  }

  // 导出用的职位/班级：优先取成员记录里管理员填写的值，其次回落到名单档案文件。
  function mergedProfiles() {
    const fromFile = getMemberProfiles();
    const merged = { ...fromFile };
    for (const member of getGroup().members.values()) {
      const file = fromFile[member.name] || {};
      merged[member.name] = {
        group: member.dept || file.group || '',
        position: member.position || file.position || '',
        className: member.className || file.className || ''
      };
    }
    return merged;
  }

  function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
    const file = path.resolve(publicDir, rel);
    const root = path.resolve(publicDir);
    if (file !== path.join(root, 'index.html') && !file.startsWith(root + path.sep)) return false;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
    let body = fs.readFileSync(file);
    const isHtml = path.extname(file).toLowerCase() === '.html';
    // 由服务端判定是否手机访问，前端据此切换登录方式（不依赖浏览器里的 UA 猜测）。
    if (isHtml && MOBILE_UA_RE.test(req.headers['user-agent'] || '')) {
      const text = body.toString('utf8')
        .replace(/<body([^>]*)>/i, '<body$1 class="is-mobile client-mobile">')
        .replace(/<head([^>]*)>/i, '<head$1><script>window.__MOBILE_CLIENT__=true;</script>');
      body = Buffer.from(text, 'utf8');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin'
    });
    res.end(body);
    return true;
  }

  /* --------------------------- 业务逻辑 --------------------------- */

  function resolveProxyTarget(pathname, search) {
    if (pathname === SCHOOL_PREFIX) return new URL('/', SCHOOL_ORIGIN);
    if (pathname.startsWith(`${SCHOOL_PREFIX}/`)) {
      return new URL(pathname.slice(SCHOOL_PREFIX.length) + search, SCHOOL_ORIGIN);
    }
    if (pathname === IDP_PREFIX) return new URL('/', IDP_ORIGIN);
    if (pathname.startsWith(`${IDP_PREFIX}/`)) {
      return new URL(pathname.slice(IDP_PREFIX.length) + search, IDP_ORIGIN);
    }
    const match = pathname.match(/^\/gateway\/([^/]+)(\/.*)?$/);
    if (match) {
      const origin = decodeOrigin(match[1]);
      if (!origin) throw Object.assign(new Error('认证代理地址无效'), { status: 400 });
      return new URL((match[2] || '/') + search, origin);
    }
    return null;
  }

  async function proxyRequest(req, res, session, target) {
    syncJarFromRequest(session, req, target.hostname);
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
    const upstream = await requestUpstream(session, target, { method: req.method, headers: req.headers, body });
    storeUpstreamCookies(session, target.hostname, upstream.setCookies || []);

    const headers = { ...upstream.headers };
    for (const key of ['set-cookie', 'content-length', 'content-encoding', 'transfer-encoding',
      'content-security-policy', 'x-frame-options', 'content-security-policy-report-only']) {
      delete headers[key];
    }
    const prefix = prefixFor(target.origin);
    if (headers.location) headers.location = proxyLocation(headers.location, target.origin);

    let payload = upstream.body;
    const contentType = String(headers['content-type'] || '');
    if (contentType.includes('text/html')) {
      headers['content-type'] = 'text/html; charset=utf-8';
      // 学校登录页在窄视口下会判定为移动端、只给“企业微信绑定”引导页。
      // 统一把布局视口固定为桌面宽度（桌面浏览器忽略该 meta，手机按桌面排版再缩放）。
      payload = Buffer.from(rewriteHtml(payload.toString('utf8'), target.origin, {
        viewportWidth: 1280
      }), 'utf8');
    }
    // 注意：不要改写 JS / JSON 里的学校域名——二维码内容就是用它生成的，
    // 改掉会把扫码地址变成内网地址或相对路径，扫码直接失效。
    // 登录后如果页面跳出代理，由前端监视器把窗口拉回来。
    headers['content-length'] = payload.length;
    headers['cache-control'] = 'no-store';
    headers['x-content-type-options'] = 'nosniff';

    const existing = res.getHeader('Set-Cookie');
    const cookies = [
      ...(Array.isArray(existing) ? existing : existing ? [String(existing)] : []),
      ...forwardSetCookie(upstream.setCookies, prefix)
    ];
    if (cookies.length) headers['set-cookie'] = cookies;

    res.writeHead(upstream.status, headers);
    res.end(req.method === 'HEAD' ? undefined : payload);
  }

  async function readSchedule(session, semester, req) {
    const schoolHost = new URL(SCHOOL_ORIGIN).hostname;
    if (req) seedJarFromRequest(session, req, schoolHost);
    const query = semester ? `?xnxq01id=${encodeURIComponent(semester)}` : '';
    const response = await requestUpstream(session, `${SCHOOL_ORIGIN}/jsxsd/xskb/xskb_list.do${query}`);
    storeUpstreamCookies(session, new URL(SCHOOL_ORIGIN).hostname, response.setCookies || []);
    const bodyText = response.body.toString('utf8');
    const loggedOut = isLoginResponse({
      status: response.status,
      headers: response.headers,
      bodyText: bodyText.slice(0, 50000)
    });
    if (loggedOut) {
      throw Object.assign(new Error('尚未登录教务系统或登录已过期'), { status: 401, code: 'NOT_LOGGED_IN' });
    }
    const parsed = extractSchedule(bodyText);
    rememberClass(session, parsed.className);
    return parsed;
  }

  // 班级只在服务端存档，用于导出，成员页面上不展示。
  function rememberClass(session, className) {
    if (session && className) session.detectedClass = className;
  }

  // 融合门户（my.neepu.edu.cn）首页卡片上有学号/班级，数据来自 POST /api/user/info。
  // 只在同一登录会话里尝试，失败就静默跳过。
  async function rememberPortalClass(session) {
    try {
      const response = await requestUpstream(session, `${IDP_ORIGIN}/api/user/info`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: Buffer.from('{}')
      });
      if (response.status !== 200) return '';
      const payload = JSON.parse(response.body.toString('utf8'));
      const className = extractClassFromJson(payload);
      rememberClass(session, className);
      return className;
    } catch {
      return '';
    }
  }

  // 探测教务系统是否已登录（不产生副作用）。
  async function probeSchoolLogin(session) {
    const schoolHost = new URL(SCHOOL_ORIGIN).hostname;
    try {
      const check = await requestUpstream(session, `${SCHOOL_ORIGIN}/jsxsd/xskb/xskb_list.do`, { method: 'GET' });
      storeUpstreamCookies(session, schoolHost, check.setCookies || []);
      const bodyText = check.body.toString('utf8');
      return {
        loggedIn: !isLoginResponse({ status: check.status, headers: check.headers, bodyText: bodyText.slice(0, 50000) }),
        body: bodyText
      };
    } catch (error) {
      if (debug) logger.info?.('[login] probe failed', error.message);
      return { loggedIn: false, body: '', error };
    }
  }

  // 用户只负责在页面里完成统一认证；后续 OAuth 跳转由服务端用已捕获的 Cookie 走完，
  // 避免登录页用绝对地址跳转时逃出代理、丢失会话。
  async function completeLogin(session, maxHops = 12, req) {
    const schoolHost = new URL(SCHOOL_ORIGIN).hostname;
    if (req) seedJarFromRequest(session, req, schoolHost);
    const trail = [];

    // 先探测：已经登录就不要重复走 OAuth，否则会换掉浏览器刚建立的会话。
    const probe = await probeSchoolLogin(session);
    if (probe.loggedIn) {
      if (debug) logger.info?.('[login] already logged in');
      return { ok: true, alreadyLoggedIn: true, trail, schoolCookieCount: jarFor(session, schoolHost).size };
    }

    let current = new URL(`${SCHOOL_ORIGIN}/Logon.do?method=logonByDBDLOauth2`);

    for (let hop = 0; hop < maxHops; hop++) {
      const response = await requestUpstream(session, current, { method: 'GET' });
      storeUpstreamCookies(session, current.hostname, response.setCookies || []);
      trail.push({ host: current.hostname, path: current.pathname, status: response.status });

      const location = response.headers.location;
      if (response.status >= 300 && response.status < 400 && location) {
        const next = new URL(location, current);
        if (!isAllowedHost(next.hostname)) break;
        current = next;
        continue;
      }

      // 少数流程用自提交表单而不是 302，这里补一次 POST。
      const form = response.body.toString('utf8').match(/<form\b[^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i);
      if (form) {
        const action = new URL(form[1], current);
        const fields = new URLSearchParams();
        for (const input of form[2].matchAll(/<input\b[^>]*>/gi)) {
          const name = input[0].match(/name=["']([^"']+)["']/i)?.[1];
          const value = input[0].match(/value=["']([^"']*)["']/i)?.[1] ?? '';
          if (name) fields.append(name, value);
        }
        const posted = await requestUpstream(session, action, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: Buffer.from(fields.toString(), 'utf8')
        });
        storeUpstreamCookies(session, action.hostname, posted.setCookies || []);
        trail.push({ host: action.hostname, path: action.pathname, status: posted.status, form: true });
        const nextLocation = posted.headers.location;
        if (nextLocation) {
          const next = new URL(nextLocation, action);
          if (!isAllowedHost(next.hostname)) break;
          current = next;
          continue;
        }
      }
      break;
    }

    if (debug) logger.info?.('[login]', JSON.stringify(trail));
    // 以“课表页是否仍要求登录”判定成功，而不是比较 Cookie 数量。
    const after = await probeSchoolLogin(session);
    return {
      ok: after.loggedIn,
      trail,
      schoolCookieCount: jarFor(session, schoolHost).size
    };
  }

  // 读取课表：如果教务系统未登录，先尝试用已有统一认证 Cookie 自动完成 OAuth。
  async function readScheduleWithLogin(session, semester, req) {
    const probe = await probeSchoolLogin(session);
    if (probe.loggedIn) {
      const parsed = extractSchedule(probe.body);
      rememberClass(session, parsed.className);
      return parsed;
    }
    await completeLogin(session, 12, req);
    return await readSchedule(session, semester, req);
  }

  function getGroup() {
    return groups.get(DEFAULT_GROUP);
  }

  // 生成某一周的值班表（含手动调整），后台与导出共用。
  function buildRoster(week) {
    const group = getGroup();
    const members = [...group.members.values()];
    if (!members.length) {
      throw Object.assign(new Error('还没有成员提交课表'), { status: 404 });
    }
    const overrides = group.overrides?.[week] || {};
    return {
      ...generateRoster(members, week, { overrides }),
      members: members.map(m => ({ name: m.name, dept: m.dept || '未分组' }))
    };
  }

  function sanitizeUnavailable(raw) {
    if (raw === undefined) return { weekly: [], weeks: {} };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const validKeys = new Set(DUTY_DAYS.flatMap(day => DUTY_SHIFTS.map(shift => `${day}-${shift.start}`)));
    const cleanKeys = keys => {
      if (!Array.isArray(keys) || keys.length > 15 || keys.some(key => typeof key !== 'string' || !validKeys.has(key))) return null;
      return [...new Set(keys)];
    };
    const weekly = cleanKeys(raw.weekly);
    if (!weekly || !raw.weeks || typeof raw.weeks !== 'object' || Array.isArray(raw.weeks)) return null;
    const weeks = {};
    if (Object.keys(raw.weeks).length > 60) return null;
    for (const [week, keys] of Object.entries(raw.weeks)) {
      if (!/^(?:[1-9]|[1-5][0-9]|60)$/.test(week)) return null;
      const cleaned = cleanKeys(keys);
      if (!cleaned) return null;
      if (cleaned.length) weeks[week] = cleaned;
    }
    return { weekly, weeks };
  }

  function sanitizeCourses(courses) {
    if (!Array.isArray(courses) || courses.length > 200) return null;
    const cleaned = [];
    for (const course of courses) {
      if (!course || typeof course !== 'object') return null;
      const day = Number(course.day);
      if (!Number.isInteger(day) || day < 1 || day > 7) return null;
      const weeks = Array.isArray(course.weeks)
        ? course.weeks.map(Number).filter(w => Number.isInteger(w) && w >= 1 && w <= 60)
        : [];
      if (!weeks.length) return null;
      const startPeriod = Number(course.startPeriod);
      const endPeriod = Number(course.endPeriod);
      cleaned.push({
        name: String(course.name || '未命名课程').slice(0, 120),
        teacher: String(course.teacher || '').slice(0, 80),
        location: String(course.location || '').slice(0, 120),
        weeksText: String(course.weeksText || '').slice(0, 80),
        weeks,
        day,
        dayName: String(course.dayName || '').slice(0, 12),
        startPeriod: Number.isFinite(startPeriod) ? startPeriod : null,
        endPeriod: Number.isFinite(endPeriod) ? endPeriod : null
      });
    }
    return cleaned;
  }

  /* ----------------------------- 路由 ----------------------------- */

  const server = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch { return sendJson(res, 400, { error: '无效的请求地址' }); }

    const session = getSession(req, res);

    try {
      const target = resolveProxyTarget(url.pathname, url.search);
      if (target) return await proxyRequest(req, res, session, target);

      if (url.pathname === '/api/session' && req.method === 'GET') {
        const cookieCount = [...session.jars.values()].reduce((sum, jar) => sum + jar.size, 0);
        return sendJson(res, 200, {
          ok: true,
          schoolCookieCount: cookieCount,
          expiresInMinutes: Math.max(0, Math.ceil((sessionTtl - (Date.now() - session.touched)) / 60000))
        });
      }

      if (url.pathname === '/api/debug/jars' && debug && req.method === 'GET') {
        const jars = [...session.jars].map(([host, jar]) => ({
          host,
          cookieNames: [...jar.keys()]
        }));
        let probe = null;
        try {
          const check = await requestUpstream(session, `${SCHOOL_ORIGIN}/jsxsd/xskb/xskb_list.do`, { method: 'GET' });
          const text = check.body.toString('utf8');
          const tables = [...text.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)].map(m => m[0]);
          probe = {
            status: check.status,
            length: text.length,
            title: (text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '',
            isLogin: isLoginResponse({ status: check.status, headers: check.headers, bodyText: text.slice(0, 50000) }),
            tableCount: tables.length,
            tablesWithWeekdays: tables.filter(t => DAY_PROBE.every(d => t.includes(d))).length,
            hasMonday: text.includes('星期一'),
            contentLengthHeader: check.headers['content-length'] || '',
            encoding: check.headers['content-encoding'] || ''
          };
        } catch (error) {
          probe = { error: error.message };
        }
        return sendJson(res, 200, { ok: true, jars, probe });
      }

      if (url.pathname === '/api/login/status' && req.method === 'GET') {
        const probe = await probeSchoolLogin(session);
        return sendJson(res, 200, { ok: probe.loggedIn });
      }

      if (url.pathname === '/api/login/complete' && (req.method === 'POST' || req.method === 'GET')) {
        try {
          const result = await completeLogin(session, 12, req);
          return sendJson(res, 200, { ok: true, ...result });
        } catch (error) {
          return sendJson(res, error.status || 502, { ok: false, error: error.message });
        }
      }

      if (url.pathname === '/api/profile' && req.method === 'GET') {
        seedJarFromRequest(session, req, new URL(SCHOOL_ORIGIN).hostname);
        const probe = await probeSchoolLogin(session);
        if (!probe.loggedIn) return sendJson(res, 401, { ok: false, error: '尚未登录教务系统' });
        try {
          const home = await requestUpstream(session, `${SCHOOL_ORIGIN}/jsxsd/framework/xsMainV.htmlx`, { method: 'GET' });
          storeUpstreamCookies(session, new URL(SCHOOL_ORIGIN).hostname, home.setCookies || []);
          const name = extractStudentName(home.body.toString('utf8'));
          return sendJson(res, 200, { ok: Boolean(name), name });
        } catch (error) {
          return sendJson(res, 200, { ok: false, name: '', error: error.message });
        }
      }

      if (url.pathname === '/api/profile/parse' && req.method === 'POST') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        let data;
        try { data = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }
        const name = extractStudentName(String(data.html || ''));
        return sendJson(res, 200, { ok: Boolean(name), name });
      }

      if (url.pathname === '/api/schedule/parse' && req.method === 'POST') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        let payload;
        try { payload = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }
        const html = typeof payload.html === 'string' ? payload.html : '';
        if (!html) return sendJson(res, 400, { error: '课表 HTML 为空' });
        if (isLoginResponse({ status: 200, headers: {}, bodyText: html.slice(0, 50000) })) {
          return sendJson(res, 401, { ok: false, error: '尚未登录教务系统或登录已过期' });
        }
        if (html.length < 200) return sendJson(res, 400, { error: '课表 HTML 过短，可能不是课表页面' });
        try {
          const parsed = extractSchedule(html);
          rememberClass(session, parsed.className);
          // 班级只在服务端留存，不回传给成员页面。
          return sendJson(res, 200, { ok: true, semester: parsed.semester, courses: parsed.courses });
        } catch (error) {
          return sendJson(res, 422, { ok: false, error: error.message });
        }
      }

      if (url.pathname === '/api/schedule' && req.method === 'GET') {
        try {
          const result = await readScheduleWithLogin(session, url.searchParams.get('semester') || '', req);
          return sendJson(res, 200, { ok: true, semester: result.semester, courses: result.courses });
        } catch (error) {
          return sendJson(res, error.status || 422, { ok: false, error: error.message });
        }
      }

      if (url.pathname === '/api/members' && req.method === 'POST') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        let data;
        try { data = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }
        // 成员姓名由当前教务会话提供，不接受客户端填写或篡改的姓名。
        seedJarFromRequest(session, req, new URL(SCHOOL_ORIGIN).hostname);
        const probe = await probeSchoolLogin(session);
        if (!probe.loggedIn) return sendJson(res, 401, { error: '请先登录教务系统' });
        let name = '';
        let homeHtml = '';
        try {
          const home = await requestUpstream(session, `${SCHOOL_ORIGIN}/jsxsd/framework/xsMainV.htmlx`, { method: 'GET' });
          storeUpstreamCookies(session, new URL(SCHOOL_ORIGIN).hostname, home.setCookies || []);
          homeHtml = home.body.toString('utf8');
          name = extractStudentName(homeHtml);
        } catch { /* 未取得首页姓名时拒绝提交 */ }
        if (!name) return sendJson(res, 422, { error: '未读取到教务系统姓名，请重新登录后再试' });
        // 班级依次尝试：课表页 → 教务首页 → 融合门户，都取不到就留空由管理员填。
        rememberClass(session, extractClassFromHtml(homeHtml));
        if (!session.detectedClass) await rememberPortalClass(session);
        const dept = String(data.dept || '').trim();
        const courses = sanitizeCourses(data.courses);
        const unavailable = sanitizeUnavailable(data.unavailable);
        if (!unavailable) return sendJson(res, 400, { error: '有事时段数据无效' });
        if (!DEPARTMENTS.includes(dept)) {
          return sendJson(res, 400, { error: `请选择所属部门：${DEPARTMENTS.join(' / ')}` });
        }
        if (!courses) return sendJson(res, 400, { error: '课表数据无效' });

        const group = getGroup();
        // 姓名已由当前教务会话核验，同名记录直接覆盖：换设备、换浏览器都能重新提交，
        // 不再要求原浏览器的成员令牌，也不再因“姓名已被占用”拒绝写入。
        const existing = group.members.get(name);
        const token = existing?.token || crypto.randomBytes(18).toString('base64url');

        // 职位由管理员维护；班级优先取服务端从课表页读到的值，管理员手动改过则以管理员为准。
        const adminClass = existing?.classNameSource === 'admin' ? (existing.className || '') : '';
        const detectedClass = String(session.detectedClass || '');
        const className = adminClass || detectedClass || existing?.className || '';
        const classNameSource = adminClass ? 'admin' : (className ? 'school' : '');
        group.members.set(name, {
          ...existing,
          name,
          dept,
          semester: String(data.semester || '').slice(0, 20),
          courses,
          unavailable,
          position: existing?.position || '',
          className,
          classNameSource,
          updatedAt: new Date().toISOString(),
          token
        });
        persistGroups();
        return sendJson(res, 200, {
          ok: true,
          updated: Boolean(existing),
          memberCount: group.members.size,
          memberToken: token
        });
      }

      if (url.pathname === '/api/members/mine' && req.method === 'GET') {
        // 身份同样只认当前教务会话读到的姓名，不再依赖浏览器里的成员令牌。
        seedJarFromRequest(session, req, new URL(SCHOOL_ORIGIN).hostname);
        const probe = await probeSchoolLogin(session);
        if (!probe.loggedIn) return sendJson(res, 401, { error: '请先登录教务系统' });
        let name = '';
        try {
          const home = await requestUpstream(session, `${SCHOOL_ORIGIN}/jsxsd/framework/xsMainV.htmlx`, { method: 'GET' });
          name = extractStudentName(home.body.toString('utf8'));
        } catch { /* 学校姓名无法核验时不返回成员资料 */ }
        const member = name ? getGroup().members.get(name) : null;
        if (!member) return sendJson(res, 404, { error: '还没有提交过课表' });
        return sendJson(res, 200, { ok: true, name: member.name, semester: member.semester, unavailable: member.unavailable || { weekly: [], weeks: {} } });
      }

      if (url.pathname === '/api/members' && req.method === 'GET') {
        return sendJson(res, 403, { error: '成员名单仅管理员可查看' });
      }

      if (url.pathname === '/api/admin/login' && req.method === 'POST') {
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        const ip = clientIp(req);
        if (tooManyAttempts(ip)) {
          return sendJson(res, 429, { error: '尝试次数过多，请 10 分钟后再试' });
        }
        let data;
        try { data = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }
        if (!passwordMatches(data.password)) {
          recordFailure(ip);
          return sendJson(res, 401, { error: '密码不正确' });
        }
        loginAttempts.delete(ip);
        const token = crypto.randomBytes(24).toString('base64url');
        adminSessions.set(token, Date.now() + ADMIN_TTL);
        res.setHeader('Set-Cookie', [adminCookie(token, Math.floor(ADMIN_TTL / 1000))]);
        return sendJson(res, 200, { ok: true, expiresInMinutes: Math.floor(ADMIN_TTL / 60000) });
      }

      if (url.pathname === '/api/admin/logout' && req.method === 'POST') {
        const token = adminToken(req);
        if (token) adminSessions.delete(token);
        res.setHeader('Set-Cookie', [adminCookie('', 0)]);
        return sendJson(res, 200, { ok: true });
      }

      if (url.pathname === '/api/admin/session' && req.method === 'GET') {
        return sendJson(res, 200, { ok: isAdmin(req) });
      }

      if (url.pathname === '/api/admin/reset-member' && req.method === 'POST') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: '请先登录后台' });
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        let data;
        try { data = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }
        const group = getGroup();
        const name = String(data.name || '').trim();
        if (!group.members.has(name)) return sendJson(res, 404, { error: '该成员不存在' });
        group.members.delete(name);
        persistGroups();
        return sendJson(res, 200, { ok: true, memberCount: group.members.size });
      }

      if (url.pathname === '/api/admin/member' && (req.method === 'GET' || req.method === 'PUT')) {
        if (!isAdmin(req)) return sendJson(res, 401, { error: '请先登录后台' });
        const group = getGroup();
        if (req.method === 'GET') {
          const name = url.searchParams.get('name') || '';
          const member = group.members.get(name);
          if (!member) return sendJson(res, 404, { error: '该成员不存在' });
          return sendJson(res, 200, {
            ok: true, member: {
              name: member.name, dept: member.dept || '', semester: member.semester || '',
              position: member.position || '', className: member.className || '',
              courses: member.courses || [], unavailable: member.unavailable || { weekly: [], weeks: {} },
              updatedAt: member.updatedAt || ''
            }
          });
        }
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        let data;
        try { data = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }
        const name = String(data.name || '').trim();
        const member = group.members.get(name);
        if (!member) return sendJson(res, 404, { error: '该成员不存在' });
        if (String(data.updatedAt || '') !== String(member.updatedAt || '')) {
          return sendJson(res, 409, { error: '该成员数据已更新，请重新打开后再修改' });
        }
        const courses = sanitizeCourses(data.courses);
        const unavailable = sanitizeUnavailable(data.unavailable);
        if (!courses || !unavailable) return sendJson(res, 400, { error: '课表或有事时段数据无效' });
        if (courses.some(course => !Number.isInteger(course.startPeriod) || !Number.isInteger(course.endPeriod)
          || course.startPeriod < 1 || course.endPeriod > 20 || course.startPeriod > course.endPeriod)) {
          return sendJson(res, 400, { error: '课程节次无效' });
        }
        const nextClassName = String(data.className ?? member.className ?? '').trim().slice(0, 40);
        group.members.set(name, {
          ...member,
          courses,
          unavailable,
          position: String(data.position ?? member.position ?? '').trim().slice(0, 20),
          className: nextClassName,
          classNameSource: nextClassName ? 'admin' : '',
          updatedAt: new Date().toISOString()
        });
        persistGroups();
        return sendJson(res, 200, { ok: true, updatedAt: group.members.get(name).updatedAt });
      }

      if (url.pathname === '/api/admin/info' && req.method === 'GET') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: '请先登录后台' });
        const group = getGroup();
        return sendJson(res, 200, {
          ok: true,
          memberCount: group.members.size,
          members: [...group.members.values()].map(m => ({
            name: m.name, dept: m.dept || '', semester: m.semester, courseCount: m.courses.length,
            position: m.position || '', className: m.className || '', updatedAt: m.updatedAt
          }))
        });
      }

      if (url.pathname === '/api/admin/roster' && req.method === 'GET') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: '请先登录后台' });
        const week = Math.max(1, Math.min(60, Number(url.searchParams.get('week') || 1) || 1));
        return sendJson(res, 200, { ok: true, ...buildRoster(week) });
      }

      // 导出与原表版式一致的 .xlsx（楷体、合并单元格、底部说明）。
      if (url.pathname === '/api/admin/roster.xlsx' && req.method === 'GET') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: '请先登录后台' });
        const week = Math.max(1, Math.min(60, Number(url.searchParams.get('week') || 1) || 1));
        let roster;
        try {
          ({ roster } = buildRoster(week));
        } catch (error) {
          return sendJson(res, error.status || 500, { error: error.message });
        }
        const body = buildDutyXlsx(roster, mergedProfiles(), {
          includeEmptySlots: url.searchParams.get('empty') !== '0',
          layout: url.searchParams.get('layout') === 'comfortable' ? 'comfortable' : 'compact'
        });
        const filename = dutyXlsxFilename(week);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Length': body.length,
          'Content-Disposition': `attachment; filename="duty-week-${week}.xlsx"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(body);
      }

      // 管理员手动指定某个时段的值班人员；names 为空表示恢复自动排班。
      if (url.pathname === '/api/admin/roster/override' && req.method === 'POST') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: '请先登录后台' });
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        let data;
        try { data = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }

        const week = Math.max(1, Math.min(60, Number(data.week || 0) || 0));
        const day = Number(data.day || 0);
        const shift = String(data.shift || '');
        const names = Array.isArray(data.names) ? [...new Set(data.names.map(n => String(n)))] : [];
        if (!week) return sendJson(res, 400, { error: '教学周无效' });
        if (!(day >= 1 && day <= 5) || !isKnownShift(shift)) {
          return sendJson(res, 400, { error: '时段无效' });
        }
        if (names.length > 3) return sendJson(res, 400, { error: '一个时段最多 3 人' });

        const group = getGroup();
        const groupMembers = [...group.members.values()];
        const known = new Set(groupMembers.map(m => m.name));
        const unknown = names.filter(n => !known.has(n));
        if (unknown.length) return sendJson(res, 400, { error: `成员不存在：${unknown.join('、')}` });
        const deptByName = new Map(groupMembers.map(m => [m.name, m.dept]));
        if (names.some(name => !DEPARTMENTS.includes(deptByName.get(name)))) {
          return sendJson(res, 400, { error: '未选择部门的成员不能排班' });
        }
        const proposedOverrides = {
          ...(group.overrides?.[week] || {}),
          [`${day}-${shift}`]: names
        };
        const proposedRoster = generateRoster(groupMembers, week, { overrides: proposedOverrides });
        const proposedSlot = proposedRoster.roster.find(slot => slot.day === day && slot.shift === shift);
        const requestedCounts = new Map();
        let exceedsWeeklyLimit = false;
        for (const [slotKey, slotNames] of Object.entries(proposedOverrides)) {
          const [slotDay, slotShift] = slotKey.split('-');
          const slot = proposedRoster.roster.find(item => item.day === Number(slotDay) && item.shift === slotShift);
          for (const name of slotNames) {
            requestedCounts.set(name, (requestedCounts.get(name) || 0) + 1);
            if (!slot?.assignees.some(person => person.name === name) || requestedCounts.get(name) > MAX_PER_WEEK) {
              exceedsWeeklyLimit = true;
            }
          }
        }
        if (names.some(name => !proposedSlot?.assignees.some(person => person.name === name))) exceedsWeeklyLimit = true;
        if (exceedsWeeklyLimit) {
          return sendJson(res, 400, { error: `每人每周最多值班两次：${names.join('、')}` });
        }

        group.overrides = group.overrides || {};
        const key = `${day}-${shift}`;
        if (names.length) {
          group.overrides[week] = { ...(group.overrides[week] || {}), [key]: names };
        } else if (group.overrides[week]) {
          delete group.overrides[week][key];
          if (!Object.keys(group.overrides[week]).length) delete group.overrides[week];
        }
        persistGroups();
        return sendJson(res, 200, { ok: true, ...buildRoster(week) });
      }

      // 清除某一周的全部手动调整
      if (url.pathname === '/api/admin/roster/reset' && req.method === 'POST') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: '请先登录后台' });
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
          return sendJson(res, 415, { error: '请求必须使用 application/json' });
        }
        let data;
        try { data = JSON.parse((await readBody(req)).toString('utf8')); }
        catch { return sendJson(res, 400, { error: '请求体不是有效 JSON' }); }
        const week = Math.max(1, Math.min(60, Number(data.week || 0) || 0));
        if (!week) return sendJson(res, 400, { error: '教学周无效' });
        const group = getGroup();
        if (group.overrides) delete group.overrides[week];
        persistGroups();
        return sendJson(res, 200, { ok: true, ...buildRoster(week) });
      }

      // 公开接口不再提供值班表，避免任何成员都能生成。
      if (url.pathname === '/api/roster') {
        return sendJson(res, 403, { error: '值班表只能由管理员在后台生成' });
      }

      if (url.pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          groups: groups.size,
          sessions: sessions.size,
          uptimeSeconds: Math.round(process.uptime())
        });
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        // 管理端页面：/admin 或 /admin/<密钥>，密钥由前端从路径读取。
        if (url.pathname === '/admin' || /^\/admin\/[A-Za-z0-9_-]{8,64}$/.test(url.pathname)) {
          if (serveStatic(req, res, '/admin.html')) return;
        }
        if (serveStatic(req, res, url.pathname)) return;
        // 单页应用回退：仅对非接口、无扩展名的前端路由返回首页。
        const isApi = url.pathname.startsWith('/api/');
        if (!isApi && !url.pathname.includes('.') && serveStatic(req, res, '/')) return;
      }

      sendJson(res, 404, { error: '页面不存在' });
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      const status = error.status || 500;
      if (status >= 500) logger.error?.('[error]', req.method, url.pathname, error.message);
      sendJson(res, status, {
        error: status >= 500 ? '服务器处理失败' : error.message,
        ...(process.env.NODE_ENV === 'development' && status >= 500 ? { detail: error.message } : {})
      });
    }
  });

  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) if (now - session.touched > sessionTtl) sessions.delete(id);
  }, 10 * 60 * 1000);
  sweeper.unref();
  server.on('close', () => clearInterval(sweeper));

  return {
    server, sessions, groups, persistGroups,
    adminPassword,
    adminPasswordGenerated: !options.adminPassword && !process.env.ADMIN_PASSWORD
  };
}

export default createApp;
