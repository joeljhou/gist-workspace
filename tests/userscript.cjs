const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.GIST_PLAYWRIGHT || 'playwright');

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
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 1, tabObserversActive: 1, tabScrollAdded: 1, tabScrollActive: 1,
    });
    for (const filename of ['beta.py', 'gamma.ts', 'delta.md', 'epsilon.sh', 'alpha.js', 'delta.md']) {
      await page.getByRole('button', { name: filename, exact: true }).click();
    }
    await page.getByRole('button', { name: '预览', exact: true }).click();
    await page.getByRole('button', { name: '源码', exact: true }).click();
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 1, tabObserversActive: 1, tabScrollAdded: 1, tabScrollActive: 1,
    });
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
    for (const filename of ['beta.py', 'gamma.ts', 'alpha.js']) {
      await page.getByRole('button', { name: filename, exact: true }).click();
    }
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 2, tabObserversActive: 1, tabScrollAdded: 2, tabScrollActive: 1,
    });
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '返回列表', exact: true }).waitFor();
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 3, tabObserversActive: 1, tabScrollAdded: 3, tabScrollActive: 1,
    });
    await page.getByRole('button', { name: '返回列表', exact: true }).click();
    await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 3, tabObserversActive: 0, tabScrollAdded: 3, tabScrollActive: 0,
    });
    await page.getByRole('button', { name: '当前 Gist', exact: true }).click();
    await page.getByRole('button', { name: 'alpha.js', exact: true }).waitFor();
    await page.getByRole('button', { name: 'gamma.ts', exact: true }).click();
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 4, tabObserversActive: 1, tabScrollAdded: 4, tabScrollActive: 1,
    });
    await closeOrb().click();
    await openOrb().waitFor();
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 4, tabObserversActive: 0, tabScrollAdded: 4, tabScrollActive: 0,
    });
    assert.equal(await page.evaluate(() => document.querySelector('#gist-workspace-extension').shadowRoot.querySelector('main').childElementCount), 0);
    await openOrb().click();
    await page.getByRole('button', { name: 'gamma.ts', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'gamma.ts', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await readTabStats(), {
      tabObserversCreated: 5, tabObserversActive: 1, tabScrollAdded: 5, tabScrollActive: 1,
    });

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
    console.log('PASS userscript: English detection, GM menu updates, unified control panel, orb visibility sync, draft fidelity, live confirmation, native title restoration and bidirectional URL routing.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
