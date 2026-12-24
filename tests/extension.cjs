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
const selectionMenuId = 'gist-workspace-create-selection';
const selectionSample = '  const label = "<Gist> & 你好";\n\tconst value = "😀";\n\n  console.log(label, value);  \n';
const escapedSelection = selectionSample.replaceAll('&', '&amp;').replaceAll('<', '&lt;');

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
  const gistWrites = [];
  const fixture = https.createServer({ key, cert }, (request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (request.headers.host === 'site-fixture.test') {
      response.setHeader('Content-Security-Policy', "default-src 'none'");
      response.end('<!doctype html><meta charset="utf-8"><title>Other site</title><h1>Outside GitHub</h1><button>Original control</button>' +
        (request.url === '/selection' ? '<pre id="sample">' + escapedSelection + '</pre>' : ''));
    } else if (request.headers.host === 'gist.github.com') {
      if (request.method === 'POST') gistWrites.push(request.url);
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
    assert.deepEqual([mark.width, mark.height, mark.x + mark.width], [36, 36, 1436], 'CSP should allow the complete right dock styling');
    assert.deepEqual(await homeBall.evaluate(button => {
      const style = getComputedStyle(button);
      return [style.borderRadius, style.backgroundColor, style.opacity];
    }), ['50%', 'rgb(255, 255, 255)', '0.7']);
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
    const activeMark = library.locator('.gw-active-mark');
    await activeMark.waitFor({ state: 'hidden' });
    assert.equal(await readMenuTitle(worker), launchLabel);
    await invokeMenu(worker, menuId);
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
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
    redirectNextGistHome = true;
    const [openedFromMenu] = await Promise.all([context.waitForEvent('page'), invokeMenu(worker, menuId)]);
    await openedFromMenu.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(openedFromMenu.url(), 'https://gist.github.com/discover');
    assert.equal(another.url(), outside + '/other');

    await checkSelectionMenu(context, worker, editor);
    assert.deepEqual(gistWrites, [], 'The selection action must not submit anything to GitHub');
    assert.deepEqual(errors, []);
    console.log('PASS: MV3 menus, selected text and unsaved draft protection, strict-CSP launcher, dock and tooltip styles, hover and collapse timing, keyboard navigation, drag and snap, touch long press, global hide/restore and tab routing.');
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

run().catch(error => { console.error(error); process.exitCode = 1; });
