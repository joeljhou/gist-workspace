const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');

const origin = 'https://gist.github.com';
const profile = '/tester';
const html = body => `<!doctype html><meta charset="utf-8"><meta name="user-login" content="tester"><title>Test</title><body>${body}</body>`;
const row = (path, count = 2, name = 'main.js', secret = false) => `<div class="gist-snippet">
  <div class="gist-snippet-meta"><a href="${path}"><strong class="css-truncate-target">${name}</strong></a>
    <a href="${path}"><svg class="octicon-code-square"></svg>${count} files</a>
    ${secret ? '<span class="Label">Secret</span>' : ''}</div>
  <span class="blob-code-inner">42</span></div>`;
const files = (path, ...names) => names.map(name => `<div class="file"><div class="file-info"><a href="#file">${name}</a></div>
  <a href="${path}/raw/${name}">Raw</a><div class="blob-code-inner">42</div></div>`).join('');

async function fixture(browser, mount, run) {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  const replies = new Map();
  const calls = [];
  const arrivals = new EventEmitter();
  page.on('pageerror', error => errors.push(error.message));
  const serve = (path, response) => replies.set(path, response);
  const count = path => calls.filter(call => call.path === path).length;
  const hold = path => {
    let release;
    serve(path, new Promise(resolve => { release = resolve; }));
    return release;
  };
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname + url.search;
    if (url.origin !== origin) return route.fulfill({ status: 404 });
    if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: html('') });
    calls.push({ path, time: performance.now() });
    arrivals.emit(path);
    const reply = await replies.get(path);
    if (typeof reply === 'string') return route.fulfill({ contentType: 'text/html', body: html(reply) });
    return route.fulfill({ status: reply || 404, body: 'Unavailable' });
  });

  const card = path => page.locator(`.card[data-path="${path}"]`);
  const language = (path, name) => card(path).locator('.language').getByText(name, { exact: true });
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const refresh = page.locator('#library-refresh');
  const progress = page.locator('#library-results .language-progress');
  const arrival = path => once(arrivals, path, { signal: AbortSignal.timeout(6000) });
  const waitFor = (path, action) => Promise.all([arrival(path), action()]);
  try {
    await page.goto(origin + profile);
    if (mount) await mount(page);
    await run({ page, serve, hold, count, calls, card, language, open, refresh, progress, waitFor, arrival });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkRecovery({ page, serve, hold, count, card, language, open, refresh, progress, waitFor }) {
  const first = '/tester/a0001';
  const second = '/tester/b0002';
  const third = '/tester/c0003';
  const single = '/tester/d0004';
  const cursor = '/tester?since=page-one';
  const pageOne = row(first) + row(second) + row(single, 1, 'single.js') + `<a rel="next" href="${cursor}">Next</a>`;
  const ready = page.locator('#library-refresh[aria-busy="false"][aria-disabled="false"]');
  const query = page.locator('#library-query');
  const choose = name => page.locator(`#language-list input[data-language="${name}"]`);
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const changeLocale = async locale => {
    await page.locator('.preferences-menu summary').click();
    await page.locator(`.preferences-menu button[value="${locale}"]`).click();
    await page.keyboard.press('Escape');
  };
  serve(profile, pageOne);
  serve(second, files(second, 'main.js', 'fast.py'));
  serve(third, files(third, 'main.js')); // Fewer files than advertised.
  serve(single, files(single, 'single.js'));
  serve(single + '/edit', `<form method="post" action="${single}"><input name="authenticity_token" value="fixture">
    <input name="gist[description]" value="Single"><div class="js-gist-files"><div class="js-gist-file">
    <input class="js-gist-filename" value="single.js"><textarea class="js-blob-contents">42</textarea></div></div></form>`);
  const pageTwo = hold(cursor);
  const slow = hold(first);
  await waitFor(cursor, open);
  await card(single).waitFor();
  assert.equal(await refresh.getAttribute('aria-busy'), 'true');
  await query.fill('single');
  assert.equal(await page.locator('.card').count(), 1, 'The first page must be interactive during pagination');
  await query.fill('');
  pageTwo(row(third));
  await card(third).waitFor();
  await ready.waitFor();
  await language(second, 'Python').waitFor();
  await card(third).locator('.language-failure').waitFor();
  assert.equal(await progress.locator('span').textContent(), '语言 · 待补全 1 条，失败 1 条');
  assert.equal(await card(first).getAttribute('data-enrichment-status'), 'active');
  assert.equal(await card(third).getAttribute('data-enrichment-status'), 'partial');
  await card(single).evaluate(node => { window.stableCard = node; });
  slow(503);
  await card(first).getByText('语言未完整', { exact: true }).waitFor();
  assert.equal(await card(single).evaluate(node => window.stableCard === node), true, 'A single completion must not rebuild unrelated cards');
  assert.equal(await progress.locator('span').textContent(), '语言 · 失败 2 条');
  await changeLocale('en');
  await card(first).getByText('Incomplete languages', { exact: true }).waitFor();
  assert.equal(await progress.locator('span').textContent(), 'Languages · 2 failed');
  assert.match(await card(first).getByRole('button', { name: 'Retry', exact: true }).getAttribute('title'), /503/);
  await changeLocale('zh-CN');

  // A quick second failure may be coalesced into the same animation frame.
  serve(first, 502);
  await card(first).locator('.retry-language').click();
  await card(first).locator('.retry-language[title*="502"]').waitFor();

  // Retrying one row cannot retry its neighbor or reread either base page.
  serve(first, files(first, 'main.js', 'added.go'));
  await card(first).locator('.retry-language').click();
  await language(first, 'Go').waitFor();
  assert.equal(await card(first).locator('.language-failure').count(), 0);
  assert.equal(count(first), 3);
  assert.equal(count(second), 1);
  assert.equal(count(third), 1);
  assert.equal(count(profile), 1);
  assert.equal(count(cursor), 1);

  await page.locator('#language-facet-label').click();
  await choose('Rust').check();
  assert.equal(await page.locator('.card').count(), 0);
  assert.equal(await page.locator('#library-results .empty').count(), 0);
  assert.equal(await page.locator('#language-facet-progress span').textContent(), '语言 · 失败 1 条');
  const retry = hold(third);
  await waitFor(third, () => page.locator('#language-facet-progress .retry-languages').click());
  await progress.getByText('语言 · 待补全 1 条', { exact: true }).waitFor();
  assert.equal(await page.locator('#library-results .empty').count(), 0);
  assert.equal(await choose('Rust').isChecked(), true);
  retry(files(third, 'main.js', 'added.rs'));
  await language(third, 'Rust').waitFor();
  assert.equal(await choose('Rust').locator('..').locator('.facet-count').textContent(), '1');
  assert.equal(await progress.count(), 0);
  await choose('Rust').uncheck();
  await page.locator('#language-facet-label').click();

  // The first successful page and its cursor survive a failed page and a trip to detail.
  serve(cursor, 502);
  serve(first, 503);
  await refresh.click();
  await page.locator('.scan-error').waitFor();
  await card(first).locator('.language-failure').waitFor();
  await ready.waitFor();
  const reads = count(profile);
  const cursors = count(cursor);
  serve(cursor, row(third));
  serve(first, files(first, 'main.js', 'resumed.go'));
  await card(single).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await click('返回列表');
  await language(third, 'Rust').waitFor();
  await language(first, 'Go').waitFor();
  assert.equal(count(profile), reads);
  assert.equal(count(cursor), cursors + 1);
  assert.equal(await page.locator('.scan-error').count(), 0);

  // A loop is an incomplete scan. Retry the last cursor without repeating page one.
  serve(cursor, row(third) + `<a rel="next" href="${cursor}">Next</a>`);
  await refresh.click();
  await page.locator('#library-results[data-base-status="partial"] .scan-error').waitFor();
  const beforeResume = count(profile);
  serve(cursor, row(third));
  await page.locator('.scan-error button').click();
  await page.locator('#library-results[data-base-status="complete"]').waitFor();
  assert.equal(count(profile), beforeResume);
  assert.equal(await card(third).count(), 1);

  // A failed refresh leaves its retained rows actionable, even if the old
  // generation had a pending request and a failed request.
  serve(profile, row(first) + row(second));
  serve(second, 503);
  const superseded = hold(first);
  await waitFor(first, () => refresh.click());
  await card(second).locator('.retry-language').waitFor();
  serve(profile, 502);
  await refresh.click();
  await page.locator('#library-results[data-base-status="failed"] .scan-error').waitFor();
  serve(first, files(first, 'main.js', 'restored.go'));
  serve(second, files(second, 'main.js', 'restored.py'));
  await card(second).locator('.retry-language').click();
  await language(second, 'Python').waitFor();
  await progress.locator('.retry-languages').click();
  await language(first, 'Go').waitFor();
  superseded(files(first, 'main.js', 'obsolete.rb'));
  assert.equal(await progress.count(), 0);

  // Refresh, change sources, and reopen while an older detail request is held.
  serve(profile, row(first));
  const beforeRefresh = hold(first);
  await waitFor(first, () => refresh.click());
  await ready.waitFor();
  const beforeSwitch = hold(first);
  await waitFor(first, () => refresh.click());
  serve('/tester/starred', row('/else/ffff1', 1, 'star.py'));
  await click('我的收藏');
  await card('/else/ffff1').waitFor();
  beforeRefresh(files(first, 'main.js', 'stale.rb'));
  assert.equal(await card(first).count(), 0);
  const beforeClose = hold(first);
  await waitFor(first, () => click('我的 Gist'));
  await page.locator('.gw-main[aria-pressed="true"]').click();
  serve(first, files(first, 'main.js', 'fresh.py'));
  await open();
  await language(first, 'Python').waitFor();
  beforeSwitch(files(first, 'main.js', 'stale.rb'));
  beforeClose(files(first, 'main.js', 'stale.rb'));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await card(first).locator('.language').allTextContents(), ['JavaScript', 'Python']);

  // Interrupt a cursor in flight. Only that cursor should be reissued when switching back.
  serve(profile, pageOne);
  const oldCursor = hold(cursor);
  await waitFor(cursor, () => refresh.click());
  const prior = count(profile);
  await click('我的收藏');
  await card('/else/ffff1').waitFor();
  serve(cursor, row(third));
  await click('我的 Gist');
  await language(third, 'Rust').waitFor();
  oldCursor(row('/tester/bad00', 1, 'obsolete.js'));
  assert.equal(count(profile), prior);
  assert.equal(await card('/tester/bad00').count(), 0);

  // Public base-page failures and per-Gist failures are independently resumable.
  await click('代码库');
  const publicPath = '/else/aaa01';
  const extra = '/else/aaa02';
  const search = '/search?q=example';
  const more = search + '&p=2';
  const secret = '/else/bad01';
  serve(search, `<h2>2 gist results</h2><div class="pagination"><i data-total-pages="2"></i></div>` +
    row(publicPath) + row(secret, 2, 'secret.js', true));
  serve(publicPath, 503);
  serve(more, 502);
  await query.fill('example');
  await click('搜索公开 Gist');
  await card(publicPath).locator('.language-failure').waitFor();
  await ready.waitFor();
  assert.equal(await card(secret).count(), 0);
  assert.equal(count(secret), 0);
  await choose('JavaScript').check();
  await page.locator('.scan-error').waitFor();
  assert.equal(await card(publicPath).isVisible(), true, 'Keep known-language matches even if other files failed');
  assert.equal(count(publicPath), 1, 'A failed detail must not loop during result refinement');
  serve(more, row(extra));
  serve(extra, 503);
  await page.locator('.scan-error button').click();
  await card(extra).locator('.language-failure').waitFor();
  assert.equal(await progress.locator('span').textContent(), '语言 · 失败 2 条');
  serve(publicPath, files(publicPath, 'main.js', 'public.py'));
  serve(extra, files(extra, 'main.js', 'second.go'));
  await progress.locator('.retry-languages').click();
  await language(publicPath, 'Python').waitFor();
  await language(extra, 'Go').waitFor();
  assert.equal(await choose('Python').isVisible(), true);
  assert.equal(await progress.count(), 0);
  assert.deepEqual([count(search), count(more), count(publicPath), count(extra)], [1, 2, 2, 2]);
}

// Exercise the actual browser deadlines in both execution worlds. Hold the
// responses instead of sleeping for the timeouts or replacing fetch.
async function checkSlowNetwork({ page, serve, hold, calls, card, open, refresh, waitFor, arrival }) {
  const paths = Array.from({ length: 17 }, (_, index) => '/tester/' + (0xabc00 + index).toString(16));
  serve(profile, paths.map(path => row(path)).join(''));
  const release = paths.map(hold);
  const requests = () => calls.filter(call => paths.includes(call.path));
  const success = async index => {
    const path = paths[index];
    release[index](files(path, 'main.js', 'extra.py'));
    await card(path).locator('.language').nth(1).waitFor();
  };
  const waitUntilStarted = path => {
    if (requests().some(request => request.path === path)) return;
    return arrival(path);
  };
  await open();
  await Promise.all(paths.slice(0, 4).map(waitUntilStarted));
  await card(paths[0]).waitFor();
  assert.equal(await refresh.getAttribute('aria-busy'), 'false');
  await page.waitForTimeout(4200); // Produce two genuinely slow successful reads.
  assert.equal(requests().length, 4);
  await success(0);
  await success(1);
  assert.equal(requests().length, 4, 'After slow responses, leave at most two requests running');
  const timedOut = card(paths[2]).locator('.retry-language');
  await timedOut.waitFor({ timeout: 18000 });
  const elapsed = performance.now() - requests().find(call => call.path === paths[2]).time;
  assert(elapsed >= 14900 && elapsed <= 21000, 'Normal timeout in ms: ' + elapsed);
  await card(paths[3]).locator('.retry-language').waitFor();
  assert.match(await timedOut.getAttribute('title'), /超时/);
  await waitUntilStarted(paths[4]);
  assert.equal(requests().length, 5, 'Two consecutive timeouts reduce concurrency to one');
  await success(4);
  await waitUntilStarted(paths[5]);
  assert.equal(requests().length, 6);
  await success(5);
  await success(6);
  await Promise.all(paths.slice(7, 9).map(waitUntilStarted));
  assert.equal(requests().length, 9, 'Three fast reads restore a second slot');
  await success(7);
  await success(8);
  await success(9);
  await Promise.all(paths.slice(10, 13).map(waitUntilStarted));
  assert.equal(requests().length, 13, 'Recovery is gradual');
  await success(10);
  await success(11);
  release[12](files(paths[12], 'main.js', 'extra.py'));
  await Promise.all(paths.slice(13).map(waitUntilStarted));
  assert.equal(requests().length, 17, 'Restore four slots after nine fast reads');
  for (let index = 13; index < paths.length; index++) {
    release[index](files(paths[index], 'main.js', 'extra.py'));
  }
  await page.locator('#library-results .language-progress').getByText('语言 · 失败 2 条', { exact: true }).waitFor();

  const finishRetry = hold(paths[2]);
  await waitFor(paths[2], () => timedOut.click());
  await timedOut.waitFor({ state: 'detached' });
  await timedOut.waitFor({ timeout: 28000 });
  const retryElapsed = performance.now() - requests().at(-1).time;
  assert(retryElapsed >= 24900 && retryElapsed <= 27000, 'Explicit retry timeout in ms: ' + retryElapsed);
  finishRetry(503);
  release[2](503);
  release[3](503);
  console.log('PASS listing: browser timeouts (ms)', Math.round(elapsed), Math.round(retryElapsed));
}

module.exports = async function checkListing(browser, mount) {
  await fixture(browser, mount, checkRecovery);
  await fixture(browser, mount, checkSlowNetwork);
};
