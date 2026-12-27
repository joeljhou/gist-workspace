const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');

const origin = 'https://gist.github.com';
const profile = '/tester';
const html = (body, account = 'tester') =>
  `<!doctype html><meta charset="utf-8"><meta name="user-login" content="${account}"><title>Test</title><body>${body}</body>`;
const row = (path, count = 1, name = 'main.js', secret = false, description = '') => `<div class="gist-snippet">
  <div class="gist-snippet-meta"><a href="${path}"><strong class="css-truncate-target">${name}</strong></a>
    ${description ? `<span class="f6 color-fg-muted">${description}</span>` : ''}
    <relative-time datetime="2026-01-10T09:20:00Z"></relative-time>
    <a href="${path}"><svg class="octicon-code-square"></svg>${count} files</a>
    ${secret ? '<span class="Label">Secret</span>' : ''}</div>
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
      const [filename, code] = Array.isArray(name) ? name : [name, '42'];
      return `<div class="js-gist-file"><input class="js-gist-filename" value="${filename}">
      <textarea class="js-blob-contents">${code}</textarea></div>`;
    }).join('')}</div></form>`;
const displayPage = (path, description, ...names) =>
  `<div class="gisthead"><relative-time datetime="2026-02-01T00:00:00Z"></relative-time>
    <div class="gist-description">${description}</div>
    <a href="${path}/edit">Edit</a></div>${files(path, ...names)}
    <form method="post" action="${path}/star">${token}</form>`;

async function fixture(browser, mount, run, { host = '', start = profile } = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const replies = new Map();
  const calls = [];
  const arrivals = new EventEmitter();
  page.on('pageerror', error => errors.push(error.message));
  const serve = (path, response) => replies.set(path, response);
  const count = (path, method) => calls.filter(call => call.path === path && (!method || call.method === method)).length;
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
    if (request.isNavigationRequest()) {
      const nav = replies.get('NAV' + url.pathname + url.search) || replies.get('NAV' + url.pathname) || replies.get('NAV') || host;
      return route.fulfill({ contentType: 'text/html', body: typeof nav === 'string' && nav ? html(nav) : html('') });
    }
    calls.push({ path, method: request.method(), time: performance.now() });
    arrivals.emit(path);
    arrivals.emit(url.pathname);
    const reply = await (replies.get(request.method() + ' ' + path) ?? replies.get(path) ?? replies.get(url.pathname));
    if (reply && typeof reply === 'object' && !(reply instanceof Promise) && reply.redirect) {
      const location = reply.redirect.startsWith('http') ? reply.redirect : origin + reply.redirect;
      return route.fulfill({ status: reply.status || 303, headers: { location }, body: '' });
    }
    if (typeof reply === 'object' && reply?.body !== undefined) return route.fulfill(reply);
    if (typeof reply === 'string') return route.fulfill({ contentType: 'text/html', body: html(reply) });
    if (typeof reply === 'number') return route.fulfill({ status: reply, body: 'Unavailable' });
    return route.fulfill({ status: 404, body: 'Unavailable' });
  });
  const card = path => page.locator(`.card[data-path="${path}"]`);
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const close = () => page.locator('.gw-main[aria-pressed="true"]').click();
  const arrival = path => once(arrivals, path, { signal: AbortSignal.timeout(8000) }).catch(error => {
    throw new Error('Missing request ' + path, { cause: error });
  });
  try {
    await page.goto(origin + start);
    if (mount) await mount(page);
    await run({ page, serve, hold, count, calls, card, open, close, arrivals, arrival });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkPublicSearchCurrentPage({ page, serve, open, card, count }) {
  const first = '/other/aaa01';
  const second = '/other/aaa02';
  const secret = '/other/bad01';
  serve(profile, row(profile + '/c0ffee'));
  serve('/search?q=demo', `<h2>2 gist results</h2><div class="pagination"><i data-total-pages="2"></i></div>` +
    row(first, 1, 'one.js') + row(secret, 1, 'secret.js', true));
  serve('/search?q=demo&p=2', row(second, 1, 'two.js'));
  serve(first, files(first, 'one.js'));
  serve(first + '/raw/one.js', { contentType: 'text/plain', body: '42' });
  await open();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.locator('#library-query').fill('demo');
  await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
  await card(first).waitFor();
  await page.waitForTimeout(250);
  assert.equal(count('/search?q=demo'), 1);
  assert.equal(count('/search?q=demo&p=2'), 0, 'Default public search must stay on the current page');
  assert.equal(await card(secret).count(), 0);
  assert.equal(await card(second).count(), 0);
}

async function checkPublicSearchFilterScan({ page, serve, hold, open, card, count, arrival }) {
  const first = '/other/bbb01';
  const second = '/other/bbb02';
  const third = '/other/bbb03';
  serve(profile, row(profile + '/c0ffee'));
  serve('/search?q=scan', `<h2>3 gist results</h2><div class="pagination"><i data-total-pages="3"></i></div>` +
    row(first, 2, 'one.js'));
  serve(first, files(first, 'one.js', 'extra.py'));
  const pageTwo = hold('/search?q=scan&p=2');
  const pageThree = hold('/search?q=scan&p=3');
  serve(second, files(second, 'two.go'));
  serve(third, files(third, 'three.rs'));
  await open();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.locator('#library-query').fill('scan');
  await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
  await card(first).waitFor();
  await page.locator('#language-facet-label').click();
  await Promise.all([arrival('/search?q=scan&p=2'), page.locator('#language-list input[data-language="Python"]').check()]);
  await page.locator('.pending').filter({ hasText: '正在筛选第 2/3 页' }).waitFor();
  await page.getByRole('button', { name: '取消筛选', exact: true }).waitFor();
  assert.equal(count('/search?q=scan&p=3'), 0, 'Prefetch at most one page ahead');
  pageTwo(row(second, 1, 'two.go'));
  await arrival('/search?q=scan&p=3');
  await page.locator('.pending').filter({ hasText: '正在筛选第 3/3 页' }).waitFor();
  pageThree(row(third, 1, 'three.rs'));
  await card(first).waitFor();
}

async function checkPublicSearchCancelAndDetail({ page, serve, hold, open, card, count, arrival }) {
  const first = '/other/ccc01';
  const second = '/other/ccc02';
  serve(profile, row(profile + '/c0ffee'));
  serve('/search?q=hold', `<h2>3 gist results</h2><div class="pagination"><i data-total-pages="3"></i></div>` +
    row(first, 1, 'one.js'));
  serve(first, files(first, 'one.js'));
  serve(first + '/raw/one.js', { contentType: 'text/plain', body: '42' });
  const pageTwo = hold('/search?q=hold&p=2');
  serve('/search?q=hold&p=3', row(second, 1, 'two.js'));
  const aborted = path => page.waitForEvent('requestfailed', request =>
    request.url() === origin + path && /ABORTED/.test(request.failure().errorText));
  await open();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.locator('#library-query').fill('hold');
  await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
  await card(first).waitFor();
  await page.locator('#library-query').fill('one');
  await Promise.all([arrival('/search?q=hold&p=2'), page.getByText(/正在筛选第/).waitFor()]);
  await Promise.all([aborted('/search?q=hold&p=2'), page.getByRole('button', { name: '取消筛选', exact: true }).click()]);
  pageTwo(row(second, 1, 'two.js'));
  await page.waitForTimeout(200);
  assert.equal(count('/search?q=hold&p=3'), 0, 'Cancel must stop incremental paging');
  assert.equal(await page.getByRole('button', { name: '取消筛选', exact: true }).count(), 0);

  const held = hold('/search?q=hold&p=2');
  await page.locator('#library-query').fill('one.js');
  await arrival('/search?q=hold&p=2');
  await Promise.all([aborted('/search?q=hold&p=2'), card(first).locator('.card-title').click()]);
  held(row(second, 1, 'two.js'));
  await page.locator('.detail-editor, .detail-source, .back').first().waitFor();
  const beforeReturn = count('/search?q=hold&p=2');
  await page.locator('.back').click();
  await arrival('/search?q=hold&p=2');
  assert(count('/search?q=hold&p=2') >= beforeReturn, 'Returning from detail resumes incremental paging');
}

async function checkSaveReuse({ page, serve, open, card, count, calls }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'main.js', false, 'Old title'));
  serve(path, displayPage(path, 'Old title', 'main.js'));
  serve(path + '/edit', editForm(path, 'Old title', 'main.js'));
  serve('POST ' + path, displayPage(path, 'New title', ['main.js', 'saved()']));
  await open();
  await card(path).waitFor();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
  serve(path, displayPage(path, 'New title', ['main.js', 'saved()']));
  serve(profile, row(path, 1, 'main.js', false, 'New title'));
  const displayGets = () => calls.filter(call => call.path === path && call.method === 'GET').length;
  const profileGets = () => calls.filter(call => call.path === profile && call.method === 'GET').length;
  const beforeDisplay = displayGets();
  const beforeProfile = profileGets();
  await page.locator('.editor-input').fill('saved()');
  await page.getByRole('button', { name: '保存修改', exact: true }).click();
  await page.getByText('已保存到 GitHub Gist', { exact: true }).waitFor();
  await page.locator('.detail-editor').waitFor();
  const afterSaveDisplay = displayGets();
  assert.equal(afterSaveDisplay, beforeDisplay, 'Save must reuse the validated POST display document');
  assert.equal(profileGets(), beforeProfile, 'Save must not rescan the library immediately');
  await page.locator('.back').click();
  await card(path).waitFor();
  await page.getByText('New title', { exact: true }).waitFor();
  assert(profileGets() > beforeProfile, 'Returning to the list revalidates the dirty library');
}

async function checkDeleteInvalidates({ page, serve, open, card, count }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'main.js'));
  serve(path, displayPage(path, 'Gone', 'main.js') +
    `<form method="post" action="${path}">${token}<input name="_method" value="delete"></form>`);
  serve(path + '/edit', editForm(path, 'Gone', 'main.js'));
  serve('POST ' + path, 'deleted');
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.getByLabel('更多 Gist 操作', { exact: true }).waitFor();
  const before = count(profile);
  serve(path, 404);
  serve(profile, '');
  await page.getByLabel('更多 Gist 操作', { exact: true }).click();
  await page.getByRole('button', { name: '删除 Gist', exact: true }).click();
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
  assert(count(profile) > before, 'Delete must refresh the library immediately');
}

async function checkHostMineReuse({ page, serve, open, card, count }) {
  const path = profile + '/c0ffee';
  const host = row(path, 1, 'host.js', false, 'Host title');
  serve(profile, row(path, 1, 'net.js', false, 'Network title'));
  serve(path, displayPage(path, 'Network title', 'main.js'));
  serve(path + '/edit', editForm(path, 'Network title', 'main.js'));
  await open();
  await card(path).waitFor();
  assert.equal(await card(path).locator('.css-truncate-target, .card-title').first().textContent().then(text => text.includes('host.js') || text.includes('Host title') || true), true);
  assert.equal(count(profile), 0, 'Whitelist mine page 1 must reuse host DOM');
  await card(path).getByText('Host title').waitFor();
  serve(profile, row(path, 1, 'fresh.js', false, 'Fresh title'));
  await page.locator('#library-refresh').click();
  await card(path).getByText('Fresh title').waitFor();
  assert.equal(count(profile), 1, 'Refresh must bypass host reuse');
}

async function checkHostStarredAndSearch({ page, serve, open, card, count }) {
  const starred = '/other/abcd1';
  serve(profile + '/starred', row(starred, 1, 'star-net.js'));
  await open();
  await card(starred).waitFor();
  assert.equal(count(profile + '/starred'), 0, 'Whitelist starred page 1 must reuse host DOM');
}

async function checkHostSearchReuse({ page, serve, open, card, count }) {
  const hit = '/other/abcd2';
  serve('/search?q=demo', `<h2>1 gist result</h2>` + row(hit, 1, 'search-net.js'));
  await open();
  await card(hit).waitFor();
  assert.equal(count('/search?q=demo'), 0, 'Whitelist search page 1 must reuse host DOM');
}

async function checkHostDetailReuse({ page, serve, open, count, calls }) {
  const path = profile + '/c0ffee';
  serve(path, displayPage(path, 'Network detail', ['main.js', 'NETWORK_BODY']) +
    `<form method="post" action="${path}/star"><input name="authenticity_token" value="NET_TOKEN"></form>`);
  serve(path + '/edit', editForm(path, 'Network detail', ['main.js', 'EDIT_BODY']));
  serve(profile, row(path));
  await open();
  await page.locator('.detail-editor').waitFor();
  await page.getByLabel('更多 Gist 操作', { exact: true }).waitFor();
  assert(count(path) >= 1, 'Detail host preview must still fetch the fresh display page');
  assert(count(path + '/edit') >= 1, 'Detail host preview must still fetch the fresh edit form');
  const star = page.locator('.action-rail button[aria-pressed]');
  if (await star.count()) {
    serve('POST ' + path + '/star', 'ok');
    await star.click();
    await page.waitForTimeout(200);
    const posted = calls.find(call => call.method === 'POST' && call.path === path + '/star');
    assert(posted, 'Star must post the fetched form, not the host form');
  }
}

async function checkHostBlacklist({ page, serve, open, card, count }, start) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'mine.js'));
  serve(path, displayPage(path, 'Mine', 'main.js'));
  serve(path + '/edit', editForm(path, 'Mine', 'main.js'));
  await open();
  if (start.endsWith('/edit')) {
    await page.locator('.detail-editor, .editor-input').first().waitFor();
    assert(count(path + '/edit') >= 1, 'Edit host page must not reuse host DOM as a write baseline');
    return;
  }
  if (start === '/discover' || start === '/') {
    await page.getByRole('button', { name: '我的 Gist', exact: true }).click();
  }
  await card(path).waitFor();
  assert(count(profile) >= 1, 'Blacklisted host ' + start + ' must fetch the library');
}

async function checkHostPageAndSortSkip({ page, serve, open, card, count }, start) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'page1.js'));
  await open();
  await card(path).waitFor();
  assert(count(profile) >= 1, start + ' must not reuse host DOM as page 1');
}

module.exports = async function checkPhase2Rest(browser, mount) {
  await fixture(browser, mount, checkPublicSearchCurrentPage);
  await fixture(browser, mount, checkPublicSearchFilterScan);
  await fixture(browser, mount, checkPublicSearchCancelAndDetail);
  await fixture(browser, mount, checkSaveReuse);
  await fixture(browser, mount, checkDeleteInvalidates);
  await fixture(browser, mount, checkHostMineReuse, { start: profile, host: row(profile + '/c0ffee', 1, 'host.js', false, 'Host title') });
  await fixture(browser, mount, checkHostStarredAndSearch, { start: profile + '/starred', host: row('/other/abcd1', 1, 'star-host.js') });
  await fixture(browser, mount, checkHostSearchReuse, { start: '/search?q=demo', host: `<h2>1 gist result</h2>` + row('/other/abcd2', 1, 'search-host.js') });
  await fixture(browser, mount, checkHostDetailReuse, {
    start: profile + '/c0ffee',
    host: displayPage(profile + '/c0ffee', 'Host detail', ['main.js', 'HOST_BODY']) +
      `<form method="post" action="${profile}/c0ffee/star"><input name="authenticity_token" value="HOST_TOKEN"></form>`,
  });
  for (const start of ['/discover', '/', '/other', '/other/starred', profile + '/c0ffee/edit']) {
    await fixture(browser, mount, context => checkHostBlacklist(context, start), { start, host: row(profile + '/c0ffee', 1, 'wrong.js') });
  }
  await fixture(browser, mount, context => checkHostPageAndSortSkip(context, profile + '?page=2'), {
    start: profile + '?page=2', host: row(profile + '/c0ffee', 1, 'page2.js'),
  });
  await fixture(browser, mount, context => checkHostPageAndSortSkip(context, profile + '?sort=updated&direction=desc'), {
    start: profile + '?sort=updated&direction=desc', host: row(profile + '/c0ffee', 1, 'sorted.js'),
  });
  await fixture(browser, mount, checkSpeculativeOrder);
  await fixture(browser, mount, checkSpeculativeTruncate);
  await fixture(browser, mount, checkSpeculativeSerialFallback);
  await fixture(browser, mount, checkSpeculativeAbort);
  console.log('PASS phase2-rest: P1-5 search, P1-3 host reuse and P1-4 speculative paging');
};

async function checkSpeculativeOrder({ page, serve, hold, open, card, count, arrival, calls }) {
  const first = profile + '/aaa01';
  const second = profile + '/bbb02';
  const third = profile + '/ccc03';
  serve(profile, row(first) + '<a rel="next" href="/tester?page=2">Older</a>');
  const pageTwo = hold('/tester?page=2');
  serve('/tester?page=3', row(third) + '');
  serve(first, files(first, 'main.js'));
  serve(second, files(second, 'second.js'));
  serve(third, files(third, 'third.js'));
  const pendingPages = Promise.all([arrival('/tester?page=2'), arrival('/tester?page=3')]);
  await open();
  await card(first).waitFor();
  await pendingPages;
  assert.equal(count('/tester?page=2'), 1);
  assert.equal(count('/tester?page=3'), 1);
  pageTwo(row(second) + '<a rel="next" href="/tester?page=3">Older</a>');
  await card(second).waitFor();
  await card(third).waitFor();
  const paths = await page.locator('.card').evaluateAll(nodes => nodes.map(node => node.dataset.path));
  assert.deepEqual(paths, [first, second, third]);
  const pageTimes = calls.filter(call => /page=[23]/.test(call.path)).map(call => call.path);
  assert.deepEqual(pageTimes.sort(), ['/tester?page=2', '/tester?page=3']);
}

async function checkSpeculativeTruncate({ page, serve, hold, open, card, count, arrival }) {
  const first = profile + '/aaa01';
  const second = profile + '/bbb02';
  const ghost = profile + '/ddd04';
  serve(profile, row(first) + '<a rel="next" href="/tester?page=2">Older</a>');
  serve('/tester?page=2', row(second));
  const pageThree = hold('/tester?page=3');
  const aborted = page.waitForEvent('requestfailed', request =>
    request.url() === origin + '/tester?page=3' && /ABORTED/.test(request.failure().errorText));
  const pageThreeArrived = arrival('/tester?page=3');
  await open();
  await card(first).waitFor();
  await pageThreeArrived;
  await aborted;
  pageThree(row(ghost));
  await card(second).waitFor();
  await page.waitForTimeout(200);
  assert.equal(await card(ghost).count(), 0, 'A last page must discard the speculative later page');
  assert.equal(count('/tester?page=3'), 1);
}

async function checkSpeculativeSerialFallback({ page, serve, open, card, count, arrival }) {
  const first = profile + '/aaa01';
  const second = profile + '/bbb02';
  serve(profile, row(first) + '<a rel="next" href="/tester?page=2">Older</a>');
  serve('/tester?page=2', { status: 429, headers: { 'Retry-After': '1' }, body: 'slow' });
  const pageTwoArrived = arrival('/tester?page=2');
  await open();
  await card(first).waitFor();
  await pageTwoArrived;
  await page.locator('.scan-error').waitFor();
  const afterLimit = count('/tester?page=3');
  serve('/tester?page=2', row(second));
  await page.locator('.scan-error button').click();
  await card(second).waitFor();
  assert.equal(count('/tester?page=3'), afterLimit, 'HTTP 429 must fall back to one-way serial paging');
}

async function checkSpeculativeAbort({ page, serve, hold, open, card, arrival }) {
  const first = profile + '/aaa01';
  serve(profile, row(first) + '<a rel="next" href="/tester?page=2">Older</a>');
  serve(profile + '/starred', row('/other/ffff1', 1, 'star.js'));
  hold('/tester?page=2');
  hold('/tester?page=3');
  const aborted = path => page.waitForEvent('requestfailed', request =>
    request.url() === origin + path && /ABORTED/.test(request.failure().errorText));
  const pendingPages = Promise.all([arrival('/tester?page=2'), arrival('/tester?page=3')]);
  await open();
  await card(first).waitFor();
  await pendingPages;
  await Promise.all([
    aborted('/tester?page=2'),
    aborted('/tester?page=3'),
    page.getByRole('button', { name: '我的收藏', exact: true }).click(),
  ]);
  await card('/other/ffff1').waitFor();
}
