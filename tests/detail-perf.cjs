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
  await page.route('**/*', async route => {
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
  });
  const card = path => page.locator(`.card[data-path="${path}"]`);
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const close = () => page.locator('.gw-main[aria-pressed="true"]').click();
  try {
    await page.goto(origin + profile);
    if (mount) await mount(page);
    await run({ page, serve, hold, count, calls, card, open, close, arrivals, mount });
    assert.deepEqual(errors, []);
  } finally {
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
  ];
  for (const check of checks) await fixture(browser, mount, check);
  console.log('PASS detail-perf: P1-1 segmented detail and memory cache');
};
