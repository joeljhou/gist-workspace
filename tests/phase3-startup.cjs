const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

// Use non-pausing logpoints in the actual bundles. Neither extension globals nor the
// userscript's private scope are accessible from the page's JavaScript world.
async function countStartup(page, userscript) {
  const cdp = await page.context().newCDPSession(page);
  const counts = { prism: 0, marked: 0, launcherVisible: 0 };
  cdp.on('Runtime.executionContextsCleared', () => {
    counts.prism = counts.marked = counts.launcherVisible = 0;
  });
  cdp.on('Runtime.consoleAPICalled', ({ args }) => {
    if (args[0]?.value === 'startup-probe' && Object.hasOwn(counts, args[1]?.value)) counts[args[1].value]++;
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Debugger.enable');
  const files = userscript ? ['gist-workspace.user.js'] : ['extension/platform.js', 'extension/workspace.js'];
  for (const file of files) {
    const source = await fs.readFile(path.join(__dirname, '../dist', file), 'utf8');
    for (const [lineNumber, line] of source.split('\n').entries()) {
      let probe;
      if (line.includes('const highlighter = (() =>')) probe = "'prism'";
      if (line.includes('const markdownParser = (() =>')) probe = "'marked'";
      if (line.includes('chrome.storage.onChanged.addListener(')) probe = 'key';
      // Also count direct GM registrations outside watchSetting, e.g. menu refresh.
      const gm = line.match(/GM_addValueChangeListener\((key|'launcherVisible'),/);
      if (gm) probe = gm[1];
      if (probe) await cdp.send('Debugger.setBreakpointByUrl', {
        urlRegex: '/' + path.basename(file).replaceAll('.', '\\.') + '$',
        lineNumber, condition: `(console.debug('startup-probe', ${probe}), false)`,
      });
    }
  }
  return initializations => assert.deepEqual(counts, { prism: initializations, marked: initializations, launcherVisible: 1 });
}

const markdown = '# Startup\n\n```js\nconst answer = 42;\n```';
const gist = '/tester/c0ffee';
const html = body => `<!doctype html><meta charset="utf-8"><meta name="user-login" content="tester"><title>Native</title><body>${body}</body>`;
const detail = html(`<main class="gist-content"><div class="gisthead"></div><a href="${gist}/edit">Edit</a>
  <div class="file"><div class="file-info"><a href="#file-readme">README.md</a></div>
  <a href="${gist}/raw/README.md">Raw</a><div class="blob-code-inner">${markdown}</div></div></main>`);
const edit = html(`<form method="post" action="${gist}"><input name="authenticity_token" value="fixture">
  <input name="gist[description]" value="Startup"><div class="js-gist-files"><div class="js-gist-file">
  <input class="js-gist-filename" value="README.md"><textarea class="js-blob-contents">${markdown}</textarea></div></div></form>`);

module.exports = async function checkPhase3Startup(browser, mount, mode) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    // Real Tampermonkey wraps and renames the script. Exercise its UI here and
    // count the original userscript's call sites in the mock GM suite.
    const checkCounts = mode === 'tampermonkey' ? null : await countStartup(page, Boolean(mount));
    const reads = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (['fetch', 'xhr'].includes(route.request().resourceType())) reads.push(url.pathname);
      if (url.pathname === gist || url.pathname === gist + '/edit') {
        return route.fulfill({ contentType: 'text/html', body: url.pathname === gist ? detail : edit });
      }
      return route.fulfill({ status: 404 });
    });
    await page.goto('https://gist.github.com' + gist);
    if (mount) await mount(page);
    const host = page.locator('#gist-workspace-extension');
    const orb = host.locator('.gw-main');
    const close = host.locator('.workspace-close');
    const orbSwitch = host.locator('#gw-control-panel .gw-visibility');
    const topSwitch = host.locator('.preferences-menu .gw-visibility');
    const dialog = host.locator('dialog');
    await orb.waitFor();

    async function checkCold() {
      assert.equal(await dialog.count(), 0);
      assert.equal(await topSwitch.count(), 0);
      assert.deepEqual(await host.evaluate(node => node.shadowRoot.adoptedStyleSheets.map(sheet =>
        [...sheet.cssRules].some(rule => rule.cssText.includes('.workspace-close')))), [false], 'Only launcher CSS before first open');
      checkCounts?.(0);
    }

    await checkCold();
    await orb.hover();
    await host.locator('.gw-settings').click();
    await orbSwitch.click();
    await orb.waitFor({ state: 'hidden' });
    assert.equal(await orbSwitch.getAttribute('aria-checked'), 'false');
    await orbSwitch.click();
    await orb.waitFor();
    await page.keyboard.press('Escape');
    await orbSwitch.waitFor({ state: 'hidden' });
    await checkCold();

    await orb.click();
    await host.locator('.detail-source .token').first().waitFor();
    await host.getByRole('button', { name: '预览', exact: true }).click();
    await host.locator('.editor-body h1').filter({ hasText: 'Startup' }).waitFor();
    await host.locator('.editor-body pre .token-keyword').first().waitFor();
    checkCounts?.(1);
    const initial = await host.evaluateHandle(node => ({
      dialog: node.shadowRoot.querySelector('dialog'),
      sheets: [...node.shadowRoot.adoptedStyleSheets],
    }));
    assert.equal(await initial.evaluate(value => value.sheets.length), 2);

    async function checkVisibility(visible, mobile = false) {
      await orb.waitFor({ state: visible ? 'visible' : 'hidden' });
      await close.waitFor({ state: mobile || !visible ? 'visible' : 'hidden' });
      for (const toggle of [orbSwitch, topSwitch]) assert.equal(await toggle.getAttribute('aria-checked'), String(visible));
    }

    await checkVisibility(true);
    await page.setViewportSize({ width: 551, height: 800 });
    await checkVisibility(true);
    await host.locator('.preferences-menu summary').click();
    await topSwitch.click();
    await checkVisibility(false);
    await topSwitch.click();
    await checkVisibility(true);
    await page.keyboard.press('Escape');
    await topSwitch.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 550, height: 800 });
    await checkVisibility(true, true);
    await close.click();
    await dialog.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 551, height: 800 });
    for (let i = 0; i < 2; i++) {
      await orb.click();
      await dialog.waitFor();
      await host.getByRole('button', { name: 'README.md', exact: true }).waitFor();
      await checkVisibility(true);
      assert(await host.evaluate((node, first) => {
        const root = node.shadowRoot;
        return root.querySelector('dialog') === first.dialog && root.adoptedStyleSheets.length === first.sheets.length &&
          first.sheets.every((sheet, index) => sheet === root.adoptedStyleSheets[index]);
      }, initial), 'Reopening must reuse the dialog and both stylesheets');
      await orb.click();
      await dialog.waitFor({ state: 'hidden' });
      checkCounts?.(1);
    }

    // An account change may arrive before the first open. Restoring the meta
    // value also verifies that the observer froze this document at sign-out.
    await page.goto('https://gist.github.com' + gist + '?signout');
    if (mount) await mount(page);
    await orb.waitFor();
    await checkCold();
    reads.length = 0;
    const login = await page.locator('meta[name="user-login"]').elementHandle();
    await login.evaluate(node => node.remove());
    await checkCold();
    await login.evaluate(node => document.head.append(node));
    await orb.click();
    await dialog.locator('.account-changed').waitFor();
    assert.doesNotMatch(await dialog.textContent(), /README\.md|Startup|const answer|tester/);
    assert.deepEqual(reads, [], 'A signed-out document must not fetch the old account’s data');
    checkCounts?.(1);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
};
