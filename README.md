# Gist 工作台

在 GitHub Gist 里浏览、搜索、创建和编辑代码片段、Markdown 和 Prompt。工作台沿用浏览器已有的 GitHub 登录态。

| 功能 | Tampermonkey | Chrome 扩展 |
| --- | --- | --- |
| 代码库、我的 Gist、收藏、公开搜索 | ✓ | ✓ |
| 多文件创建和编辑、语言标签、源码高亮和预览 | ✓ | ✓ |
| 悬浮球快捷创建、控制面板和隐藏恢复 | 普通 HTTP/HTTPS 网页 | 普通 HTTP/HTTPS 网页 |
| 打开工作台与恢复原网页 | Tampermonkey 菜单 | Chrome 网页右键菜单 |
| 隐藏后恢复悬浮球 | Tampermonkey 菜单 | Chrome 工具栏扩展图标 |

## 安装

从 [GitHub Releases](https://github.com/joeljhou/gist-workspace/releases) 下载 `gist-workspace.user.js`，使用 Tampermonkey 导入。Chrome 扩展 ZIP 解压后可在 `chrome://extensions` 中通过「加载已解压的扩展程序」安装。两种版本任选一种，避免出现重复入口。

从 GitHub 安装的脚本通过 `@updateURL` 和 `@downloadURL` 跟随 GitHub Releases。已安装旧版可从 Release 安装一次新版，Tampermonkey 随后按自己的检查计划自动更新。Greasy Fork 安装版通过 Greasy Fork 更新。Chrome 应用商店版的同版本 ZIP 需提交商店审核。

## 构建和测试

```sh
python3 scripts/build.py
node --check dist/gist-workspace.user.js
```

`src/workspace.js` 和 `src/launcher.js` 是两端共用的源码。平台适配分别在 `src/userscript` 和 `src/extension`，版本号取自 `version.json`。构建产出在 `dist/`。

测试通过本机 HTTPS 固件模拟 GitHub 页面、表单和请求。运行方式见 [测试说明](tests/README.md)。第三方依赖的许可证和来源见 [第三方代码](docs/third-party.md)，数据处理说明见 [隐私政策](PRIVACY.md)。
