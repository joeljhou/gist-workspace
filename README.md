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

- 油猴版可从 [GitHub 最新 Release](https://github.com/joeljhou/gist-workspace/releases/latest/download/gist-workspace.user.js) 或 [Greasy Fork](https://greasyfork.org/zh-CN/scripts/610637) 安装。旧版用户安装一次发布版后，Tampermonkey 会按自己的检查计划更新。
- Chrome 扩展可在 [Chrome 应用商店](https://chromewebstore.google.com/detail/ldlimjfohlmdccjgfcojjkdhdhlhnkkd) 安装。商店审核期间也可下载 [同版本 ZIP](https://github.com/joeljhou/gist-workspace/releases/latest)，解压后在 `chrome://extensions` 通过「加载已解压的扩展程序」安装。两种版本任选一种，避免出现重复入口。

GitHub 安装版直接跟随最新 Release 的 `.meta.js` 和 `.user.js`。Greasy Fork 已配置为定期同步 GitHub 最新 Release 的脚本，再通过自己的更新地址分发。Chrome 应用商店版使用同一个版本号和同一套功能，审核通过后由商店分发。

发布新版本时，更新 `version.json`、运行双端验收，提交同版本的 Chrome ZIP 审核，并发布对应的 GitHub Release。Release 工作流为该版本构建两端资产；需要在同一天切换公开版本时，可以让 Chrome 审核通过后手动发布，再公开带完整资产的 GitHub Release。

## 构建和测试

```sh
python3 scripts/build.py
node --check dist/gist-workspace.user.js
```

`src/workspace.js` 和 `src/launcher.js` 是两端共用的源码。平台适配分别在 `src/userscript` 和 `src/extension`，版本号取自 `version.json`。构建产出在 `dist/`。

测试通过本机 HTTPS 固件模拟 GitHub 页面、表单和请求。运行方式见 [测试说明](tests/README.md)。第三方依赖的许可证和来源见 [第三方代码](docs/third-party.md)，数据处理说明见 [隐私政策](PRIVACY.md)。
