# 课表自动导入扩展

这个方案不要求用户填写 `kbjcmsid`，不下载 CSV，也不读取或上传 Cookie。扩展直接从当前已渲染的课表页面提取可见课表单元，返回 JSON。

## 安装

1. 新建目录 `course_schedule_extension`。
2. 将以下文件复制进去，并按 manifest 中的文件名重命名：
   - `course_schedule_extension_manifest.json` -> `manifest.json`
   - `course_schedule_extension_content.js` -> `content.js`
   - `course_schedule_extension_popup.html` -> `popup.html`
   - `course_schedule_extension_popup.js` -> `popup.js`
3. Edge 打开 `edge://extensions/`。
4. 打开“开发人员模式”。
5. 点击“加载解压缩的扩展”，选择 `course_schedule_extension` 目录。
6. 打开教务系统的“我的课表”页面，点击扩展图标，再点击“自动获取当前课表 JSON”。
7. 扩展直接读取当前页面已经渲染的课表单元，不要求用户填写 `kbjcmsid`，也不下载 CSV。
8. 回到 [course_schedule_import_prototype.html](./course_schedule_import_prototype.html)，点击“从扩展导入 JSON”。扩展会把最近一次结果保存到 `chrome.storage.local`，课程数据只在本机浏览器中传递。

## 工作方式

扩展只在 `https://jwxt.neepu.edu.cn/*` 页面运行。它不会调用 `document.cookie`，不会把 Cookie 发给服务器，服务器只会看到用户主动上传的结构化课程数据（如果你后续接入后端）。

如果学校页面的导出按钮通过复杂 JavaScript 动态生成请求，扩展可能仍需要针对实际页面调整 `findExportTarget`；但用户始终不需要知道或填写 `kbjcmsid`。
