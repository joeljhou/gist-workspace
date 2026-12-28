const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const https = require('node:https');
const { createHash, X509Certificate } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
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
  let xhrCounter = 0;
  window.__gmXhrLog = [];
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
  window.GM_xmlhttpRequest = details => {
    const id = ++xhrCounter;
    const entry = {
      id,
      url: details.url,
      method: details.method || 'GET',
      anonymous: Boolean(details.anonymous),
      timeout: details.timeout || 0,
      aborted: false,
    };
    window.__gmXhrLog.push(entry);
    let settled = false;
    let timer = null;
    const controller = new AbortController();
    const stopTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const abort = () => {
      if (settled) return;
      settled = true;
      entry.aborted = true;
      stopTimer();
      controller.abort();
      if (typeof window.__gmXhrAbort === 'function') {
        void Promise.resolve(window.__gmXhrAbort(id)).catch(() => {});
      }
      details.onabort?.();
    };
    if (details.timeout > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        controller.abort();
        if (typeof window.__gmXhrAbort === 'function') {
          void Promise.resolve(window.__gmXhrAbort(id)).catch(() => {});
        }
        details.ontimeout?.();
      }, details.timeout);
    }
    const deliver = result => {
      if (settled) return;
      settled = true;
      stopTimer();
      if (!result || result.error === 'denied' || result.error === 'network') {
        details.onerror?.(result || { error: 'network' });
      } else if (result.error === 'timeout') {
        details.ontimeout?.();
      } else if (result.error === 'aborted') {
        details.onabort?.();
      } else {
        details.onload?.({
          status: result.status,
          finalUrl: result.finalUrl || details.url,
          responseHeaders: result.responseHeaders || '',
          responseText: result.responseText ?? '',
        });
      }
    };
    if (typeof window.__gmXhrHost === 'function') {
      void Promise.resolve(window.__gmXhrHost({
        id,
        url: details.url,
        method: details.method || 'GET',
        anonymous: Boolean(details.anonymous),
        timeout: details.timeout || 0,
      })).then(deliver, () => deliver({ error: 'network' }));
      return { abort };
    }
    fetch(details.url, {
      method: details.method || 'GET',
      credentials: details.anonymous ? 'omit' : 'include',
      redirect: 'follow',
      cache: details.nocache ? 'no-store' : 'default',
      signal: controller.signal,
    }).then(async response => {
      const responseText = await response.text();
      const responseHeaders = [...response.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\r\n');
      deliver({
        status: response.status,
        finalUrl: response.url || details.url,
        responseHeaders,
        responseText,
      });
    }).catch(() => {
      deliver({ error: 'network' });
    });
    return { abort };
  };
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
    await checkUserscriptRawCspAndP1();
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
    console.log('PASS userscript: English detection, GM menu updates, unified control panel, orb visibility sync, draft fidelity, live confirmation, native title restoration, comment draft lifecycle/GC, real CSP+301 GM_xmlhttpRequest Raw/P1, narrow-screen orb layout and bidirectional URL routing.');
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

async function checkUserscriptRawCspAndP1() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gist-userscript-csp-'));
  const keyPath = path.join(tmp, 'key.pem');
  const certPath = path.join(tmp, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Gist userscript CSP fixture',
    '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
  const [key, cert] = await Promise.all([fs.readFile(keyPath), fs.readFile(certPath)]);
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const certHash = createHash('sha256').update(spki).digest('base64');

  const lyraLines = Array.from({ length: 98 }, (_, i) => `lyra line ${i + 1}`);
  const lyraText = lyraLines.join('\n');
  const truncatedVisible = 'truncated visible part line 1\ntruncated visible part line 2';
  const truncatedFull = truncatedVisible + '\nFULL_RAW_FROM_CDN_301_LINE_3';
  const markdownSource = '# Markdown Raw Title\n\n```js\nconst fromRaw = 42;\n```';
  const markdownRendered = '<h1>Markdown Rendered Fallback</h1><p>Readable preview before Raw arrives</p>';

  const serverHits = [];
  let mdRawGate = null;
  let mdRawShouldFail = false;
  let abortGate = null;
  let denyConnect = false;
  let forceTimeout = false;

  const doc = body => `<!doctype html><meta charset="utf-8"><meta name="user-login" content="tester"><title>CSP Fixture</title><body>${body}</body>`;
  const starredList = doc(`
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0001"><strong class="css-truncate-target">truncated.txt</strong></a><p class="f6 color-fg-muted">Truncated CSP sample</p></div></div>
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0002"><strong class="css-truncate-target">notes.md</strong></a><p class="f6 color-fg-muted">Markdown CSP sample</p></div></div>
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0003"><strong class="css-truncate-target">lyra.txt</strong></a><p class="f6 color-fg-muted">Complete DOM sample</p></div></div>
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0004"><strong class="css-truncate-target">denied.txt</strong></a><p class="f6 color-fg-muted">Denied connect sample</p></div></div>
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0005"><strong class="css-truncate-target">abort.txt</strong></a><p class="f6 color-fg-muted">Abort sample</p></div></div>
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0006"><strong class="css-truncate-target">bad-login.txt</strong></a><p class="f6 color-fg-muted">Redirect login sample</p></div></div>
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0007"><strong class="css-truncate-target">bad-cross.txt</strong></a><p class="f6 color-fg-muted">Redirect cross-gist sample</p></div></div>
    <div class="gist-snippet"><div class="gist-snippet-meta"><a href="/other/aa0008"><strong class="css-truncate-target">bad-html.txt</strong></a><p class="f6 color-fg-muted">HTML raw sample</p></div></div>
  `);

  const fixture = https.createServer({ key, cert }, async (req, res) => {
    const host = (req.headers.host || '').split(':')[0].toLowerCase();
    const url = new URL(req.url, `https://${host}`);
    serverHits.push({ host, pathname: url.pathname });

    if (host === 'gist.github.com') {
      if (url.pathname === '/other/aa0001/raw/truncated.txt') {
        res.writeHead(301, { Location: 'https://gist.githubusercontent.com/other/aa0001/raw/a001001/truncated.txt' }).end();
        return;
      }
      if (url.pathname === '/other/aa0002/raw/notes.md') {
        if (mdRawGate) {
          const gate = mdRawGate;
          mdRawGate = null;
          await gate.promise;
        }
        if (mdRawShouldFail) {
          res.writeHead(503, { 'Content-Type': 'text/plain' }).end('Service Unavailable');
          return;
        }
        res.writeHead(301, { Location: 'https://gist.githubusercontent.com/other/aa0002/raw/a002002/notes.md' }).end();
        return;
      }
      if (url.pathname === '/other/aa0004/raw/denied.txt') {
        res.writeHead(302, { Location: 'https://gist.githubusercontent.com/other/aa0004/raw/a004004/denied.txt' }).end();
        return;
      }
      if (url.pathname === '/other/aa0005/raw/abort.txt') {
        if (abortGate) {
          const gate = abortGate;
          abortGate = null;
          await gate.promise;
        }
        res.writeHead(301, { Location: 'https://gist.githubusercontent.com/other/aa0005/raw/a005005/abort.txt' }).end();
        return;
      }
      if (url.pathname === '/other/aa0006/raw/bad-login.txt') {
        res.writeHead(302, { Location: 'https://gist.github.com/login' }).end();
        return;
      }
      if (url.pathname === '/other/aa0007/raw/bad-cross.txt') {
        res.writeHead(301, { Location: 'https://gist.githubusercontent.com/evil/cafebabe99/raw/evil.js' }).end();
        return;
      }
      if (url.pathname === '/other/aa0008/raw/bad-html.txt') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<html><body>not raw</body></html>');
        return;
      }
      if (url.pathname === '/login') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<html><body>LOGIN_PAGE_SECRET</body></html>');
        return;
      }

      // Real GitHub CSP: connect-src 'self' explicitly omits gist.githubusercontent.com.
      res.setHeader('Content-Security-Policy', "connect-src 'self'");
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (url.pathname === '/tester') {
        res.end(doc(''));
      } else if (url.pathname === '/tester/starred') {
        res.end(starredList);
      } else if (url.pathname === '/other/aa0001') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">Truncated CSP sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">truncated.txt</a></div>
          <a href="/other/aa0001/raw/truncated.txt">Raw</a>
          ${truncatedVisible.split('\n').map(l => `<div class="blob-code-inner">${l}</div>`).join('')}
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`));
      } else if (url.pathname === '/other/aa0002') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">Markdown CSP sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">notes.md</a></div>
          <a href="/other/aa0002/raw/notes.md">Raw</a>
          <article class="markdown-body">${markdownRendered}</article></div></main>`));
      } else if (url.pathname === '/other/aa0003') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">Complete DOM sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">lyra.txt</a></div>
          <a href="/other/aa0003/raw/lyra.txt">Raw</a>
          ${lyraLines.map(l => `<div class="blob-code-inner">${l}</div>`).join('')}</div></main>`));
      } else if (url.pathname === '/other/aa0004') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">Denied connect sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">denied.txt</a></div>
          <a href="/other/aa0004/raw/denied.txt">Raw</a>
          <div class="blob-code-inner">VISIBLE_FALLBACK_COPYABLE</div>
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`));
      } else if (url.pathname === '/other/aa0005') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">Abort sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">abort.txt</a></div>
          <a href="/other/aa0005/raw/abort.txt">Raw</a>
          <div class="blob-code-inner">ABORT_VISIBLE</div>
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`));
      } else if (url.pathname === '/other/aa0006') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">Redirect login sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">bad-login.txt</a></div>
          <a href="/other/aa0006/raw/bad-login.txt">Raw</a>
          <div class="blob-code-inner">SAFE_VISIBLE_LOGIN</div>
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`));
      } else if (url.pathname === '/other/aa0007') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">Redirect cross-gist sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">bad-cross.txt</a></div>
          <a href="/other/aa0007/raw/bad-cross.txt">Raw</a>
          <div class="blob-code-inner">SAFE_VISIBLE_CROSS</div>
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`));
      } else if (url.pathname === '/other/aa0008') {
        res.end(doc(`<main class="gist-content"><div class="gisthead"></div><div class="gist-description">HTML raw sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">bad-html.txt</a></div>
          <a href="/other/aa0008/raw/bad-html.txt">Raw</a>
          <div class="blob-code-inner">SAFE_VISIBLE_HTML</div>
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`));
      } else {
        res.writeHead(404).end();
      }
      return;
    }

    if (host === 'gist.githubusercontent.com') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      if (url.pathname === '/other/aa0001/raw/a001001/truncated.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(truncatedFull);
      } else if (url.pathname === '/other/aa0002/raw/a002002/notes.md') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(markdownSource);
      } else if (url.pathname === '/other/aa0004/raw/a004004/denied.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('DENIED_RECOVERED_RAW');
      } else if (url.pathname === '/other/aa0005/raw/a005005/abort.txt') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ABORT_RAW_TEXT');
      } else if (url.pathname === '/evil/cafebabe99/raw/evil.js') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('HIJACKED_CDN_PAYLOAD');
      } else {
        res.writeHead(404).end();
      }
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  const port = fixture.address().port;
  const activeHostRequests = new Map();
  const abortedHostIds = [];

  function hostHttpsGet(targetUrl, id, redirectsLeft = 5) {
    return new Promise(resolve => {
      const parsed = new URL(targetUrl);
      const req = https.request({
        hostname: '127.0.0.1',
        port,
        path: parsed.pathname + parsed.search,
        method: 'GET',
        headers: { Host: parsed.hostname },
        rejectUnauthorized: false,
      }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const next = new URL(res.headers.location, targetUrl).href;
          hostHttpsGet(next, id, redirectsLeft - 1).then(resolve);
          return;
        }
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => {
          activeHostRequests.delete(id);
          const responseHeaders = Object.entries(res.headers)
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\r\n');
          resolve({
            status: res.statusCode,
            finalUrl: targetUrl,
            responseHeaders,
            responseText: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });
      activeHostRequests.set(id, req);
      req.on('error', () => {
        activeHostRequests.delete(id);
        resolve({ error: abortedHostIds.includes(id) ? 'aborted' : 'network' });
      });
      req.end();
    });
  }

  let cspBrowser;
  try {
    cspBrowser = await chromium.launch({
      channel: 'chromium',
      executablePath: process.env.GIST_CHROMIUM,
      args: [
        '--no-proxy-server',
        `--host-resolver-rules=MAP gist.github.com 127.0.0.1:${port}, MAP gist.githubusercontent.com 127.0.0.1:${port}, MAP * ~NOTFOUND`,
        `--ignore-certificate-errors-spki-list=${certHash}`,
      ],
    });
    const context = await cspBrowser.newContext({ locale: 'zh-CN' });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://gist.github.com' });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    await page.exposeFunction('__gmXhrHost', async details => {
      if (denyConnect) return { error: 'denied' };
      if (forceTimeout) return { error: 'timeout' };
      return hostHttpsGet(details.url, details.id);
    });
    await page.exposeFunction('__gmXhrAbort', id => {
      abortedHostIds.push(id);
      activeHostRequests.get(id)?.destroy();
      activeHostRequests.delete(id);
    });

    await page.goto('https://gist.github.com/tester/starred');
    // Proof that real browser CSP blocks in-page fetch when following 301 to gist.githubusercontent.com.
    const pageFetchBlocked = await page.evaluate(async () => {
      try {
        await fetch('https://gist.github.com/other/aa0001/raw/truncated.txt', {
          mode: 'cors', credentials: 'omit', cache: 'no-store',
        });
        return false;
      } catch {
        return true;
      }
    });
    assert.equal(pageFetchBlocked, true, 'Page fetch following 301 to gist.githubusercontent.com must be blocked by CSP');

    await mountUserscript(page, [['locale', 'zh-CN']]);
    const openOrb = () => page.getByRole('button', { name: '打开 Gist 工作台', exact: true });
    await openOrb().click();
    await page.getByRole('heading', { name: '我的收藏', exact: true }).waitFor();

    // 1. Truncated Gist under real CSP + 301 redirect: GM_xmlhttpRequest loads full Raw from CDN with no error.
    await page.locator('.card[data-path="/other/aa0001"] .card-title').click();
    await page.locator('.detail-source').filter({ hasText: 'FULL_RAW_FROM_CDN_301_LINE_3' }).waitFor();
    assert.equal(await page.locator('.editor-notice').count(), 0);
    assert(serverHits.some(hit => hit.host === 'gist.githubusercontent.com' && hit.pathname === '/other/aa0001/raw/a001001/truncated.txt'));
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), truncatedFull);

    // 2. Small complete DOM text file (lyra.txt, 98 lines): skips Raw completely, 0 GM_XHR calls, copyable.
    await page.locator('.back').click();
    const xhrBeforeLyra = await page.evaluate(() => window.__gmXhrLog.length);
    const hitsBeforeLyra = serverHits.length;
    await page.locator('.card[data-path="/other/aa0003"] .card-title').click();
    await page.locator('.detail-source').filter({ hasText: 'lyra line 98' }).waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.editor-notice').count(), 0);
    assert.equal(await page.evaluate(() => window.__gmXhrLog.length), xhrBeforeLyra, 'Complete DOM text file must skip GM_xmlhttpRequest');
    assert.equal(serverHits.slice(hitsBeforeLyra).filter(hit => hit.pathname.includes('/raw/')).length, 0);
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), lyraText);

    // 3. Markdown Gist (only .markdown-body, 0 blob rows): readable preview while pending, full source after 301 Raw.
    await page.locator('.back').click();
    const mdGate = mdRawGate = deferred();
    await page.locator('.card[data-path="/other/aa0002"] .card-title').click();
    await page.locator('.editor-body').filter({ hasText: 'Markdown Rendered Fallback' }).waitFor();
    assert.equal(await page.locator('.markdown-toggle').isDisabled(), true);
    mdGate.resolve();
    await page.locator('.detail-source').filter({ hasText: 'const fromRaw = 42;' }).waitFor();
    assert.equal(await page.locator('.editor-notice').count(), 0);
    assert.equal(await page.locator('.markdown-toggle').isDisabled(), false);
    await page.getByRole('button', { name: '预览', exact: true }).click();
    await page.locator('.editor-body').filter({ hasText: 'Markdown Rendered Fallback' }).waitFor();
    await page.getByRole('button', { name: '源码', exact: true }).click();

    // 3b. Markdown Gist when Raw fails: preview stays visible (not blank), Retry recovers source.
    await page.locator('.back').click();
    mdRawShouldFail = true;
    await page.goto('https://gist.github.com/other/aa0002');
    await mountUserscript(page, [['locale', 'zh-CN']]);
    await openOrb().click();
    await page.locator('.retry-raw').waitFor();
    await page.locator('.editor-body').filter({ hasText: 'Markdown Rendered Fallback' }).waitFor();
    mdRawShouldFail = false;
    await page.locator('.retry-raw').click();
    await page.locator('.detail-source').filter({ hasText: 'const fromRaw = 42;' }).waitFor();
    assert.equal(await page.locator('.retry-raw').count(), 0);

    // 4. @connect denied: clean fallback to visibleCode, copy button stays visible & copies visibleCode, no loop, Retry works.
    await page.goto('https://gist.github.com/tester/starred');
    await mountUserscript(page, [['locale', 'zh-CN']]);
    await openOrb().click();
    denyConnect = true;
    const xhrBeforeDeny = await page.evaluate(() => window.__gmXhrLog.length);
    await page.locator('.card[data-path="/other/aa0004"] .card-title').click();
    await page.locator('.retry-raw').waitFor();
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.__gmXhrLog.length), xhrBeforeDeny + 1, 'Denied @connect must not re-prompt in a loop');
    assert.match(await page.locator('.detail-source').textContent(), /VISIBLE_FALLBACK_COPYABLE/);
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'VISIBLE_FALLBACK_COPYABLE');
    // Timeout fallback also preserves copyable visibleCode and Retry.
    denyConnect = false;
    forceTimeout = true;
    await page.locator('.retry-raw').click();
    await page.locator('.retry-raw').waitFor();
    await page.getByRole('button', { name: '复制', exact: true }).waitFor();
    forceTimeout = false;
    await page.locator('.retry-raw').click();
    await page.locator('.detail-source').filter({ hasText: 'DENIED_RECOVERED_RAW' }).waitFor();
    assert.equal(await page.locator('.retry-raw').count(), 0);

    // 5. Abort: leaving detail aborts in-flight GM_xmlhttpRequest via req.abort().
    await page.locator('.back').click();
    const holdAbort = abortGate = deferred();
    await page.locator('.card[data-path="/other/aa0005"] .card-title').click();
    await page.locator('.detail-editor').waitFor();
    await page.waitForFunction(() => window.__gmXhrLog.some(item => item.url.includes('/other/aa0005/raw/abort.txt')));
    await page.locator('.back').click();
    assert.equal(await page.evaluate(() => window.__gmXhrLog.some(item => item.url.includes('/other/aa0005/raw/abort.txt') && item.aborted)), true);
    assert(abortedHostIds.length >= 1, 'Leaving detail must call GM_xmlhttpRequest abort()');
    holdAbort.resolve();

    // 6. Security rejections on finalUrl / HTML response under real 301/302 redirects.
    for (const [gistPath, safeText, forbiddenPattern] of [
      ['/other/aa0006', 'SAFE_VISIBLE_LOGIN', /LOGIN_PAGE_SECRET/],
      ['/other/aa0007', 'SAFE_VISIBLE_CROSS', /HIJACKED_CDN_PAYLOAD/],
      ['/other/aa0008', 'SAFE_VISIBLE_HTML', /not raw/],
    ]) {
      await page.locator(`.card[data-path="${gistPath}"] .card-title`).click();
      await page.locator('.retry-raw').waitFor();
      const displayed = await page.locator('.detail-source').textContent();
      assert(displayed.includes(safeText), `Fallback visibleCode missing for ${gistPath}`);
      assert.doesNotMatch(displayed, forbiddenPattern, `Untrusted payload leaked for ${gistPath}`);
      await page.locator('.back').click();
    }

    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await cspBrowser?.close();
    fixture.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
