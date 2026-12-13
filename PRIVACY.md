# Gist 工作台隐私政策

更新日期：2026-12-13

Gist 工作台使用浏览器已有的 GitHub 登录状态，由浏览器直接向 GitHub Gist 读取、搜索、创建或编辑 Gist。访问 GitHub 页面、文件和头像以及提交你发起的操作时，数据会按 GitHub 的规则发送至 GitHub。工作台没有自己的账户、遥测服务或代理服务器，也不收集或上传你的浏览记录、Gist 内容或扩展设置到开发者的服务器。

Chrome 扩展可以在普通 HTTP/HTTPS 网页上运行，用于显示悬浮球。悬浮球仅挂载自身界面。在 GitHub Gist 页面，工作台会读取 GitHub 提供的列表、文件和表单来呈现工作台，并在你操作时提交对应请求。Tampermonkey 版同样在普通网页挂载悬浮球，仅在 GitHub Gist 页面读取工作台数据。

浏览器本地存储用于悬浮球的显隐和位置。Chrome 扩展的会话存储还保存打开代码库或创建页的临时标签页指令。在扩展控制面板中可更改悬浮球设置。

如果有疑问，可以在 [项目 Issues](https://github.com/joeljhou/gist-workspace/issues) 联系维护者。请勿在公开问题里贴私人 Gist、令牌或其他敏感信息。
