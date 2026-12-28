# Gist 工作台

## 简短描述

在 GitHub Gist 中浏览、搜索、创建和编辑多文件代码片段、Markdown 和 Prompt。

## Chrome 应用商店和 Greasy Fork 共用简介

Gist 工作台给 GitHub Gist 加上代码库、我的 Gist、收藏和公开搜索。通过语言、标签和关键词快速找到片段，在线查看带高亮的源码，预览 Markdown 和 Prompt，或直接创建、编辑多文件 Gist。

在普通网页上，点击悬浮球进入代码库。悬停后可快速创建 Gist 或打开控制面板。在 GitHub Gist 页面，可通过悬浮球或浏览器菜单打开工作台或切回原网页。

在控制面板关闭「显示悬浮球」即可隐藏。隐藏后，可在浏览器工具栏的扩展菜单中选择「显示 Gist 悬浮球」。

## Chrome 应用商店权限说明

- `contextMenus` 用来在页面右键菜单中显示打开工作台或返回原网页，在扩展图标菜单中提供悬浮球开关。
- `storage` 用来保存悬浮球位置、显隐，以及新标签页打开代码库或创建页面的临时指令。
- `https://gist.github.com/*` 与 `https://gist.githubusercontent.com/*` 主机权限（油猴版对应 `@connect gist.github.com` 与 `@connect gist.githubusercontent.com`）仅用于读取 Gist Raw 文件内容（如 Markdown 源码、截断或大文件），所有请求均由浏览器直接发往 GitHub 官方域名，没有任何开发者自有服务器或中转代理。
- HTTP/HTTPS 页面访问用于展示全站悬浮球，GitHub Gist 页面还用于呈现工作台和响应用户发起的 Gist 操作。
- 没有远程执行的代码。高亮和 Markdown 解析库在安装包内。
- 隐私政策地址为 `https://github.com/joeljhou/gist-workspace/blob/main/PRIVACY.md`。
