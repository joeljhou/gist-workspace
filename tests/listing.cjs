const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');

const origin = 'https://gist.github.com';
const profile = '/tester';
const html = body => `<!doctype html><meta charset="utf-8"><meta name="user-login" content="tester"><title>Test</title><body>${body}</body>`;
const row = (path, count = 2, name = 'main.js', secret = false) => `<div class="gist-snippet">
  <div class="gist-snippet-meta"><a href="${path}"><strong class="css-truncate-target">${name}</strong></a>
    <relative-time datetime="2026-01-10T09:20:00Z"></relative-time>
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
    if (typeof reply === 'object') return route.fulfill(reply);
    if (typeof reply === 'string') return route.fulfill({ contentType: 'text/html', body: html(reply) });
    return route.fulfill({ status: reply || 404, body: 'Unavailable' });
  });

  const card = path => page.locator(`.card[data-path="${path}"]`);
  const language = (path, name) => card(path).locator('.language').getByText(name, { exact: true });
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const refresh = page.locator('#library-refresh');
  const progress = page.locator('#library-results .language-progress');
  const arrival = path => once(arrivals, path, { signal: AbortSignal.timeout(6000) }).catch(error => { throw new Error('Missing request ' + path, { cause: error }); });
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

const editForm = (path, ...names) => '<form method="post" action="' + path + '"><input name="authenticity_token" value="fixture">' +
  '<input name="gist[description]" value="My Gist"><div class="js-gist-files">' +
  names.map(name => '<div class="js-gist-file"><input class="js-gist-filename" value="' + name + '">' +
    '<textarea class="js-blob-contents">42</textarea></div>').join('') + '</div></form>';

async function checkScheduling({ page, serve, hold, open, count, card, waitFor, arrival }) {
  const paths = ['aaa01', 'aaa02', 'aaa03', 'aaa04', 'aaa05', 'aaa06'].map(id => profile + '/' + id);
  const [shared, second, queued, fourth] = paths;
  serve(profile, paths.map(path => row(path)).join(''));
  serve(profile + '/starred', row('/other/fffff', 1));
  const releases = paths.map(hold);
  const edit = hold(shared + '/edit');
  const otherEdit = hold(queued + '/edit');
  const failed = [];
  page.on('requestfailed', request => failed.push(new URL(request.url()).pathname));
  const aborted = path => page.waitForEvent('requestfailed', request =>
    request.url() === origin + path && /ABORTED/.test(request.failure().errorText));
  const click = path => card(path).locator('.card-title').click();
  const back = () => page.locator('.back').click();
  await Promise.all([arrival(shared), arrival(second), open()]);
  await card(shared).waitFor();
  assert.deepEqual(paths.map(count), [1, 1, 0, 0, 0, 0]);
  await waitFor(shared + '/edit', () => click(shared));
  assert.equal(count(shared), 1, 'Detail and enrichment share one transport');
  await Promise.all([aborted(shared + '/edit'), back()]);
  assert(!failed.includes(shared), 'Returning to the list must leave its consumer alive');
  await Promise.all([arrival(queued), arrival(queued + '/edit'), click(queued)]);
  assert.deepEqual(paths.map(count), [1, 1, 1, 0, 0, 0], 'Queued display read promoted alongside /edit, four total in flight');
  await Promise.all([aborted(shared), aborted(second), aborted(queued), aborted(queued + '/edit'),
    page.getByRole('button', { name: '我的收藏', exact: true }).click()]);
  await card('/other/fffff').waitFor();
  assert.equal(count(fourth), 0, 'Cancelled queue must not dispatch while active requests unwind');
  edit(503);
  otherEdit(503);
  releases.forEach(resolve => resolve(503));

  // Close with three foreground reads and three more actually queued.
  const next = paths.map(hold);
  await page.getByRole('button', { name: '我的 Gist', exact: true }).click();
  await card(shared).waitFor();
  await waitFor(queued, () => page.locator('#library-query').fill('main'));
  await page.locator('.card[data-enrichment-status="queued"]').first().waitFor();
  await Promise.all([aborted(shared), aborted(second), aborted(queued),
    page.locator('.gw-main[aria-pressed="true"]').click()]);
  next.forEach(resolve => resolve(503));
  assert.equal(count(fourth), 0);
}

async function checkReadErrors({ page, serve, open, card, calls, waitFor }) {
  const path = '/tester/a0001';
  serve(profile, row(path));
  serve(path, { status: 429, headers: { 'Retry-After': '1' } });
  await open();
  const retry = card(path).locator('.retry-language');
  await retry.waitFor();
  assert.match(await retry.getAttribute('title'), /429.*1 秒/);
  serve(path, 401);
  await waitFor(path, () => retry.click());
  const requests = calls.filter(call => call.path === path);
  assert(requests[1].time - requests[0].time >= 990, 'Respect Retry-After before retrying');
  await card(path).locator('[title*="401"]').first().waitFor();
  serve(path, 403);
  await retry.click();
  await card(path).locator('[title*="403"]').first().waitFor();
  // Playwright's route handler does not intercept the second leg of a redirect.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: origin + '/tester/a0002' }] });
  cdp.on('Fetch.requestPaused', ({ requestId }) => cdp.send('Fetch.fulfillRequest', {
    requestId, responseCode: 200, body: Buffer.from(html(files(path, 'main.js', 'wrong.py'))).toString('base64'),
  }));
  serve(path, { status: 302, headers: { location: '/tester/a0002' } });
  await retry.click();
  await card(path).locator('[title*="意外"]').first().waitFor();
  await cdp.detach();
  assert.equal(await card(path).locator('.language').count(), 1);
  serve(path, { status: 302, headers: { location: 'https://example.invalid/wrong' } });
  await retry.click();
  await card(path).locator('[title*="连接"]').first().waitFor();
  assert.equal(await card(path).locator('.language').count(), 1);
}

async function checkIdentity({ page, serve, hold, open, card, count, waitFor }, mode) {
  const path = '/tester/c0ffee';
  const wrong = { contentType: 'text/html', body: '<meta name="user-login" content="stranger">secret content' };
  const signedOut = { contentType: 'text/html', body: '<main>signed out</main>' };
  const signedOutEmpty = { contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="user-login" content=""><title>Test</title><body>secret content</body>' };
  const sibling = '/tester/dead01';
  const frozen = page.locator('.account-changed');
  serve(profile, row(path, mode === 'enrichment' ? 2 : 1, 'private.js', true) + row(sibling));
  serve(path, files(path, 'main.js') + '<include-fragment src="' + path + '/subscription"></include-fragment>');
  serve(path + '/edit', editForm(path, 'main.js'));
  const release = hold(sibling);
  if (mode === 'list') serve(profile, wrong);
  if (mode === 'enrichment') serve(path, wrong);
  if (mode === 'display') serve(path, signedOut);
  if (mode === 'edit') serve(path + '/edit', wrong);
  if (mode === 'subscription') serve(path + '/subscription', signedOutEmpty);
  if (mode === 'error') serve(path, { ...signedOutEmpty, status: 403 });
  if (mode === 'search') serve('/search?q=example', wrong);
  const cancelled = !['list', 'search', 'enrichment'].includes(mode) &&
    page.waitForEvent('requestfailed', request => request.url() === origin + sibling);
  if (cancelled) await waitFor(sibling, open);
  else await open();
  if (['display', 'edit', 'subscription', 'error'].includes(mode)) await card(path).locator('.card-title').click();
  if (mode === 'search') {
    await page.getByRole('button', { name: '代码库', exact: true }).click();
    await page.locator('#library-query').fill('example');
    await page.locator('#discover-gist').click();
  }
  if (mode === 'host') await page.locator('meta[name="user-login"]').evaluate(node => node.remove());
  await frozen.waitFor();
  if (cancelled) assert.match((await cancelled).failure().errorText, /ABORTED/);
  release(files(sibling, 'main.js', 'stale.rb'));
  assert.equal(await page.locator('.card,.detail-editor,.comment-form,.editor-input,.nav-item,.account-link').count(), 0);
  assert.doesNotMatch(await page.locator('#gist-workspace-extension').textContent(), /private\.js|secret content/);
  await page.locator('.gw-main[aria-pressed="true"]').click();
  assert.equal(await page.locator('main.content').evaluate(node => node.childElementCount), 0);
  await open();
  await frozen.waitFor();
  assert.equal(count(profile), 1, 'Frozen documents cannot read the previous account again');
}

async function checkWrites({ page, serve, hold, open, card, waitFor, arrival, count }) {
  const path = profile + '/c0ffee';
  const token = '<input name="authenticity_token" value="token">';
  const detail = files(path, 'main.js') + '<form method="post" action="' + path + '/star">' + token + '</form>' +
    '<form method="post" action="' + path + '/comments">' + token + '<textarea name="comment[body]"></textarea></form>';
  serve(profile, row(path, 1));
  serve(path, detail);
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  const go = () => card(path).locator('.card-title').click();
  await go();
  const star = hold(path + '/star');
  await waitFor(path + '/star', () => page.locator('.action-rail button[aria-pressed]').click());
  await page.locator('.back').click();
  const read = arrival(path);
  star('ok');
  await read;
  await page.locator('.toast').filter({ hasText: '状态未更新' }).waitFor();
  await card(path).waitFor();
  await go();
  const text = page.locator('.comment-form textarea');
  const send = page.locator('.comment-form button[type="submit"]');
  await text.fill('verify me');
  serve(path + '/comments', 'ok');
  await waitFor(path, () => send.click());
  await page.locator('.comment-form button[type="submit"]:enabled').waitFor();
  assert.equal(await text.inputValue(), 'verify me', 'HTTP success without verification must retain the draft');
  const complete = hold(path + '/comments');
  await waitFor(path + '/comments', () => send.click());
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  const editor = page.locator('.editor-input');
  await editor.fill('keep these edits');
  await editor.evaluate(node => { window.originalEditor = node; });
  serve(path, detail + '<div class="js-comment-container"><a class="author">tester</a><div class="comment-body">verify me</div></div>');
  const verify = arrival(path);
  complete('ok');
  await verify;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await editor.inputValue(), 'keep these edits');
  assert(await editor.evaluate(node => node === window.originalEditor));
  assert.equal(count(path + '/comments'), 2);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '放弃修改', exact: true }).click();
  await page.locator('.comment').getByText('verify me', { exact: true }).waitFor();
  assert.equal(await text.inputValue(), '');
}

function multiPage(serve, size) {
  const paths = Array.from({ length: size }, (_, index) => profile + '/' + (0xace00 + index).toString(16));
  serve(profile, paths.map(path => row(path)).join(''));
  for (const path of paths) serve(path, files(path, 'main.js', path === paths.at(-1) ? 'deep.rs' : 'next.py'));
  return paths;
}

async function checkBudget({ page, serve, hold, calls, open, arrival, progress }) {
  const paths = multiPage(serve, 18);
  const requests = () => calls.filter(call => paths.includes(call.path));
  const initial = paths.slice(0, 2).map(hold);
  const tail = paths.slice(15, 17).map(hold);
  await Promise.all([arrival(paths[0]), arrival(paths[1]), open()]);
  await page.locator('#page-2').click();
  initial.forEach(resolve => resolve(files(paths[0], 'main.js', 'next.py')));
  await progress.getByText('语言 · 待补全 13 条', { exact: true }).waitFor();
  const settled = performance.now();
  assert.deepEqual(requests().map(call => call.path).sort(), [...paths.slice(0, 2), ...paths.slice(12, 15)]);
  await Promise.all([arrival(paths[15]), arrival(paths[16])]);
  const delay = requests()[5].time - settled;
  assert(delay >= 1700 && delay < 4000, 'Idle delay after the first five: ' + delay);
  assert.equal(requests().length, 7, 'Resume with at most two transports');
  tail.forEach(resolve => resolve(files(paths[0], 'main.js', 'next.py')));
  await progress.waitFor({ state: 'detached' });
  assert.equal(requests().length, 18);
  console.log('PASS listing: 5 initial, 2 background, idle delay (ms)', Math.round(delay));
}

async function checkPaused({ page, serve, open, progress, count }) {
  const paths = multiPage(serve, 9);
  serve(paths[0], 503);
  serve(paths[1], 503);
  await open();
  const resume = progress.getByRole('button', { name: '补齐剩余 4 条', exact: true });
  await progress.getByText('语言 · 待补全 4 条，失败 2 条', { exact: true }).waitFor();
  await page.waitForTimeout(2250);
  assert.deepEqual(paths.map(count), [1, 1, 1, 1, 1, 0, 0, 0, 0]);
  await resume.click();
  await progress.getByText('语言 · 失败 2 条', { exact: true }).waitFor();
  assert.deepEqual(paths.map(count), paths.map(() => 1));
}

async function checkFullScan({ page, serve, hold, open, count, arrival, card, language, progress }, trigger) {
  const paths = multiPage(serve, 10);
  const pending = paths.slice(0, 3).map(hold);
  await Promise.all([arrival(paths[0]), arrival(paths[1]), open()]);
  const promoted = arrival(paths[2]);
  if (trigger === 'query') await page.locator('#library-query').fill('deep.rs');
  else {
    await page.locator('#language-facet-label').click();
    if (trigger === 'language') await page.locator('#language-list input[data-language="Rust"]').check();
  }
  await promoted;
  assert.deepEqual(paths.map(count), [1, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(await page.locator('#library-results .empty').count(), 0);
  pending.forEach((resolve, index) => resolve(files(paths[index], 'main.js', 'next.py')));
  await language(paths.at(-1), 'Rust').waitFor();
  assert.equal(await card(paths.at(-1)).count(), 1);
  assert.equal(await page.locator('.card').count(), trigger === 'counts' ? 10 : 1);
  assert.equal(await progress.count(), 0);
  assert.deepEqual(paths.map(count), paths.map(() => 1));
}

async function checkBackfill({ page, serve, hold, open, count, arrival, card, language }) {
  const paths = multiPage(serve, 8);
  const target = paths.at(-1);
  const pending = paths.slice(0, 2).map(hold);
  serve(target + '/edit', editForm(target, 'main.js', 'matlab-demo.m').replaceAll('>42<', '>% MATLAB<'));
  serve(profile + '/starred', row(target));
  serve('/search?q=demo', row(target));
  await Promise.all([arrival(paths[0]), arrival(paths[1]), open()]);
  assert.equal(count(target), 0);
  await card(target).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  await language(target, 'MATLAB').waitFor();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await language(target, 'MATLAB').waitFor();
  pending.forEach(resolve => resolve(503));
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.locator('#library-query').fill('demo');
  await page.locator('#discover-gist').click();
  await language(target, 'MATLAB').waitFor();
  assert.equal(count(target), 1, 'Reuse full detail languages on all three sources');
}

async function checkSamples({ page, serve, open, card }) {
  // Count actual body text accesses in the userscript and MV3 isolated worlds.
  const cdp = await page.context().newCDPSession(page);
  const contexts = [];
  cdp.on('Runtime.executionContextCreated', ({ context }) => contexts.push(context.id));
  await cdp.send('Runtime.enable');
  const evaluate = async expression => Promise.all(contexts.map(async contextId => {
    const { result } = await cdp.send('Runtime.evaluate', { expression, contextId, returnByValue: true });
    return result.value;
  }));
  await evaluate('(' + function instrument() {
    const stats = window.sampleStats = {};
    const track = (node, chars) => {
      const name = node.closest?.('[data-sample]')?.dataset.sample;
      if (!name) return;
      const entry = stats[name] ||= { reads: 0, chars: 0 };
      entry.reads++;
      entry.chars += chars;
    };
    const content = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
    Object.defineProperty(Node.prototype, 'textContent', { ...content, get() {
      const text = content.get.call(this);
      if (this.classList?.contains('blob-code-inner')) track(this, text.length);
      return text;
    } });
    const substring = CharacterData.prototype.substringData;
    CharacterData.prototype.substringData = function (...args) {
      const text = substring.apply(this, args);
      track(this.parentElement, text.length);
      return text;
    };
  } + ')()');
  const path = profile + '/beef0';
  const samples = {
    'large.js': ['x'.repeat(100000)],
    'matlab-demo.m': [...Array(31).fill(' '), '% demo', '@interface Invalid'],
    'schema.sql': ['CREATE TABLE t(id INT AUTO_INCREMENT)'],
    'vector.h': ['std::vector'],
    'locale.ts': ['&lt;TS version="2.1"&gt;'],
    'logic.v': ['always_ff @(posedge clk)'],
    'long.h': [' '.repeat(8192) + 'std::vector'],
  };
  serve(profile, row(path, Object.keys(samples).length));
  serve(path, Object.entries(samples).map(([name, lines]) =>
    files(path, name).replace('<div class="blob-code-inner">42</div>', '<section data-sample="' + name + '">' +
      lines.map(line => '<div class="blob-code-inner">' + line + '</div>').join('') + '</section>')).join(''));
  await open();
  await card(path).locator('.chip-toggle').click();
  assert.deepEqual(await card(path).locator('.language').allTextContents(),
    ['JavaScript', 'MATLAB', 'MySQL', 'C++', 'XML', 'SystemVerilog', 'C']);
  const stats = Object.assign({}, ...await evaluate('window.sampleStats'));
  assert.equal(stats['large.js'], undefined, 'Do not read unambiguous bodies');
  assert.equal(stats['matlab-demo.m'].reads, 32);
  assert.equal(stats['long.h'].chars, 8192);
  for (const name of Object.keys(samples).slice(1)) {
    assert(stats[name].reads <= 32 && stats[name].chars <= 8192, name);
  }
  await cdp.detach();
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
  await Promise.all(paths.slice(0, 2).map(waitUntilStarted));
  await card(paths[0]).waitFor();
  assert.equal(await refresh.getAttribute('aria-busy'), 'false');
  await page.waitForTimeout(4200);
  assert.equal(requests().length, 2, 'Only two background transports');
  await success(0);
  await page.locator('#library-query').fill('main');
  await waitUntilStarted(paths[2]);
  await success(1);
  await waitUntilStarted(paths[3]);
  assert.equal(requests().length, 4, 'Slow responses limit even foreground enrichment to two');
  const timedOut = card(paths[2]).locator('.retry-language');
  await timedOut.waitFor({ timeout: 22000 });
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
  await Promise.all(paths.slice(13, 16).map(waitUntilStarted));
  assert.equal(requests().length, 16, 'The recovered window still reserves one interaction slot');
  for (let index = 13; index < paths.length; index++) {
    await waitUntilStarted(paths[index]);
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
  await fixture(browser, mount, checkSamples);
  await fixture(browser, mount, checkBudget);
  await fixture(browser, mount, checkPaused);
  for (const trigger of ['query', 'language', 'counts']) {
    await fixture(browser, mount, context => checkFullScan(context, trigger));
  }
  await fixture(browser, mount, checkBackfill);
  await fixture(browser, mount, checkScheduling);
  await fixture(browser, mount, checkReadErrors);
  for (const mode of ['list', 'display', 'edit', 'enrichment', 'search', 'subscription', 'error', 'host']) {
    await fixture(browser, mount, context => checkIdentity(context, mode));
  }
  await fixture(browser, mount, checkWrites);
  await fixture(browser, mount, checkRecovery);
  await fixture(browser, mount, checkSlowNetwork);
};
