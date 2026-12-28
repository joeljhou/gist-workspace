const assert = require('node:assert/strict');

// Run the same delayed requests in the MV3 content script and the GM harness.
module.exports = async function checkCommentRaces(browser, mount) {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const origin = 'https://gist.github.com';
  const gist = '/third/c0ffee';
  const other = '/third/badbee';
  const raw = gist + '/raw/race.js';
  const comments = gist + '/comments';
  const policy = '/upload/policies/assets';
  const upload = '/upload/fixture';
  const asset = origin + '/user-attachments/assets/fixture';
  const errors = [];
  const attempts = [];
  const posted = [];
  const delays = new Map();
  let viewer = 'alice';
  page.on('pageerror', error => errors.push(error.message));

  const swRawHandler = async route => {
    const delay = delays.get(raw);
    delays.delete(raw);
    const status = delay ? await delay : 200;
    if (status !== 200) return route.fulfill({ status, body: 'Rejected' }).catch(() => {});
    return route.fulfill({ contentType: 'text/plain', body: '42' }).catch(() => {});
  };
  if (!mount) await page.context().route(origin + raw, swRawHandler);
  await page.route('**/*', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const login = viewer;
    const isPost = path === comments && request.method() === 'POST';
    const body = isPost && request.postDataJSON()['comment[body]'];
    if (isPost) attempts.push(body);
    const delay = delays.get(path);
    delays.delete(path);
    const status = delay ? await delay : 200;
    if (status !== 200) return route.fulfill({ status, body: 'Rejected' });
    if (isPost) {
      posted.push(body);
      return route.fulfill({ body: 'ok' });
    }
    if (path === policy) {
      return route.fulfill({ json: { upload_url: origin + upload, asset: { href: asset } } });
    }
    if (path === upload) return route.fulfill({ status: 204 });
    if (path === raw) return route.fulfill({ contentType: 'text/plain', body: '42' });
    if (path === '/alice') return route.fulfill({ contentType: 'text/html', body: '<meta name="user-login" content="alice">' });
    if (![gist, other].includes(path.toLowerCase())) return route.fulfill({ status: 404 });
    const items = path === other ? [] : posted;
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
      <meta name="user-login" content="${login}"><title>Third party</title>
      <main class="gist-content"><div class="file"><a href="${raw}">Raw</a></div>
      ${items.map((body, i) => `<div id="gistcomment-${i + 1}" class="js-comment-container"><a class="author">${login}</a><div class="comment-body">${body.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</div></div>`).join('')}
      <form method="post" action="${path}/comments"><input name="authenticity_token" value="fixture">
      <file-attachment data-upload-policy-url="${policy}"><input class="js-data-upload-policy-url-csrf" value="policy">
      <input type="file"><textarea name="comment[body]"></textarea></file-attachment></form></main>` });
  });

  // Hold exactly one request, leaving a newer request for the same URL free to finish first.
  async function pause(path, action) {
    let release;
    delays.set(path, new Promise(resolve => { release = resolve; }));
    const [request] = await Promise.all([page.waitForRequest(origin + path), action()]);
    const finish = async (status = 200) => {
      const reply = page.waitForResponse(response => response.request() === request);
      release(status);
      assert.equal((await reply).status(), path === upload ? 204 : status);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    finish.release = (status = 200) => release(status);
    finish.request = request;
    return finish;
  }

  const form = page.locator('.comment-form');
  const box = form.locator('textarea');
  const send = form.locator('button[type="submit"]');
  const status = form.locator('[role="status"]');
  const open = () => page.locator('.gw-main[aria-pressed="false"]').click();
  const close = () => page.locator('.gw-main[aria-pressed="true"]').click();
  const frozen = page.locator('.account-changed');
  const freshDocument = async () => {
    await close();
    await page.goto(origin + gist);
    if (mount) await mount(page);
    await open();
    await box.waitFor();
  };
  const changePath = path => page.evaluate(path => history.replaceState(history.state, '', path), path);
  async function reopen() {
    await close();
    await open();
    await box.waitFor();
  }
  async function discardAndReturn() {
    await page.getByRole('button', { name: '返回列表', exact: true }).click();
    await page.getByRole('button', { name: '当前 Gist', exact: true }).click();
    assert.equal(await box.inputValue(), '');
  }
  const attach = name => form.evaluate((node, name) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['fixture'], name, { type: 'image/png' }));
    node.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, name);
  async function submit(text) {
    await box.fill(text);
    const finish = await pause(comments, () => send.click());
    await close();
    return finish;
  }
  const trackControls = () => form.evaluate(node => {
    window.oldCommentControls = [new WeakRef(node), new WeakRef(node.querySelector('textarea'))];
  });
  async function checkReleased() {
    const cdp = await page.context().newCDPSession(page);
    try {
      for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
      assert.deepEqual(await page.evaluate(() => window.oldCommentControls.map(ref => Boolean(ref.deref()))),
        [false, false], 'A pending request must not retain the detached form or textarea');
    } finally {
      await cdp.detach();
    }
  }

  try {
    await page.goto(origin + gist);
    if (mount) await mount(page);
    await open();
    await box.waitFor();

    // A → B → B, even though the host document continues to say A.
    await box.fill('Private to Alice');
    const oldUpload = await pause(upload, () => attach('alice.png'));
    const uploadAborted = page.waitForEvent('requestfailed', request => request === oldUpload.request);
    await close();
    viewer = 'bob';
    const confirmBob = await pause(gist, open);
    assert.equal(await form.count(), 0, 'Never mount a previous draft before the response confirms the viewer');
    await confirmBob();
    await frozen.waitFor();
    assert.equal(await form.count(), 0);
    assert.match((await uploadAborted).failure().errorText, /ABORTED/);
    oldUpload.release();
    await close();
    await open();
    await frozen.waitFor();
    await freshDocument();
    assert.equal(await box.inputValue(), '');
    await box.fill('Bob draft');
    assert.equal(await box.inputValue(), 'Bob draft');
    await reopen();
    assert.equal(await page.locator('meta[name="user-login"]').getAttribute('content'), 'bob');
    assert.equal(await box.inputValue(), 'Bob draft', 'A fresh document must preserve the confirmed Bob draft');
    await attach('done.png');
    await status.getByText('已添加 1 个附件。', { exact: true }).waitFor();
    const done = 'Bob draft\n![done.png](' + asset + ')\n';
    await reopen();
    assert.equal(await box.inputValue(), done);
    await trackControls();
    const pendingUpload = await pause(policy, () => attach('pending.png'));
    await reopen();
    await checkReleased();
    assert.equal(await status.textContent(), '正在上传附件…');
    assert.equal(await send.isDisabled(), true);
    await pendingUpload();
    await status.getByText('已添加 1 个附件。', { exact: true }).waitFor();
    const both = done + '![pending.png](' + asset + ')\n';
    assert.equal(await box.inputValue(), both);

    // The obsolete raw file read must be aborted before reopening.
    await close();
    let releaseRaw;
    delays.set(raw, new Promise(resolve => { releaseRaw = resolve; }));
    const rawScope = mount ? page : page.context();
    const failedRaw = rawScope.waitForEvent('requestfailed', request => request.url() === origin + raw);
    await Promise.all([rawScope.waitForEvent('request', request => request.url() === origin + raw), open()]);
    await page.locator('.detail-editor').waitFor();
    await close();
    assert.match((await failedRaw).failure().errorText, /ABORTED/);
    releaseRaw(200);
    await changePath(gist.toUpperCase() + '/');
    await open();
    assert.equal(await box.inputValue(), both);
    await changePath(gist);
    await reopen();
    assert.equal(await box.inputValue(), both);
    await close();
    viewer = '';
    await open();
    await frozen.waitFor();
    assert.equal(await form.count(), 0, 'Signing out freezes the previous session');

    // POST finishes while closed. A second submit must not replay the accepted text.
    viewer = 'alice';
    await freshDocument();
    assert.equal(await box.inputValue(), '');
    const accepted = await submit('Accepted while closed');
    await accepted();
    await open();
    await page.getByText('Accepted while closed', { exact: true }).waitFor();
    assert.equal(await box.inputValue(), '', 'The accepted draft must be cleared even without its original detail object');
    assert.equal(await send.isDisabled(), true);
    await form.evaluate(node => node.requestSubmit());

    // Reopen before the POST completes. Only the matching draft may change, never the new view.
    await trackControls();
    const delayed = await submit('Accepted after reopen');
    await open();
    assert.equal(await box.inputValue(), 'Accepted after reopen');
    assert.equal(await send.isDisabled(), true, 'A pending POST must stay disabled across a remount');
    await checkReleased();
    await form.evaluate(node => { node.dataset.reopened = 'true'; node.requestSubmit(); });
    await delayed();
    await form.getByText('发表评论', { exact: true }).waitFor();
    assert.equal(await box.inputValue(), '');
    assert.equal(await send.isDisabled(), true);
    assert.equal(await form.getAttribute('data-reopened'), 'true');
    await reopen();
    assert.equal(await box.inputValue(), '');
    assert.deepEqual(attempts, ['Accepted while closed', 'Accepted after reopen']);
    assert.deepEqual(posted, attempts);

    // A rejected request keeps the body and allows exactly one explicit retry.
    const rejected = await submit('Try again');
    await open();
    await box.waitFor();
    await rejected(422);
    assert.equal(await box.inputValue(), 'Try again');
    assert.equal(await send.isEnabled(), true);
    const retry = await pause(comments, () => send.click());
    await retry();
    await page.getByText('Try again', { exact: true }).waitFor();
    assert.equal(await box.inputValue(), '');

    const failedClosed = await submit('Offline draft');
    await failedClosed(503);
    await open();
    assert.equal(await box.inputValue(), 'Offline draft');
    assert.equal(await send.isEnabled(), true);

    const newInput = await submit('Original text');
    await open();
    await box.fill('New input');
    const newFile = await pause(upload, () => attach('new.png'));
    await close();
    await newInput();
    await open();
    assert.equal(await box.inputValue(), 'New input');
    assert.equal(await send.isDisabled(), true);
    await newFile();
    await status.getByText('已添加 1 个附件。', { exact: true }).waitFor();
    assert.equal(await box.inputValue(), 'New input\n![new.png](' + asset + ')\n');
    assert.equal(await send.isEnabled(), true);

    // Comparing only strings would erase a new revision edited back to the submitted text.
    const edited = await submit('Same text');
    await open();
    await box.fill('Replacement');
    await box.fill('Same text');
    await edited();
    await form.getByText('发表评论', { exact: true }).waitFor();
    assert.equal(await box.inputValue(), 'Same text');
    assert.equal(await send.isEnabled(), true);
    await reopen();
    assert.equal(await box.inputValue(), 'Same text');

    // A fresh draft can have the exact same viewer, path, body and revision.
    await discardAndReturn();
    const replaced = await submit('Recreated');
    await open();
    await box.waitFor();
    await discardAndReturn();
    await box.fill('Recreated');
    await replaced();
    assert.equal(await box.inputValue(), 'Recreated');

    const otherPath = await submit('Original path');
    await changePath(other);
    await open();
    assert.equal(await box.inputValue(), '');
    await box.fill('Another Gist');
    await otherPath();
    assert.equal(await box.inputValue(), 'Another Gist');
    assert.equal(page.url(), origin + other);
    await close();
    await changePath(gist);
    await open();
    const otherAccount = await submit('Alice post');
    const postAborted = page.waitForEvent('requestfailed', request => request === otherAccount.request);
    viewer = 'bob';
    await open();
    await frozen.waitFor();
    assert.equal(await form.count(), 0);
    assert.match((await postAborted).failure().errorText, /ABORTED/);
    otherAccount.release();
    await freshDocument();
    assert.equal(await box.inputValue(), '');
    await box.fill('Bob replacement');
    await reopen();
    assert.equal(await box.inputValue(), 'Bob replacement');
    assert.deepEqual(attempts, ['Accepted while closed', 'Accepted after reopen', 'Try again', 'Try again',
      'Offline draft', 'Original text', 'Same text', 'Recreated', 'Original path', 'Alice post']);
    assert.deepEqual(posted, ['Accepted while closed', 'Accepted after reopen', 'Try again',
      'Original text', 'Same text', 'Recreated', 'Original path', 'Alice post']);
    assert.deepEqual(errors, []);
  } finally {
    if (!mount) await page.context().unroute(origin + raw, swRawHandler).catch(() => {});
    await page.close();
  }
};
