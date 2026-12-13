const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const https = require('node:https');
const { createHash, X509Certificate } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.GIST_PLAYWRIGHT || 'playwright');
const samples = require('./language-samples.json');

const origin = 'https://gist.github.com';
const exhibit = '/fixture/10000';
const created = '/fixture/20000';
const other = '/other/30000';
const dist = path.join(__dirname, '../dist');
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const html = body => `<!doctype html><html><head><meta charset="utf-8"><meta name="user-login" content="fixture"><title>Fixture Gist</title></head><body>${body}</body></html>`;
const form = (target, description, files) => html(`<form method="post" action="${target}">
  <input name="authenticity_token" value="fixture"><input name="gist[description]" value="${escape(description)}" maxlength="200">
  <div class="js-gist-files">${files.map(({ name, content }, index) => `<div class="js-gist-file">
  <input name="gist[contents][][oid]" value="${index}"><input class="js-gist-filename" value="${escape(name)}">
  <textarea class="js-blob-contents">${escape(content)}</textarea></div>`).join('')}</div></form>`);
const article = (target, description, files, secret) => html(`<main class="gist-content"><div class="gisthead">${secret ? '<span class="Label">Secret</span>' : ''}</div>
  <div class="gist-description">${escape(description)}</div><a href="${target}/edit">Edit</a>
  ${files.map(({ name, content }, index) => `<div class="file"><div class="file-info"><a href="#file-${index}">${escape(name)}</a></div>
  <a href="${target}/raw/${encodeURIComponent(name)}">Raw</a>${content.split('\n').map(line => `<div class="blob-code-inner">${escape(line)}</div>`).join('')}</div>`).join('')}</main>`);
const row = (target, filename, description, snippet, count = 1) => `<div class="gist-snippet">
  <div class="gist-snippet-meta"><a href="${target}"><strong class="css-truncate-target">${escape(filename)}</strong></a>
  <span class="f6 color-fg-muted">${escape(description)}</span><a href="${target}"><svg class="octicon-code-square"></svg>${count} files</a></div>
  <div class="blob-code-inner">${escape(snippet)}</div></div>`;

async function run(mode) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `gist-${mode}-test-`));
  let browser;
  let fixture;
  try {
    let extensionDir = path.join(dist, 'extension');
    if (mode === 'tampermonkey') {
      assert(process.env.GIST_TAMPERMONKEY, 'Set GIST_TAMPERMONKEY to an installed Tampermonkey version folder');
      extensionDir = path.join(tmp, 'tampermonkey');
      await fs.cp(process.env.GIST_TAMPERMONKEY, extensionDir, { recursive: true, filter: name => !name.includes('/_metadata') });
    }
    const files = samples.map(([, name, content]) => ({ name, content }));
    const publicFiles = [{ name: 'public.py', content: 'print(42)' }];
    const initialFile = [{ name: '', content: '' }];
    let savedTitle = '';
    let isSecret = false;
    const saved = new Map();
    const keys = ['name', 'value', 'delete'];
    const writes = [];
    const keyPath = path.join(tmp, 'key.pem');
    const certPath = path.join(tmp, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Gist fixture',
      '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
    const [key, cert] = await Promise.all([fs.readFile(keyPath), fs.readFile(certPath)]);
    const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
    const certificateHash = createHash('sha256').update(spki).digest('base64');
    fixture = https.createServer({ key, cert }, async (request, response) => {
      const address = new URL(request.url, origin);
      const route = address.pathname;
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (request.headers.host === 'other.test') { response.end(html('<h1>Other site</h1>')); return; }
      if (request.method === 'POST' && ['/', created].includes(route)) {
        let body = '';
        for await (const chunk of request) body += chunk;
        const parts = new URLSearchParams(body);
        const groups = Object.fromEntries(keys.map(field => [field, parts.getAll(`gist[contents][][${field}]`)]));
        // GitHub represents deletes as an optional field only for each deleted row. Process the wire order.
        let current;
        for (const [field, value] of parts) {
          if (field === 'gist[contents][][name]') current = { name: value, content: '' };
          if (field === 'gist[contents][][value]' && current) {
            current.content = value;
            saved.set(current.name, current);
          }
          if (field === 'gist[contents][][delete]' && current) saved.delete(current.name);
        }
        savedTitle = parts.get('gist[description]');
        if (route === '/') isSecret = parts.get('gist[public]') === '0';
        writes.push({ route, groups });
        response.writeHead(303, { Location: created }).end();
        return;
      }
      const testList = row(exhibit, '.gitignore', 'Language exhibit #Syntax', '# ignore', files.length);
      if (route === '/') response.end(form('/', '', initialFile));
      else if (route === '/fixture') response.end(html(testList + (saved.size ? row(created, [...saved.values()][0].name, savedTitle, 'Fixture upload', saved.size) : '')));
      else if (route === '/fixture/starred') response.end(html(row(other, 'public.py', 'Saved sample', 'print(42)')));
      else if (route === '/search') response.end(html('<h2>1 gist result</h2>' + row(other, 'public.py', 'Public result', 'print(42)')));
      else if (route === exhibit) response.end(article(exhibit, 'Language exhibit #Syntax', files, false));
      else if (route === exhibit + '/edit') response.end(form(exhibit, 'Language exhibit #Syntax', files));
      else if (route === created) response.end(article(created, savedTitle, [...saved.values()], isSecret));
      else if (route === created + '/edit') response.end(form(created, savedTitle, [...saved.values()]));
      else if (route === other) response.end(article(other, 'Public result', publicFiles, false));
      else if (route === other + '/raw/public.py') response.writeHead(200, { 'Content-Type': 'text/plain' }).end('print(42)');
      else response.writeHead(404).end();
    });
    await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
      channel: 'chromium', headless: true, executablePath: process.env.GIST_CHROMIUM, viewport: { width: 1280, height: 800 },
      args: [`--load-extension=${extensionDir}`, `--disable-extensions-except=${extensionDir}`, '--no-proxy-server',
        `--host-resolver-rules=MAP gist.github.com 127.0.0.1:${fixture.address().port}, MAP other.test 127.0.0.1:${fixture.address().port}, MAP * ~NOTFOUND`,
        `--ignore-certificate-errors-spki-list=${certificateHash}`],
    });
    browser.setDefaultTimeout(9000);
    const errors = [];
    const page = browser.pages()[0];
    const service = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
    if (mode === 'tampermonkey') await installUserscript(page, new URL(service.url()).hostname);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/fixture');
    const ball = page.getByRole('button', { name: '打开 Gist 工作台', exact: true });
    await ball.click();
    await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
    await page.getByRole('button', { name: '我的收藏', exact: true }).click();
    await page.getByText('Saved sample', { exact: true }).waitFor();
    await page.getByRole('button', { name: '代码库', exact: true }).click();
    await page.getByText('Language exhibit', { exact: true }).waitFor();
    if (mode === 'chrome') await page.screenshot({ path: path.join(dist, 'chrome-store-screenshot.png') });
    await page.locator('#library-query').fill('fixture');
    await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
    await page.getByText('Public result', { exact: true }).waitFor();
    await page.getByRole('button', { name: '打开 Public result', exact: true }).click();
    await page.getByRole('button', { name: 'public.py', exact: true }).waitFor();
    assert((await page.locator('.detail-source').textContent()).includes('print(42)'));
    await page.goto(origin + exhibit);
    await ball.click();
    for (const [expected, name] of samples) {
      await page.getByRole('button', { name, exact: true }).click();
      assert.equal(await page.locator('.editor-footer span').first().textContent(), expected, `${mode}: ${name}`);
      if (expected !== 'Plain Text') assert(await page.locator('.detail-source .token').count() > 0, name);
    }
    for (const name of ['README.md', 'prompt-demo.prompt']) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.getByRole('button', { name: '预览', exact: true }).click();
      await page.locator('.editor-body h1').waitFor();
      if (name === 'README.md') await page.locator('.editor-body pre .token-keyword').first().waitFor();
    }
    await page.getByRole('button', { name: '创建', exact: true }).click();
    await page.getByRole('textbox', { name: '文件内容' }).fill('% MATLAB fixture\nA = [1 2; 3 4];');
    await renameFile(page, '代码 1.txt', 'sample.m');
    await page.getByRole('button', { name: '新增文件', exact: true }).click();
    await page.getByRole('textbox', { name: '文件内容' }).fill('# Fixture Markdown');
    await renameFile(page, '代码 2.txt', 'README.md');
    await page.getByRole('radio', { name: 'Secret', exact: true }).check();
    await page.getByRole('button', { name: '创建 Gist', exact: true }).click();
    await page.getByRole('button', { name: 'sample.m', exact: true }).click();
    assert.equal(isSecret, true);
    assert.equal(saved.size, 2);
    assert.equal(writes[0].route, '/');
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    assert.equal(await page.getByRole('combobox', { name: '编程语言' }).inputValue(), 'MATLAB');
    await renameFile(page, 'sample.m', 'renamed.m');
    await page.getByRole('textbox', { name: '文件内容' }).fill('% updated MATLAB fixture');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await page.getByRole('button', { name: '编辑', exact: true }).waitFor();
    assert.equal(writes[1].route, created);
    assert.equal(saved.get('renamed.m').content, '% updated MATLAB fixture');
    assert(!saved.has('sample.m'));
    assert.equal(saved.get('README.md').content, '# Fixture Markdown');
    await page.getByRole('button', { name: '关闭 Gist 工作台', exact: true }).filter({ has: page.locator('img') }).hover();
    const settings = page.getByRole('button', { name: '控制面板', exact: true });
    await settings.click();
    const panel = page.getByRole('dialog', { name: '控制面板' });
    await panel.getByText('隐藏后，可在浏览器工具栏的扩展菜单中选择「显示 Gist 悬浮球」。', { exact: true }).waitFor();
    const visibility = page.getByRole('switch', { name: '显示悬浮球' });
    await visibility.click();
    assert.equal(await visibility.getAttribute('aria-checked'), 'false');
    await visibility.click();
    assert.equal(await visibility.getAttribute('aria-checked'), 'true');
    const external = await browser.newPage();
    await external.goto('https://other.test/');
    const externalBall = external.getByRole('button', { name: '打开 Gist 工作台', exact: true });
    await externalBall.waitFor();
    const [library] = await Promise.all([browser.waitForEvent('page'), externalBall.click()]);
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(library.url(), origin + '/');
    assert.equal(external.url(), 'https://other.test/');
    assert.deepEqual(errors, []);
    console.log(`PASS ${mode}: library, starred, public search/raw, 52 languages, Markdown and Prompt preview, create Secret, edit/rename, launcher visibility and external website routing.`);
  } finally {
    await browser?.close();
    fixture?.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

async function renameFile(page, current, next) {
  await page.getByRole('button', { name: current, exact: true }).press('F2');
  const name = page.getByRole('textbox', { name: '修改文件名', exact: true });
  await name.fill(next);
  await name.press('Enter');
}

async function installUserscript(page, id) {
  await page.goto(`chrome://extensions/?id=${id}`);
  const allow = page.getByRole('button', { name: /允许运行用户脚本|Allow User Scripts/i });
  if (await allow.getAttribute('aria-pressed') !== 'true') await allow.click();
  await page.goto(`chrome-extension://${id}/options.html`);
  await page.getByRole('tab', { name: '' }).click();
  const code = await fs.readFile(path.join(dist, 'gist-workspace.user.js'), 'utf8');
  await page.locator('.CodeMirror').evaluate((editor, source) => { editor.CodeMirror.setValue(source); editor.CodeMirror.focus(); }, code);
  const editor = page.getByRole('tabpanel', { name: /^(编辑器|Editor)$/ });
  await editor.getByText(/^(文件|File)$/).click();
  await page.getByText(/^(保存|Save)$/).filter({ visible: true }).last().click();
  await page.getByRole('tab', { name: /已安装脚本|Installed Userscripts/i }).click();
  await page.getByText('Gist 工作台', { exact: true }).filter({ visible: true }).first().waitFor();
}

(async () => {
  for (const mode of process.argv.slice(2).length ? process.argv.slice(2) : ['chrome', 'tampermonkey']) await run(mode);
})().catch(error => { console.error(error); process.exitCode = 1; });
