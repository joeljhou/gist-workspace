# Gist 工作台

在 GitHub Gist 中浏览、搜索、创建和编辑多文件代码片段、Markdown 和 Prompt。工作台沿用浏览器已有的 GitHub 登录态。

## 使用

- 在代码库、我的 Gist、收藏和公开搜索中查找片段，查看高亮源码，预览 Markdown 和 Prompt。
- 在普通网页上，点击悬浮球进入代码库。悬停后可快速创建 Gist 或打开控制面板。
- 在 GitHub Gist 页面，可通过悬浮球或浏览器菜单打开工作台或切回原网页。
- 选中网页代码或文本后，Chrome 扩展的网页右键菜单会提供「创建 Gist 代码」。油猴版可从 Tampermonkey 菜单选择「创建 Gist」。选区会填入新标签页的草稿，保存时才提交给 GitHub Gist。
- 在顶栏的「语言和主题」或悬浮球控制面板中切换中文、英文，以及跟随系统、浅色或深色主题。首次使用时，界面语言随浏览器，主题随系统。设置会同步到同一版本已打开的标签页。
- 在控制面板关闭「显示悬浮球」即可隐藏。隐藏后，可在浏览器扩展或油猴菜单中选择「显示 Gist 悬浮球」。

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

`src/workspace.js` 和 `src/launcher.js` 是两端共用的界面源码，语言识别和偏好设置分别在 `src/locale.js` 和 `src/preferences.js`。平台适配分别在 `src/userscript` 和 `src/extension`，版本号取自 `version.json`。构建产出在 `dist/`。

测试通过本机 HTTPS 固件模拟 GitHub 页面、表单和请求。运行方式见 [测试说明](tests/README.md)。第三方依赖的许可证和来源见 [第三方代码](docs/third-party.md)，数据处理说明见 [隐私政策](PRIVACY.md)。
