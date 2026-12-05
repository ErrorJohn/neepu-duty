// 学校反向代理的纯逻辑：白名单校验、URL/HTML/Cookie 重写。
// 不依赖网络，便于单元测试。

export const SCHOOL_ORIGIN = 'https://jwxt.neepu.edu.cn';
export const IDP_ORIGIN = 'https://my.neepu.edu.cn';
export const SCHOOL_PREFIX = '/school';
export const IDP_PREFIX = '/idp';

// 只允许东北电力大学域名，避免变成开放代理。
export function isAllowedHost(hostname = '') {
  const host = String(hostname).toLowerCase();
  return host === 'neepu.edu.cn' || host.endsWith('.neepu.edu.cn');
}

export function isAllowedOrigin(origin) {
  try { return isAllowedHost(new URL(origin).hostname); } catch { return false; }
}

export function encodeOrigin(origin) { return Buffer.from(origin, 'utf8').toString('base64url'); }
export function decodeOrigin(token = '') {
  try {
    const origin = Buffer.from(token, 'base64url').toString('utf8');
    return isAllowedOrigin(origin) ? origin : null;
  } catch { return null; }
}

// 每个上游站点在本地的前缀：教务系统用 /school，其它校内站点用 /gateway/<origin>。
export function prefixFor(origin) {
  const target = new URL(origin);
  if (!isAllowedHost(target.hostname)) throw new Error('拒绝代理非东北电力大学域名');
  if (target.hostname === new URL(SCHOOL_ORIGIN).hostname) return SCHOOL_PREFIX;
  if (target.hostname === new URL(IDP_ORIGIN).hostname) return IDP_PREFIX;
  return `/gateway/${encodeOrigin(target.origin)}`;
}

export function proxyUrl(target, base = SCHOOL_ORIGIN) {
  const url = target instanceof URL ? target : new URL(String(target), base);
  const prefix = prefixFor(url.origin);
  return `${prefix}${url.pathname}${url.search}${url.hash}`;
}

export function proxyLocation(location, base = SCHOOL_ORIGIN) {
  const value = String(location || '').trim();
  if (!value) return '';
  // 只重写指向校内的跳转；外链保持原样。
  try { return proxyUrl(new URL(value, base), base); } catch { return value; }
}

const PREFIX_RE = /^\/(?:school|gateway|idp|api)(?:\/|$)/;

// 学校统一认证会用 navigator.userAgent 判断“移动端”，在手机上把登录表单换成
// “请通过企业微信绑定”的引导页。这里在页面最前面把 UA 覆写成桌面值，
// 让手机也能直接看到扫码 / 密码登录。
export const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export function userAgentShim(ua = DESKTOP_UA, options = {}) {
  const value = JSON.stringify(ua);
  // 学校用 window.innerWidth <= 768 判断移动端。这里让脚本读到桌面宽度，
  // 实际布局宽度可以设得更小，从而在手机上把表单放大。
  const widthOverride = options.fakeInnerWidth
    ? `try{Object.defineProperty(window,'innerWidth',{configurable:true,get:function(){return 1280;}});` +
      `Object.defineProperty(window,'innerHeight',{configurable:true,get:function(){return 900;}});}catch(e){}`
    : '';
  return `<script>(function(){try{var UA=${value};` +
    `var d=function(k,v){Object.defineProperty(Navigator.prototype,k,{configurable:true,get:function(){return v;}})};` +
    `d('userAgent',UA);d('appVersion',UA.replace('Mozilla/',''));d('platform','Win32');` +
    `d('vendor','Google Inc.');` +
    // 学校统一认证用 window.screen.width <= 768 判断移动端，这里伪装成桌面分辨率，
    // 否则手机上只会看到“请通过企业微信绑定”的引导页，拿不到登录表单。
    `var s=function(k,v){try{Object.defineProperty(Screen.prototype,k,{configurable:true,get:function(){return v;}})}catch(e){}};` +
    `s('width',1920);s('height',1080);s('availWidth',1920);s('availHeight',1040);` +
    `s('colorDepth',24);s('pixelDepth',24);` +
    widthOverride +
    `}catch(e){}})();</script>`;
}

// 放开页面的缩放限制，并把布局视口撑成桌面宽度。
// 学校登录页用 window.screen.width / window.innerWidth 判断移动端，
// 手机 iframe 只有 ~390px，会被判成移动端而只给“企业微信绑定”引导页。
// 这里让内嵌页按桌面宽度排版（整体等比缩小显示），手机上就能看到正常登录表单。
function relaxViewport(html, viewportWidth = 0) {
  return html.replace(/<meta[^>]+name=["']viewport["'][^>]*>/gi, match => {
    let out = match.replace(/maximum-scale\s*=\s*([^,"'\s]+)/gi, 'maximum-scale=5');
    // 注意：只替换值本身，不能把属性值结尾的引号一起吃掉，否则 meta 会被截断。
    out = out.replace(/user-scalable\s*=\s*(["']?)no\1/gi, 'user-scalable=yes');
    if (viewportWidth) {
      out = out.replace(/(["'\s])width\s*=\s*([^,"'\s]+)/i, `$1width=${viewportWidth}`);
      // 删掉 initial-scale，浏览器才会把 1280 宽的布局自动缩放到屏幕内，
      // 同时把 window.innerWidth 变成 1280（学校的桌面端判断依赖它）。
      out = out.replace(/,?\s*initial-scale\s*=\s*([^,"'\s]+)/i, '');
      out = out.replace(/,\s*,/g, ',');
    }
    return out;
  });
}

// 手机端把登录表单和二维码放大：iframe 会整体等比缩小，靠加大元素来抵消。
function loginReadabilityCss(hostname) {
  if (!/^my\.neepu\.edu\.cn$/i.test(hostname)) return '';
  return `<style>
    /* 只放大二维码 + 输入文字，不动表单自身布局（它们用绝对定位，改高度会重叠） */
    .wechat-wrap,.wechat-scan,.wechat-scan-wrap{min-width:0 !important}
    canvas{width:150px !important;height:150px !important;max-width:none !important;display:block !important;margin:0 auto !important;image-rendering:pixelated}
    #login-form input:not([type=hidden]){font-size:17px !important}
  </style>`;
}

// 拦截指向学校真实域名的跳转，改走代理，避免登录成功后跳出代理丢会话。
export function navigationGuard() {
  return `<script>(function(){try{
    var fix=function(u){
      if(!u) return u;
      try{
        var url=new URL(u, location.href);
        if(/(^|\\.)neepu\\.edu\\.cn$/i.test(url.hostname)){
          var p = url.hostname==='jwxt.neepu.edu.cn' ? '/school' : (url.hostname==='my.neepu.edu.cn' ? '/idp' : null);
          if(p) return p + url.pathname + url.search + url.hash;
        }
      }catch(e){}
      return u;
    };
    var loc=window.location;
    var assign=loc.assign.bind(loc), replace=loc.replace.bind(loc);
    try{ loc.assign=function(u){ return assign(fix(u)); }; }catch(e){}
    try{ loc.replace=function(u){ return replace(fix(u)); }; }catch(e){}
    var open=window.open;
    window.open=function(u){ return open.call(window, u?fix(u):u); };
  }catch(e){}})();</script>`;
}

// 备用工具：把文本里的学校绝对地址改写成代理前缀。
// 目前**未启用**：二维码内容就是用这些地址生成的，改写后扫码会指向内网地址而失效。
export function rewriteOriginsInText(text, baseOrigin = SCHOOL_ORIGIN) {
  let out = String(text);
  const hosts = ['my.neepu.edu.cn', 'jwxt.neepu.edu.cn', 'neepu.edu.cn'];
  for (const host of hosts) {
    const origin = `https://${host}`;
    const prefix = safePrefix(origin);
    if (!prefix) continue;
    // 普通形式
    out = out.replace(new RegExp(`https?://${host.replace(/\./g, '\\.')}(?::\\d+)?`, 'gi'), prefix);
    // JSON 里转义过的 https:\/\/host
    out = out.replace(new RegExp(`https?:\\\\/\\\\/${host.replace(/\./g, '\\.')}`, 'gi'), prefix);
  }
  return out;
}

function safePrefix(origin) {
  try { return prefixFor(origin); } catch { return ''; }
}

export function rewriteHtml(html, origin = SCHOOL_ORIGIN, options = {}) {
  const prefix = prefixFor(origin);
  let out = relaxViewport(String(html), options.viewportWidth || 0);

  // 1. 校内绝对 URL（任何子域名）
  out = out.replace(/https?:\/\/([a-z0-9.-]+\.neepu\.edu\.cn)(?::\d+)?/gi, (match, host) => {
    return isAllowedHost(host) ? prefixFor(`https://${host}`) : match;
  });

  // 2. 属性里的根相对路径
  out = out.replace(/\b(href|src|action|formaction|poster)\s*=\s*(["'])\/(?!\/)([^"']*)\2/gi,
    (match, attr, quote, rest) => {
      const path = `/${rest}`;
      const rewritten = PREFIX_RE.test(path) ? path : `${prefix}${path}`;
      return `${attr}=${quote}${rewritten}${quote}`;
    });

  // 3. 内联脚本里的根相对字符串（跳转、接口地址）
  out = out.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (match, open, body, close) => {
    const rewritten = body.replace(/(["'])\/(?!\/)((?!(?:school|gateway|idp|api)(?:\/|$))[^"'\n\\]{0,300})\1/g,
      (m, quote, rest) => `${quote}${prefix}/${rest}${quote}`);
    return `${open}${rewritten}${close}`;
  });

  // 4. 注入 UA 覆写、标记与 base target，避免链接跳出内嵌窗口
  let hostname = '';
  try { hostname = new URL(origin).hostname; } catch { /* ignore */ }
  const isIdp = /^my\.neepu\.edu\.cn$/i.test(hostname);
  // 所有校内页面都伪装成宽视口：教务系统在窄视口下可能给移动版页面（没有表格），
  // 导致解析不到课表。伪装后仍走桌面版 DOM。
  const bridge = `${userAgentShim(DESKTOP_UA, { fakeInnerWidth: true })}${navigationGuard()}<script>window.__DUTY_PROXY__=${JSON.stringify(prefix)};</script>`;
  const baseTag = /<base\b/i.test(out) ? '' : '<base target="_self">';
  if (/<head[^>]*>/i.test(out)) out = out.replace(/<head([^>]*)>/i, `<head$1>${bridge}${baseTag}`);
  else out = `${bridge}${baseTag}${out}`;

  // 样式必须放在他们自己的 <link> 之后才会生效（同样带 !important 时后者胜出）。
  const css = loginReadabilityCss(hostname);
  if (css) {
    if (/<\/head>/i.test(out)) out = out.replace(/<\/head>/i, `${css}</head>`);
    else out = `${out}${css}`;
  }
  return out;
}

// 拆分合并的 Set-Cookie 头
export function splitSetCookie(value = '') {
  if (!value) return [];
  const text = Array.isArray(value) ? value.join(', ') : String(value);
  return text.split(/,(?=\s*[^;,=\s]+=)/g).map(v => v.trim()).filter(Boolean);
}

// 把上游 Cookie 转发给浏览器，但限定在代理前缀路径下，避免与本站 Cookie 混用。
export function forwardSetCookie(setCookieLines = [], prefix = SCHOOL_PREFIX) {
  const out = [];
  for (const line of setCookieLines) {
    const parts = line.split(';').map(v => v.trim()).filter(Boolean);
    if (!parts.length || !parts[0].includes('=')) continue;
    const kept = [parts[0], `Path=${prefix}`];
    for (const attr of parts.slice(1)) {
      const key = attr.split('=')[0].trim().toLowerCase();
      // 丢弃 Domain 与 HttpOnly：Domain 会让 Cookie 逃出代理路径，HttpOnly 会阻止校内页面 JS 读取。
      if (key === 'expires' || key === 'max-age' || key === 'secure' || key === 'samesite' || key === 'priority') kept.push(attr);
    }
    out.push(kept.join('; '));
  }
  return out;
}

export function isLoginResponse({ status = 200, headers = {}, bodyText = '' } = {}) {
  const location = String(headers.location || '');
  if (status >= 300 && status < 400 && location) {
    return /logon|sso|oauth2|authorize|cas|login/i.test(location) || isAllowedHost(safeHost(location));
  }
  return /<title[^>]*>\s*(登录|统一身份认证)|用户没有登录|请重新登录|id=["']?loginForm/i.test(bodyText);
}

function safeHost(value) {
  try { return new URL(value, SCHOOL_ORIGIN).hostname; } catch { return ''; }
}
