(() => {
  if (!location.hostname.endsWith('neepu.edu.cn')) {
    alert('请在 jwxt.neepu.edu.cn 的课表页面运行此脚本');
    return;
  }

  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const cells = [...document.querySelectorAll('td')];
  const courses = cells.map(cell => {
    const text = clean(cell.innerText || cell.textContent);
    const rect = cell.getBoundingClientRect();
    const lines = String(cell.innerText || cell.textContent || '')
      .split(/\n| {2,}/).map(v => v.trim()).filter(Boolean);
    return { text, lines, x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
  }).filter(item => item.text && item.lines.length >= 2 && item.width >= 20 && item.height >= 20 && !/第一大节|第二大节|第三大节|第四大节|第五大节/.test(item.text));

  const payload = {
    source: location.href,
    title: document.title,
    importedAt: new Date().toISOString(),
    courses
  };
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'neepu-schedule.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  alert(`已从当前课表页面读取 ${courses.length} 个课表单元，并下载 JSON。`);
})();
