(() => {
  const isSchedulePage = /\/jsxsd\/xskb\//i.test(location.pathname);
  if (!isSchedulePage) return;

  function findExportTarget() {
    const nodes = [...document.querySelectorAll('a,button,input[type=button],input[type=submit]')];
    const button = nodes.find(node => /导出|export|csv/i.test(`${node.innerText || ''} ${node.value || ''}`));
    const candidates = [button, ...nodes];
    for (const node of candidates) {
      if (!node) continue;
      const text = `${node.getAttribute('onclick') || ''} ${node.getAttribute('href') || ''} ${node.outerHTML || ''}`;
      if (/xskb_print\.do|kbjcmsid/i.test(text)) return text;
    }
    return document.documentElement.innerHTML;
  }

  function findParam(name, source) {
    const patterns = [
      new RegExp(`${name}\\s*[=:]\\s*["']([^"']+)["']`, 'i'),
      new RegExp(`[?&]${name}=([^&#"']+)`, 'i'),
      new RegExp(`${name}\\s*=\\s*([^&;\\s]+)`, 'i')
    ];
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match?.[1]) return decodeURIComponent(match[1]);
    }
    return '';
  }

  function text(node) { return (node?.innerText || node?.textContent || '').replace(/\s+/g, ' ').trim(); }
  function parseVisibleSchedule() {
    const cells = [...document.querySelectorAll('td')];
    const rows = [];
    for (const cell of cells) {
      const value = text(cell);
      if (!value || /第一大节|第二大节|第三大节|第四大节|第五大节/.test(value)) continue;
      const rect = cell.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) continue;
      const lines = value.split(/\n| {2,}/).map(v => v.trim()).filter(Boolean);
      if (lines.length < 2) continue;
      rows.push({ text: value, lines, x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) });
    }
    return rows;
  }

  async function getScheduleJson() {
    const visible = parseVisibleSchedule();
    if (!visible.length) throw new Error('当前页面没有识别到可见课表，请打开“我的课表”后再试');
    return {
      source: location.href,
      title: document.title,
      semester: findParam('xnxq01id', location.href) || findParam('xnxq01id', document.documentElement.innerHTML),
      importedAt: new Date().toISOString(),
      courses: visible
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'GET_SCHEDULE_JSON') return;
    getScheduleJson().then(data => sendResponse({ ok: true, data })).catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  });
})();
