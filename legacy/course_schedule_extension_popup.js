const status = document.getElementById('status');

document.getElementById('export').addEventListener('click', async () => {
  status.textContent = '正在读取当前课表页面……';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https:\/\/jwxt\.neepu\.edu\.cn\//i.test(tab.url || '')) {
    status.textContent = '请先切换到 jwxt.neepu.edu.cn 的课表页面。';
    return;
  }
  chrome.tabs.sendMessage(tab.id, { type: 'GET_SCHEDULE_JSON' }, response => {
    if (chrome.runtime.lastError) {
      status.textContent = '页面脚本尚未加载，请刷新课表页面后重试。';
      return;
    }
    if (!response?.ok) {
      status.textContent = `导入失败：${response?.error || '未知错误'}`;
      return;
    }
    const data = response.data;
    chrome.storage.local.set({ latestSchedule: data }, () => {
      status.textContent = `已获取 ${data.courses.length} 个课表单元。回到排班网站点击“从扩展导入 JSON”。`;
      chrome.runtime.sendMessage({ type: 'SCHEDULE_JSON_READY', data });
    });
  });
});
