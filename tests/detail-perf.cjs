const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');

const origin = 'https://gist.github.com';
const profile = '/tester';
const html = (body, account = 'tester') =>
  `<!doctype html><meta charset="utf-8"><meta name="user-login" content="${account}"><title>Test</title><body>${body}</body>`;
const row = (path, count = 1, name = 'main.js') => `<div class="gist-snippet">
  <div class="gist-snippet-meta"><a href="${path}"><strong class="css-truncate-target">${name}</strong></a>
    <relative-time datetime="2026-01-10T09:20:00Z"></relative-time>
    <a href="${path}"><svg class="octicon-code-square"></svg>${count} files</a></div>
  <span class="blob-code-inner">42</span></div>`;
const files = (path, ...names) => names.map(name => {
  const [filename, code] = Array.isArray(name) ? name : [name, '42'];
  return `<div class="file"><div class="file-info"><a href="#file-${filename}">${filename}</a></div>
    <a href="${path}/raw/${filename}">Raw</a><div class="blob-code-inner">${code}</div></div>`;
}).join('');
const truncatedFiles = (path, ...names) => names.map(name => {
  const [filename, code] = Array.isArray(name) ? name : [name, '42'];
  return `<div class="file"><div class="file-info"><a href="#file-${filename}">${filename}</a></div>
    <a href="${path}/raw/${filename}">Raw</a><div class="blob-code-inner">${code}</div>
    <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div>`;
}).join('');
const token = '<input name="authenticity_token" value="fixture">';
const editForm = (path, description, ...names) => `<form method="post" action="${path}">${token}
  <input name="gist[description]" value="${description}"><div class="js-gist-files">${
    names.map(name => {
      const [filename, code] = Array.isArray(name) ? name : [name, 'EDIT_' + name];
      return `<div class="js-gist-file"><input class="js-gist-filename" value="${filename}">
      <textarea class="js-blob-contents">${code}</textarea></div>`;
    }).join('')}</div></form>`;
const commentForm = path => `<form method="post" action="${path}/comments">${token}
  <textarea name="comment[body]"></textarea></form>`;
const starForm = path => `<form method="post" action="${path}/star">${token}</form>`;

async function fixture(browser, mount, run) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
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
  const handleRoute = async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname + url.search;
    if (url.origin !== origin && url.hostname !== 'gist.githubusercontent.com') return route.fulfill({ status: 404 });
    if (request.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: html('') });
    calls.push({ path, method: request.method(), time: performance.now() });
    arrivals.emit(path);
    const reply = await (replies.get(path) ?? replies.get(url.pathname));
    if (typeof reply === 'object' && reply?.body !== undefined) return route.fulfill(reply);
    if (typeof reply === 'string') return route.fulfill({ contentType: 'text/html', body: html(reply) });
    if (typeof reply === 'number') return route.fulfill({ status: reply, body: 'Unavailable' });
    return route.fulfill({ status: 404, body: 'Unavailable' });
  };
  const swRawMatcher = url => (url.origin === origin || url.hostname === 'gist.githubusercontent.com') && url.pathname.includes('/raw/');
  if (!mount) await page.context().route(swRawMatcher, handleRoute);
  await page.route('**/*', handleRoute);
  const card = path => page.locator(`.card[data-path="${path}"]`);
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const close = () => page.locator('.gw-main[aria-pressed="true"]').click();
  try {
    await page.goto(origin + profile);
    if (mount) await mount(page);
    await run({ page, serve, hold, count, calls, card, open, close, arrivals, mount });
    assert.deepEqual(errors, []);
  } finally {
    if (!mount) await page.context().unroute(swRawMatcher, handleRoute).catch(() => {});
    await page.close();
  }
}

async function checkEditFirst({ page, serve, hold, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 2, 'a.js'));
  const display = hold(path);
  serve(path + '/edit', editForm(path, 'Edit title', ['a.js', 'EDIT_A'], ['b.md', '# Hello']));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.getByRole('button', { name: '复制', exact: true }).waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /EDIT_A/);
  await page.locator('.tab').nth(1).click();
  await page.getByRole('button', { name: '预览', exact: true }).click();
  await page.locator('.rendered-md').waitFor();
  display(files(path, ['a.js', 'DISPLAY_A'], ['b.md', 'DISPLAY_B']) + starForm(path) + commentForm(path) +
    '<include-fragment src="' + path + '/subscription"></include-fragment>');
  serve(path + '/subscription', `<form method="post" action="${path}/subscribe">${token}</form>`);
  await page.locator('.comment-form textarea').waitFor();
  await page.locator('.action-rail button[aria-pressed]').waitFor();
  assert.equal(await page.locator('.tab[aria-pressed="true"]').textContent(), 'b.md');
}

async function checkDisplayFailure({ page, serve, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, 503);
  serve(path + '/edit', editForm(path, 'Keep body', ['main.js', 'KEEP_EDIT_BODY']));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /KEEP_EDIT_BODY/);
  await page.locator('.retry-display').waitFor();
  serve(path, files(path, 'main.js') + starForm(path) + commentForm(path));
  await page.locator('.retry-display').click();
  await page.locator('.comment-form textarea').waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /KEEP_EDIT_BODY/);
}

async function checkEditFailure({ page, serve, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, ['main.js', 'VISIBLE_ONLY']) + starForm(path) + commentForm(path));
  serve(path + '/edit', 503);
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.retry-edit').waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /VISIBLE_ONLY/);
  serve(path + '/edit', editForm(path, 'Recovered', ['main.js', 'RECOVERED_EDIT']));
  await page.locator('.retry-edit').click();
  await page.getByRole('button', { name: '复制', exact: true }).waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /RECOVERED_EDIT/);
}

async function checkDetailCache({ page, serve, hold, open, card, count }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, ['main.js', 'CACHE_BODY']) + starForm(path) + commentForm(path));
  serve(path + '/edit', editForm(path, 'Cached', ['main.js', 'CACHE_BODY']));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.comment-form textarea').waitFor();
  await page.locator('.back').click();
  const display = hold(path);
  const edit = hold(path + '/edit');
  const started = Date.now();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  assert(Date.now() - started < 400, 'Cached detail must paint immediately');
  assert.match(await page.locator('.detail-source').textContent(), /CACHE_BODY/);
  assert.equal(await page.locator('.comment-form').count(), 0);
  display(files(path, ['main.js', 'CACHE_BODY']) + starForm(path) + commentForm(path));
  await page.locator('.comment-form textarea').waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /CACHE_BODY/);
  assert.equal(await page.evaluate(() => {
    const stored = [localStorage, sessionStorage].flatMap(store => Object.keys(store).map(key => store.getItem(key))).join('\n');
    return stored.includes('CACHE_BODY') || stored.includes('authenticity_token');
  }), false);
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  edit(editForm(path, 'Cached', ['main.js', 'FRESH_EDIT']));
  await page.locator('.editor-input').waitFor();
  assert.equal(await page.locator('.editor-input').inputValue(), 'FRESH_EDIT');
}

async function checkCacheLimits({ page, serve, hold, open, card }) {
  const paths = Array.from({ length: 9 }, (_, index) => profile + '/c0ff0' + index);
  serve(profile, paths.map(path => row(path, 1, 'main.js')).join(''));
  for (const path of paths) {
    serve(path, files(path, ['main.js', path.slice(-1)]) + commentForm(path));
    serve(path + '/edit', editForm(path, path, ['main.js', 'BODY_' + path.slice(-1)]));
  }
  await open();
  for (const path of paths) {
    await card(path).locator('.card-title').click();
    await page.locator('.detail-editor').waitFor();
    await page.locator('.back').click();
  }
  const first = paths[0];
  const display = hold(first);
  const edit = hold(first + '/edit');
  await card(first).locator('.card-title').click();
  await page.locator('.pending, .detail-editor').first().waitFor();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.detail-source').count(), 0, 'Ninth unique detail must evict the oldest cache entry');
  display(files(first, 'main.js') + commentForm(first));
  edit(editForm(first, first, 'main.js'));
  await page.locator('.detail-editor').waitFor();
}

async function checkCacheBytes({ page, serve, hold, open, card }) {
  const path = profile + '/c0ffee';
  const huge = 'H'.repeat(2 * 1024 * 1024 + 10);
  serve(profile, row(path, 1));
  serve(path, files(path, 'main.js') + commentForm(path));
  serve(path + '/edit', editForm(path, 'Huge', ['main.js', huge]));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  hold(path);
  hold(path + '/edit');
  await card(path).locator('.card-title').click();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.detail-source').count(), 0, 'Entries over 2 MiB must not be cached');
}

async function checkCacheAbort({ page, serve, hold, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 2, 'a.js'));
  serve(path + '/edit', editForm(path, 'Abort', ['a.js', 'ABORT_BODY'], ['b.md', '# Keep']));
  const display = hold(path);
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  display(files(path, ['a.js', 'LATE_DISPLAY'], ['b.md', 'LATE_MD']) + commentForm(path));
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.detail-editor').count(), 0);
  assert.equal(await page.locator('.card').count(), 1);
}

async function checkHashKeepsTab({ page, serve, hold, open, mount }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 2, 'a.js'));
  const display = hold(path);
  serve(path + '/edit', editForm(path, 'Hash', ['a.js', 'EDIT_A'], ['b.md', '# Hello']));
  await page.goto(origin + path + '#file-b.md');
  if (mount) await mount(page);
  await open();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.tab').nth(0).click();
  display(files(path, ['a.js', 'DISPLAY_A'], ['b.md', 'DISPLAY_B']) + starForm(path) + commentForm(path));
  await page.locator('.comment-form textarea').waitFor();
  assert.equal(await page.locator('.tab[aria-pressed="true"]').textContent(), 'a.js');
}

async function checkCommentDraftOnDisplay({ page, serve, hold, open, close, mount }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, ['main.js', 'DRAFT_BODY']) + starForm(path) + commentForm(path));
  serve(path + '/edit', editForm(path, 'Draft', ['main.js', 'DRAFT_BODY']));
  await page.goto(origin + path);
  if (mount) await mount(page);
  await open();
  await page.locator('.comment-form textarea').fill('keep this draft');
  await close();
  const display = hold(path);
  hold(path + '/edit');
  await open();
  await page.locator('.detail-editor').waitFor();
  assert.equal(await page.locator('.comment-form').count(), 0);
  display(files(path, ['main.js', 'DRAFT_BODY']) + starForm(path) + commentForm(path));
  await page.locator('.comment-form textarea').waitFor();
  assert.equal(await page.locator('.comment-form textarea').inputValue(), 'keep this draft');
}

async function checkCacheTtl({ page, serve, hold, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, ['main.js', 'TTL_BODY']) + commentForm(path));
  serve(path + '/edit', editForm(path, 'TTL', ['main.js', 'TTL_BODY']));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  await page.waitForTimeout(46000);
  hold(path);
  hold(path + '/edit');
  await card(path).locator('.card-title').click();
  await page.waitForTimeout(250);
  assert.equal(await page.locator('.detail-source').count(), 0, 'Expired detail cache must not paint');
}

function rawCalls(calls, path) {
  return calls.filter(call => call.path.startsWith(path + '/raw/'));
}

async function openOther({ page, serve, open, path, count }) {
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, count, 'f0.js'));
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await page.locator(`.card[data-path="${path}"] .card-title`).click();
}

async function checkOtherRawPriority({ page, serve, hold, open, calls }) {
  const path = '/other/c0ffee12';
  const names = Array.from({ length: 12 }, (_, index) => 'f' + index + '.js');
  serve(path, truncatedFiles(path, ...names.map(name => [name, 'VISIBLE_' + name])) + commentForm(path));
  const releases = new Map(names.map(name => [name, hold(path + '/raw/' + name)]));
  await openOther({ page, serve, open, path, count: 12 });
  await page.locator('.detail-editor').waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /VISIBLE_f0\.js/);
  await page.waitForTimeout(150);
  assert.deepEqual(rawCalls(calls, path).map(call => call.path), [path + '/raw/f0.js']);
  releases.get('f0.js')({ contentType: 'text/plain', body: 'RAW_f0' });
  releases.delete('f0.js');
  await page.locator('.detail-source').filter({ hasText: 'RAW_f0' }).waitFor();
  await page.waitForTimeout(150);
  const started = rawCalls(calls, path).map(call => call.path);
  assert(started.length <= 3, 'Prefetch must stay within current file plus two background raws');
  assert(started.includes(path + '/raw/f1.js'), 'Adjacent file must be prefetched after the current file');
  let released = 1;
  const releaseNext = () => {
    for (const name of names) {
      if (rawCalls(calls, path).some(call => call.path === path + '/raw/' + name) && releases.has(name)) {
        releases.get(name)({ contentType: 'text/plain', body: 'RAW_' + name });
        releases.delete(name);
        released++;
        return true;
      }
    }
    return false;
  };
  const deadline = Date.now() + 5000;
  while (released < 9 && Date.now() < deadline) {
    const inflight = rawCalls(calls, path).filter(call => releases.has(call.path.slice(path.length + 5))).length;
    assert(inflight <= 2, 'Raw prefetch concurrency exceeded 2: ' + inflight);
    if (!releaseNext()) await page.waitForTimeout(50);
  }
  assert.equal(released, 9, 'Current file plus eight adjacent files must load before the budget pause');
  await page.locator('.load-remaining-files').waitFor();
  assert.match(await page.locator('.load-remaining-files').textContent(), /3/);
  const beforeSwitch = rawCalls(calls, path).length;
  await page.getByRole('button', { name: 'f0.js', exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(rawCalls(calls, path).length, beforeSwitch, 'Loaded files must switch without another raw request');
  await page.getByRole('button', { name: 'f11.js', exact: true }).click();
  await page.waitForTimeout(150);
  assert(rawCalls(calls, path).some(call => call.path === path + '/raw/f11.js'), 'Unloaded tab must promote that file raw');
  await page.locator('.load-remaining-files').click();
  for (const name of names) {
    if (releases.has(name)) releases.get(name)({ contentType: 'text/plain', body: 'RAW_' + name });
  }
  await page.locator('.detail-source').filter({ hasText: 'RAW_f11.js' }).waitFor();
}

async function checkOtherRawFiftyTwo({ page, serve, hold, open, calls }) {
  const path = '/other/c0ffee52';
  const names = Array.from({ length: 52 }, (_, index) => 'g' + index + '.js');
  serve(path, truncatedFiles(path, ...names.map(name => [name, 'VISIBLE_' + name])));
  const releases = names.map(name => hold(path + '/raw/' + name));
  await openOther({ page, serve, open, path, count: 52 });
  await page.locator('.detail-editor').waitFor();
  await page.waitForTimeout(200);
  assert.equal(rawCalls(calls, path).length, 1, 'Opening a 52-file Gist must start with one raw request');
  releases[0]({ contentType: 'text/plain', body: 'RAW_g0' });
  await page.waitForTimeout(200);
  assert(rawCalls(calls, path).length <= 3, '52-file prefetch must not exceed two background raws');
  const released = new Set([0]);
  const deadline = Date.now() + 8000;
  while (released.size < 9 && Date.now() < deadline) {
    const inflight = rawCalls(calls, path).filter(call => !released.has(Number(call.path.match(/g(\d+)\.js$/)[1]))).length;
    assert(inflight <= 2, '52-file raw concurrency exceeded 2: ' + inflight);
    let progressed = false;
    for (const call of rawCalls(calls, path)) {
      const index = Number(call.path.match(/g(\d+)\.js$/)[1]);
      if (!released.has(index)) {
        releases[index]({ contentType: 'text/plain', body: 'RAW_g' + index });
        released.add(index);
        progressed = true;
      }
    }
    if (!progressed) await page.waitForTimeout(50);
  }
  assert.equal(released.size, 9);
  await page.locator('.load-remaining-files').waitFor();
  assert.match(await page.locator('.load-remaining-files').textContent(), /43/);
  releases.forEach((release, index) => {
    if (!released.has(index)) release({ contentType: 'text/plain', body: 'RAW_g' + index });
  });
}

async function checkOtherRawHash({ page, serve, hold, open, calls, mount }) {
  const path = '/other/c0ffeeaa';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(path, truncatedFiles(path, ['a.js', 'VISIBLE_A'], ['b.js', 'VISIBLE_B'], ['c.js', 'VISIBLE_C']));
  hold(path + '/raw/a.js');
  const releaseB = hold(path + '/raw/b.js');
  hold(path + '/raw/c.js');
  await page.goto(origin + path + '#file-b.js');
  if (mount) await mount(page);
  await open();
  await page.locator('.detail-editor').waitFor();
  await page.waitForTimeout(150);
  assert.deepEqual(rawCalls(calls, path).map(call => call.path), [path + '/raw/b.js']);
  releaseB({ contentType: 'text/plain', body: 'RAW_B' });
  await page.locator('.detail-source').filter({ hasText: 'RAW_B' }).waitFor();
}

async function checkOtherRawRetry({ page, serve, open, calls }) {
  const path = '/other/c0ffeeff';
  serve(path, truncatedFiles(path, ['main.js', 'VISIBLE_MAIN'], ['next.js', 'VISIBLE_NEXT']));
  serve(path + '/raw/main.js', 503);
  serve(path + '/raw/next.js', { contentType: 'text/plain', body: 'RAW_NEXT' });
  await openOther({ page, serve, open, path, count: 2 });
  await page.locator('.retry-raw').waitFor();
  assert.match(await page.locator('.detail-source').textContent(), /VISIBLE_MAIN/);
  await page.getByRole('button', { name: '复制', exact: true }).waitFor();
  serve(path + '/raw/main.js', { contentType: 'text/plain', body: 'RAW_MAIN' });
  await page.locator('.retry-raw').click();
  await page.locator('.detail-source').filter({ hasText: 'RAW_MAIN' }).waitFor();
  assert.equal(await page.locator('.retry-raw').count(), 0);
  assert(calls.filter(call => call.path === path + '/raw/main.js').length >= 2);
}

async function checkOtherRawAbort({ page, serve, hold, open, calls }) {
  const path = '/other/c0ffeeab';
  const names = ['a.js', 'b.js', 'c.js'];
  serve(path, truncatedFiles(path, ...names.map(name => [name, 'VISIBLE_' + name])));
  const releases = names.map(name => hold(path + '/raw/' + name));
  await openOther({ page, serve, open, path, count: 3 });
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  const before = rawCalls(calls, path).length;
  releases.forEach(release => release({ contentType: 'text/plain', body: 'LATE_RAW' }));
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.detail-editor').count(), 0);
  assert(rawCalls(calls, path).length <= before + 2, 'Leaving detail must stop queued raw requests');
}

async function checkCacheFreeze({ page, serve, hold, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'secret.js'));
  serve(path, files(path, ['main.js', 'SECRET_CACHE']) + commentForm(path));
  serve(path + '/edit', editForm(path, 'Secret', ['main.js', 'SECRET_CACHE']));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  await page.locator('meta[name="user-login"]').evaluate(node => { node.content = 'bob'; });
  await page.locator('.account-changed').waitFor();
  hold(path);
  hold(path + '/edit');
  await page.locator('.account-changed').waitFor();
  assert.doesNotMatch(await page.locator('#gist-workspace-extension').textContent(), /SECRET_CACHE/);
  assert.equal(await page.locator('.detail-source').count(), 0);
}

module.exports = async function checkDetailPerf(browser, mount) {
  const checks = [
    checkEditFirst, checkDisplayFailure, checkEditFailure, checkDetailCache,
    checkCacheLimits, checkCacheBytes, checkCacheAbort, checkHashKeepsTab,
    checkCommentDraftOnDisplay, checkCacheTtl, checkCacheFreeze,
    checkOtherRawPriority, checkOtherRawFiftyTwo, checkOtherRawHash,
    checkOtherRawRetry, checkOtherRawAbort,
  ];
  for (const check of checks) await fixture(browser, mount, check);
  console.log('PASS detail-perf: P1-1 segmented detail and P1-2 raw concurrency');
};
