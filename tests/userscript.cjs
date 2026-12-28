const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.GIST_PLAYWRIGHT || 'playwright');
const checkCommentRaces = require('./comment-races.cjs');
const checkListing = require('./listing.cjs');
const checkReviewFixes = require('./review-fixes.cjs');
const checkDetailPerf = require('./detail-perf.cjs');
const checkPhase2Rest = require('./phase2-rest.cjs');
const checkPhase3Startup = require('./phase3-startup.cjs');
const checkPhase3Editor = require('./phase3-editor.cjs');
const checkPhase3Comments = require('./phase3-comments.cjs');
const { checkFabLayout } = require('./fab-layout.cjs');

const userscriptPath = path.join(__dirname, '../dist/gist-workspace.user.js');
const deletedHelperText = '隐藏后，可在扩展或油猴菜单中选择「显示 Gist 悬浮球」。';
const deletedHelperPattern = /扩展或油猴菜单|extension or userscript menu/i;

function mockUserscriptManager(initialEntries = []) {
  const listeners = new Map();
  const store = new Map(initialEntries);
  const commands = new Map();
  let index = 0;
  window.GM_registerMenuCommand = (name, run) => {
    commands.set(++index, { name, run });
    return index;
  };
  window.GM_unregisterMenuCommand = id => commands.delete(id);
  window.GM_getValue = (key, fallback) => store.has(key) ? store.get(key) : fallback;
  window.GM_listValues = () => [...store.keys()];
  window.GM_deleteValue = key => store.delete(key);
  window.GM_addValueChangeListener = (key, listener) => {
    if (!listeners.has(key)) listeners.set(key, []);
    listeners.get(key).push(listener);
  };
  window.GM_setValue = (key, value, remote = false) => {
    const old = store.get(key);
    store.set(key, value);
    for (const callback of listeners.get(key) || []) callback(key, old, value, remote);
  };
  window.menu = () => [...commands.values()];
  window.GM_openInTab = url => { window.openedUrl = url; };
}

async function verifyControlPanel(panel, { english, checked }) {
  const header = english ? 'Control panel' : '控制面板';
  const dismissLabel = english ? 'Close control panel' : '关闭控制面板';
  const switchLabel = english ? 'Show floating orb' : '显示悬浮球';
  assert.equal(await panel.locator('.gw-panel-header span').textContent(), header);
  assert.equal(await panel.getByRole('button', { name: dismissLabel, exact: true }).textContent(), '×');
  assert.deepEqual(await panel.locator('.gw-choice').allTextContents(),
    english ? ['中文', 'English', 'System', 'Light', 'Dark'] : ['中文', 'English', '跟随系统', '浅色', '深色']);
  assert.equal(await panel.getByRole('switch', { name: switchLabel, exact: true }).getAttribute('aria-checked'), String(checked));
  const text = await panel.textContent();
  assert(!text.includes(deletedHelperText), 'Deleted Chinese hide helper text must not appear');
  assert(!deletedHelperPattern.test(text), 'Deleted hide helper text must not appear');
  assert.equal(await panel.locator('p:visible').count(), 0);
}

const baseHtml = body => `<!doctype html><meta charset="utf-8"><meta name="user-login" content="tester"><title>Native</title><body>${body}</body>`;
const listRow = `<div class="gist-snippet"><div class="gist-snippet-meta">
  <a href="/tester/a1b2c3"><strong class="css-truncate-target">demo.js</strong></a>
  <p class="f6 color-fg-muted">Userscript fixture</p></div>
  <span class="blob-code-inner">console.log(1);</span></div>`;
const starredRow = `<div class="gist-snippet"><div class="gist-snippet-meta">
  <a href="/other/d4e5f6"><strong class="css-truncate-target">star.py</strong></a>
  <p class="f6 color-fg-muted">Userscript starred</p></div>
  <span class="blob-code-inner">print(1)</span></div>`;
const searchRow = `<h2>1 gist result</h2><div class="gist-snippet"><div class="gist-snippet-meta">
  <a href="/other/d4e5f6"><strong class="css-truncate-target">star.py</strong></a>
  <p class="f6 color-fg-muted">Userscript public search</p></div>
  <span class="blob-code-inner">print(2)</span></div>`;
const detailHtml = baseHtml(`<main class="gist-content"><div class="gisthead"></div>
  <div class="gist-description">Userscript fixture</div><a href="/tester/a1b2c3/edit">Edit</a>
  <div class="file"><div class="file-info"><a href="#file-0">demo.js</a></div>
  <a href="/tester/a1b2c3/raw/demo.js">Raw</a><div class="blob-code-inner">console.log(1);</div></div></main>`);
const detailEditHtml = baseHtml(`<form method="post" action="/tester/a1b2c3">
  <input name="authenticity_token" value="fixture">
  <input name="gist[description]" value="Userscript fixture" maxlength="200">
  <div class="js-gist-files"><div class="js-gist-file">
  <input name="gist[contents][][oid]" value="0">
  <input class="js-gist-filename" value="demo.js">
  <textarea class="js-blob-contents">console.log(1);</textarea></div></div></form>`);
const multiFiles = [
  ['alpha.js', 'const alpha = 1;'],
  ['beta.py', 'beta = 2'],
  ['gamma.ts', 'export const gamma: number = 3;'],
  ['delta.md', '# Delta\n\nMarkdown file'],
  ['epsilon.sh', 'echo epsilon'],
];
const multiDetailHtml = baseHtml(`<main class="gist-content"><div class="gisthead"></div>
  <div class="gist-description">Multi-file fixture</div><a href="/tester/ab12cd/edit">Edit</a>
  ${multiFiles.map(([name, content], index) => `<div class="file"><div class="file-info"><a href="#file-${index}">${name}</a></div>
  <a href="/tester/ab12cd/raw/${name}">Raw</a><div class="blob-code-inner">${content}</div></div>`).join('')}</main>`);
const multiDetailEditHtml = baseHtml(`<form method="post" action="/tester/ab12cd">
  <input name="authenticity_token" value="fixture">
  <input name="gist[description]" value="Multi-file fixture" maxlength="200">
  <div class="js-gist-files">${multiFiles.map(([name, content], index) => `<div class="js-gist-file">
  <input name="gist[contents][][oid]" value="${index}">
  <input class="js-gist-filename" value="${name}">
  <textarea class="js-blob-contents">${content}</textarea></div>`).join('')}</div></form>`);

async function mountUserscript(page, initialEntries = []) {
  await page.evaluate(mockUserscriptManager, initialEntries);
  await page.addScriptTag({ path: userscriptPath });
}

async function run() {
  const browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.GIST_CHROMIUM });
  try {
    const page = await browser.newPage({ locale: 'en-US', colorScheme: 'dark' });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'other.test') {
        route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Outside</title><body><h1>Outside</h1></body>' });
        return;
      }
      let body = baseHtml('<h1>Native Gist</h1>');
      if (url.pathname === '/tester') body = baseHtml(listRow);
      else if (url.pathname === '/tester/starred') body = baseHtml(starredRow);
      else if (url.pathname === '/search') body = baseHtml(searchRow);
      else if (url.pathname === '/tester/a1b2c3') body = detailHtml;
      else if (url.pathname === '/tester/a1b2c3/edit') body = detailEditHtml;
      else if (url.pathname === '/tester/ab12cd') body = multiDetailHtml;
      else if (url.pathname === '/tester/ab12cd/edit') body = multiDetailEditHtml;
      route.fulfill({ contentType: 'text/html', body });
    });
    await page.goto('https://gist.github.com/#gist-workspace=create');
    await mountUserscript(page);
    const menu = () => page.evaluate(() => window.menu().map(({ name }) => name).sort());
    const editor = page.getByRole('textbox', { name: 'File contents' });
    await editor.waitFor();
    assert.equal(await page.title(), 'Gist Workspace');
    assert.equal(await page.evaluate(() => GM_getValue('locale', null)), null);
    await page.getByRole('button', { name: 'Snippet 1.txt', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Gist description…', exact: true }).waitFor();
    assert.equal(await page.locator('#gist-title').getAttribute('placeholder'), 'Gist description…');
    assert.deepEqual(await menu(), ['Create Gist', 'Hide Gist floating orb', 'Show original page']);
    await editor.fill('中文 主题\nCreate Gist');
    await editor.evaluate(el => el.setSelectionRange(1, 5));

    const top = page.locator('.preferences-menu');
    const topTrigger = top.locator('summary');
    const topPanel = top.locator('> .gw-panel');
    const orbPanel = page.locator('#gw-control-panel');
    const orbMain = page.locator('.gw-main');
    assert.equal(await topTrigger.getAttribute('aria-label'), 'Control panel');
    await topTrigger.click();
    await topPanel.waitFor();
    await verifyControlPanel(topPanel, { english: true, checked: true });

    // Toggling floating orb visibility in top-right panel syncs orb, orb panel, GM storage, and GM menu.
    const topToggleEn = topPanel.getByRole('switch', { name: 'Show floating orb', exact: true });
    await topToggleEn.click();
    await orbMain.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => GM_getValue('launcherVisible')), false);
    assert.equal(await orbPanel.locator('.gw-visibility').getAttribute('aria-checked'), 'false');
    assert.deepEqual(await menu(), ['Create Gist', 'Show Gist floating orb', 'Show original page']);
    await topToggleEn.click();
    await orbMain.waitFor();
    assert.equal(await page.evaluate(() => GM_getValue('launcherVisible')), true);
    assert.equal(await orbPanel.locator('.gw-visibility').getAttribute('aria-checked'), 'true');
    assert.deepEqual(await menu(), ['Create Gist', 'Hide Gist floating orb', 'Show original page']);

    await topPanel.getByRole('button', { name: 'Light', exact: true }).click();
    await topPanel.getByRole('button', { name: '中文', exact: true }).click();
    await page.getByRole('textbox', { name: '文件内容' }).waitFor();
    assert.equal(await topTrigger.getAttribute('aria-label'), '控制面板');
    await verifyControlPanel(topPanel, { english: false, checked: true });
    assert.equal(await page.title(), 'Gist 工作台');
    assert.equal(await page.locator('.editor-input').inputValue(), '中文 主题\nCreate Gist');
    assert.deepEqual(await page.locator('.editor-input').evaluate(el => [el.selectionStart, el.selectionEnd]), [1, 5]);
    assert.equal(await page.locator('.editor-footer span').last().textContent(), '2 行');
    await page.getByRole('heading', { name: 'Gist 描述…', exact: true }).waitFor();
    assert.equal(await page.locator('#gist-title').getAttribute('placeholder'), 'Gist 描述…');
    assert.deepEqual(await menu(), ['创建 Gist', '隐藏 Gist 悬浮球', '显示原网页'].sort());
    assert.deepEqual(await page.evaluate(() => [GM_getValue('locale'), GM_getValue('theme')]), ['zh-CN', 'light']);

    // Clicking × dismiss button inside top-right panel closes dropdown and returns focus to trigger.
    await topPanel.getByRole('button', { name: '关闭控制面板', exact: true }).click();
    await topPanel.waitFor({ state: 'hidden' });
    assert.equal(await topTrigger.evaluate(node => node.getRootNode().activeElement === node), true);

    // Floating-orb control panel has identical controls and no deleted helper text.
    await orbMain.hover();
    await page.locator('.gw-settings').click();
    await orbPanel.waitFor();
    await verifyControlPanel(orbPanel, { english: false, checked: true });
    await page.keyboard.press('Escape');
    await orbPanel.waitFor({ state: 'hidden' });

    await page.getByRole('button', { name: '新增文件' }).click();
    await page.getByRole('button', { name: '代码 2.txt', exact: true }).waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('dialog', { name: '放弃未保存的修改？' }).waitFor();
    await page.evaluate(() => GM_setValue('locale', 'en', true));
    const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await discard.getByRole('button', { name: 'Discard changes' }).click();
    await page.getByRole('button', { name: 'Open Gist Workspace' }).waitFor();
    assert.equal(page.url(), 'https://gist.github.com/');
    assert.equal(await page.title(), 'Native');
    assert.deepEqual(await menu(), ['Create Gist', 'Hide Gist floating orb', 'Open Gist Workspace']);
    await page.evaluate(() => window.menu().find(command => command.name === 'Hide Gist floating orb').run());
    assert.deepEqual(await menu(), ['Create Gist', 'Open Gist Workspace', 'Show Gist floating orb']);

    // Bidirectional URL routing via floating orb clicks across all views.
    const zhStore = [['locale', 'zh-CN']];
    const openOrb = () => page.getByRole('button', { name: '打开 Gist 工作台', exact: true });
    const closeOrb = () => page.locator('.gw-main[aria-pressed="true"]');
    await page.goto('https://gist.github.com/discover');
    await mountUserscript(page, zhStore);
    await openOrb().click();
    await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    await page.getByRole('button', { name: '我的 Gist', exact: true }).click();
    await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
    await Promise.all([page.waitForURL('https://gist.github.com/tester'), closeOrb().click()]);

    await mountUserscript(page, zhStore);
    await openOrb().click();
    await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
    await page.getByRole('button', { name: '我的收藏', exact: true }).click();
    await page.getByRole('button', { name: '打开 Userscript starred', exact: true }).waitFor();
    await Promise.all([page.waitForURL('https://gist.github.com/tester/starred'), closeOrb().click()]);

    await mountUserscript(page, zhStore);
    await openOrb().click();
    await page.getByRole('heading', { name: '我的收藏', exact: true }).waitFor();
    await page.getByRole('button', { name: '创建', exact: true }).click();
    await page.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
    await Promise.all([page.waitForURL('https://gist.github.com/'), closeOrb().click()]);

    await mountUserscript(page, zhStore);
    await openOrb().click();
    await page.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
    await page.getByRole('button', { name: '代码库', exact: true }).click();
    await page.locator('#library-query').fill('demo');
    await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
    await page.getByRole('button', { name: '打开 Userscript public search', exact: true }).waitFor();
    await Promise.all([page.waitForURL('https://gist.github.com/search?q=demo'), closeOrb().click()]);

    await mountUserscript(page, zhStore);
    await openOrb().click();
    await page.getByRole('button', { name: '打开 Userscript public search', exact: true }).waitFor();
    await page.getByRole('button', { name: '清除搜索', exact: true }).click();
    await page.getByRole('button', { name: '打开 Userscript fixture', exact: true }).click();
    await page.getByRole('button', { name: 'demo.js', exact: true }).waitFor();
    await Promise.all([page.waitForURL('https://gist.github.com/tester/a1b2c3'), closeOrb().click()]);

    await mountUserscript(page, zhStore);
    await openOrb().click();
    await page.getByRole('button', { name: 'demo.js', exact: true }).waitFor();
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
    await Promise.all([page.waitForURL('https://gist.github.com/tester/a1b2c3/edit'), closeOrb().click()]);

    await mountUserscript(page, zhStore);
    await openOrb().click();
    await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
    await closeOrb().click();
    await openOrb().waitFor();
    assert.equal(page.url(), 'https://gist.github.com/tester/a1b2c3/edit');

    // Tab overflow ResizeObserver and scroll listener must not accumulate and must be cleaned up on leave/close.
    await page.goto('https://gist.github.com/tester/ab12cd');
    await page.evaluate(() => {
      const NativeRO = window.ResizeObserver;
      const nativeAdd = EventTarget.prototype.addEventListener;
      const nativeRemove = EventTarget.prototype.removeEventListener;
      const stats = {
        tabObserversCreated: 0,
        tabObserversActive: 0,
        tabScrollAdded: 0,
        tabScrollActive: 0,
      };
      window.__tabOverflowStats = stats;
      const observerTargets = new WeakMap();
      window.ResizeObserver = class TrackedResizeObserver extends NativeRO {
        constructor(callback) {
          super(callback);
          observerTargets.set(this, new Set());
        }
        observe(target, options) {
          const tracked = observerTargets.get(this);
          if (target?.classList?.contains('tabs') && !tracked.has(target)) {
            tracked.add(target);
            stats.tabObserversCreated++;
            stats.tabObserversActive++;
          }
          return super.observe(target, options);
        }
        unobserve(target) {
          const tracked = observerTargets.get(this);
          if (tracked?.delete(target)) stats.tabObserversActive--;
          return super.unobserve(target);
        }
        disconnect() {
          const tracked = observerTargets.get(this);
          if (tracked && tracked.size) {
            stats.tabObserversActive -= tracked.size;
            tracked.clear();
          }
          return super.disconnect();
        }
      };
      const scrollListeners = new WeakMap();
      EventTarget.prototype.addEventListener = function(type, listener, options) {
        if (type === 'scroll' && this?.classList?.contains('tabs') && typeof listener === 'function') {
          let set = scrollListeners.get(this);
          if (!set) { set = new Set(); scrollListeners.set(this, set); }
          if (!set.has(listener)) {
            set.add(listener);
            stats.tabScrollAdded++;
            stats.tabScrollActive++;
          }
        }
        return nativeAdd.call(this, type, listener, options);
      };
      EventTarget.prototype.removeEventListener = function(type, listener, options) {
        if (type === 'scroll' && this?.classList?.contains('tabs') && typeof listener === 'function') {
          const set = scrollListeners.get(this);
          if (set?.delete(listener)) stats.tabScrollActive--;
        }
        return nativeRemove.call(this, type, listener, options);
      };
    });
    await mountUserscript(page, zhStore);
    const readTabStats = () => page.evaluate(() => ({ ...window.__tabOverflowStats }));
    await openOrb().click();
    await page.getByRole('button', { name: 'alpha.js', exact: true }).waitFor();
    await page.locator('.pending').waitFor({ state: 'detached' });
    const afterOpen = await readTabStats();
    assert.equal(afterOpen.tabObserversActive, 1);
    assert.equal(afterOpen.tabScrollActive, 1);
    for (const filename of ['beta.py', 'gamma.ts', 'delta.md', 'epsilon.sh', 'alpha.js', 'delta.md']) {
      await page.getByRole('button', { name: filename, exact: true }).click();
    }
    await page.getByRole('button', { name: '预览', exact: true }).click();
    await page.getByRole('button', { name: '源码', exact: true }).click();
    assert.deepEqual(await readTabStats(), afterOpen);
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
    for (const filename of ['beta.py', 'gamma.ts', 'alpha.js']) {
      await page.getByRole('button', { name: filename, exact: true }).click();
    }
    const afterEdit = await readTabStats();
    assert.equal(afterEdit.tabObserversCreated, afterOpen.tabObserversCreated + 1);
    assert.equal(afterEdit.tabScrollAdded, afterOpen.tabScrollAdded + 1);
    assert.equal(afterEdit.tabObserversActive, 1);
    assert.equal(afterEdit.tabScrollActive, 1);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '返回列表', exact: true }).waitFor();
    await page.locator('.pending').waitFor({ state: 'detached' });
    const afterCancel = await readTabStats();
    assert.equal(afterCancel.tabObserversActive, 1);
    assert.equal(afterCancel.tabScrollActive, 1);
    await page.getByRole('button', { name: '返回列表', exact: true }).click();
    await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
    const afterLibrary = await readTabStats();
    assert.equal(afterLibrary.tabObserversActive, 0);
    assert.equal(afterLibrary.tabScrollActive, 0);
    await page.getByRole('button', { name: '当前 Gist', exact: true }).click();
    await page.getByRole('button', { name: 'alpha.js', exact: true }).waitFor();
    await page.locator('.pending').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'gamma.ts', exact: true }).click();
    const afterReopen = await readTabStats();
    assert.equal(afterReopen.tabObserversActive, 1);
    assert.equal(afterReopen.tabScrollActive, 1);
    await page.getByRole('button', { name: 'alpha.js', exact: true }).click();
    await page.getByRole('button', { name: 'gamma.ts', exact: true }).click();
    assert.equal((await readTabStats()).tabObserversCreated, afterReopen.tabObserversCreated);
    await closeOrb().click();
    await openOrb().waitFor();
    const afterClose = await readTabStats();
    assert.equal(afterClose.tabObserversActive, 0);
    assert.equal(afterClose.tabScrollActive, 0);
    assert.equal(await page.evaluate(() => document.querySelector('#gist-workspace-extension').shadowRoot.querySelector('main').childElementCount), 0);
    await openOrb().click();
    await page.getByRole('button', { name: 'gamma.ts', exact: true }).waitFor();
    await page.locator('.pending').waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('button', { name: 'gamma.ts', exact: true }).getAttribute('aria-pressed'), 'true');
    const afterRestore = await readTabStats();
    assert.equal(afterRestore.tabObserversActive, 1);
    assert.equal(afterRestore.tabScrollActive, 1);

    // External site opens /discover for library and / for create.
    await page.goto('https://other.test/');
    await mountUserscript(page, zhStore);
    await openOrb().click();
    assert.equal(await page.evaluate(() => window.openedUrl), 'https://gist.github.com/discover#gist-workspace=library');
    await page.mouse.move(5, 5);
    await openOrb().hover();
    await page.getByRole('button', { name: '创建 Gist', exact: true }).click();
    assert.equal(await page.evaluate(() => window.openedUrl), 'https://gist.github.com/#gist-workspace=create');

    assert.deepEqual(errors, []);
    await checkCommentDraftLifecycle(browser);
    await checkCommentRaces(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await checkListing(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await checkReviewFixes(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await checkDetailPerf(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await checkPhase2Rest(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await checkPhase3Startup(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await checkPhase3Editor(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await checkPhase3Comments(browser, page => mountUserscript(page, [['locale', 'zh-CN']]));
    await page.goto('https://gist.github.com/tester');
    await mountUserscript(page, [['locale', 'zh-CN']]);
    await checkFabLayout(page);
    console.log('PASS userscript: English detection, GM menu updates, unified control panel, orb visibility sync, draft fidelity, live confirmation, native title restoration, comment draft lifecycle/GC and bidirectional URL routing.');
  } finally {
    await browser.close();
  }
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function forceGC(cdp, page) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await cdp.send('HeapProfiler.collectGarbage');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 25)));
  }
}

async function checkCommentDraftLifecycle(browser) {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMw77gLAAKWAZ1IiRmPAAAAAElFTkSuQmCC', 'base64');
  const page = await browser.newPage({ locale: 'zh-CN', colorScheme: 'dark' });
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  let servedLogin = 'tester';
  let policyGate = null;
  let nextPolicyStatus = 200;
  let assetCounter = 0;
  let uploadCompleted = null;
  const posted = [];
  const docHtml = body => `<!doctype html><meta charset="utf-8"><meta name="user-login" content="${servedLogin}"><title>Comment fixture</title><body>${body}</body>`;
  const composerHtml = target => `<form method="post" action="${target}/comments">
    <input type="hidden" name="authenticity_token" value="fixture-comment">
    <file-attachment data-upload-policy-url="/upload/policies/assets" data-subject-type="Gist" data-subject-param="1"
      data-upload-container-type="gist" data-upload-container-id="1">
      <input type="hidden" class="js-data-upload-policy-url-csrf" value="fixture-policy">
      <input type="file" accept=".png" multiple>
      <textarea name="comment[body]"></textarea>
    </file-attachment></form>`;
  const gistDetail = (target, title, filename, commentsHtml = '') => docHtml(`<main class="gist-content"><div class="gisthead"></div>
    <div class="gist-description">${title}</div><a href="${target}/edit">Edit</a>
    <div class="file"><div class="file-info"><a href="#file-0">${filename}</a></div>
    <a href="${target}/raw/${filename}">Raw</a><div class="blob-code-inner">console.log("${filename}");</div></div>
    ${commentsHtml}${composerHtml(target)}</main>`);
  const gistEdit = (target, title, filename) => docHtml(`<form method="post" action="${target}">
    <input name="authenticity_token" value="fixture">
    <input name="gist[description]" value="${title}" maxlength="200">
    <div class="js-gist-files"><div class="js-gist-file">
    <input name="gist[contents][][oid]" value="0">
    <input class="js-gist-filename" value="${filename}">
    <textarea class="js-blob-contents">console.log("${filename}");</textarea></div></div></form>`);
  const listHtml = () => docHtml(`
    <div class="gist-snippet"><div class="gist-snippet-meta">
      <a href="/tester/c0ffee1"><strong class="css-truncate-target">first.js</strong></a>
      <p class="f6 color-fg-muted">Comment fixture 1</p></div>
      <span class="blob-code-inner">console.log("first.js");</span></div>
    <div class="gist-snippet"><div class="gist-snippet-meta">
      <a href="/tester/c0ffee2"><strong class="css-truncate-target">second.js</strong></a>
      <p class="f6 color-fg-muted">Comment fixture 2</p></div>
      <span class="blob-code-inner">console.log("second.js");</span></div>`);

  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/upload/policies/assets' && request.method() === 'POST') {
      if (policyGate) {
        const gate = policyGate;
        policyGate = null;
        await gate.promise;
      }
      const status = nextPolicyStatus;
      nextPolicyStatus = 200;
      if (status !== 200) {
        await route.fulfill({ status, contentType: 'text/plain', body: 'Rejected' });
        uploadCompleted?.resolve('error');
        uploadCompleted = null;
        return;
      }
      const id = ++assetCounter;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          upload_url: 'https://uploads.github.com/fixture-upload',
          form: { policy: 'fixture-policy' },
          asset: { href: `https://gist.github.com/user-attachments/assets/test-asset-${id}` },
        }),
      });
      return;
    }
    if (url.hostname === 'uploads.github.com' && url.pathname === '/fixture-upload' && request.method() === 'POST') {
      await route.fulfill({
        status: 204,
        headers: { 'Access-Control-Allow-Origin': 'https://gist.github.com' },
      });
      uploadCompleted?.resolve('ok');
      uploadCompleted = null;
      return;
    }
    if (url.pathname === '/tester/c0ffee1/comments' && request.method() === 'POST') {
      posted.push(request.postData() || '');
      await route.fulfill({ status: 200, contentType: 'text/html', body: gistDetail('/tester/c0ffee1', 'Comment fixture 1', 'first.js') });
      return;
    }
    let body = docHtml('<h1>Native</h1>');
    if (url.pathname === '/tester') body = listHtml();
    else if (url.pathname === '/tester/c0ffee1') {
      const items = posted.map((body, index) => {
        const text = new URLSearchParams(body).get('comment[body]') || '';
        const rendered = text.split('\n').map(line => {
          const image = /^!\[([^\]]+)\]\(([^)]+)\)$/.exec(line);
          if (!image) return line.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
          const href = image[2].replaceAll('&', '&amp;').replaceAll('"', '&quot;');
          const alt = image[1].replaceAll('&', '&amp;').replaceAll('"', '&quot;');
          return `<a href="${href}"><img src="${href}" alt="${alt}"></a>`;
        }).join('<br>');
        return `<div id="gistcomment-${index + 1}" class="js-comment-container"><a class="author">${servedLogin}</a><div class="comment-body">${rendered}</div></div>`;
      }).join('');
      body = gistDetail('/tester/c0ffee1', 'Comment fixture 1', 'first.js', items);
    } else if (url.pathname === '/tester/c0ffee1/edit') body = gistEdit('/tester/c0ffee1', 'Comment fixture 1', 'first.js');
    else if (url.pathname === '/tester/c0ffee2') body = gistDetail('/tester/c0ffee2', 'Comment fixture 2', 'second.js');
    else if (url.pathname === '/tester/c0ffee2/edit') body = gistEdit('/tester/c0ffee2', 'Comment fixture 2', 'second.js');
    else if (url.pathname === '/other/c0ffee3') body = gistDetail('/other/c0ffee3', 'Other account fixture', 'third.js');
    else if (url.pathname === '/other/c0ffee3/raw/third.js') {
      await route.fulfill({ contentType: 'text/plain', body: 'console.log("third.js");' });
      return;
    }
    await route.fulfill({ contentType: 'text/html', body });
  });

  const zhStore = [['locale', 'zh-CN']];
  const openOrb = () => page.getByRole('button', { name: '打开 Gist 工作台', exact: true });
  const closeOrb = () => page.locator('.gw-main[aria-pressed="true"]');
  const commentBox = () => page.getByRole('textbox', { name: '评论内容', exact: true });
  const attachFile = async name => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '添加附件', exact: true }).click(),
    ]);
    await chooser.setFiles({ name, mimeType: 'image/png', buffer: png });
  };

  try {
    await page.goto('https://gist.github.com/tester/c0ffee1');
    await mountUserscript(page, zhStore);
    await openOrb().click();
    await commentBox().waitFor();

    // 1. Plain text draft survives same-page close/reopen and is never persisted to storage.
    await commentBox().fill('Unsent plain comment');
    assert.equal(await page.evaluate(() => {
      const gm = window.GM_listValues().map(key => String(window.GM_getValue(key, ''))).join('\n');
      const ls = Object.values(localStorage).join('\n');
      const ss = Object.values(sessionStorage).join('\n');
      return (gm + ls + ss).includes('Unsent plain comment');
    }), false);
    await closeOrb().click();
    await openOrb().waitFor();
    await openOrb().click();
    await commentBox().waitFor();
    assert.equal(await commentBox().inputValue(), 'Unsent plain comment');

    // 2. Edit -> Cancel preserves comment draft on the same Gist.
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await commentBox().waitFor();
    assert.equal(await commentBox().inputValue(), 'Unsent plain comment');

    // 3. Completed attachment upload survives same-page close/reopen.
    await attachFile('done.png');
    await page.getByText('已添加 1 个附件。', { exact: true }).waitFor();
    const withDoneAttachment = 'Unsent plain comment\n![done.png](https://gist.github.com/user-attachments/assets/test-asset-1)\n';
    assert.equal(await commentBox().inputValue(), withDoneAttachment);
    await closeOrb().click();
    await openOrb().waitFor();
    await openOrb().click();
    await commentBox().waitFor();
    assert.equal(await commentBox().inputValue(), withDoneAttachment);
    await page.getByText('已添加 1 个附件。', { exact: true }).waitFor();

    // 4. Mid-upload close -> reopen while still uploading -> upload completes into new form.
    let gate = policyGate = deferred();
    await attachFile('inflight-open.png');
    await page.getByText('正在上传附件…', { exact: true }).waitFor();
    await closeOrb().click();
    await openOrb().waitFor();
    await openOrb().click();
    await commentBox().waitFor();
    await page.getByText('正在上传附件…', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '发表评论', exact: true }).isDisabled(), true);
    gate.resolve();
    await page.getByText('已添加 1 个附件。', { exact: true }).waitFor();
    const withInflightOpen = withDoneAttachment + '![inflight-open.png](https://gist.github.com/user-attachments/assets/test-asset-2)\n';
    assert.equal(await commentBox().inputValue(), withInflightOpen);

    // 5. Mid-upload close -> upload completes while closed -> reopen restores new link & status.
    gate = policyGate = deferred();
    let done = uploadCompleted = deferred();
    await attachFile('inflight-closed.png');
    await page.getByText('正在上传附件…', { exact: true }).waitFor();
    await closeOrb().click();
    await openOrb().waitFor();
    gate.resolve();
    assert.equal(await done.promise, 'ok');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 30)));
    await openOrb().click();
    await commentBox().waitFor();
    const withInflightClosed = withInflightOpen + '![inflight-closed.png](https://gist.github.com/user-attachments/assets/test-asset-3)\n';
    assert.equal(await commentBox().inputValue(), withInflightClosed);
    await page.getByText('已添加 1 个附件。', { exact: true }).waitFor();

    // 6. Mid-upload close -> HTTP 422 while closed -> old form/textarea GC'd & error shown on reopen.
    gate = policyGate = deferred();
    done = uploadCompleted = deferred();
    nextPolicyStatus = 422;
    await page.evaluate(bytes => {
      const root = document.querySelector('#gist-workspace-extension').shadowRoot;
      const form = root.querySelector('.comment-form');
      const area = form.querySelector('textarea');
      window.__oldCommentRefs = { form: new WeakRef(form), area: new WeakRef(area) };
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], 'rejected.png', { type: 'image/png' }));
      form.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }, [...png]);
    await page.getByText('正在上传附件…', { exact: true }).waitFor();
    await closeOrb().click();
    await openOrb().waitFor();
    gate.resolve();
    assert.equal(await done.promise, 'error');
    await forceGC(cdp, page);
    assert.deepEqual(await page.evaluate(() => ({
      formAlive: window.__oldCommentRefs.form.deref() !== undefined,
      areaAlive: window.__oldCommentRefs.area.deref() !== undefined,
    })), { formAlive: false, areaAlive: false }, 'Old comment form and textarea must be collectible after 422 failure while closed');
    await openOrb().click();
    await commentBox().waitFor();
    assert.equal(await commentBox().inputValue(), withInflightClosed);
    await page.getByText('1 个附件上传失败。GitHub 拒绝了附件上传（HTTP 422）。', { exact: true }).waitFor();
    await page.evaluate(() => GM_setValue('locale', 'en', true));
    await page.getByText('1 failed to upload. GitHub rejected the upload (HTTP 422).', { exact: true }).waitFor();
    await page.evaluate(() => GM_setValue('locale', 'zh-CN', true));
    await page.getByText('1 个附件上传失败。GitHub 拒绝了附件上传（HTTP 422）。', { exact: true }).waitFor();
    await forceGC(cdp, page);
    assert.equal(await page.evaluate(() => window.__oldCommentRefs.area.deref() === undefined), true);

    // 7. Submitting comment clears draft and stays empty after same-page close/reopen.
    await page.getByRole('button', { name: '发表评论', exact: true }).click();
    await page.locator('.comment').getByText('Unsent plain comment').waitFor();
    assert.equal(await commentBox().inputValue(), '');
    await closeOrb().click();
    await openOrb().waitFor();
    await openOrb().click();
    await commentBox().waitFor();
    assert.equal(await commentBox().inputValue(), '');
    await page.getByText('粘贴或拖入图片即可上传', { exact: true }).waitFor();

    // 8. Leaving detail to library clears draft.
    await commentBox().fill('Draft discarded on leave');
    await page.getByRole('button', { name: '返回列表', exact: true }).click();
    await page.getByRole('button', { name: '打开 Comment fixture 1', exact: true }).click();
    await commentBox().waitFor();
    assert.equal(await commentBox().inputValue(), '');

    // 9. Cross-path isolation: draft and late in-flight upload on Gist 1 must not bleed into Gist 2.
    await commentBox().fill('Gist 1 isolated draft');
    gate = policyGate = deferred();
    done = uploadCompleted = deferred();
    await attachFile('gist1-late.png');
    await page.getByText('正在上传附件…', { exact: true }).waitFor();
    await page.getByRole('button', { name: '下一条 Gist', exact: true }).click();
    await page.getByRole('button', { name: 'second.js', exact: true }).waitFor();
    assert.equal(await commentBox().inputValue(), '');
    gate.resolve();
    assert.equal(await done.promise, 'ok');
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 40)));
    assert.equal(await commentBox().inputValue(), '');
    await page.getByText('粘贴或拖入图片即可上传', { exact: true }).waitFor();

    // 10. Cross-account isolation: changing active login must not restore previous account's draft.
    await page.goto('https://gist.github.com/other/c0ffee3');
    await mountUserscript(page, zhStore);
    await openOrb().click();
    await commentBox().waitFor();
    await commentBox().fill('Tester account draft');
    await closeOrb().click();
    await openOrb().waitFor();
    servedLogin = 'otheruser';
    await openOrb().click();
    await page.locator('.account-changed').waitFor();
    assert.equal(await commentBox().count(), 0);
    await closeOrb().click();
    await page.reload();
    await mountUserscript(page, zhStore);
    await openOrb().click();
    await commentBox().waitFor();
    assert.equal(await commentBox().inputValue(), '');

    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
