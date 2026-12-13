const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const https = require('node:https');
const { createHash, X509Certificate } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.GIST_PLAYWRIGHT || 'playwright');

const extension = path.join(__dirname, '../dist/extension');
const outside = 'https://site-fixture.test';
const nativeGist = 'https://gist.github.com/?source=fixture#native-anchor';
const launchLabel = '打开 Gist 工作台';
const restoreLabel = '显示原网页';
const menuId = 'gist-workspace-toggle';

const gistHtml = `<!doctype html><meta charset="utf-8"><meta name="user-login" content="fixture">
  <title>GitHub Gist fixture</title><body><h1>GitHub original</h1><button>Original control</button></body>`;
const listRow = `<div class="gist-snippet"><div class="gist-snippet-meta">
  <a href="/fixture/ac0001"><strong class="css-truncate-target">hello.m</strong></a>
  <p class="f6 color-fg-muted">Fixture MATLAB sample</p></div>
  <span class="blob-code-inner">% MATLAB sample</span></div>`;

async function run() {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'gist-extension-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Gist test fixture', '-keyout', path.join(profile, 'fixture-key.pem'), '-out', path.join(profile, 'fixture-cert.pem')], { stdio: 'ignore' });
  const [key, cert] = await Promise.all(['fixture-key.pem', 'fixture-cert.pem'].map(file => fs.readFile(path.join(profile, file))));
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const trustedFixtureKey = createHash('sha256').update(spki).digest('base64');
  let redirectNextGistHome = false;
  const fixture = https.createServer({ key, cert }, (request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.headers.host === 'site-fixture.test') {
      response.setHeader('Content-Security-Policy', "default-src 'none'");
      response.end('<!doctype html><title>Other site</title><h1>Outside GitHub</h1><button>Original control</button>');
    } else if (request.headers.host === 'gist.github.com') {
      const url = new URL(request.url, 'https://gist.github.com/');
      if (redirectNextGistHome && url.pathname === '/') {
        redirectNextGistHome = false;
        response.writeHead(302, { Location: '/discover' }).end();
        return;
      }
      response.end(url.pathname === '/fixture' ? gistHtml + listRow : gistHtml);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  const mapTo = '127.0.0.1:' + fixture.address().port;
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.GIST_CHROMIUM, channel: 'chromium', headless: true, viewport: { width: 1440, height: 860 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-proxy-server',
      `--host-resolver-rules=MAP gist.github.com ${mapTo}, MAP site-fixture.test ${mapTo}, MAP * ~NOTFOUND`,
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
    assert.equal(mark.width, 40, 'CSP should allow isolated launcher styling');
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
    await home.mouse.move(5, 5);
    await home.waitForTimeout(520);
    assert.equal(await settings.isVisible(), false, 'Leaving early must cancel reveal');
    const entered = Date.now();
    await home.mouse.move(...center);
    await createShortcut.waitFor();
    assert(Date.now() - entered >= 485, 'The shortcuts should wait ~500 ms before hovering opens them');
    assert.equal(await settings.evaluate(button => getComputedStyle(button).backgroundColor), 'rgb(255, 255, 255)');
    const createBox = await createShortcut.boundingBox();
    const settingsBox = await settings.boundingBox();
    assert(createBox.y < mark.y && settingsBox.y > mark.y, 'Hover shortcuts should surround the launcher vertically');
    await home.mouse.move(settingsBox.x + 10, settingsBox.y + 10, { steps: 12 });
    await settings.click();
    const panel = home.getByRole('dialog', { name: '控制面板' });
    await panel.waitFor();
    assert((await panel.boundingBox()).x < mark.x);
    assert.equal(await panel.evaluate(card => getComputedStyle(card).backgroundColor), 'rgb(255, 255, 255)');
    const shouldHide = panel.getByRole('switch', { name: '显示悬浮球' });
    assert.equal(await shouldHide.getAttribute('aria-checked'), 'true');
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

    await home.bringToFront();
    const [library] = await Promise.all([context.waitForEvent('page'), homeBall.click()]);
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    await library.getByText('Fixture MATLAB sample', { exact: true }).waitFor();
    assert.equal(library.url(), 'https://gist.github.com/');
    assert.equal(home.url(), outside + '/docs');
    await library.reload();
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();

    await another.bringToFront();
    await otherBall.hover();
    const [editor] = await Promise.all([context.waitForEvent('page'), another.getByRole('button', { name: '创建 Gist', exact: true }).click()]);
    await editor.getByRole('textbox', { name: '文件内容' }).waitFor();
    assert.equal(editor.url(), 'https://gist.github.com/');

    await library.goto(nativeGist);
    await library.getByRole('heading', { name: 'GitHub original', exact: true }).waitFor();
    await library.bringToFront();
    await library.getByRole('button', { name: launchLabel, exact: true }).waitFor();
    assert.equal(await readMenuTitle(worker), launchLabel);
    await invokeMenu(worker, menuId);
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(await readMenuTitle(worker), restoreLabel);
    await invokeMenu(worker, menuId);
    await library.getByRole('heading', { name: 'GitHub original', exact: true }).waitFor();
    assert.equal(library.url(), nativeGist);
    assert.equal(await library.title(), 'GitHub Gist fixture');
    assert.equal(await readMenuTitle(worker), launchLabel);

    await another.bringToFront();
    redirectNextGistHome = true;
    const [openedFromMenu] = await Promise.all([context.waitForEvent('page'), invokeMenu(worker, menuId)]);
    await openedFromMenu.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(openedFromMenu.url(), 'https://gist.github.com/discover');
    assert.equal(another.url(), outside + '/other');
    assert.deepEqual(errors, []);
    console.log('PASS: loaded MV3 extension, browser menu driver and per-tab label, strict-CSP launcher, 500 ms hover, keyboard navigation, light style, global hide/restore, library/create routing and original URL restoration.');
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

function invokeMenu(worker, id) {
  return worker.evaluate(async menuItemId => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return handleMenuClick({ menuItemId }, tab);
  }, id);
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

run().catch(error => { console.error(error); process.exitCode = 1; });
