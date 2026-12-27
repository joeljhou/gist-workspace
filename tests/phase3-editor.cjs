const assert = require('node:assert/strict');

module.exports = async function checkPhase3Editor(browser, mount) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const editor = page.locator('.editor-input');
  const wrap = page.locator('.wrap-control');
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const cdp = await page.context().newCDPSession(page);
  async function checkReleased(reason) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
    assert.equal(await page.evaluate(() => Boolean(window.oldEditor.deref())), false, reason);
  }

  try {
    await page.route('**/*', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><meta name="user-login" content="tester"><body>Gist',
    }));
    await page.goto('https://gist.github.com/');
    if (mount) await mount(page);
    await open();
    const initialWrap = await wrap.getAttribute('aria-pressed');
    if (initialWrap === 'false') await wrap.click();
    await page.locator('.format-search').fill('JavaScript');
    await page.getByRole('option', { name: 'JavaScript', exact: true }).click();
    const burst = await editor.evaluate(async area => {
      const root = area.getRootNode();
      const overlay = root.querySelector('.edit-highlight');
      let paints = 0;
      const observer = new MutationObserver(records => { paints += records.length; });
      observer.observe(overlay, { childList: true });
      for (let i = 0; i < 12; i++) {
        area.value = 'const title = "' + 'a'.repeat(400) + '";\n' + 'const x = 1;\n'.repeat(60 + i);
        area.dispatchEvent(new Event('input'));
      }
      const immediate = observer.takeRecords().length;
      await new Promise(requestAnimationFrame);
      observer.disconnect();
      return [immediate, paints, overlay.childElementCount, overlay.lastElementChild.dataset.number,
        overlay.querySelectorAll('.token').length];
    });
    assert.deepEqual(burst, [0, 1, 73, '73', 0], 'One wrapped paint per burst, before delayed highlighting');
    await page.locator('.edit-highlight .token-keyword').first().waitFor();
    assert.equal(await page.locator('.editor-footer span').last().textContent(), '73 行');

    const scroll = await editor.evaluate(async area => {
      const root = area.getRootNode();
      const overlay = root.querySelector('.edit-highlight');
      const gutter = root.querySelector('.edit-gutter');
      const toggle = root.querySelector('.wrap-control');
      for (let i = 0; i < 3; i++) toggle.click();
      await new Promise(requestAnimationFrame);
      const before = [overlay.scrollTop, overlay.scrollLeft];
      for (let i = 1; i <= 20; i++) {
        area.scrollTop = i * 10;
        area.scrollLeft = i * 5;
        area.dispatchEvent(new Event('scroll'));
      }
      const immediate = [overlay.scrollTop, overlay.scrollLeft];
      await new Promise(requestAnimationFrame);
      return { before, immediate, after: [overlay.scrollTop, overlay.scrollLeft, gutter.scrollTop],
        numbers: gutter.textContent.split('\n').length };
    });
    assert.deepEqual(scroll.immediate, scroll.before, 'Scroll writes must wait for the frame');
    assert.deepEqual(scroll.after, [200, 100, 200]);
    assert.equal(scroll.numbers, 73);
    if (initialWrap === 'true') await wrap.click();

    await editor.fill('const x = 1;\n'.repeat(2500));
    await page.locator('.editor-footer span').filter({ hasText: '2501 行' }).waitFor();
    assert.equal(await page.locator('.edit-line, .edit-surface.numbered, .edit-surface.highlighted').count(), 0);

    const text = 'const message = "输入法";\n';
    await editor.evaluate(async (area, text) => {
      area.dispatchEvent(new CompositionEvent('compositionstart'));
      area.value = text;
      area.dispatchEvent(new Event('input'));
      await new Promise(requestAnimationFrame);
    }, text);
    assert.equal(await page.locator('.edit-surface.highlighted').count(), 0);
    await editor.dispatchEvent('compositionend');
    await page.locator('.edit-highlight .token-keyword').first().waitFor();

    // Switch files with a debounce timer and a scroll frame pending.
    await editor.evaluate(async area => {
      window.oldEditor = new WeakRef(area);
      area.dispatchEvent(new Event('input'));
      await new Promise(requestAnimationFrame);
      area.dispatchEvent(new Event('scroll'));
      area.getRootNode().querySelector('.draft-tab-add').click();
    });
    assert.equal(await editor.inputValue(), '');
    await checkReleased('Switching files must release the previous editor');
    const language = await editor.evaluate(area => {
      const root = area.getRootNode();
      area.value = 'last keystroke';
      area.dispatchEvent(new Event('input'));
      root.querySelector('.draft-tab .tab').click();
      return root.querySelector('.format-search').value;
    });
    assert.equal(language, 'JavaScript', 'File selection must initialize the picker before the next frame');
    assert.equal(await editor.inputValue(), text);
    await page.locator('.draft-tab .tab').last().click();
    assert.equal(await editor.inputValue(), 'last keystroke', 'Draft updates must be synchronous');
    await page.locator('.gw-main[aria-pressed="true"]').click();
    const discard = page.locator('.confirm-dialog .danger');
    await discard.evaluate(button => button.addEventListener('click', () => {
      const area = button.getRootNode().querySelector('.editor-input');
      window.oldEditor = new WeakRef(area);
      area.dispatchEvent(new Event('input'));
    }, { capture: true, once: true }));
    await discard.click();
    await editor.waitFor({ state: 'detached' });
    await checkReleased('Closing must release the editor');

    await open();
    await editor.evaluate(area => {
      window.oldEditor = new WeakRef(area);
      area.value = 'unpainted';
      area.dispatchEvent(new Event('input'));
      document.querySelector('meta[name="user-login"]').remove();
    });
    await page.locator('.account-changed').waitFor();
    await checkReleased('Freezing must release the editor');
    assert.deepEqual(errors, []);
    console.log('PASS phase3-editor: coalesced input and scroll, wrap, IME, highlight, editor GC');
  } finally {
    await cdp.detach();
    await page.close();
  }
};
