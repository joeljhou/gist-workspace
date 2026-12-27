const assert = require('node:assert/strict');

// Hold only comment frames in the page world (GM harness) and the extension's
// isolated world. Each test advances the real callback without racing the GPU.
async function controlFrames(page) {
  const cdp = await page.context().newCDPSession(page);
  const worlds = [];
  cdp.on('Runtime.executionContextCreated', ({ context }) => worlds.push(context));
  await cdp.send('Runtime.enable');
  function install() {
    const root = document.documentElement;
    const schedule = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    let serial = 0;
    const frames = new Map();
    window.requestAnimationFrame = callback => {
      if (callback.name !== 'mountBatch') return schedule(callback);
      frames.set(--serial, callback);
      root.dataset.pendingComments = frames.size;
      return serial;
    };
    window.cancelAnimationFrame = id => {
      if (!frames.delete(id)) return cancel(id);
      root.dataset.pendingComments = frames.size;
      root.dataset.canceledComments = Number(root.dataset.canceledComments || 0) + 1;
    };
    window.addEventListener('advance-comments', () => {
      for (const [id, callback] of [...frames]) {
        frames.delete(id);
        root.dataset.pendingComments = frames.size;
        callback(performance.now());
      }
    });
  }
  for (const context of worlds) {
    if (!context.auxData?.isDefault && !context.origin.startsWith('chrome-extension://')) continue;
    await cdp.send('Runtime.evaluate', { contextId: context.id, expression: '(' + install.toString() + ')()' });
  }
  await cdp.detach();
}

module.exports = async function checkPhase3Comments(browser, mount) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const gist = '/tester/abc123';
  const other = '/tester/def456';
  const token = '<input name="authenticity_token" value="fixture">';
  const html = body => '<!doctype html><meta charset="utf-8"><meta name="user-login" content="tester"><body>' + body;
  const file = '<div class="file"><div class="file-info"><a href="#file-1">main.js</a></div>' +
    '<a href="' + gist + '/raw/main.js">Raw</a><div class="blob-code-inner">42</div></div>';
  const edit = `<form method="post" action="${gist}">${token}<input name="gist[description]" value="Long thread">
    <div class="js-gist-files"><div class="js-gist-file"><input class="js-gist-filename" value="main.js">
      <textarea class="js-blob-contents">42</textarea></div></div></form>`;
  const comment = (id, body) => `<div class="js-comment-container" id="gistcomment-${id}">
    <a class="author">tester</a><div class="comment-body">${body}</div></div>`;
  const thread = file + `<form method="post" action="${gist}/comments">${token}<textarea name="comment[body]"></textarea></form>` +
    comment(1, '<a href="#gistcomment-132">Jump</a>') +
    Array.from({ length: 159 }, (_, i) => comment(i + 2, 'Reply ' + (i + 2))).join('');
  const rows = [gist, other].map(path => `<div class="gist-snippet"><div class="gist-snippet-meta">
    <a href="${path}"><strong class="css-truncate-target">main.js</strong></a>
    <a href="${path}"><svg class="octicon-code-square"></svg>1 file</a></div></div>`).join('');
  let posts = 0;
  await page.route('**/*', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === gist + '/comments' && request.method() === 'POST') {
      posts++;
      return route.fulfill({ body: 'ok' });
    }
    const body = request.isNavigationRequest() ? '' : path === gist + '/edit' ? edit :
      path === gist ? thread + (posts > 1 ? comment(161, 'Reply 160') : '') :
      path === '/tester' ? rows : path === other + '/edit' ? edit.replace(gist, other) :
      path === other ? file.replace(gist, other) + comment(162, 'Other Gist') : '';
    return route.fulfill({ contentType: 'text/html', body: html(body) });
  });
  const section = page.locator('#gist-comments');
  const articles = section.locator('article.comment');
  const open = async () => {
    await page.locator('.gw-main[aria-pressed="false"]').click();
    await section.waitFor();
  };
  const pending = () => page.evaluate(() => Number(document.documentElement.dataset.pendingComments));
  const cancellations = () => page.evaluate(() => Number(document.documentElement.dataset.canceledComments || 0));
  const advance = () => page.evaluate(() => window.dispatchEvent(new Event('advance-comments')));
  const onScreen = id => section.locator('#gistcomment-' + id).evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  });

  try {
    await page.goto('https://gist.github.com' + gist + '#gistcomment-150');
    if (mount) await mount(page);
    await page.locator('.gw-main').waitFor();
    await controlFrames(page);
    await open();
    assert.equal(await pending(), 1);
    const first = await articles.count();
    assert(first >= 2 && first <= 13, 'Mount at least one reply, up to 12, plus just the deep link');
    assert.match(await section.locator('h2').textContent(), /160/);
    assert(await onScreen(150));
    const permalink = section.locator('#gistcomment-1 .inline a');
    assert.equal(await permalink.getAttribute('target'), '_blank');
    assert.equal(await permalink.evaluate(link => {
      let intercepted;
      link.closest('dialog').addEventListener('click', event => {
        intercepted = event.defaultPrevented;
        event.preventDefault(); // Observe the browser's default action without opening a live tab.
      }, { once: true });
      link.click();
      return intercepted;
    }), false, 'The external permalink must still open the native page');
    await section.getByText('Jump').click();
    assert(await onScreen(132));
    assert.equal(await articles.count(), first + 1);
    await advance();
    const step = await articles.count();
    assert(step > first + 1 && step <= first + 13);
    await page.evaluate(() => { location.hash = 'gistcomment-145'; });
    assert(await onScreen(145));
    await page.evaluate(async () => {
      for (let i = 0; i < 160 && document.documentElement.dataset.pendingComments === '1'; i++) {
        await new Promise(requestAnimationFrame);
        window.dispatchEvent(new Event('advance-comments'));
      }
    });
    assert.equal(await pending(), 0);
    assert(await onScreen(145), 'Filling earlier comments must keep the target visible');
    assert.deepEqual(await articles.evaluateAll(nodes => nodes.map(n => n.id)),
      Array.from({ length: 160 }, (_, i) => 'gistcomment-' + (i + 1)));
    assert(await section.locator('.comment-form:last-child').isVisible());

    const close = () => page.locator('.gw-main[aria-pressed="true"]').click();
    await close();
    await open();
    await section.evaluate(node => { node.closest('dialog').scrollTop = 0; });
    await advance();
    assert.equal(await section.evaluate(node => node.closest('dialog').scrollTop), 0, 'Respect manual scrolling');
    const area = section.locator('textarea');
    await area.click();
    await area.fill('Reply 160');
    const position = () => area.evaluate(node => node.getBoundingClientRect().top);
    const top = await position();
    await advance();
    assert(Math.abs(await position() - top) < 2, 'Keep a focused composer visible while inserting replies above it');
    assert(await area.evaluate(node => node === node.getRootNode().activeElement));
    await section.evaluate(node => { node.closest('dialog').scrollTop = 0; });
    await advance();
    assert.equal(await section.evaluate(node => node.closest('dialog').scrollTop), 0, 'Allow scrolling away from the composer');
    const send = section.locator('button[type="submit"]');
    await send.click();
    await page.locator('.toast').filter({ hasText: /尚未确认|Could not confirm/ }).waitFor();
    assert.equal(await area.inputValue(), 'Reply 160', 'An unmounted old reply cannot confirm a post');
    const before = await cancellations();
    await send.click();
    await section.locator('h2').filter({ hasText: '161' }).waitFor();
    assert.equal(await area.inputValue(), '');
    assert.equal(await cancellations(), before + 1, 'Refresh must cancel the original frame');
    assert.equal(await pending(), 1);
    await close();
    assert.equal(await pending(), 0);
    await open();
    await page.locator('.back').click();
    assert.equal(await pending(), 0);
    await page.locator(`.card[data-path="${other}"]`).waitFor();
    await page.locator(`.card[data-path="${gist}"] .card-title`).click();
    await section.waitFor();
    assert.equal(await pending(), 1);
    await page.locator('.detail-nav .actions button:enabled').click();
    await section.getByText('Other Gist').waitFor();
    assert.equal(await pending(), 0);
    assert.equal(await articles.count(), 1);
    await page.locator('.detail-nav .actions button:enabled').click();
    await section.locator('#gistcomment-1').waitFor();
    assert.equal(await pending(), 1);
    await page.evaluate(() => { document.querySelector('meta[name="user-login"]').content = 'other'; });
    await page.locator('.account-changed').waitFor();
    assert.equal(await pending(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS phase3-comments: incremental rendering, deep links, post evidence and cancellation');
  } finally {
    await page.close();
  }
};
