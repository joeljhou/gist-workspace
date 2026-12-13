# Gist 工作台

## 简短描述

在 GitHub Gist 中浏览、搜索、创建和编辑多文件代码片段、Markdown 和 Prompt。

## Chrome 应用商店简介

Gist 工作台给 GitHub Gist 加上代码库、我的 Gist、收藏和公开搜索。通过语言、标签和关键词快速找到片段，在线查看带高亮的源码，预览 Markdown 和 Prompt，或直接创建、编辑多文件 Gist。

在普通网页上，从悬浮球进入代码库，鼠标悬停可直接创建 Gist。网页右键菜单可以打开工作台并切换回原网页。悬浮球可从控制面板隐藏，点击 Chrome 工具栏扩展图标可恢复。

## 隐私和权限说明

- `contextMenus` 用来在页面右键菜单中显示打开工作台或返回原网页，在扩展图标菜单中提供悬浮球开关。
- `storage` 用来保存悬浮球位置、显隐，以及新标签页打开代码库或创建页面的临时指令。
- HTTP/HTTPS 页面访问用于展示全站悬浮球，GitHub Gist 页面还用于呈现工作台和响应用户发起的 Gist 操作。
- 没有远程执行的代码。高亮和 Markdown 解析库在安装包内。
- 隐私政策地址为 `https://github.com/joeljhou/gist-workspace/blob/main/PRIVACY.md`。

## Greasy Fork 脚本说明

在 GitHub Gist 网页打开工作台，按语言和标签浏览自己的 Gist、收藏及公开搜索结果。支持多文件创建和编辑、源码高亮、Markdown 与 Prompt 预览，以及普通网页的悬浮球和 Tampermonkey 菜单开关。
