<div align="center">

<p><strong>简体中文</strong> | <a href="README.en.md">English</a></p>

<h1>Gist 工作台（Gist Workspace）</h1>

<p><strong>更顺手的 GitHub Gist 管理与代码片段工作台 — Chrome MV3 扩展 &amp; Tampermonkey 油猴脚本双端同步</strong></p>

<p>
  <a href="https://chromewebstore.google.com/detail/ldlimjfohlmdccjgfcojjkdhdhlhnkkd"><img src="https://img.shields.io/badge/Chrome%20Extension-MV3-4285F4?logo=googlechrome&logoColor=white" alt="Chrome Manifest V3 扩展"></a>
  <a href="https://github.com/joeljhou/gist-workspace/releases/latest/download/gist-workspace.user.js"><img src="https://img.shields.io/badge/Tampermonkey-Userscript-00485B?logo=tampermonkey&logoColor=white" alt="Tampermonkey 油猴脚本"></a>
  <a href="https://greasyfork.org/zh-CN/scripts/610637"><img src="https://img.shields.io/badge/Greasy%20Fork-Synced-670000" alt="Greasy Fork 同步分发"></a>
  <a href="PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-Zero%20Backend-16a34a" alt="零自建服务器隐私优先"></a>
  <a href="docs/third-party.md"><img src="https://img.shields.io/badge/License-Original%20Reserved%20%C2%B7%20Deps%20MIT-4b5563" alt="代码授权与第三方 MIT 许可说明"></a>
</p>

</div>

**Gist 工作台** 是一款专注于 **GitHub Gist 管理** 与 **代码片段、Markdown、Prompt 整理** 的轻量级浏览器工作台。它直接复用浏览器已有的 GitHub 登录态，在不依赖任何第三方后端的前提下，为原版 GitHub Gist 补齐语言分面检索、实时语法高亮多文件编辑、Markdown / Prompt 预览、评论草稿与图片上传，以及跨网页悬浮球与移动端响应式体验。

<p align="center">
  <img src="docs/images/workspace-library-light.png" alt="Gist 工作台桌面端代码库总览（浅色主题）：按 52 种编程语言与标签筛选 GitHub Gist 代码片段、查看多文件预览并搜索公开 Gist" width="100%">
</p>

---

## 为什么使用 Gist 工作台？

原版 GitHub Gist 非常适合托管碎片代码和文档，但当片段增多后，查找、预览、多文件编辑与移动端浏览仍存在明显痛点：

| 场景痛点 | Gist 工作台的解决方式 |
| --- | --- |
| **片段一多就找不到** | 聚合「代码库 / 我的 Gist / 我的收藏 / 公开搜索」，支持 **52 种编程语言** 分面筛选、标签与文件名即时过滤，个人与收藏列表自动双页并发加载 |
| **冷启动慢、翻页卡顿** | 懒加载工作台外壳与高亮/解析引擎；首次打开时智能复用已登录的原生首页 DOM 数据实现秒开，公开搜索仅在启用结果内筛选时才按需翻页 |
| **他人大文件被截断、Markdown 看不了源码** | 通过扩展后台 Service Worker / 油猴 `GM_xmlhttpRequest` 安全读取 `gist.githubusercontent.com` 完整 Raw 内容，完整小文件零额外请求，一键切换源码与渲染预览 |
| **在线编辑多文件体验割裂** | 内置 Prism 实时语法高亮、软换行与同步行号、行内 `F2` 重命名、支持中英文搜索的语言选择器、未保存草稿保护及 `⌘ / Ctrl + Enter` 快捷保存 |
| **跨网页摘录麻烦、移动端留白错位** | 任意网页通过悬浮球或右键「从选区创建 Gist」直达草稿；严格适配 `551px` 响应式断点，移动端无额外轨道留白、无横向溢出 |
| **担心隐私和账号安全** | **零自建服务器、零遥测、零独立账号**，浏览器直连 GitHub 官方域名，所有依赖库本地离线打包 |

---

## 安装方式

Chrome 扩展与 Tampermonkey 油猴版共享同一套核心源码与版本号，功能完全一致。**请任选一种安装，避免同一页面出现重复入口。**

### 1. Chrome 扩展（推荐）

- **Chrome 应用商店**：前往 [Chrome Web Store 安装 Gist 工作台](https://chromewebstore.google.com/detail/ldlimjfohlmdccjgfcojjkdhdhlhnkkd)（自动更新）。
- **手动加载离线 ZIP**：在 [GitHub 最新 Release](https://github.com/joeljhou/gist-workspace/releases/latest) 下载同版本 `gist-workspace-chrome-*.zip` 并解压，在浏览器打开 `chrome://extensions`，开启「开发者模式」后点击「加载已解压的扩展程序」选择解压目录。

### 2. Tampermonkey 油猴脚本

安装 [Tampermonkey](https://www.tampermonkey.net/)（或兼容 `GM_*` 接口的脚本管理器）后，任选其一：

- **GitHub Release 一键安装（推荐）**：点击安装 [gist-workspace.user.js](https://github.com/joeljhou/gist-workspace/releases/latest/download/gist-workspace.user.js)，后续通过最新 Release 的 `.meta.js` 自动检查更新。
- **Greasy Fork 安装**：前往 [Greasy Fork 脚本页](https://greasyfork.org/zh-CN/scripts/610637) 安装（定期同步 GitHub 最新 Release）。

### 3. 本地开发版加载

克隆仓库并执行 `python3 scripts/build.py` 后，可在 `chrome://extensions` 直接加载 `dist/extension/`，或将 `dist/gist-workspace.user.js` 导入 Tampermonkey。

---

## 核心功能详解

### 代码库、多语言筛选与公开搜索

- **多视图聚合**：一站式切换 **代码库**、**我的 Gist**、**我的收藏** 与 **公开 Gist 搜索**，支持按公开/私密（Secret）类型、时间排序及 `#标签` 过滤。
- **52 种语言分面统计**：支持中英文别名即时搜索语言列表（如输入 `提示词` / `Prompt`、`纯文本` / `Plain Text`），多语言卡片标签自动折叠，展开状态在刷新后保持稳定。
- **高性能加载策略**：
  - 首次打开工作台时，在路径与登录账号匹配的前提下复用原生页面数据，实现首屏零等待渲染。
  - 个人与收藏列表首页优先展示，后续数值分页采用双页并发读取，遇到限流或游标分页自动回退串行并支持失败项单独重试。
  - 公开搜索默认停留在当前页，仅在使用结果内二次筛选时才带进度与「取消筛选」按钮按需扫描后续页。

### 他人 Gist 完整 Raw 查看与 Markdown / Prompt 预览

<p align="center">
  <img src="docs/images/workspace-detail-dark.png" alt="Gist 工作台深色主题与英文界面：多文件详情页的 Markdown 渲染预览、代码块语法高亮及源码 Raw 复制换行工具栏" width="100%">
</p>

- **完整 Raw 与零多余请求**：查看他人 Gist 时，网页 DOM 已完整呈现的小文件直接零额外请求展示；遇到被 GitHub 网页截断的大文件或需要查看 Markdown 原始源码时，通过平台特权通道安全拉取完整 Raw，且多文件按当前文件优先、邻近文件低并发（上限 2）懒加载。
- **Markdown 与 Prompt 一键预览**：内置离线 Marked 15.0.12 与 Prism 1.30.0，在详情页与编辑草稿中均可随时切换「源码 / 预览」，代码块自动高亮并支持一键复制、查看 Raw、软换行切换及多形式分享（链接 / Embed 嵌入代码）。
- **自有 Gist 极速详情**：打开自己的 Gist 时优先基于 `/edit` 源渲染可复制的完整正文并保留短期内存缓存，同时后台增量加载操作与评论，切换上下条 Gist 流畅顺手。

### 实时语法高亮多文件编辑器

<p align="center">
  <img src="docs/images/workspace-editor-light.png" alt="Gist 工作台多文件代码编辑器：实时语法高亮、软换行与同步行号、语言选择器及快捷键保存" width="100%">
</p>

- **实时高亮与精准换行**：编辑框支持 52 种语言的实时语法高亮（含中文输入法 IME 组合输入防抖），切换「换行」后行号随软换行高度实时对齐，跨行鼠标拖选文字清晰可读。
- **多文件流畅编排**：顶部标签栏支持新增文件、`F2` 行内重命名标题与文件名、搜索式语言切换、公开 / Secret 可见性设置、一键转公开与删除二次确认（失败可重试）。
- **防误丢草稿与快捷键**：
  - `⌘ / Ctrl + Enter`：快速创建或保存修改
  - `F2`：行内重命名 Gist 标题或当前文件名（`Enter` 确认、`Escape` 取消）
  - `Escape`：关闭弹窗、筛选面板或控制面板
  - 未保存修改离开或移除草稿文件时提供明确确认弹窗，保存响应直接复用并更新内存摘要。

### 评论草稿保留、图片附件与锚点直达

- **评论与图片上传**：支持增量渲染长评论列表，支持通过文件选择器或直接粘贴剪贴板图片（`⌘ / Ctrl + V`）上传 GitHub 附件，失败时给出清晰提示且不丢失已写正文。
- **草稿保留与锚点跳转**：在原生 Gist 页面同页关闭再重开工作台时，未发送的评论草稿与已上传附件链接完整保留；完整支持 `#comments` 与 `#gistcomment-*` 深链接直达对应评论。

### 全站悬浮球、选区创建与移动端响应式适配

<p align="center">
  <img src="docs/images/workspace-mobile-light.png" alt="Gist 工作台移动端响应式界面：窄屏紧凑顶栏、折叠筛选器、完整卡片代码预览与贴边悬浮球" width="360">
</p>

- **跨网页快捷入口**：在任意 HTTP/HTTPS 网页点击悬浮球即可打开代码库，悬停可快速「创建 Gist」或打开「控制面板」；在 GitHub Gist 页面支持工作台与原网页双向 URL 路由无损切换。
- **选中文本创建 Gist**：在任意网页选中代码或段落后，Chrome 扩展通过右键菜单「从选区创建 Gist」（油猴版通过 Tampermonkey 菜单「创建 Gist」）自动带入新标签页草稿，仅在你点击保存后才会提交到 GitHub。
- **移动端与 `551px` 响应式断点**：针对 `≤ 550px` 窄屏与 `≥ 551px` 桌面端精细区分布局——移动端移除悬浮球占位轨道避免右侧留白与横向溢出，顶部导航与筛选面板自动折叠，触控热区满足 `≥ 44px`，悬浮球支持触控拖拽贴边与纵向快捷展开。
- **内置双语与主题切换**：控制面板支持一键切换 **中文 / English**、**跟随系统 / 浅色 / 深色** 主题以及悬浮球显隐，所有偏好自动同步至同一版本已打开的全部标签页。隐藏悬浮球后，随时可在浏览器扩展菜单或 Tampermonkey 菜单中重新「显示 Gist 悬浮球」。

---

## 权限与隐私说明

Gist 工作台遵循严格的 **零后端、本地直连** 隐私架构，详细信息请参阅 [隐私政策（PRIVACY.md）](PRIVACY.md) 与 [商店说明（docs/store-listing.md）](docs/store-listing.md)：

- **无开发者服务器、无遥测**：不设独立账号、不收集浏览历史、不向任何第三方或开发者服务器上传你的 Gist 内容或偏好设置。
- **官方域名白名单直连**：仅向 `https://gist.github.com/*` 与 `https://gist.githubusercontent.com/*` 发起请求（Chrome 扩展为 `host_permissions`，油猴版为 `@connect`），Raw 请求严格限制在 Gist Raw 路径白名单内，复用浏览器已有的 GitHub 登录态。
- **最小化权限用途**：
  - `contextMenus`：用于在页面右键菜单提供打开/切回工作台及「从选区创建 Gist」，在扩展菜单提供悬浮球显隐开关。
  - `storage`：用于本地保存语言、主题、代码换行偏好、悬浮球位置与显隐状态，以及跨标签页打开代码库/选区草稿的临时指令。
  - 普通 HTTP/HTTPS 页面匹配：仅用于渲染全站悬浮球与捕获选区，不会在非操作时读取或上传页面数据。
- **零远程执行代码**：Prism 1.30.0 语法高亮库与 Marked 15.0.12 Markdown 解析库均完整打包在本地产物中，详情见 [第三方代码说明](docs/third-party.md)。

---

## 开发、构建与本地测试

### 目录概览

- `src/workspace.js` / `src/launcher.js`：Chrome 扩展与油猴版共用的工作台主体与悬浮球源码
- `src/locale.js` / `src/preferences.js` / `src/selection.js`：双语识别、跨标签偏好同步与网页选区提取
- `src/extension/`：Chrome MV3 清单、后台 Service Worker 与平台适配
- `src/userscript/`：Tampermonkey 元数据与 `GM_*` 平台适配
- `version.json`：双端统一版本号来源；构建产物输出至 `dist/`

### 构建命令

```sh
python3 scripts/build.py
node --check dist/gist-workspace.user.js
```

执行后会在 `dist/` 生成：
- `dist/extension/` 与 `dist/gist-workspace-chrome-<version>.zip`（Chrome MV3 扩展）
- `dist/gist-workspace.user.js` 与 `dist/gist-workspace.meta.js`（GitHub Release 油猴版及自动更新元文件）
- `dist/gist-workspace-greasyfork.user.js`（Greasy Fork 分发版）

### 本地浏览器回归测试

测试通过本机自签名 HTTPS 固件完整模拟 GitHub Gist 页面、表单、评论附件上传与 `301 -> gist.githubusercontent.com` 跳转，不访问也不修改真实 Gist。完整环境要求与参数见 [测试说明（tests/README.md）](tests/README.md)：

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
python3 scripts/build.py
node tests/extension.cjs
node tests/parity.cjs chrome
node tests/userscript.cjs
```

---

## 问题反馈与文档

- 隐私政策：[PRIVACY.md](PRIVACY.md)
- 第三方依赖与许可：[docs/third-party.md](docs/third-party.md)
- 浏览器验收测试文档：[tests/README.md](tests/README.md)
- 问题反馈与功能建议：[GitHub Issues](https://github.com/joeljhou/gist-workspace/issues)（请勿在公开 Issue 中粘贴私密 Gist、令牌或其他敏感信息）
