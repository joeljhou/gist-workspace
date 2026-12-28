const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');

const origin = 'https://gist.github.com';
const profile = '/tester';
const html = (body, account = 'tester') =>
  `<!doctype html><meta charset="utf-8">${account ? `<meta name="user-login" content="${account}">` : ''}<title>Test</title><body>${body}</body>`;
const row = (path, count = 2, name = 'main.js', secret = false, date = '2026-01-10T09:20:00Z') => `<div class="gist-snippet">
  <div class="gist-snippet-meta"><a href="${path}"><strong class="css-truncate-target">${name}</strong></a>
    ${date ? `<relative-time datetime="${date}"></relative-time>` : ''}
    <a href="${path}"><svg class="octicon-code-square"></svg>${count} files</a>
    ${secret ? '<span class="Label">Secret</span>' : ''}</div>
  <span class="blob-code-inner">42</span></div>`;
const files = (path, ...names) => names.map(name => {
  const [filename, code] = Array.isArray(name) ? name : [name, '42'];
  return `<div class="file"><div class="file-info"><a href="#file">${filename}</a></div>
    <a href="${path}/raw/${filename}">Raw</a><div class="blob-code-inner">${code}</div></div>`;
}).join('');
const truncatedFiles = (path, ...names) => names.map(name => {
  const [filename, code] = Array.isArray(name) ? name : [name, '42'];
  return `<div class="file"><div class="file-info"><a href="#file">${filename}</a></div>
    <a href="${path}/raw/${filename}">Raw</a><div class="blob-code-inner">${code}</div>
    <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div>`;
}).join('');
const token = '<input name="authenticity_token" value="fixture">';
const editForm = (path, ...names) => `<form method="post" action="${path}">${token}
  <input name="gist[description]" value="My Gist"><div class="js-gist-files">${
    names.map(name => `<div class="js-gist-file"><input class="js-gist-filename" value="${name}">
    <textarea class="js-blob-contents">42</textarea></div>`).join('')}</div></form>`;
const commentForm = path => `<form method="post" action="${path}/comments">${token}
  <file-attachment data-upload-policy-url="/upload/policies/assets">
    <input class="js-data-upload-policy-url-csrf" value="policy"><input type="file">
    <textarea name="comment[body]"></textarea></file-attachment></form>`;
const subscribeForm = path => `<form method="post" action="${path}/subscribe">${token}<button>Subscribe</button></form>`;
const unsubscribeForm = path => `<form method="post" action="${path}/unsubscribe">${token}<button>Unsubscribe</button></form>`;

async function fixture(browser, mount, run) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const replies = new Map();
  const calls = [];
  const arrivals = new EventEmitter();
  page.on('pageerror', error => errors.push(error.message));
  const serve = (path, response) => replies.set(path, response);
  const count = path => calls.filter(call => call.path === path || call.path.startsWith(path + '?')).length;
  const hold = path => {
    let release;
    serve(path, new Promise(resolve => { release = resolve; }));
    return release;
  };
  const handleRoute = async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname + url.search;
    if (url.origin !== origin && url.hostname !== 'gist.githubusercontent.com') {
      return route.fulfill({ status: 404 });
    }
    if (request.isNavigationRequest()) {
      const nav = replies.get('NAV' + url.pathname) || replies.get('NAV');
      return route.fulfill({ contentType: 'text/html', body: typeof nav === 'string' ? nav : html('') });
    }
    calls.push({ path, method: request.method(), time: performance.now() });
    arrivals.emit(path);
    arrivals.emit(url.pathname);
    const reply = await (replies.get(request.method() + ' ' + path) ?? replies.get(path) ?? replies.get(url.pathname));
    if (reply && typeof reply === 'object' && !(reply instanceof Promise) && reply.redirect) {
      const location = reply.redirect.startsWith('http') ? reply.redirect : origin + reply.redirect;
      return route.fulfill({ status: reply.status || 302, headers: { location }, body: '' });
    }
    if (typeof reply === 'object' && reply && !reply.body && reply.status) return route.fulfill(reply);
    if (typeof reply === 'object' && reply?.body !== undefined) return route.fulfill(reply);
    if (typeof reply === 'string') return route.fulfill({ contentType: 'text/html', body: html(reply) });
    if (typeof reply === 'number') return route.fulfill({ status: reply, body: 'Unavailable' });
    return route.fulfill({ status: 404, body: 'Unavailable' });
  };
  const swRawMatcher = url => (url.origin === origin || url.hostname === 'gist.githubusercontent.com') && url.pathname.includes('/raw/');
  if (!mount) await page.context().route(swRawMatcher, handleRoute);
  await page.route('**/*', handleRoute);
  const cdp = await page.context().newCDPSession(page);
  const watched = new Set();
  const escapePattern = path => path.replace(/[\\?]/g, '\\$&');
  const enableWatch = () => cdp.send('Fetch.enable', {
    patterns: [...watched, '/__gist_workspace_watch__'].map(path => ({
      urlPattern: origin + escapePattern(path) + '*', requestStage: 'Request',
    })),
  });
  const watch = async (...paths) => {
    for (const path of paths) watched.add(path);
    await cdp.send('Fetch.enable', {
      patterns: [...watched, '/__gist_workspace_watch__'].flatMap(path => {
        if (path.startsWith('https://')) return [{ urlPattern: path + '*', requestStage: 'Request' }];
        const escaped = escapePattern(path);
        return [
          { urlPattern: origin + escaped + '*', requestStage: 'Request' },
          { urlPattern: 'https://gist.githubusercontent.com' + escaped + '*', requestStage: 'Request' },
        ];
      }),
    });
  };
  cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const url = new URL(request.url);
    const path = url.pathname + url.search;
    try {
      const reply = await (replies.get(request.method + ' ' + path) ?? replies.get(path) ?? replies.get(url.pathname));
      calls.push({ path, method: request.method, time: performance.now() });
      arrivals.emit(path);
      arrivals.emit(url.pathname);
      if (typeof reply === 'string') {
        return cdp.send('Fetch.fulfillRequest', {
          requestId, responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
          body: Buffer.from(html(reply)).toString('base64'),
        });
      }
      if (typeof reply === 'number') {
        return cdp.send('Fetch.fulfillRequest', {
          requestId, responseCode: reply, body: Buffer.from('Unavailable').toString('base64'),
        });
      }
      if (reply && typeof reply === 'object' && reply.body !== undefined) {
        return cdp.send('Fetch.fulfillRequest', {
          requestId, responseCode: reply.status || 200,
          responseHeaders: [{ name: 'Content-Type', value: reply.contentType || 'text/html; charset=utf-8' }],
          body: Buffer.from(String(reply.body)).toString('base64'),
        });
      }
      return cdp.send('Fetch.fulfillRequest', {
        requestId, responseCode: 404, body: Buffer.from('Unavailable').toString('base64'),
      });
    } catch {
      await cdp.send('Fetch.fulfillRequest', {
        requestId, responseCode: 404, body: Buffer.from('Unavailable').toString('base64'),
      }).catch(() => {});
    }
  });
  await enableWatch();

  const card = path => page.locator(`.card[data-path="${path}"]`);
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const close = () => page.locator('.gw-main[aria-pressed="true"]').click();
  const frozen = page.locator('.account-changed');
  const arrival = path => once(arrivals, path, { signal: AbortSignal.timeout(8000) })
    .catch(error => { throw new Error('Missing request ' + path, { cause: error }); });
  try {
    await page.goto(origin + profile);
    if (mount) await mount(page);
    await run({ page, serve, hold, count, calls, card, open, close, frozen, arrival, replies, watch, mount });
    assert.deepEqual(errors, []);
  } finally {
    if (!mount) await page.context().unroute(swRawMatcher, handleRoute).catch(() => {});
    await cdp.send('Fetch.disable').catch(() => {});
    await cdp.detach().catch(() => {});
    await page.close();
  }
}

async function checkBareSubscription({ page, serve, open, card, frozen }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, 'main.js') + `<include-fragment src="${path}/subscription"></include-fragment>`);
  serve(path + '/edit', editForm(path, 'main.js'));
  serve(path + '/subscription', { contentType: 'text/html', body: subscribeForm(path) });
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('#gist-subscription button').waitFor({ state: 'attached' });
  assert.equal(await frozen.count(), 0);
  assert.equal(await page.locator('#gist-subscription button').textContent(), '订阅');
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.locator('.editor-input').fill('unsaved code');
  assert.equal(await page.locator('.editor-input').inputValue(), 'unsaved code');
}

async function checkUploadFreeze({ page, serve, hold, open, card, calls }) {
  const path = '/other/c0ffee';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, 1, 'other.js'));
  serve(path, files(path, 'main.js') + commentForm(path));
  serve(path + '/raw/main.js', { contentType: 'text/plain', body: '42' });
  const policy = hold('/upload/policies/assets');
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).locator('.card-title').click();
  await page.locator('.comment-form textarea').waitFor();
  await page.locator('.comment-form').evaluate(node => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['one'], 'one.png', { type: 'image/png' }));
    transfer.items.add(new File(['two'], 'two.png', { type: 'image/png' }));
    node.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });
  await page.getByText('正在上传附件…', { exact: true }).waitFor();
  await page.locator('meta[name="user-login"]').evaluate(node => { node.content = 'bob'; });
  await page.locator('.account-changed').waitFor();
  const before = calls.length;
  policy({
    contentType: 'application/json',
    body: JSON.stringify({ upload_url: origin + '/upload/fixture', asset: { href: origin + '/user-attachments/assets/x' } }),
  });
  await page.waitForTimeout(250);
  const later = calls.slice(before).map(call => call.path);
  assert.equal(later.filter(path => path.startsWith('/upload/')).length, 0, 'Frozen uploads must stop: ' + later.join(','));
}

async function checkSlowFork({ page, serve, hold, open, card, watch, calls }) {
  const path = '/other/c0ffee';
  const forked = profile + '/fffff';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, 1, 'other.js'));
  serve(path, files(path, 'main.js') + `<form method="post" action="${path}/fork">${token}</form>`);
  serve(path + '/raw/main.js', { contentType: 'text/plain', body: '42' });
  const fork = hold('POST ' + path + '/fork');
  serve(forked, files(forked, 'fork.js'));
  serve(forked + '/edit', editForm(forked, 'fork.js'));
  await watch(forked, forked + '/edit');
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).locator('.card-title').click();
  await page.getByRole('button', { name: 'Fork', exact: true }).click();
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.locator('.editor-input').fill('keep this draft');
  fork({ redirect: forked });
  await page.locator('.toast').filter({ hasText: '已 Fork' }).waitFor();
  assert.equal(await page.locator('.editor-input').inputValue(), 'keep this draft');
  assert.equal(await page.getByRole('button', { name: '放弃修改', exact: true }).count(), 0);
  assert.match(await page.locator('.toast a.toast-link').getAttribute('href'), /\/tester\/fffff$/);
}

async function checkCommentConfirm({ page, serve, open, card }) {
  const path = profile + '/c0ffee';
  const detail = files(path, 'main.js') + commentForm(path);
  serve(profile, row(path, 1));
  serve(path, detail);
  serve(path + '/edit', editForm(path, 'main.js'));
  serve(path + '/comments', 'ok');
  await open();
  await card(path).locator('.card-title').click();
  const text = page.locator('.comment-form textarea');
  await text.fill('MY DRAFT');
  serve(path, detail + '<div class="js-comment-container"><a class="author">tester</a><div class="comment-body">totally different</div></div>');
  await page.locator('.comment-form button[type="submit"]').click();
  await page.locator('.toast').filter({ hasText: '尚未确认' }).waitFor();
  assert.equal(await text.inputValue(), 'MY DRAFT');
  serve(path, detail + '<div class="js-comment-container"><div class="comment-body">MY DRAFT</div></div>');
  await page.locator('.comment-form button[type="submit"]').click();
  await page.locator('.toast').filter({ hasText: '尚未确认' }).waitFor();
  assert.equal(await text.inputValue(), 'MY DRAFT');
}

async function checkLoginCase({ page, serve, open, card, frozen }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, 'main.js'));
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  await card(path).waitFor();
  await page.locator('meta[name="user-login"]').evaluate(node => { node.content = 'Tester'; });
  await page.waitForTimeout(150);
  assert.equal(await frozen.count(), 0);
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
}

async function checkHeadAndErrors({ page, serve, open, card, frozen }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'secret.js', true));
  serve(path, files(path, 'main.js'));
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  await card(path).waitFor();
  await page.evaluate(() => {
    const head = document.createElement('head');
    head.innerHTML = '<meta charset="utf-8"><meta name="user-login" content="bob"><title>Switched</title>';
    document.documentElement.replaceChild(head, document.head);
  });
  await frozen.waitFor();
}

async function checkWrongAccountError({ page, serve, open, card, frozen }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, { status: 403, contentType: 'text/html', body: html('denied', 'bob') });
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  await card(path).locator('.card-title').click();
  await frozen.waitFor();
}

async function checkLanguageFreshness({ page, serve, open, card, count }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 2, 'a.js', false, ''));
  serve(path, files(path, ['a.js', '42'], ['b.py', 'print(1)']));
  serve(path + '/edit', editForm(path, 'a.js', 'b.py'));
  serve(profile + '/starred', row(path, 2, 'a.js', false, ''));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  serve(path, files(path, ['a.js', '42'], ['b.rs', 'fn main() {}']));
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).waitFor();
  await page.locator('#language-facet-label').click();
  await page.locator('#language-list input[data-language="Rust"]').check();
  await card(path).waitFor();
  assert(count(path) >= 2, 'Language filters must revalidate provisional summaries');
}

async function checkSearchRedirect({ page, serve, open, watch }) {
  serve(profile, row(profile + '/c0ffee', 1));
  serve('/search?q=keep', { redirect: '/search?q=unrelated' });
  await watch('/search?q=unrelated');
  serve('/search?q=unrelated', '<h2>1 gist result</h2>' + row('/other/abcde', 1, 'unrelated.js'));
  serve('/other/abcde', files('/other/abcde', 'unrelated.js'));
  serve('/other/abcde/raw/unrelated.js', { contentType: 'text/plain', body: '42' });
  await open();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.locator('#library-query').fill('keep');
  await page.locator('#discover-gist').click();
  await page.locator('.scan-error, .empty, .card').first().waitFor();
  assert.equal(await page.locator('.card[data-path="/other/abcde"]').count(), 0);
}

async function checkSearchSlash({ page, serve, open, card, watch }) {
  serve(profile, row(profile + '/c0ffee', 1));
  serve('/search?q=keep', { redirect: '/search/?q=keep' });
  await watch('/search/?q=keep');
  serve('/search/?q=keep', '<h2>1 gist result</h2>' + row('/other/abcde', 1, 'keep.js'));
  serve('/other/abcde', files('/other/abcde', 'keep.js'));
  serve('/other/abcde/raw/keep.js', { contentType: 'text/plain', body: '42' });
  await open();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.locator('#library-query').fill('keep');
  await page.locator('#discover-gist').click();
  await card('/other/abcde').waitFor();
}

async function checkPagingCase({ page, serve, open, card, count }) {
  const first = profile + '/aaa01';
  const second = profile + '/bbb02';
  serve(profile, row(first, 1) + '<a rel="next" href="/Tester/?page=2">Next</a>');
  serve('/Tester/?page=2', row(second, 1, 'second.js'));
  serve(first, files(first, 'main.js'));
  serve(first + '/edit', editForm(first, 'main.js'));
  serve(second, files(second, 'second.js'));
  serve(second + '/edit', editForm(second, 'second.js'));
  await open();
  await card(first).waitFor();
  await card(second).waitFor();
  assert.equal(count('/Tester/?page=2') + count('/tester/?page=2'), 1);
}

async function checkSearchDedup({ page, serve, open }) {
  serve(profile, row(profile + '/c0ffee', 1));
  serve('/search?q=dup', '<h2>2 gist results</h2>' +
    row('/other/abcde', 1, 'dup.js') + row('/OTHER/ABCDE/', 1, 'dup.js'));
  serve('/other/abcde', files('/other/abcde', 'dup.js'));
  serve('/other/abcde/raw/dup.js', { contentType: 'text/plain', body: '42' });
  await open();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.locator('#library-query').fill('dup');
  await page.locator('#discover-gist').click();
  await page.locator('.card').first().waitFor();
  assert.equal(await page.locator('.card').count(), 1);
}

async function checkRawRedirect({ page, serve, open, card, watch }) {
  const path = '/other/c0ffee';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, 1, 'other.js'));
  serve(path, truncatedFiles(path, 'main.js'));
  serve(path + '/raw/main.js', { redirect: '/login' });
  await watch('/login');
  serve('/login', { contentType: 'text/html', body: html('<form>login</form>') });
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.editor-notice').waitFor();
  assert.doesNotMatch(await page.locator('.detail-source').textContent(), /login/);
}

async function checkSubscriptionUnknown({ page, serve, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, 'main.js') + `<include-fragment src="${path}/subscription"></include-fragment>`);
  serve(path + '/edit', editForm(path, 'main.js'));
  serve(path + '/subscription', unsubscribeForm(path));
  serve(path + '/unsubscribe', 'ok');
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('#gist-subscription button').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#gist-subscription button').textContent(), '取消订阅');
  serve(path + '/subscription', { contentType: 'text/html', body: html('<main>no form</main>') });
  await page.locator('#gist-subscription button').evaluate(node => node.click());
  await page.locator('.toast').filter({ hasText: '未返回可确认的订阅状态' }).waitFor();
  assert.equal(await page.getByText('已取消订阅', { exact: true }).count(), 0);
}

async function checkCloseStar({ page, serve, hold, open, close, card, count, mount }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(profile + '/starred', row(path, 1));
  serve('NAV' + profile + '/starred', html(row(path, 1)));
  serve(path, files(path, 'main.js') + `<form method="post" action="${path}/star">${token}</form>`);
  serve(path + '/edit', editForm(path, 'main.js'));
  const star = hold('POST ' + path + '/star');
  await page.goto(origin + profile + '/starred');
  if (mount) await mount(page);
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.action-rail button[aria-pressed]').click();
  await page.locator('.back').click();
  await close();
  const before = count(profile + '/starred');
  serve(path, files(path, 'main.js') + `<div class="starring-container on"><form method="post" action="${path}/unstar">${token}</form></div>`);
  star('ok');
  await page.waitForTimeout(300);
  assert.equal(count(profile + '/starred'), before, 'Closed workspace must not refresh starred');
  assert.equal(await page.locator('.toast:not([hidden])').count(), 0);
}

async function checkFreezeTimers({ page, serve, open, card }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, 'main.js'));
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  await card(path).locator('.card-title').click();
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await page.locator('.toast').filter({ hasText: '已复制' }).waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.locator('.editor-input').fill('timer');
  await page.locator('meta[name="user-login"]').evaluate(node => node.remove());
  await page.locator('.account-changed').waitFor();
  await page.waitForTimeout(3400);
  assert.equal(await page.locator('.toast:not([hidden])').count(), 0);
}

async function checkUnmarkedError({ page, serve, open, card, frozen }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, { status: 403, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>Test</title><body>denied</body>' });
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.notice').waitFor();
  assert.equal(await frozen.count(), 0);
}

async function checkCloseUpload({ page, serve, hold, open, close, calls, mount }) {
  const path = '/other/c0ffee';
  serve(path, files(path, 'main.js') + commentForm(path));
  serve(path + '/raw/main.js', { contentType: 'text/plain', body: '42' });
  serve('NAV' + path, html(files(path, 'main.js') + commentForm(path)));
  const policy = hold('/upload/policies/assets');
  serve('/upload/fixture', { status: 204, body: '' });
  await page.goto(origin + path);
  if (mount) await mount(page);
  await open();
  await page.locator('.comment-form textarea').waitFor();
  await page.locator('.comment-form').evaluate(node => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['one'], 'one.png', { type: 'image/png' }));
    node.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  });
  await page.getByText('正在上传附件…', { exact: true }).waitFor();
  await close();
  policy({
    contentType: 'application/json',
    body: JSON.stringify({ upload_url: origin + '/upload/fixture', asset: { href: origin + '/user-attachments/assets/x' } }),
  });
  await page.waitForTimeout(400);
  assert(calls.some(call => call.path === '/upload/fixture'), 'Same-account close must keep the upload going');
}

async function checkHighlightClear({ page, serve, open, card }) {
  const path = profile + '/c0ffee';
  const token = 'HIGHLIGHTUNIQUETOKEN42';
  serve(profile, `<div class="gist-snippet">
    <div class="gist-snippet-meta"><a href="${path}"><strong class="css-truncate-target">main.js</strong></a>
      <relative-time datetime="2026-01-10T09:20:00Z"></relative-time>
      <a href="${path}"><svg class="octicon-code-square"></svg>1 files</a></div>
    <span class="blob-code-inner">${token}</span></div>`);
  serve(path, files(path, 'main.js'));
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  await card(path).waitFor();
  await page.locator('meta[name="user-login"]').evaluate(node => { node.content = 'bob'; });
  await page.locator('.account-changed').waitFor();
  assert.doesNotMatch(await page.locator('#gist-workspace-extension').textContent(), new RegExp(token));
}

async function postCommentDraft({ page, serve, open, card }, submitted, rendered, { keep = false } = {}) {
  const path = profile + '/c0ffee';
  const detail = files(path, 'main.js') + commentForm(path);
  serve(profile, row(path, 1));
  serve(path, detail);
  serve(path + '/edit', editForm(path, 'main.js'));
  serve(path + '/comments', 'ok');
  if (await page.locator('.gw-main[aria-pressed="true"]').count()) {
    if (await page.locator('.back').count()) await page.locator('.back').click();
  } else {
    await open();
  }
  await card(path).locator('.card-title').click();
  const text = page.locator('.comment-form textarea');
  await text.fill(submitted);
  serve(path, detail + '<div class="js-comment-container"><a class="author">tester</a><div class="comment-body">' + rendered + '</div></div>');
  await page.locator('.comment-form button[type="submit"]').click();
  if (keep) {
    await page.locator('.toast:not([hidden])').filter({ hasText: '尚未确认' }).waitFor();
    assert.equal(await text.inputValue(), submitted);
    return;
  }
  await page.waitForFunction(() => {
    const root = document.querySelector('#gist-workspace-extension')?.shadowRoot;
    return root?.querySelector('.comment-form textarea')?.value === '';
  });
  await page.locator('.toast:not([hidden])').filter({ hasText: '评论已发表' }).waitFor();
  assert.equal(await text.inputValue(), '');
}

async function checkMarkdownComments(context) {
  const asset = origin + '/user-attachments/assets/abc123';
  await postCommentDraft(context, '**bold**', '<p><strong>bold</strong></p>');
  await postCommentDraft(context, '**Bold** text with *italics* and `code`',
    '<p><strong>Bold</strong> text with <em>italics</em> and <code>code</code></p>');
  await postCommentDraft(context, '- first item\n- second item', '<ul><li>first item</li><li>second item</li></ul>');
  await postCommentDraft(context, '```js\nconst x = 1;\n```\nDone', '<pre><code>const x = 1;\n</code></pre><p>Done</p>');
  await postCommentDraft(context, '![shot\\[1\\].png](' + asset + ')',
    '<p><a href="' + asset + '"><img src="' + asset + '" alt="shot[1].png"></a></p>');
  await postCommentDraft(context, '![image.png](' + asset + ')',
    '<p><a href="' + asset + '"><img src="' + asset + '" alt="Image"></a></p>');
}

async function checkCommentFalsePositives(context) {
  await postCommentDraft(context, 'ok', '<p>Looks good to me</p>', { keep: true });
  await postCommentDraft(context, 'Fix **bug**:\n![image.png](' + origin + '/user-attachments/assets/abc123)',
    '<p>I deleted image.png yesterday</p>', { keep: true });
}

async function checkEmptyLoginFreeze({ page, serve, open, card, frozen }) {
  const path = profile + '/c0ffee';
  const empty = { contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="user-login" content=""><title>Test</title><body><main>signed out secret content</main></body>' };
  serve(profile, row(path, 1, 'private.js', true));
  serve(path, files(path, 'main.js') + `<include-fragment src="${path}/subscription"></include-fragment>`);
  serve(path + '/edit', editForm(path, 'main.js'));
  serve(path + '/subscription', empty);
  await open();
  await card(path).locator('.card-title').click();
  await frozen.waitFor();
  assert.doesNotMatch(await page.locator('#gist-workspace-extension').textContent(), /private\.js|secret content/);
}

async function checkEmptyLoginError({ page, serve, open, card, frozen }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'secret.js', true));
  serve(path, { status: 403, contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="user-login" content=""><title>Test</title><body><main>denied secret content</main></body>' });
  serve(path + '/edit', editForm(path, 'main.js'));
  await open();
  await card(path).locator('.card-title').click();
  await frozen.waitFor();
  assert.equal(await page.locator('.card').count(), 0);
}

async function checkSubscriptionSecondClick({ page, serve, open, card, calls }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1));
  serve(path, files(path, 'main.js') + `<include-fragment src="${path}/subscription"></include-fragment>`);
  serve(path + '/edit', editForm(path, 'main.js'));
  serve(path + '/subscription', unsubscribeForm(path));
  serve(path + '/unsubscribe', 'ok');
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('#gist-subscription button').waitFor({ state: 'attached' });
  serve(path + '/subscription', { contentType: 'text/html', body: html('<main>no form</main>') });
  await page.locator('#gist-subscription button').evaluate(node => node.click());
  await page.locator('.toast').filter({ hasText: '未返回可确认的订阅状态' }).waitFor();
  assert.equal(await page.locator('#gist-subscription button').textContent(), '取消订阅');
  await page.locator('#gist-subscription button').evaluate(node => node.click());
  await page.locator('.toast').filter({ hasText: '未返回可确认的订阅状态' }).waitFor();
  assert.equal(calls.filter(call => call.method === 'POST' && call.path === path + '/unsubscribe').length, 2);
  assert.doesNotMatch(await page.locator('.toast:not([hidden])').textContent(), /无效的响应/);
}

async function checkRawLoginFile({ page, serve, open, card }) {
  const path = '/other/deadbeef';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, 1, 'login'));
  serve(path, truncatedFiles(path, 'login'));
  serve(path + '/raw/login', { contentType: 'text/plain', body: 'RAW_LOGIN_FILE' });
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.detail-source').filter({ hasText: 'RAW_LOGIN_FILE' }).waitFor();
  assert.equal(await page.locator('.editor-notice').count(), 0);
}

async function checkRawSessionOwner({ page, serve, open, card }) {
  const path = '/session/deadbeef';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, 1, 'a.js'));
  serve(path, truncatedFiles(path, 'a.js'));
  serve(path + '/raw/a.js', { contentType: 'text/plain', body: 'RAW_SESSION_OWNER' });
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.detail-source').filter({ hasText: 'RAW_SESSION_OWNER' }).waitFor();
  assert.equal(await page.locator('.editor-notice').count(), 0);
}

async function checkRawCdnCrossGist({ page, serve, open, card, watch }) {
  const path = '/other/deadbeef';
  const cdn = 'https://gist.githubusercontent.com/evil/cafebabe99/raw/evil.js';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, 1, 'a.js'));
  serve(path, truncatedFiles(path, 'a.js'));
  serve(path + '/raw/a.js', { redirect: cdn });
  await watch(cdn);
  serve('/evil/cafebabe99/raw/evil.js', { contentType: 'text/plain', body: 'HIJACKED_OTHER_GIST_ON_CDN' });
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.editor-notice').waitFor();
  assert.doesNotMatch(await page.locator('.detail-source').textContent(), /HIJACKED_OTHER_GIST_ON_CDN/);
}

async function checkSlowForkComment({ page, serve, hold, open, card, watch }) {
  const path = '/other/c0ffee';
  const forked = profile + '/fffff';
  serve(profile, row(profile + '/aaaaa', 1));
  serve(profile + '/starred', row(path, 1, 'other.js'));
  serve(path, files(path, 'main.js') + `<form method="post" action="${path}/fork">${token}</form>` + commentForm(path));
  serve(path + '/raw/main.js', { contentType: 'text/plain', body: '42' });
  const fork = hold('POST ' + path + '/fork');
  serve(forked, files(forked, 'fork.js'));
  serve(forked + '/edit', editForm(forked, 'fork.js'));
  await watch(forked, forked + '/edit');
  await open();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).locator('.card-title').click();
  await page.locator('.comment-form textarea').fill('my unsent comment on original gist');
  await page.getByRole('button', { name: 'Fork', exact: true }).click();
  fork({ redirect: forked });
  await page.locator('.toast').filter({ hasText: '已 Fork' }).waitFor();
  assert.equal(await page.locator('.comment-form textarea').inputValue(), 'my unsent comment on original gist');
  assert.match(await page.locator('.toast a.toast-link').getAttribute('href'), /\/tester\/fffff$/);
}

async function checkOneFileFilter({ page, serve, open, card, count }) {
  const path = profile + '/c0ffee';
  serve(profile, row(path, 1, 'main.js', false, ''));
  serve(path, files(path, 'main.js'));
  serve(path + '/edit', editForm(path, 'main.js'));
  serve(profile + '/starred', row(path, 1, 'main.js', false, ''));
  await open();
  await card(path).locator('.card-title').click();
  await page.locator('.detail-editor').waitFor();
  await page.locator('.back').click();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await card(path).waitFor();
  const before = count(path);
  await page.locator('#library-query').fill('main');
  await card(path).waitFor();
  await page.waitForTimeout(300);
  assert.equal(count(path), before, 'One-file undated Gists must not refetch detail for filters');
}

module.exports = async function checkReviewFixes(browser, mount) {
  const checks = [
    checkBareSubscription, checkUploadFreeze, checkSlowFork, checkCommentConfirm,
    checkHighlightClear, checkHeadAndErrors, checkWrongAccountError, checkUnmarkedError,
    checkLoginCase, checkLanguageFreshness, checkSearchRedirect, checkSearchSlash,
    checkPagingCase, checkSearchDedup, checkRawRedirect, checkSubscriptionUnknown,
    checkCloseStar, checkCloseUpload, checkFreezeTimers,
    checkMarkdownComments, checkCommentFalsePositives, checkEmptyLoginFreeze, checkEmptyLoginError,
    checkSubscriptionSecondClick, checkRawLoginFile, checkRawSessionOwner, checkRawCdnCrossGist,
    checkSlowForkComment, checkOneFileFilter,
  ];
  for (const check of checks) await fixture(browser, mount, check);
  console.log('PASS review-fixes: H1-H4 M1-M8 L1-L2 dual-end regressions');
};
