# 浏览器验收

要求 Node.js、Python 3、OpenSSL 和 Playwright Chromium。从仓库根目录运行：

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
python3 scripts/build.py
node tests/extension.cjs
GIST_TAMPERMONKEY=/path/to/tampermonkey-extension node tests/parity.cjs
```

`GIST_TAMPERMONKEY` 指向已有 Tampermonkey 安装目录中的版本文件夹。验收会复制扩展到临时浏览器配置，不改变日用 Chrome。需要用已安装的测试 Chromium 时可设置 `GIST_CHROMIUM`，需要复用另一个 Playwright 安装时可设置 `GIST_PLAYWRIGHT`。测试从本机 HTTPS 服务加载模拟的 GitHub Gist，不创建或修改真实 Gist。
