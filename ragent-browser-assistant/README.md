# RAgent 浏览器助手

本目录是 Chrome 扩展的加载入口，开发与测试说明见[仓库首页](../README.md)。

在 `chrome://extensions` 启用开发者模式，选择「加载已解压的扩展程序」并选中本目录。点击工具栏图标打开助手后，在同一 Chrome 窗口切换标签会保留侧栏与对话。新版拥有独立的扩展 ID 和存储，需重新连接 RAgent 账号并选择数字员工。PDF 和图片通过已连接的 RAgent 平台识别。平台网关需提供 `POST /api/chat/attachments/ocr`。

`icons/icon.svg` 是图标源文件。PNG 图标包含 16、32、48、128 px 四档。发布 ZIP 的根目录应包含 `manifest.json`，只打包运行文件与 PNG 图标。
