const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const https = require('node:https');
const { createHash, X509Certificate } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.GIST_PLAYWRIGHT || 'playwright');
const { checkFabLayout } = require('./fab-layout.cjs');

const extension = path.join(__dirname, '../dist/extension');
const outside = 'https://site-fixture.test';
const nativeGist = 'https://gist.github.com/?source=fixture#native-anchor';
const launchLabel = '打开 Gist 工作台';
const restoreLabel = '显示原网页';
const menuId = 'gist-workspace-toggle';
const selectionMenuId = 'gist-workspace-create-selection';
const selectionSample = '  const label = "<Gist> & 你好";\n\tconst value = "😀";\n\n  console.log(label, value);  \n';
const escapedSelection = selectionSample.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

const gistHtml = `<!doctype html><meta charset="utf-8"><meta name="user-login" content="fixture">
  <title>GitHub Gist fixture</title><body><h1>GitHub original</h1><button>Original control</button></body>`;
const listRow = `<div class="gist-snippet"><div class="gist-snippet-meta">
  <a href="/fixture/ac0001"><strong class="css-truncate-target">hello.m</strong></a>
  <p class="f6 color-fg-muted">Fixture MATLAB sample</p></div>
  <span class="blob-code-inner">% MATLAB sample</span></div>`;
const starredRow = `<div class="gist-snippet"><div class="gist-snippet-meta">
  <a href="/other/bc0002"><strong class="css-truncate-target">starred.py</strong></a>
  <p class="f6 color-fg-muted">Starred fixture sample</p></div>
  <span class="blob-code-inner">print("starred")</span></div>`;
const searchRow = `<h2>1 gist result</h2><div class="gist-snippet"><div class="gist-snippet-meta">
  <a href="/other/bc0002"><strong class="css-truncate-target">starred.py</strong></a>
  <p class="f6 color-fg-muted">Public search sample</p></div>
  <span class="blob-code-inner">print("public")</span></div>`;
const detailHtml = `${gistHtml}<main class="gist-content"><div class="gisthead"></div>
  <div class="gist-description">Fixture MATLAB sample</div><a href="/fixture/ac0001/edit">Edit</a>
  <div class="file"><div class="file-info"><a href="#file-0">hello.m</a></div>
  <a href="/fixture/ac0001/raw/hello.m">Raw</a><div class="blob-code-inner">% MATLAB sample</div></div></main>`;
const detailEditHtml = `${gistHtml}<form method="post" action="/fixture/ac0001">
  <input name="authenticity_token" value="fixture">
  <input name="gist[description]" value="Fixture MATLAB sample" maxlength="200">
  <div class="js-gist-files"><div class="js-gist-file">
  <input name="gist[contents][][oid]" value="0">
  <input class="js-gist-filename" value="hello.m">
  <textarea class="js-blob-contents">% MATLAB sample</textarea></div></div></form>`;
const deletedHelperText = '隐藏后，可在扩展或油猴菜单中选择「显示 Gist 悬浮球」。';
const deletedHelperPattern = /扩展或油猴菜单|extension or userscript menu/i;

async function run() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gist-extension-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Gist test fixture', '-keyout', path.join(profile, 'fixture-key.pem'), '-out', path.join(profile, 'fixture-cert.pem')], { stdio: 'ignore' });
  const [key, cert] = await Promise.all(['fixture-key.pem', 'fixture-cert.pem'].map(file => fs.readFile(path.join(profile, file))));
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const trustedFixtureKey = createHash('sha256').update(spki).digest('base64');
  const gistWrites = [];
  const fixtureHits = [];
  let failMdRaw = false;
  let failCopyableRaw = false;
  const lyraLines = Array.from({ length: 98 }, (_, i) => `ext lyra line ${i + 1}`);
  const lyraText = lyraLines.join('\n');
  const truncatedVisible = 'ext visible line 1\next visible line 2';
  const truncatedFull = truncatedVisible + '\nEXT_SW_CDN_301_FULL_BODY';
  const mdRawSource = '# Extension Markdown Raw\n\n```js\nconst extMd = 1;\n```';
  const mdRendered = '<h1>Extension Markdown Preview</h1><p>Fallback preview stays readable</p>';
  const fixture = https.createServer({ key, cert }, (request, response) => {
    const host = (request.headers.host || '').split(':')[0].toLowerCase();
    const url = new URL(request.url, `https://${host}/`);
    fixtureHits.push({ host, pathname: url.pathname });
    if (host === 'site-fixture.test') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.setHeader('Content-Security-Policy', "default-src 'none'");
      response.end('<!doctype html><meta charset="utf-8"><title>Other site</title><h1>Outside GitHub</h1><button>Original control</button>' +
        (request.url === '/selection' ? '<pre id="sample">' + escapedSelection + '</pre>' : ''));
    } else if (host === 'gist.github.com') {
      if (request.method === 'POST') gistWrites.push(request.url);
      if (url.pathname === '/other/bc0003/raw/truncated.txt') {
        response.writeHead(301, { Location: 'https://gist.githubusercontent.com/other/bc0003/raw/b003103/truncated.txt' }).end();
        return;
      }
      if (url.pathname === '/other/bc0005/raw/readme.md') {
        if (failMdRaw) {
          response.writeHead(503, { 'Content-Type': 'text/plain' }).end('Unavailable');
          return;
        }
        response.writeHead(301, { Location: 'https://gist.githubusercontent.com/other/bc0005/raw/b005105/readme.md' }).end();
        return;
      }
      if (url.pathname === '/other/bc0007/raw/retryable.txt') {
        if (failCopyableRaw) {
          response.writeHead(503, { 'Content-Type': 'text/plain' }).end('Unavailable');
          return;
        }
        response.writeHead(301, { Location: 'https://gist.githubusercontent.com/other/bc0007/raw/b007107/retryable.txt' }).end();
        return;
      }
      if (url.pathname === '/other/bc0008/raw/to-login.txt') {
        response.writeHead(302, { Location: 'https://gist.github.com/login' }).end();
        return;
      }
      if (url.pathname === '/other/bc0009/raw/cross-gist.txt') {
        response.writeHead(301, { Location: 'https://gist.githubusercontent.com/evil/cafebabe99/raw/evil.js' }).end();
        return;
      }
      if (url.pathname === '/other/bc0010/raw/third-party.txt') {
        response.writeHead(302, { Location: 'https://site-fixture.test/other/bc0010/raw/third-party.txt' }).end();
        return;
      }
      if (url.pathname === '/other/bc0011/raw/html-body.txt') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<html><body>HTML_NOT_RAW</body></html>');
        return;
      }
      if (url.pathname === '/login') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<html><body>LOGIN_SECRET</body></html>');
        return;
      }
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.setHeader('Content-Security-Policy', "connect-src 'self'");
      if (url.pathname === '/fixture') response.end(gistHtml + listRow);
      else if (url.pathname === '/fixture/starred') response.end(gistHtml + starredRow);
      else if (url.pathname === '/search') response.end(gistHtml + searchRow);
      else if (url.pathname === '/fixture/ac0001') response.end(detailHtml);
      else if (url.pathname === '/fixture/ac0001/edit') response.end(detailEditHtml);
      else if (url.pathname === '/other/bc0003') {
        response.end(`${gistHtml}<main class="gist-content"><div class="gisthead"></div>
          <div class="gist-description">Truncated extension sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">truncated.txt</a></div>
          <a href="/other/bc0003/raw/truncated.txt">Raw</a>
          ${truncatedVisible.split('\n').map(l => `<div class="blob-code-inner">${l}</div>`).join('')}
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`);
      } else if (url.pathname === '/other/bc0004') {
        response.end(`${gistHtml}<main class="gist-content"><div class="gisthead"></div>
          <div class="gist-description">Complete small DOM sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">lyra.txt</a></div>
          <a href="/other/bc0004/raw/lyra.txt">Raw</a>
          ${lyraLines.map(l => `<div class="blob-code-inner">${l}</div>`).join('')}</div></main>`);
      } else if (url.pathname === '/other/bc0005') {
        response.end(`${gistHtml}<main class="gist-content"><div class="gisthead"></div>
          <div class="gist-description">Markdown extension sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">readme.md</a></div>
          <a href="/other/bc0005/raw/readme.md">Raw</a>
          <article class="markdown-body">${mdRendered}</article></div></main>`);
      } else if (url.pathname === '/other/bc0007') {
        response.end(`${gistHtml}<main class="gist-content"><div class="gisthead"></div>
          <div class="gist-description">Retryable visible fallback</div>
          <div class="file"><div class="file-info"><a href="#file-0">retryable.txt</a></div>
          <a href="/other/bc0007/raw/retryable.txt">Raw</a>
          <div class="blob-code-inner">EXT_VISIBLE_FALLBACK</div>
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`);
      } else response.end(gistHtml);
    } else if (host === 'gist.githubusercontent.com') {
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (url.pathname === '/other/bc0003/raw/b003103/truncated.txt') {
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(truncatedFull);
      } else if (url.pathname === '/other/bc0005/raw/b005105/readme.md') {
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(mdRawSource);
      } else if (url.pathname === '/other/bc0007/raw/b007107/retryable.txt') {
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('EXT_RETRY_RECOVERED');
      } else if (url.pathname === '/evil/cafebabe99/raw/evil.js') {
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('HIJACKED_SECRET_BODY');
      } else {
        response.writeHead(404).end();
      }
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  const mapTo = '127.0.0.1:' + fixture.address().port;
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.GIST_CHROMIUM, channel: 'chromium', locale: 'zh-CN', headless: true, viewport: { width: 1440, height: 860 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-proxy-server',
      `--host-resolver-rules=MAP gist.github.com ${mapTo}, MAP gist.githubusercontent.com ${mapTo}, MAP site-fixture.test ${mapTo}, MAP * ~NOTFOUND`,
      `--ignore-certificate-errors-spki-list=${trustedFixtureKey}`],
  });
  try {
    context.setDefaultTimeout(6500);
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const errors = [];
    context.on('page', next => next.on('pageerror', error => errors.push(error.message)));
    const home = context.pages()[0];
    await home.goto(outside + '/docs');
    const homeBall = home.getByRole('button', { name: launchLabel, exact: true });
    await homeBall.waitFor();
    const mark = await homeBall.boundingBox();
    assert.deepEqual([mark.width, mark.height, mark.x + mark.width], [36, 36, 1436], 'CSP should allow the complete right dock styling');
    assert.deepEqual(await homeBall.evaluate(button => {
      const style = getComputedStyle(button);
      return [style.borderRadius, style.backgroundColor, style.opacity];
    }), ['50%', 'rgb(255, 255, 255)', '0.86']);
    await home.waitForFunction(() => {
      const icon = document.querySelector('#gist-workspace-launcher').shadowRoot.querySelector('img');
      return icon.naturalWidth > 0 || !icon.nextElementSibling.hidden;
    });
    assert.equal(await home.getByRole('button', { name: '创建 Gist', exact: true }).isVisible(), false);

    const firstActiveMenu = await readMenuTitle(worker);
    assert.equal(firstActiveMenu, launchLabel);
    await home.evaluate(() => document.querySelector('#gist-workspace-launcher').shadowRoot.querySelector('.gw-main').click());
    assert.equal(context.pages().length, 1, 'A synthetic page click must not open a tab');
    const createShortcut = home.getByRole('button', { name: '创建 Gist', exact: true });
    const settings = home.getByRole('button', { name: '控制面板', exact: true });
    const center = [mark.x + mark.width / 2, mark.y + mark.height / 2];
    await home.mouse.move(...center);
    await home.waitForTimeout(150);
    assert.equal(await createShortcut.isVisible(), false, 'Short hover must not reveal shortcuts');
    assert.equal(await homeBall.evaluate(button => getComputedStyle(button, '::after').visibility), 'hidden', 'Short hover must not expose the tooltip');
    await home.mouse.move(5, 5);
    await home.waitForTimeout(520);
    assert.equal(await settings.isVisible(), false, 'Leaving early must cancel reveal');
    const entered = Date.now();
    await home.mouse.move(...center);
    await createShortcut.waitFor();
    assert(Date.now() - entered >= 485, 'The shortcuts should wait ~500 ms before hovering opens them');
    await home.waitForFunction(() => {
      const button = document.querySelector('#gist-workspace-launcher').shadowRoot.querySelector('.gw-main');
      return getComputedStyle(button, '::after').visibility === 'visible';
    });
    assert(Date.now() - entered >= 785, 'The main tooltip should wait ~800 ms');
    assert.equal(await homeBall.evaluate(button => getComputedStyle(button, '::after').backgroundColor), 'rgb(41, 43, 37)');
    const logoCenter = await homeBall.locator('img:visible, .gw-icon-fallback:visible').evaluate(icon => {
      const box = icon.getBoundingClientRect();
      return box.x + box.width / 2;
    });
    for (const button of [createShortcut, settings]) {
      assert.deepEqual(await button.evaluate(node => {
        const icon = node.firstElementChild;
        const style = getComputedStyle(icon);
        const iconBox = icon.getBoundingClientRect();
        return [getComputedStyle(node).backgroundColor, style.backgroundColor, style.color, iconBox.x + iconBox.width / 2];
      }), ['rgb(255, 255, 255)', 'rgb(230, 255, 80)', 'rgb(23, 27, 12)', logoCenter]);
    }
    const createBox = await createShortcut.boundingBox();
    const settingsBox = await settings.boundingBox();
    assert.deepEqual([createBox.width, createBox.height, createBox.y - mark.y, settingsBox.y - mark.y], [36, 36, -46, 46]);
    assert.deepEqual(await createShortcut.evaluate(button => {
      const icon = button.firstElementChild.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return [icon.x + icon.width / 2 - box.x - box.width / 2, icon.y + icon.height / 2 - box.y - box.height / 2];
    }), [0, 0], 'The plus glyph should be centered in its button');
    await home.mouse.move(5, 5);
    const left = Date.now();
    await settings.waitFor({ state: 'hidden' });
    assert(Date.now() - left >= 250, 'The shortcuts should wait ~160 ms and fade out for ~110 ms');
    await home.mouse.move(...center);
    await settings.waitFor();
    await home.mouse.move(settingsBox.x + 10, settingsBox.y - 5, { steps: 12 });
    await home.waitForTimeout(200);
    assert.equal(await settings.isVisible(), true, 'Crossing the gap should keep the shortcuts open');
    await settings.click();
    const panel = home.getByRole('dialog', { name: '控制面板' });
    await panel.waitFor();
    assert((await panel.boundingBox()).x < mark.x);
    assert.equal(await panel.evaluate(card => getComputedStyle(card).backgroundColor), 'rgb(255, 255, 255)');
    await verifyControlPanel(panel, { english: false, checked: true });
    const shouldHide = panel.getByRole('switch', { name: '显示悬浮球' });
    await home.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });
    await home.mouse.move(5, 5);
    await home.getByText('Original control', { exact: true }).click();
    await settings.waitFor({ state: 'hidden' });
    await home.keyboard.press('Tab');
    assert.equal(await homeBall.evaluate(button => button.matches(':focus-visible')), true);
    assert.equal(await createShortcut.isVisible(), true, 'Keyboard focus should reveal shortcuts immediately');

    const another = await context.newPage();
    await another.goto(outside + '/other');
    const otherBall = another.getByRole('button', { name: launchLabel, exact: true });
    await otherBall.waitFor();
    await home.bringToFront();
    await home.mouse.move(...center);
    await home.mouse.down();
    await home.mouse.move(820, center[1], { steps: 10 });
    let moving = await homeBall.boundingBox();
    assert.deepEqual([moving.x, moving.width, moving.height], [802, 36, 36], 'A horizontal drag should detach a round orb');
    await home.mouse.move(420, 530, { steps: 12 });
    moving = await homeBall.boundingBox();
    assert.deepEqual([moving.x, moving.y], [402, 512]);
    assert.equal(await settings.isVisible(), false, 'Dragging should hide shortcuts');
    await home.mouse.up();
    const docked = await homeBall.boundingBox();
    assert.deepEqual([docked.x, docked.y], [4, 512], 'Release should snap to the nearer left edge at the dropped height');
    assert.equal(context.pages().length, 2, 'Release should not also open the workspace');
    await another.waitForFunction(() => {
      const orb = document.querySelector('#gist-workspace-launcher')?.shadowRoot.querySelector('.gw-main');
      const box = orb?.getBoundingClientRect();
      return box?.left === 4 && box.top === 512;
    });
    await home.setViewportSize({ width: 720, height: 300 });
    await home.waitForFunction(() => {
      const orb = document.querySelector('#gist-workspace-launcher').shadowRoot.querySelector('.gw-main');
      const box = orb.getBoundingClientRect();
      return box.left === 4 && box.bottom <= innerHeight - 4;
    });
    const resized = await homeBall.boundingBox();
    await home.mouse.move(resized.x + 18, resized.y + 18);
    await home.mouse.down();
    await home.mouse.move(719, 298, { steps: 10 });
    await home.mouse.up();
    const right = await homeBall.boundingBox();
    assert.deepEqual([right.x + right.width, right.y + right.height], [716, 296], 'Right and bottom bounds allow the complete orb');
    await home.setViewportSize({ width: 1440, height: 860 });
    await home.waitForFunction(() => {
      const orb = document.querySelector('#gist-workspace-launcher').shadowRoot.querySelector('.gw-main');
      return orb.getBoundingClientRect().right === innerWidth - 4;
    });
    const restored = await homeBall.boundingBox();
    await homeBall.hover();
    await settings.click();
    await shouldHide.click();
    await homeBall.waitFor({ state: 'hidden' });
    await otherBall.waitFor({ state: 'hidden' });
    assert.equal(await shouldHide.getAttribute('aria-checked'), 'false');
    await shouldHide.click();
    await homeBall.waitFor();
    await otherBall.waitFor();
    await shouldHide.click();
    await homeBall.waitFor({ state: 'hidden' });
    await another.reload();
    await another.locator('#gist-workspace-launcher').waitFor({ state: 'attached' });
    assert.equal(await otherBall.isVisible(), false);
    await worker.evaluate(async () => handleActionClick((await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]));
    await homeBall.waitFor();
    await otherBall.waitFor();
    assert.equal(context.pages().length, 2, 'Showing a hidden launcher should leave existing tabs alone');
    assert.deepEqual(await otherBall.boundingBox(), restored, 'Both the dock side and height should survive reload');

    await another.bringToFront();
    const touch = await context.newCDPSession(another);
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    const touchBox = await otherBall.boundingBox();
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: touchBox.x + 19, y: touchBox.y + 18 }],
    });
    const touchSettings = another.getByRole('button', { name: '控制面板', exact: true });
    await touchSettings.waitFor();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await touchSettings.isVisible(), true, 'Touch shortcuts should stay open after a long press');
    assert.equal(context.pages().length, 2, 'Long press should not also open the workspace');
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 10, y: 10 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touchSettings.waitFor({ state: 'hidden' });
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await touch.detach();

    await home.bringToFront();
    const [library] = await Promise.all([context.waitForEvent('page'), homeBall.click()]);
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    await library.getByText('Fixture MATLAB sample', { exact: true }).waitFor();
    assert.equal(library.url(), 'https://gist.github.com/discover');
    assert.equal(home.url(), outside + '/docs');
    await checkPreferences(worker, library, home);
    await checkFabLayout(library);
    await worker.evaluate(() => chrome.storage.local.set({ locale: 'en', theme: 'light' }));
    await library.reload();
    await library.getByRole('heading', { name: 'Library', exact: true }).waitFor();
    assert.equal(await library.locator('.workspace-close').getAttribute('aria-label'), 'Show original page');
    assert.equal(await library.locator('.workspace-close').getAttribute('title'), 'Show original page');
    assert.equal(await library.locator('dialog[open]').getAttribute('data-theme'), 'light');
    await worker.evaluate(() => chrome.storage.local.remove(['locale', 'theme']));
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(await library.locator('.workspace-close').getAttribute('aria-label'), restoreLabel);
    assert.equal(await library.locator('.workspace-close').getAttribute('title'), restoreLabel);
    await library.locator('dialog[open][data-theme="dark"]').waitFor();

    await checkBidirectionalRouting(library);

    await another.bringToFront();
    await otherBall.hover();
    const [editor] = await Promise.all([context.waitForEvent('page'), another.getByRole('button', { name: '创建 Gist', exact: true }).click()]);
    await editor.getByRole('textbox', { name: '文件内容' }).waitFor();
    await editor.getByRole('heading', { name: 'Gist 描述…', exact: true }).waitFor();
    await editor.getByRole('button', { name: '代码 1.txt', exact: true }).waitFor();
    assert.equal(await editor.locator('#gist-title').getAttribute('placeholder'), 'Gist 描述…');
    assert.equal(editor.url(), 'https://gist.github.com/');

    await library.goto(nativeGist);
    await library.getByRole('heading', { name: 'GitHub original', exact: true }).waitFor();
    await library.bringToFront();
    await library.getByRole('button', { name: launchLabel, exact: true }).waitFor();
    const activeMark = library.locator('.gw-active-mark');
    await activeMark.waitFor({ state: 'hidden' });
    assert.equal(await readMenuTitle(worker), launchLabel);
    await invokeMenu(worker, menuId);
    await library.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
    await activeMark.waitFor();
    assert.deepEqual(await activeMark.evaluate(mark => {
      const { width, height, right, bottom, borderRadius, backgroundColor } = getComputedStyle(mark);
      return [width, height, right, bottom, borderRadius, backgroundColor];
    }), ['11px', '11px', '7px', '4px', '50%', 'rgb(104, 205, 82)']);
    const activeBall = library.getByRole('button', { name: '关闭 Gist 工作台', pressed: true, exact: true });
    const activeBox = await activeBall.boundingBox();
    await library.mouse.move(activeBox.x + 19, activeBox.y + 18);
    await library.mouse.down();
    await library.mouse.move(activeBox.x - 50, activeBox.y + 18);
    assert.deepEqual(await activeMark.evaluate(mark => {
      const { right, bottom } = getComputedStyle(mark);
      return [right, bottom];
    }), ['2px', '2px']);
    await library.mouse.up();
    assert.equal(await readMenuTitle(worker), restoreLabel);
    await invokeMenu(worker, menuId);
    await library.getByRole('heading', { name: 'GitHub original', exact: true }).waitFor();
    await activeMark.waitFor({ state: 'hidden' });
    assert.equal(library.url(), nativeGist);
    assert.equal(await library.title(), 'GitHub Gist fixture');
    assert.equal(await readMenuTitle(worker), launchLabel);

    await another.bringToFront();
    const [openedFromMenu] = await Promise.all([context.waitForEvent('page'), invokeMenu(worker, menuId)]);
    await openedFromMenu.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(openedFromMenu.url(), 'https://gist.github.com/discover');
    assert.equal(another.url(), outside + '/other');

    await checkSelectionMenu(context, worker, editor);
    await checkExtensionRawCspAndSecurity(context, worker, {
      fixtureHits,
      lyraText,
      truncatedFull,
      setFailMdRaw: value => { failMdRaw = value; },
      setFailCopyableRaw: value => { failCopyableRaw = value; },
    });
    assert.deepEqual(gistWrites, [], 'The selection action must not submit anything to GitHub');
    assert.deepEqual(errors, []);
    console.log('PASS: live themes, locales, cross-tab updates, MV3 menus, selected text and unsaved draft protection, strict-CSP launcher, dock and tooltip styles, hover and collapse timing, keyboard navigation, drag and snap, touch long press, global hide/restore, tab routing, SW Raw proxy under CSP+301, SW whitelist security and P1 UX.');
  } catch (error) {
    for (const page of context.pages()) {
      console.error(page.url(), (await page.locator('html').ariaSnapshot({ timeout: 1000 }).catch(() => '')).slice(0, 1100));
    }
    throw error;
  } finally {
    await context.close();
    fixture.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}

async function verifyControlPanel(panel, { english, checked }) {
  const header = english ? 'Control panel' : '控制面板';
  const dismissLabel = english ? 'Close control panel' : '关闭控制面板';
  const switchLabel = english ? 'Show floating orb' : '显示悬浮球';
  assert.equal(await panel.locator('.gw-panel-header span').textContent(), header);
  const dismiss = panel.getByRole('button', { name: dismissLabel, exact: true });
  assert.equal(await dismiss.textContent(), '×');
  assert.deepEqual(await panel.locator('.gw-choice').allTextContents(),
    english ? ['中文', 'English', 'System', 'Light', 'Dark'] : ['中文', 'English', '跟随系统', '浅色', '深色']);
  const toggle = panel.getByRole('switch', { name: switchLabel, exact: true });
  assert.equal(await toggle.getAttribute('aria-checked'), String(checked));
  const text = await panel.textContent();
  assert(!text.includes(deletedHelperText), 'Deleted Chinese hide helper text must not be rendered');
  assert(!deletedHelperPattern.test(text), 'Deleted hide helper text must not be rendered');
  assert.equal(await panel.locator('p:visible').count(), 0);
}

async function checkPreferences(worker, library, home) {
  // Observe real background updates without explicitly requesting a menu refresh.
  await worker.evaluate(() => {
    const update = chrome.contextMenus.update;
    globalThis.menuTitles = {};
    chrome.contextMenus.update = async (id, properties) => {
      await update(id, properties);
      menuTitles[id] = properties.title;
    };
    globalThis.stopMenuObserver = () => { chrome.contextMenus.update = update; };
  });
  async function verifyMenus(english, orbVisible = true) {
    const expected = {
      [menuId]: english ? 'Show original page' : restoreLabel,
      [selectionMenuId]: english ? 'Create Gist from selection' : '从选区创建 Gist',
      'gist-workspace-launcher': english
        ? (orbVisible ? 'Hide Gist floating orb' : 'Show Gist floating orb')
        : (orbVisible ? '隐藏 Gist 悬浮球' : '显示 Gist 悬浮球'),
      title: english
        ? (orbVisible ? 'Gist Workspace' : 'Show Gist floating orb')
        : (orbVisible ? 'Gist 工作台' : '显示 Gist 悬浮球'),
    };
    const actual = await worker.evaluate(async expected => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const observed = { ...menuTitles, title: await chrome.action.getTitle({}) };
        if (Object.keys(expected).every(key => observed[key] === expected[key])) return observed;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      return menuTitles;
    }, expected);
    assert.deepEqual(actual, expected);
  }
  const top = library.locator('.preferences-menu');
  const topTrigger = top.locator('summary');
  const topPanel = top.locator('> .gw-panel');
  const dialog = library.locator('dialog[open]').first();
  const panel = library.locator('#gw-control-panel');
  const workspace = library.locator('#gist-workspace-extension');
  const external = home.locator('#gist-workspace-launcher');
  const workspaceOrb = library.locator('.gw-main');
  const homeOrb = home.locator('.gw-main');
  async function verifyTheme(scheme) {
    const dark = scheme === 'dark';
    const expectedBg = dark ? 'rgb(24, 26, 24)' : 'rgb(255, 255, 255)';
    await library.locator('#gist-workspace-extension[data-theme="' + scheme + '"]').waitFor({ state: 'attached' });
    assert.equal(await workspace.evaluate(el => getComputedStyle(el).colorScheme), scheme);
    assert.deepEqual(await dialog.evaluate(el => [getComputedStyle(el).colorScheme, getComputedStyle(el).backgroundColor]),
      [scheme, dark ? 'rgb(16, 17, 16)' : 'rgb(245, 246, 242)']);
    for (const candidate of [panel, topPanel]) {
      assert.deepEqual(await candidate.evaluate(el => [el.dataset.theme, getComputedStyle(el).colorScheme, getComputedStyle(el).backgroundColor]),
        [scheme, scheme, expectedBg]);
    }
  }
  await library.bringToFront();
  assert.equal(await topTrigger.getAttribute('aria-label'), '控制面板');
  await library.emulateMedia({ colorScheme: 'light' });
  await verifyTheme('light');
  await library.emulateMedia({ colorScheme: 'dark' });
  await verifyTheme('dark');
  await library.emulateMedia({ reducedMotion: 'reduce' });
  await topTrigger.press('Enter');
  await topPanel.waitFor();
  assert.equal(await topPanel.evaluate(el => getComputedStyle(el).animationName), 'none');
  assert.equal(await workspaceOrb.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  await verifyControlPanel(topPanel, { english: false, checked: true });
  await topPanel.getByRole('button', { name: '浅色', exact: true }).click();
  await verifyTheme('light');
  await topPanel.getByRole('button', { name: 'English', exact: true }).click();
  await library.getByRole('heading', { name: 'Library', exact: true }).waitFor();
  assert.equal(await topTrigger.getAttribute('aria-label'), 'Control panel');
  await verifyControlPanel(topPanel, { english: true, checked: true });
  assert.equal(await library.title(), 'Gist Workspace');
  assert.equal(await library.locator('#library-query').getAttribute('placeholder'), 'Search by title, filename, language or tag');
  assert.equal(await library.locator('#library-tag').getAttribute('placeholder'), 'Filter by tag');
  await home.getByRole('button', { name: 'Open Gist Workspace' }).waitFor();
  await verifyMenus(true, true);

  // Toggling "Show floating orb" in top-right panel syncs orb visibility, orb panel, close button, menus, and other tabs.
  const closeButton = library.locator('.workspace-close');
  assert.equal(await closeButton.getAttribute('aria-label'), 'Show original page');
  assert.equal(await closeButton.getAttribute('title'), 'Show original page');
  const topToggleEn = topPanel.getByRole('switch', { name: 'Show floating orb', exact: true });
  await topToggleEn.click();
  await workspaceOrb.waitFor({ state: 'hidden' });
  await homeOrb.waitFor({ state: 'hidden' });
  await closeButton.waitFor();
  assert.equal(await topToggleEn.getAttribute('aria-checked'), 'false');
  assert.equal(await panel.locator('.gw-visibility').getAttribute('aria-checked'), 'false');
  await verifyMenus(true, false);
  await topToggleEn.click();
  await workspaceOrb.waitFor();
  await homeOrb.waitFor();
  await closeButton.waitFor({ state: 'hidden' });
  assert.equal(await topToggleEn.getAttribute('aria-checked'), 'true');
  assert.equal(await panel.locator('.gw-visibility').getAttribute('aria-checked'), 'true');
  await verifyMenus(true, true);

  // Close button hides on desktop/split viewports (>= 551px) when the floating orb is visible,
  // reappears when the orb is hidden, and remains visible on mobile viewports (<= 550px) even with the orb visible.
  const originalViewport = library.viewportSize();
  try {
    for (const width of [1280, 1000, 551]) {
      await library.setViewportSize({ width, height: 800 });
      await workspaceOrb.waitFor();
      await closeButton.waitFor({ state: 'hidden' });
    }
    await library.setViewportSize({ width: 1000, height: 800 });
    await topToggleEn.click();
    await workspaceOrb.waitFor({ state: 'hidden' });
    await closeButton.waitFor();
    await topToggleEn.click();
    await workspaceOrb.waitFor();
    await closeButton.waitFor({ state: 'hidden' });

    await library.setViewportSize({ width: 550, height: 800 });
    await workspaceOrb.waitFor();
    await closeButton.waitFor();
  } finally {
    await library.setViewportSize(originalViewport);
  }
  await closeButton.waitFor({ state: 'hidden' });

  // Clicking the × dismiss button inside top-right panel closes dropdown and restores focus to trigger.
  await topPanel.getByRole('button', { name: 'Close control panel', exact: true }).click();
  await topPanel.waitFor({ state: 'hidden' });
  assert.equal(await top.evaluate(el => el.open), false);
  assert.equal(await topTrigger.evaluate(node => node.getRootNode().activeElement === node), true);
  assert.equal(await dialog.isVisible(), true);

  await topTrigger.click();
  await topPanel.waitFor();
  await topPanel.getByRole('button', { name: 'Dark', exact: true }).click();
  await verifyTheme('dark');
  await home.locator('#gist-workspace-launcher[data-theme="dark"]').waitFor({ state: 'attached' });
  assert.equal(await external.locator('.gw-main').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(24, 26, 24)');
  await topPanel.getByRole('button', { name: '中文', exact: true }).click();
  await verifyMenus(false, true);
  assert.equal(await topTrigger.getAttribute('aria-label'), '控制面板');
  assert.equal(await closeButton.getAttribute('aria-label'), restoreLabel);
  assert.equal(await closeButton.getAttribute('title'), restoreLabel);
  await verifyControlPanel(topPanel, { english: false, checked: true });
  await library.keyboard.press('Escape');
  await topPanel.waitFor({ state: 'hidden' });
  assert.equal(await dialog.isVisible(), true);

  // When the floating orb is hidden on desktop width, the top-right close button is visible and closes the workspace.
  try {
    await library.setViewportSize({ width: 1000, height: 800 });
    await worker.evaluate(() => chrome.storage.local.set({ launcherVisible: false }));
    await workspaceOrb.waitFor({ state: 'hidden' });
    await closeButton.waitFor();
    await closeButton.click();
    await dialog.waitFor({ state: 'hidden' });
    await invokeMenu(worker, menuId);
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(await dialog.isVisible(), true);
  } finally {
    await worker.evaluate(() => chrome.storage.local.set({ launcherVisible: true }));
    await library.setViewportSize(originalViewport);
  }
  await workspaceOrb.waitFor();
  await closeButton.waitFor({ state: 'hidden' });

  // Floating-orb control panel has identical controls and syncs back to top-right panel.
  await workspaceOrb.hover();
  await library.locator('.gw-settings').click();
  await panel.waitFor();
  await verifyControlPanel(panel, { english: false, checked: true });
  await panel.getByRole('button', { name: 'English', exact: true }).click();
  await verifyControlPanel(panel, { english: true, checked: true });
  await verifyMenus(true, true);
  assert.equal(await workspaceOrb.getAttribute('aria-label'), 'Close Gist Workspace');
  assert.deepEqual(await library.locator('.nav-item').allTextContents(), ['Create', 'Library', 'My Gists', 'Starred']);
  await panel.getByRole('button', { name: 'System', exact: true }).click();
  await library.emulateMedia({ colorScheme: 'light' });
  await verifyTheme('light');
  await library.emulateMedia({ colorScheme: 'dark' });
  await verifyTheme('dark');
  await panel.getByRole('button', { name: '中文', exact: true }).click();
  await verifyControlPanel(panel, { english: false, checked: true });
  await verifyMenus(false, true);
  await home.getByRole('button', { name: launchLabel }).waitFor();
  assert.equal(await library.title(), 'Gist 工作台');
  assert.equal(await library.locator('#library-query').getAttribute('placeholder'), '搜索标题、文件名、语言或标签');
  assert.deepEqual(await worker.evaluate(() => chrome.storage.local.get(['theme', 'locale'])), { theme: 'system', locale: 'zh-CN' });
  await library.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  await worker.evaluate(() => stopMenuObserver());
}

async function checkBidirectionalRouting(page) {
  const openOrb = () => page.getByRole('button', { name: launchLabel, exact: true });
  const closeOrb = () => page.getByRole('button', { name: '关闭 Gist 工作台', pressed: true, exact: true });

  // Starting open on /discover in 代码库 → switch to 我的 Gist → close via floating orb → /fixture
  await page.getByRole('button', { name: '我的 Gist', exact: true }).click();
  await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
  await Promise.all([page.waitForURL('https://gist.github.com/fixture'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /fixture → lands on 我的 Gist → switch to 我的收藏 → close → /fixture/starred
  await openOrb().click();
  await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await page.getByRole('button', { name: '打开 Starred fixture sample', exact: true }).waitFor();
  await Promise.all([page.waitForURL('https://gist.github.com/fixture/starred'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /fixture/starred → lands on 我的收藏 → switch to 创建 → close → /
  await openOrb().click();
  await page.getByRole('heading', { name: '我的收藏', exact: true }).waitFor();
  await page.getByRole('button', { name: '打开 Starred fixture sample', exact: true }).waitFor();
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
  await Promise.all([page.waitForURL('https://gist.github.com/'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on / → lands on Create view → switch to 代码库 + public search → close → /search?q=fixture
  await openOrb().click();
  await page.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
  await page.locator('#library-query').fill('fixture');
  await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
  await page.getByRole('button', { name: '打开 Public search sample', exact: true }).waitFor();
  await Promise.all([page.waitForURL('https://gist.github.com/search?q=fixture'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /search?q=fixture → lands on 代码库 with public search active → clear → close → /discover
  await openOrb().click();
  await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
  await page.getByRole('button', { name: '打开 Public search sample', exact: true }).waitFor();
  assert.equal(await page.locator('#library-query').inputValue(), 'fixture');
  await page.getByRole('button', { name: '清除搜索', exact: true }).click();
  await page.getByText('Fixture MATLAB sample', { exact: true }).waitFor();
  await Promise.all([page.waitForURL('https://gist.github.com/discover'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /discover → open detail → close → /fixture/ac0001 → reopen → detail → edit → close → /fixture/ac0001/edit → reopen → edit
  await openOrb().click();
  await page.getByRole('button', { name: '打开 Fixture MATLAB sample', exact: true }).click();
  await page.getByRole('button', { name: 'hello.m', exact: true }).waitFor();
  await Promise.all([page.waitForURL('https://gist.github.com/fixture/ac0001'), closeOrb().click()]);
  await openOrb().waitFor();

  await openOrb().click();
  await page.getByRole('button', { name: 'hello.m', exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
  await Promise.all([page.waitForURL('https://gist.github.com/fixture/ac0001/edit'), closeOrb().click()]);
  await openOrb().waitFor();

  await openOrb().click();
  await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
  await closeOrb().click();
  await openOrb().waitFor();
  assert.equal(page.url(), 'https://gist.github.com/fixture/ac0001/edit');

  // Global /starred and /forked both map to Code Library (not My Starred / My Gists).
  for (const globalPath of ['/starred', '/forked']) {
    await page.goto('https://gist.github.com' + globalPath);
    await openOrb().click();
    await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    await Promise.all([page.waitForURL('https://gist.github.com/discover'), closeOrb().click()]);
    await openOrb().waitFor();
  }
}

function invokeMenu(worker, id) {
  return invokeContextMenu(worker, { menuItemId: id });
}

function invokeContextMenu(worker, info) {
  return worker.evaluate(async menuInfo => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return handleMenuClick(menuInfo, tab);
  }, info);
}

async function checkSelectionMenu(browser, worker, existingDraft) {
  const textbox = page => page.getByRole('textbox', { name: '文件内容', exact: true });
  await existingDraft.bringToFront();
  await textbox(existingDraft).fill('unsaved text in the original draft');
  await textbox(existingDraft).evaluate(node => node.setSelectionRange(0, 12));
  await textbox(existingDraft).click({ button: 'right' });
  const [fromDraft] = await Promise.all([
    browser.waitForEvent('page'),
    invokeContextMenu(worker, { menuItemId: selectionMenuId, selectionText: 'unsaved text' }),
  ]);
  await textbox(fromDraft).waitFor();
  assert.equal(await textbox(fromDraft).inputValue(), 'unsaved text');
  assert.equal(await textbox(existingDraft).inputValue(), 'unsaved text in the original draft');
  await fromDraft.getByRole('button', { name: '取消', exact: true }).click();
  await fromDraft.getByRole('dialog', { name: '放弃未保存的修改？' }).waitFor();

  const source = await browser.newPage();
  await source.goto(outside + '/selection');
  await source.locator('#sample').evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await source.locator('#sample').click({ button: 'right' });
  const compact = selectionSample.trim().replace(/\s+/g, ' ');
  const [fromPage] = await Promise.all([
    browser.waitForEvent('page'),
    invokeContextMenu(worker, { menuItemId: selectionMenuId, selectionText: compact }),
  ]);
  await textbox(fromPage).waitFor();
  assert.equal(await textbox(fromPage).inputValue(), selectionSample, 'Source whitespace and Unicode must survive browser normalization');
  assert.equal(await textbox(fromPage).evaluate(node => node.getRootNode().activeElement === node), true);
  assert.equal(fromPage.url(), 'https://gist.github.com/');
  await fromPage.getByRole('radio', { name: 'Secret', exact: true }).check();
  await textbox(fromPage).fill(selectionSample + '// edited');
  assert.equal(await textbox(fromPage).inputValue(), selectionSample + '// edited');

  await source.bringToFront();
  await source.evaluate(() => getSelection().removeAllRanges());
  await source.locator('#sample').click({ button: 'right' });
  const tabCount = browser.pages().length;
  await invokeContextMenu(worker, { menuItemId: selectionMenuId, selectionText: ' \t\n ' });
  assert.equal(browser.pages().length, tabCount, 'A whitespace-only selection must not create a tab');
}

function readMenuTitle(worker) {
  return worker.evaluate(async () => {
    const observed = new Map();
    const update = chrome.contextMenus.update;
    chrome.contextMenus.update = (...args) => {
      const result = update(...args);
      if (args[0] === 'gist-workspace-toggle') observed.set(args[0], result.then(() => args[1].title));
      return result;
    };
    try {
      for (let attempt = 0; attempt < 5 && !observed.has('gist-workspace-toggle'); attempt++) {
        await refreshMenus();
      }
      return await observed.get('gist-workspace-toggle');
    } finally {
      chrome.contextMenus.update = update;
    }
  });
}

async function checkExtensionRawCspAndSecurity(context, worker, { fixtureHits, lyraText, truncatedFull, setFailMdRaw, setFailCopyableRaw }) {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://gist.github.com' });
  const page = await context.newPage();
  const pageRawRequests = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/raw/') || url.startsWith('https://gist.githubusercontent.com/')) {
      pageRawRequests.push(url);
    }
  });

  await worker.evaluate(() => {
    const origFetch = self.fetch;
    globalThis.__swFetchLog = [];
    self.fetch = function(input, init) {
      globalThis.__swFetchLog.push(typeof input === 'string' ? input : input?.url);
      return origFetch.call(this, input, init);
    };
    globalThis.__restoreSwFetch = () => { self.fetch = origFetch; };
  });

  try {
    // 1. Direct SW whitelist & security checks: sender validation, invalid paths, cross-gist/login/third-party redirects, HTML rejection.
    const senderChecks = await worker.evaluate(() => ({
      valid: isAllowedRawSender({ tab: { id: 1 }, frameId: 0, origin: 'https://gist.github.com' }),
      wrongOrigin: isAllowedRawSender({ tab: { id: 1 }, frameId: 0, origin: 'https://site-fixture.test' }),
      subframe: isAllowedRawSender({ tab: { id: 1 }, frameId: 1, origin: 'https://gist.github.com' }),
      noTab: isAllowedRawSender({ frameId: 0, origin: 'https://gist.github.com' }),
    }));
    assert.deepEqual(senderChecks, { valid: true, wrongOrigin: false, subframe: false, noTab: false });

    const hitsBeforeInvalid = fixtureHits.length;
    const invalidPaths = [
      '/login',
      '/fixture/ac0001/edit',
      '//site-fixture.test/other/bc0003/raw/truncated.txt',
      'https://gist.githubusercontent.com/other/bc0003/raw/truncated.txt',
      'http://gist.github.com/other/bc0003/raw/truncated.txt',
      '/other/bc0003/raw/../edit',
      '/other/bc0003/raw/..%2Fedit',
      '/other/bc0003/raw/truncated.txt?extra=1',
      '/other/bc0003/raw/truncated.txt#frag',
      '\\evil\\path',
    ];
    for (const badPath of invalidPaths) {
      const result = await worker.evaluate(path => handleFetchRaw({ path, requestId: 'bad-' + path }, 1), badPath);
      assert.deepEqual(result, { error: 'invalid' }, `Background must reject invalid raw path: ${badPath}`);
    }
    assert.equal(fixtureHits.length, hitsBeforeInvalid, 'Invalid raw paths must not trigger any network request');

    for (const [badRawPath, label] of [
      ['/other/bc0008/raw/to-login.txt', 'redirect to /login'],
      ['/other/bc0009/raw/cross-gist.txt', 'cross-gist CDN redirect'],
      ['/other/bc0010/raw/third-party.txt', 'third-party redirect'],
      ['/other/bc0011/raw/html-body.txt', 'HTML response on raw URL'],
    ]) {
      const result = await worker.evaluate(path => handleFetchRaw({ path, requestId: 'sec-' + path }, 1), badRawPath);
      assert.deepEqual(result, { error: 'unexpected' }, `Background must reject ${label}`);
      assert.equal('text' in result, false, `Rejected ${label} must not leak body text`);
    }

    // 2. Real CSP + 301 redirect through SW channel (and NOT content script).
    await page.goto('https://gist.github.com/other/bc0003');
    const pageFetchBlocked = await page.evaluate(async () => {
      try {
        await fetch('https://gist.github.com/other/bc0003/raw/truncated.txt', {
          mode: 'cors', credentials: 'omit', cache: 'no-store',
        });
        return false;
      } catch {
        return true;
      }
    });
    assert.equal(pageFetchBlocked, true, 'Page fetch following 301 to gist.githubusercontent.com must be blocked by CSP');
    pageRawRequests.length = 0;
    await worker.evaluate(() => { globalThis.__swFetchLog.length = 0; });

    await page.getByRole('button', { name: launchLabel, exact: true }).click();
    await page.locator('.detail-source').filter({ hasText: 'EXT_SW_CDN_301_FULL_BODY' }).waitFor();
    assert.equal(await page.locator('.editor-notice').count(), 0);
    assert.deepEqual(pageRawRequests, [], 'Extension content script must NOT fetch Raw directly');
    const swUrls = await worker.evaluate(() => [...globalThis.__swFetchLog]);
    assert(swUrls.includes('https://gist.github.com/other/bc0003/raw/truncated.txt'), 'Extension Raw fetch must go through background SW');
    assert(fixtureHits.some(hit => hit.host === 'gist.githubusercontent.com' && hit.pathname === '/other/bc0003/raw/b003103/truncated.txt'));
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), truncatedFull);

    // 3. P1: Small complete DOM text file (lyra.txt, 98 lines) skips Raw completely, copyable, no error.
    await worker.evaluate(() => { globalThis.__swFetchLog.length = 0; });
    pageRawRequests.length = 0;
    const hitsBeforeLyra = fixtureHits.length;
    await page.goto('https://gist.github.com/other/bc0004');
    await page.getByRole('button', { name: launchLabel, exact: true }).click();
    await page.locator('.detail-source').filter({ hasText: 'ext lyra line 98' }).waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.editor-notice').count(), 0);
    assert.deepEqual(await worker.evaluate(() => [...globalThis.__swFetchLog]), [], 'Complete DOM text file must skip SW Raw fetch');
    assert.deepEqual(pageRawRequests, []);
    assert.equal(fixtureHits.slice(hitsBeforeLyra).filter(hit => hit.pathname.includes('/raw/')).length, 0);
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), lyraText);

    // 4. P1: Markdown Gist (only .markdown-body) stays readable when Raw fails, recovers source via SW on Retry.
    setFailMdRaw(true);
    await page.goto('https://gist.github.com/other/bc0005');
    await page.getByRole('button', { name: launchLabel, exact: true }).click();
    await page.locator('.retry-raw').waitFor();
    await page.locator('.editor-body').filter({ hasText: 'Extension Markdown Preview' }).waitFor();
    setFailMdRaw(false);
    await worker.evaluate(() => { globalThis.__swFetchLog.length = 0; });
    await page.locator('.retry-raw').click();
    await page.locator('.detail-source').filter({ hasText: 'const extMd = 1;' }).waitFor();
    assert.equal(await page.locator('.retry-raw').count(), 0);
    assert((await worker.evaluate(() => [...globalThis.__swFetchLog])).includes('https://gist.github.com/other/bc0005/raw/readme.md'));

    // 5. P1: Raw failure with visibleCode still allows Copy and Retry recovers via SW.
    setFailCopyableRaw(true);
    await page.goto('https://gist.github.com/other/bc0007');
    await page.getByRole('button', { name: launchLabel, exact: true }).click();
    await page.locator('.retry-raw').waitFor();
    assert.match(await page.locator('.detail-source').textContent(), /EXT_VISIBLE_FALLBACK/);
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'EXT_VISIBLE_FALLBACK');
    setFailCopyableRaw(false);
    await page.locator('.retry-raw').click();
    await page.locator('.detail-source').filter({ hasText: 'EXT_RETRY_RECOVERED' }).waitFor();
    assert.equal(await page.locator('.retry-raw').count(), 0);
  } finally {
    await worker.evaluate(() => { globalThis.__restoreSwFetch?.(); }).catch(() => {});
    await page.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
