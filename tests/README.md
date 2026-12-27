# 浏览器验收

要求 Node.js、Python 3、OpenSSL 和 Playwright Chromium。从仓库根目录运行：

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
python3 scripts/build.py
node tests/extension.cjs
node tests/parity.cjs chrome
node tests/userscript.cjs
```

`tests/userscript.cjs` 在 Chromium 中模拟 GM 接口并运行构建后的脚本，检查语言识别、菜单刷新、设置同步和草稿保留。可用 `GIST_PREVIEWS=dist/previews node tests/parity.cjs chrome` 保存桌面和手机截图。

要用真实的 Tampermonkey 验收两端，运行 `GIST_TAMPERMONKEY=/path/to/tampermonkey-extension node tests/parity.cjs`。

`GIST_TAMPERMONKEY` 指向已有 Tampermonkey 安装目录中的版本文件夹。验收会复制扩展到临时浏览器配置，不改变日用 Chrome。需要用已安装的测试 Chromium 时可设置 `GIST_CHROMIUM`，需要复用另一个 Playwright 安装时可设置 `GIST_PLAYWRIGHT`。测试从本机 HTTPS 服务加载模拟的 GitHub Gist，不创建或修改真实 Gist。
