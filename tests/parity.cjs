const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const https = require('node:https');
const { createHash, X509Certificate } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.GIST_PLAYWRIGHT || 'playwright');
const checkCommentRaces = require('./comment-races.cjs');
const checkListing = require('./listing.cjs');
const checkReviewFixes = require('./review-fixes.cjs');
const checkDetailPerf = require('./detail-perf.cjs');
const checkPhase2Rest = require('./phase2-rest.cjs');
const checkPhase3Startup = require('./phase3-startup.cjs');
const checkPhase3Editor = require('./phase3-editor.cjs');
const checkPhase3Comments = require('./phase3-comments.cjs');
const { checkFabLayout } = require('./fab-layout.cjs');
const samples = require('./language-samples.json');

const origin = 'https://gist.github.com';
const exhibit = '/fixture/10000';
const exhibitDescription = 'Language exhibit #Syntax #Demo #Tools #Code #Lang #hidden';
const created = '/fixture/20000';
const other = '/other/30000';
const otherTruncated = '/other/30001';
const otherMarkdown = '/other/30002';
const deletedHelperText = '隐藏后，可在扩展或油猴菜单中选择「显示 Gist 悬浮球」。';
const deletedHelperPattern = /扩展或油猴菜单|extension or userscript menu/i;
const dist = path.join(__dirname, '../dist');
const storageHost = 'github-production-user-asset-6210df.s3.amazonaws.com';
const imageHost = 'private-user-images.githubusercontent.com';
const imagePath = '/user-attachments/assets/fixture-image';
const imageUrl = origin + imagePath;
const signedImage = `https://${imageHost}/fixture-image.png?jwt=fixture`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMw77gLAAKWAZ1IiRmPAAAAAElFTkSuQmCC', 'base64');
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const html = body => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="user-login" content="fixture"><title>Fixture Gist</title></head><body>${body}</body></html>`;
const mutationForm = (target, method) => `<form method="post" action="${target}">
  <input type="hidden" name="_method" value="${method}">
  <input type="hidden" name="authenticity_token" value="fixture-${method}">
</form>`;
const form = (target, description, files, actions = '') => html(`<form method="post" action="${target}">
  <input name="authenticity_token" value="fixture"><input name="gist[description]" value="${escape(description)}" maxlength="200">
  <div class="js-gist-files">${files.map(({ name, content }, index) => `<div class="js-gist-file">
  <input name="gist[contents][][oid]" value="${index}"><input class="js-gist-filename" value="${escape(name)}">
  <textarea class="js-blob-contents">${escape(content)}</textarea></div>`).join('')}</div></form>${actions}`);
const article = (target, description, files, secret, actions = '') => html(`<main class="gist-content"><div class="gisthead">${secret ? '<span class="Label">Secret</span>' : ''}${actions}</div>
  <div class="gist-description">${escape(description)}</div><a href="${target}/edit">Edit</a>
  ${files.map(({ name, content }, index) => `<div class="file"><div class="file-info"><a href="#file-${index}">${escape(name)}</a></div>
  <a href="${target}/raw/${encodeURIComponent(name)}">Raw</a>${content.split('\n').map(line => `<div class="blob-code-inner">${escape(line)}</div>`).join('')}</div>`).join('')}</main>`);
const row = (target, filename, description, snippet, count = 1) => `<div class="gist-snippet">
  <div class="gist-snippet-meta"><a href="${target}"><strong class="css-truncate-target">${escape(filename)}</strong></a>
  <relative-time datetime="2026-01-10T09:20:00Z"></relative-time><span class="f6 color-fg-muted">${escape(description)}</span><a href="${target}"><svg class="octicon-code-square"></svg>${count} files</a></div>
  <div class="blob-code-inner">${escape(snippet)}</div></div>`;
const commentForm = `<form method="post" action="${created}/comments">
  <input type="hidden" name="authenticity_token" value="fixture-comment">
  <file-attachment data-upload-policy-url="/upload/policies/assets" data-subject-type="Gist" data-subject-param="20000"
    data-upload-container-type="gist" data-upload-container-id="42">
    <input type="hidden" class="js-data-upload-policy-url-csrf" value="fixture-policy">
    <input type="file" accept=".png" multiple>
    <textarea name="comment[body]"></textarea>
  </file-attachment></form>`;

async function readForm(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return new Response(Buffer.concat(chunks), { headers: { 'Content-Type': request.headers['content-type'] } }).formData();
}

async function run(mode) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `gist-${mode}-test-`));
  let browser;
  let fixture;
  try {
    let extensionDir = path.join(dist, 'extension');
    if (mode === 'tampermonkey') {
      assert(process.env.GIST_TAMPERMONKEY, 'Set GIST_TAMPERMONKEY to an installed Tampermonkey version folder');
      extensionDir = path.join(tmp, 'tampermonkey');
      await fs.cp(process.env.GIST_TAMPERMONKEY, extensionDir, { recursive: true, filter: name => !name.includes('/_metadata') });
    }
    const files = samples.map(([, name, content]) => ({ name, content }));
    const publicFiles = [{ name: 'public.py', content: 'print(42)' }];
    const initialFile = [{ name: '', content: '' }];
    let savedTitle = '';
    let isSecret = false;
    const saved = new Map();
    const keys = ['name', 'value', 'delete'];
    const writes = [];
    const mutations = [];
    const comments = [];
    const attachmentRequests = [];
    const keyPath = path.join(tmp, 'key.pem');
    const certPath = path.join(tmp, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Gist fixture',
      '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
    const [key, cert] = await Promise.all([fs.readFile(keyPath), fs.readFile(certPath)]);
    const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
    const certificateHash = createHash('sha256').update(spki).digest('base64');
    const fixtureHits = [];
    fixture = https.createServer({ key, cert }, async (request, response) => {
      const host = (request.headers.host || '').split(':')[0].toLowerCase();
      const address = new URL(request.url, `https://${host}`);
      const route = address.pathname;
      fixtureHits.push({ host, route });
      if (host === 'gist.githubusercontent.com') {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        if (route === otherTruncated + '/raw/c00301/truncated.py') {
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('print("visible")\nprint("FULL_CDN_301")');
        } else if (route === otherMarkdown + '/raw/c00302/notes.md') {
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('# Parity Markdown\n\n`parity-raw`');
        } else if (route === other + '/raw/c00300/public.py') {
          response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('print(42)');
        } else {
          response.writeHead(404).end();
        }
        return;
      }
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (host === 'other.test') { response.end(html('<h1>Other site</h1>')); return; }
      if (route === '/upload/policies/assets' && request.method === 'POST') {
        const body = await readForm(request);
        attachmentRequests.push(['policy', body.get('name'), body.get('content_type'), body.get('authenticity_token'),
          body.get('subject_type'), body.get('subject'), body.get('upload_container_type'), body.get('upload_container_id')]);
        if (body.get('name') === 'rejected.png') { response.writeHead(422).end(); return; }
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          upload_url: 'https://' + storageHost + '/fixture-upload', form: { policy: 'fixture-signed-policy' },
          asset: { href: imageUrl }, asset_upload_url: origin + '/fixture-upload/complete',
          asset_upload_authenticity_token: 'fixture-complete',
        }));
        return;
      }
      if (request.headers.host === storageHost && route === '/fixture-upload' && request.method === 'POST') {
        const body = await readForm(request);
        const file = body.get('file');
        const bytes = Buffer.from(await file.arrayBuffer());
        attachmentRequests.push(['upload', file.name, body.get('policy'), bytes.subarray(0, 8).equals(png.subarray(0, 8))]);
        response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'X-Digest-Sha256, X-Digest-Sha256-Hmac',
          'X-Digest-Sha256': 'digest', 'X-Digest-Sha256-Hmac': 'hmac' }).end();
        return;
      }
      if (route === '/fixture-upload/complete' && request.method === 'PUT') {
        const body = await readForm(request);
        attachmentRequests.push(['complete', body.get('authenticity_token'), request.headers['x-digest-sha256'], request.headers['x-digest-sha256-hmac']]);
        response.writeHead(204).end();
        return;
      }
      if (request.headers.host === imageHost && route === '/fixture-image.png' && address.searchParams.get('jwt') === 'fixture') {
        response.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
        return;
      }
      if (route === created + '/comments' && request.method === 'POST') {
        const body = await readForm(request);
        if (body.get('authenticity_token') !== 'fixture-comment') { response.writeHead(422).end(); return; }
        comments.push(body.get('comment[body]'));
        response.writeHead(303, { Location: created }).end();
        return;
      }
      if (request.method === 'POST' && ['/', created, created + '/make_public'].includes(route)) {
        let body = '';
        for await (const chunk of request) body += chunk;
        const parts = new URLSearchParams(body);
        if (route === created + '/make_public') {
          if (parts.get('_method') !== 'put' || parts.get('authenticity_token') !== 'fixture-put') {
            response.writeHead(422).end();
            return;
          }
          mutations.push('publish');
          isSecret = false;
          response.writeHead(303, { Location: created }).end();
          return;
        }
        if (route === created && parts.get('_method') === 'delete') {
          if (parts.get('authenticity_token') !== 'fixture-delete') {
            response.writeHead(422).end();
            return;
          }
          if (!mutations.includes('delete')) {
            mutations.push('delete');
            response.writeHead(503).end();
            return;
          }
          mutations.push('delete');
          saved.clear();
          response.writeHead(303, { Location: '/fixture' }).end();
          return;
        }
        const groups = Object.fromEntries(keys.map(field => [field, parts.getAll(`gist[contents][][${field}]`)]));
        // GitHub represents deletes as an optional field only for each deleted row. Process the wire order.
        let current;
        for (const [field, value] of parts) {
          if (field === 'gist[contents][][name]') current = { name: value, content: '' };
          if (field === 'gist[contents][][value]' && current) {
            current.content = value;
            saved.set(current.name, current);
          }
          if (field === 'gist[contents][][delete]' && current) saved.delete(current.name);
        }
        savedTitle = parts.get('gist[description]');
        if (route === '/') isSecret = parts.get('gist[public]') === '0';
        writes.push({ route, groups });
        response.writeHead(303, { Location: created }).end();
        return;
      }
      if (route === other + '/raw/public.py') {
        response.writeHead(301, { Location: 'https://gist.githubusercontent.com' + other + '/raw/c00300/public.py' }).end();
        return;
      }
      if (route === otherTruncated + '/raw/truncated.py') {
        response.writeHead(301, { Location: 'https://gist.githubusercontent.com' + otherTruncated + '/raw/c00301/truncated.py' }).end();
        return;
      }
      if (route === otherMarkdown + '/raw/notes.md') {
        response.writeHead(301, { Location: 'https://gist.githubusercontent.com' + otherMarkdown + '/raw/c00302/notes.md' }).end();
        return;
      }
      response.setHeader('Content-Security-Policy', `connect-src 'self' https://${storageHost}`);
      const testList = row(exhibit, '.gitignore', exhibitDescription, '# ignore', files.length);
      if (route === '/') response.end(form('/', '', initialFile));
      else if (route === '/discover' || route === '/starred' || route === '/forked') response.end(html('<h1>Discover Gists</h1>'));
      else if (route === '/fixture') response.end(html(testList + (saved.size ? row(created, [...saved.values()][0].name, savedTitle, 'Fixture upload', saved.size) : '')));
      else if (route === '/fixture/starred') response.end(html(row(other, 'public.py', 'Saved sample', 'print(42)') +
        row(otherTruncated, 'truncated.py', 'Truncated sample', 'print("visible")') +
        row(otherMarkdown, 'notes.md', 'Markdown sample', '# Parity')));
      else if (route === '/search') response.end(html('<h2>1 gist result</h2>' + row(other, 'public.py', 'Public result', 'print(42)')));
      else if (route === exhibit) response.end(article(exhibit, exhibitDescription, files, false));
      else if (route === exhibit + '/edit') response.end(form(exhibit, exhibitDescription, files));
      else if (route === created && saved.size) {
        const posted = comments.map((body, index) => `<div id="gistcomment-${index + 1}" class="js-comment-container">
          <a class="author">fixture</a>
          <div class="comment-body">${body.split('\n').map(line => {
            const image = /^!\[([^\]]+)\]\(([^)]+)\)$/.exec(line);
            return image?.[2] === imageUrl ? `<a href="${signedImage}"><img src="${signedImage}" alt="${escape(image[1])}" width="1600" height="900"></a>` : escape(line);
          }).join('<br>')}<img src="https://other.test/pixel" alt="external image"></div></div>`).join('');
        response.end(article(created, savedTitle, [...saved.values()], isSecret, mutationForm(created, 'delete') + posted + commentForm));
      }
      else if (route === created + '/edit' && saved.size) response.end(form(created, savedTitle, [...saved.values()], isSecret ? mutationForm(created + '/make_public', 'put') : ''));
      else if (route === other) response.end(article(other, 'Public result', publicFiles, false));
      else if (route === otherTruncated) {
        response.end(html(`<main class="gist-content"><div class="gisthead"></div>
          <div class="gist-description">Truncated sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">truncated.py</a></div>
          <a href="${otherTruncated}/raw/truncated.py">Raw</a>
          <div class="blob-code-inner">print("visible")</div>
          <div class="js-truncated-notice">This file has been truncated, but you can view the full file.</div></div></main>`));
      } else if (route === otherMarkdown) {
        response.end(html(`<main class="gist-content"><div class="gisthead"></div>
          <div class="gist-description">Markdown sample</div>
          <div class="file"><div class="file-info"><a href="#file-0">notes.md</a></div>
          <a href="${otherMarkdown}/raw/notes.md">Raw</a>
          <article class="markdown-body"><h1>Parity Markdown</h1><p>Rendered fallback</p></article></div></main>`));
      }
      else response.writeHead(404).end();
    });
    await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
      channel: 'chromium', locale: 'zh-CN', headless: true, executablePath: process.env.GIST_CHROMIUM, viewport: { width: 1280, height: 800 },
      args: [`--load-extension=${extensionDir}`, `--disable-extensions-except=${extensionDir}`, '--no-proxy-server',
        `--host-resolver-rules=MAP gist.github.com 127.0.0.1:${fixture.address().port}, MAP gist.githubusercontent.com 127.0.0.1:${fixture.address().port}, MAP ${storageHost} 127.0.0.1:${fixture.address().port}, MAP ${imageHost} 127.0.0.1:${fixture.address().port}, MAP other.test 127.0.0.1:${fixture.address().port}, MAP * ~NOTFOUND`,
        `--ignore-certificate-errors-spki-list=${certificateHash}`],
    });
    browser.setDefaultTimeout(9000);
    await browser.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const errors = [];
    const page = browser.pages()[0];
    const browserDialogs = [];
    page.on('dialog', async prompt => { browserDialogs.push(prompt.type()); await prompt.dismiss(); });
    const service = browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker');
    if (mode === 'tampermonkey') await installUserscript(page, new URL(service.url()).hostname);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/fixture');
    const ball = page.getByRole('button', { name: '打开 Gist 工作台', exact: true });
    await ball.click();
    await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
    await page.getByRole('button', { name: '我的收藏', exact: true }).click();
    await page.getByText('Saved sample', { exact: true }).waitFor();
    await page.getByRole('button', { name: '代码库', exact: true }).click();
    await page.getByText('Language exhibit', { exact: true }).waitFor();
    await checkCard(page);
    if (mode === 'chrome') await page.screenshot({ path: path.join(dist, 'chrome-store-screenshot.png'), animations: 'disabled' });
    await page.locator('#library-query').fill('fixture');
    await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
    await page.getByText('Public result', { exact: true }).waitFor();
    const hitsBeforeCompleteOther = fixtureHits.length;
    await page.getByRole('button', { name: '打开 Public result', exact: true }).click();
    await page.getByRole('button', { name: 'public.py', exact: true }).waitFor();
    assert((await page.locator('.detail-source').textContent()).includes('print(42)'));
    assert.equal(await page.locator('.editor-notice').count(), 0);
    assert.equal(fixtureHits.slice(hitsBeforeCompleteOther).filter(hit => hit.route.includes('/raw/')).length, 0,
      'Complete small DOM public Gist must skip Raw');
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'print(42)');

    // Verify truncated & Markdown other-user Gists load Raw via 301->CDN under CSP (and via SW in Chrome mode).
    const pageRawUrls = [];
    const onPageRequest = req => {
      const url = req.url();
      if (url.includes('/raw/') || url.startsWith('https://gist.githubusercontent.com/')) pageRawUrls.push(url);
    };
    page.on('request', onPageRequest);
    if (mode === 'chrome') {
      await service.evaluate(() => {
        const orig = self.fetch;
        globalThis.__paritySwFetchLog = [];
        self.fetch = function(input, init) {
          globalThis.__paritySwFetchLog.push(typeof input === 'string' ? input : input?.url);
          return orig.call(this, input, init);
        };
        globalThis.__restoreParitySwFetch = () => { self.fetch = orig; };
      });
    }
    try {
      await page.getByRole('button', { name: '我的收藏', exact: true }).click();
      await page.getByRole('button', { name: '打开 Truncated sample', exact: true }).click();
      await page.locator('.detail-source').filter({ hasText: 'FULL_CDN_301' }).waitFor();
      assert.equal(await page.locator('.editor-notice').count(), 0);
      assert(fixtureHits.some(hit => hit.host === 'gist.githubusercontent.com' && hit.route === otherTruncated + '/raw/c00301/truncated.py'));
      await page.getByRole('button', { name: '我的收藏', exact: true }).click();
      await page.getByRole('button', { name: '打开 Markdown sample', exact: true }).click();
      await page.locator('.detail-source').filter({ hasText: 'parity-raw' }).waitFor();
      assert.equal(await page.locator('.editor-notice').count(), 0);
      assert(fixtureHits.some(hit => hit.host === 'gist.githubusercontent.com' && hit.route === otherMarkdown + '/raw/c00302/notes.md'));
      if (mode === 'chrome') {
        assert.deepEqual(pageRawUrls, [], 'Chrome extension must proxy Raw through background SW, not content script');
        const swLogged = await service.evaluate(() => [...globalThis.__paritySwFetchLog]);
        assert(swLogged.includes(origin + otherTruncated + '/raw/truncated.py'));
        assert(swLogged.includes(origin + otherMarkdown + '/raw/notes.md'));
      }
    } finally {
      page.off('request', onPageRequest);
      if (mode === 'chrome') {
        await service.evaluate(() => { globalThis.__restoreParitySwFetch?.(); }).catch(() => {});
      }
    }
    await page.goto(origin + exhibit);
    await ball.click();
    await checkDetailTheme(page);
    for (const [expected, name] of samples) {
      await page.getByRole('button', { name, exact: true }).click();
      assert.equal(await page.locator('.editor-footer span').first().textContent(), expected, `${mode}: ${name}`);
      if (expected !== 'Plain Text') assert(await page.locator('.detail-source .token').count() > 0, name);
    }
    for (const name of ['README.md', 'prompt-demo.prompt']) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.getByRole('button', { name: '预览', exact: true }).click();
      await page.locator('.editor-body h1').waitFor();
      if (name === 'README.md') {
        await page.locator('.editor-body pre .token-keyword').first().waitFor();
        await preview(page, 'markdown-light-zh');
      }
    }
    await page.getByRole('button', { name: '创建', exact: true }).click();
    const editor = page.getByRole('textbox', { name: '文件内容' });
    const titleEdit = page.getByRole('textbox', { name: '修改标题', exact: true });
    const title = 'Fixture Gist title';
    await page.getByRole('button', { name: '代码 1.txt', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Gist 描述…', exact: true }).waitFor();
    assert.equal(await page.locator('#gist-title').getAttribute('placeholder'), 'Gist 描述…');
    await choosePreference(page, 'en');
    await page.getByRole('heading', { name: 'Gist description…', exact: true }).waitFor();
    assert.equal(await page.locator('#gist-title').getAttribute('placeholder'), 'Gist description…');
    await page.getByRole('button', { name: 'Edit title: Gist description…', exact: true }).click();
    const titleEditEn = page.getByRole('textbox', { name: 'Edit title', exact: true });
    assert.equal(await titleEditEn.getAttribute('placeholder'), 'Gist description…');
    await titleEditEn.press('Escape');
    await choosePreference(page, 'zh-CN');
    await page.getByRole('button', { name: '修改标题：Gist 描述…', exact: true }).click();
    assert.equal(await titleEdit.getAttribute('placeholder'), 'Gist 描述…');
    await titleEdit.hover();
    await titleEdit.fill(title);
    await editor.hover();
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
    const wrap = page.getByRole('button', { name: '换行', exact: true });
    const shellCommand = `printf '%s\\n' ${"'alpha beta delta'\t".repeat(80)}'${'x'.repeat(1700)}'`;
    const shellSource = `${shellCommand}\n# next logical line\n`;
    const markdownSource = '# Fixture Markdown\n\n```bash\n' + shellCommand + '\n```';
    await choosePreference(page, 'en');
    const formats = page.getByRole('combobox', { name: 'Languages', exact: true });
    for (const [query, option] of [['提示词', 'Prompt'], ['plain text', 'Plain Text'], ['纯文本', 'Plain Text'], ['prompt', 'Prompt']]) {
      await formats.fill(query);
      await page.getByRole('option', { name: option, exact: true }).waitFor();
    }
    await page.keyboard.press('Escape');
    await choosePreference(page, 'zh-CN');
    await editor.fill('% MATLAB fixture\nA = [1 2; 3 4];');
    await (await editFileName(page, '代码 1.txt', 'sample.m')).press('Tab');
    const commentToken = page.locator('.edit-highlight .token-comment').first();
    await commentToken.waitFor();
    assert.equal(await commentToken.evaluate(el => getComputedStyle(el).color), 'rgb(88, 103, 79)');
    await preview(page, 'editor-light-zh');
    await choosePreference(page, 'dark');
    assert.equal(await commentToken.evaluate(el => getComputedStyle(el).color), 'rgb(164, 178, 150)');
    await choosePreference(page, 'system');
    await page.getByRole('button', { name: '新增文件', exact: true }).click();
    await editor.fill(markdownSource);
    await (await editFileName(page, '代码 2.txt', 'README.md')).press('Enter');
    await page.getByRole('button', { name: '新增文件', exact: true }).click();
    await editor.fill(shellSource);
    const shellName = await editFileName(page, '代码 3.txt', 'long.sh');
    await shellName.hover();
    await editor.hover();
    const shellTab = page.getByRole('button', { name: 'long.sh', exact: true });
    const readme = page.getByRole('button', { name: 'README.md', exact: true });
    const wrappedLines = page.locator('.edit-highlight .edit-line[data-number]');
    const lineHeight = line => line.evaluate(row => row.clientHeight);
    const overflows = node => node.evaluate(box => box.scrollWidth > box.clientWidth);
    assert.equal(await wrap.getAttribute('aria-pressed'), 'true');
    assert.equal(await overflows(editor), false);
    await wrappedLines.nth(2).waitFor({ state: 'attached' });
    assert.deepEqual(await wrappedLines.evaluateAll(rows => rows.map(row => row.dataset.number)), ['1', '2', '3']);
    assert.equal(await page.locator('.editor-footer span').last().textContent(), '3 行');
    const wideHeight = await lineHeight(wrappedLines.first());
    assert(wideHeight > 20);
    await editor.scrollIntoViewIfNeeded();
    const drag = await editor.evaluate(area => {
      area.scrollTop = 0;
      const box = area.getBoundingClientRect();
      const { paddingLeft, paddingTop, lineHeight } = getComputedStyle(area);
      const step = parseFloat(lineHeight);
      return { x: box.left + parseFloat(paddingLeft) + 1, y: box.top + parseFloat(paddingTop) + step / 2, step };
    });
    await page.mouse.move(drag.x, drag.y);
    await page.mouse.down();
    await page.mouse.move(drag.x + 180, drag.y + drag.step * 2, { steps: 8 });
    await page.mouse.up();
    const selection = await editor.evaluate(area => ({
      text: area.value.slice(area.selectionStart, area.selectionEnd),
      foreground: getComputedStyle(area, '::selection').color,
      codeForeground: getComputedStyle(area.parentElement.querySelector('.edit-highlight')).color,
    }));
    assert(selection.text.length > 100 && shellCommand.startsWith(selection.text), 'Mouse drag should select text across wrapped rows');
    assert.equal(selection.foreground, selection.codeForeground, 'Selected characters should stay readable over the selection background');
    await page.setViewportSize({ width: 570, height: 800 });
    assert((await lineHeight(wrappedLines.first())) > wideHeight);
    assert.equal(await overflows(editor), false);
    const [inputHeight, overlayHeight] = await editor.evaluate(area => {
      const highlight = area.parentElement.querySelector('.edit-highlight');
      return [area.scrollHeight, highlight.scrollHeight];
    });
    assert.equal(overlayHeight, inputHeight);
    await wrap.click();
    assert.equal(await wrap.getAttribute('aria-pressed'), 'false');
    assert.equal(await overflows(editor), true);
    await page.locator('.edit-gutter').filter({ hasText: '3' }).waitFor({ state: 'attached' });
    assert.equal(await page.locator('.edit-gutter').textContent(), '1\n2\n3');
    assert.equal(await editor.inputValue(), shellSource);
    await page.setViewportSize({ width: 1280, height: 800 });
    await readme.click();
    await page.getByRole('button', { name: '预览', exact: true }).click();
    const draftFence = page.locator('.edit-preview pre');
    assert.equal(await overflows(draftFence), true);
    await wrap.click();
    assert.equal(await overflows(draftFence), false);
    assert.equal(await draftFence.textContent(), shellCommand + '\n');
    await wrap.click();
    await shellTab.click();
    assert.equal(await wrap.getAttribute('aria-pressed'), 'false');
    await page.getByRole('radio', { name: 'Secret', exact: true }).check();
    await page.getByRole('button', { name: '创建 Gist', exact: true }).click();
    await page.locator('.detail-source').waitFor();
    assert.equal(isSecret, true);
    assert.equal(saved.size, 3);
    assert.equal(savedTitle, title);
    assert.equal(writes[0].route, '/');
    assert.equal(saved.get('long.sh').content, shellSource);

    await page.goto(origin + created);
    await ball.click();
    await shellTab.click();
    const detailSource = page.locator('.detail-source');
    await page.getByRole('button', { name: '换行', exact: true, pressed: false }).waitFor();
    assert.equal(await overflows(detailSource), true);
    await wrap.click();
    assert.equal(await overflows(detailSource), false);
    assert.deepEqual(await detailSource.locator('.number').allTextContents(), ['1', '2']);
    await page.getByRole('button', { name: '复制', exact: true }).click();
    await page.getByText('已复制文件内容', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), shellSource);
    await readme.click();
    await page.getByRole('button', { name: '预览', exact: true }).click();
    const detailFence = page.locator('.editor-body .rendered-md pre');
    assert.equal(await overflows(detailFence), false);
    await wrap.click();
    assert.equal(await overflows(detailFence), true);
    await wrap.click();
    await shellTab.click();
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    assert.equal(await wrap.getAttribute('aria-pressed'), 'true');
    assert.equal(await editor.inputValue(), shellSource);
    const editedShell = shellSource + '# saved from edit\n';
    await editor.fill(editedShell);
    await page.getByRole('button', { name: 'sample.m', exact: true }).click();
    assert.equal(await page.getByRole('combobox', { name: '编程语言' }).inputValue(), 'MATLAB');
    await editor.fill('% updated MATLAB fixture');
    const editedTitle = 'Updated Fixture Gist title';
    assert.equal(await page.locator('#gist-title').getAttribute('placeholder'), 'Gist 描述…');
    await page.getByRole('button', { name: '修改标题：' + title, exact: true }).click();
    assert.equal(await titleEdit.getAttribute('placeholder'), 'Gist 描述…');
    await titleEdit.fill(editedTitle);
    await editor.click();
    await page.getByRole('heading', { name: editedTitle, exact: true }).waitFor();
    const filename = await editFileName(page, 'sample.m', 'bad/name.m');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    assert.equal(await filename.inputValue(), 'bad/name.m');
    assert.equal(await filename.evaluate(control => control.validity.valid), false);
    assert.equal(writes.length, 1);
    await filename.press('Escape');
    await editFileName(page, 'sample.m', 'renamed.m');
    await page.getByRole('button', { name: '保存修改', exact: true }).click();
    await page.getByRole('button', { name: '编辑', exact: true }).waitFor();
    assert.equal(writes[1].route, created);
    assert.equal(savedTitle, editedTitle);
    assert.equal(saved.get('renamed.m').content, '% updated MATLAB fixture');
    assert(!saved.has('sample.m'));
    assert.equal(saved.get('README.md').content, markdownSource);
    assert.equal(saved.get('long.sh').content, editedShell);

    const comment = page.getByRole('textbox', { name: '评论内容' });
    await comment.fill('Before\nAfter');
    const [attachmentPicker] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: '添加附件' }).click()]);
    await attachmentPicker.setFiles({ name: 'rejected.png', mimeType: 'image/png', buffer: png });
    await page.getByText('1 个附件上传失败。GitHub 拒绝了附件上传（HTTP 422）。', { exact: true }).waitFor();
    await choosePreference(page, 'en');
    await page.getByText('1 failed to upload. GitHub rejected the upload (HTTP 422).', { exact: true }).waitFor();
    await choosePreference(page, 'zh-CN');
    assert.equal(await comment.inputValue(), 'Before\nAfter');
    await page.evaluate(async bytes => {
      const image = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
    }, [...png]);
    await comment.focus();
    await comment.evaluate(area => area.setSelectionRange(7, 7));
    await comment.press('ControlOrMeta+v');
    await page.getByText('已添加 1 个附件。', { exact: true }).waitFor();
    const pastedName = attachmentRequests[1][1];
    assert.deepEqual(attachmentRequests, [
      ['policy', 'rejected.png', 'image/png', 'fixture-policy', 'Gist', '20000', 'gist', '42'],
      ['policy', pastedName, 'image/png', 'fixture-policy', 'Gist', '20000', 'gist', '42'],
      ['upload', pastedName, 'fixture-signed-policy', true],
      ['complete', 'fixture-complete', 'digest', 'hmac'],
    ]);
    const commentBody = `Before\n![${pastedName}](${imageUrl})\nAfter`;
    assert.equal(await comment.inputValue(), commentBody);
    await page.getByRole('button', { name: '发表评论', exact: true }).click();
    const displayedImage = page.locator('.comment .rendered-md img');
    await displayedImage.scrollIntoViewIfNeeded();
    assert(await displayedImage.evaluate(async image => {
      await image.decode();
      return image.getBoundingClientRect().width <= image.closest('.rendered-md').clientWidth;
    }));
    assert.deepEqual(comments, [commentBody]);
    assert.equal(await displayedImage.getAttribute('alt'), pastedName);
    assert.equal(await displayedImage.getAttribute('src'), signedImage);
    assert.equal(await comment.inputValue(), '');

    const orbMain = page.locator('.gw-main');
    const topMenu = page.locator('.preferences-menu');
    const topTrigger = topMenu.locator('summary');
    const topPanel = topMenu.locator('> .gw-panel');
    await orbMain.hover();
    const settings = page.locator('.gw-settings');
    assert.equal(await settings.getAttribute('aria-label'), '控制面板');
    await settings.click();
    const panel = page.locator('#gw-control-panel');
    await panel.waitFor();
    assert.equal(await panel.getAttribute('role'), 'dialog');
    await verifyControlPanel(panel, { english: false, checked: true });
    const visible = panel.getByRole('switch', { name: '显示悬浮球', checked: true });
    const hidden = panel.getByRole('switch', { name: '显示悬浮球', checked: false });
    if (process.env.GIST_PREVIEWS) await page.locator('dialog[open]').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await preview(page, 'comments-panel-light-zh');
    await visible.click();
    await hidden.waitFor();
    assert.equal(await topPanel.locator('.gw-visibility').getAttribute('aria-checked'), 'false');
    await hidden.click();
    await visible.waitFor();
    assert.equal(await topPanel.locator('.gw-visibility').getAttribute('aria-checked'), 'true');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'hidden' });

    // Verify top-right unified control panel matches floating-orb panel, toggles orb visibility, and dismisses cleanly.
    assert.equal(await topTrigger.getAttribute('aria-label'), '控制面板');
    await topTrigger.click();
    await topPanel.waitFor();
    await verifyControlPanel(topPanel, { english: false, checked: true });
    const topSwitch = topPanel.getByRole('switch', { name: '显示悬浮球', exact: true });
    await topSwitch.click();
    await orbMain.waitFor({ state: 'hidden' });
    assert.equal(await topSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(await panel.locator('.gw-visibility').getAttribute('aria-checked'), 'false');
    await topSwitch.click();
    await orbMain.waitFor();
    assert.equal(await topSwitch.getAttribute('aria-checked'), 'true');
    assert.equal(await panel.locator('.gw-visibility').getAttribute('aria-checked'), 'true');
    await topPanel.getByRole('button', { name: '关闭控制面板', exact: true }).click();
    await topPanel.waitFor({ state: 'hidden' });
    assert.equal(await topTrigger.evaluate(node => node.getRootNode().activeElement === node), true);

    await page.getByRole('button', { name: '编辑', exact: true }).click();
    const readmeTab = page.locator('.draft-tab').filter({ has: page.getByRole('button', { name: 'README.md', exact: true }) });
    const remove = readmeTab.getByRole('button', { name: '删除文件 README.md', exact: true });
    const removePrompt = page.getByRole('dialog', { name: '从草稿移除文件？', exact: true });
    await remove.click();
    await removePrompt.getByRole('button', { name: '取消' }).click();
    await remove.waitFor();
    await remove.click();
    await removePrompt.getByRole('button', { name: '移除文件' }).click();
    await readmeTab.waitFor({ state: 'detached' });
    assert.equal(saved.get('README.md').content, markdownSource, 'Removing a draft file should not write to GitHub');
    const discard = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true });
    await page.getByRole('button', { name: '代码库', exact: true }).click();
    await discard.waitFor();
    await page.keyboard.press('Escape');
    await discard.waitFor({ state: 'hidden' });
    await page.getByRole('textbox', { name: '文件内容' }).waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await discard.getByRole('button', { name: '放弃修改' }).click();
    await page.getByRole('button', { name: 'README.md', exact: true }).waitFor();

    const more = page.getByLabel('更多 Gist 操作', { exact: true });
    const publish = page.getByRole('button', { name: '转为公开', exact: true });
    const publishPrompt = page.getByRole('dialog', { name: '将 Gist 转为公开？', exact: true });
    await more.click();
    await publish.click();
    await publishPrompt.getByRole('button', { name: '取消' }).click();
    await publishPrompt.waitFor({ state: 'hidden' });
    assert.deepEqual(mutations, []);
    assert.equal(isSecret, true);
    await more.click();
    await publish.click();
    await publishPrompt.getByRole('button', { name: '确认公开' }).click();
    await page.getByText('Gist 已公开', { exact: true }).waitFor();
    await page.locator('.detail-tags').getByText('公开', { exact: true }).waitFor();
    assert.deepEqual(mutations, ['publish']);

    // Same-page close/reopen on a native detail page must preserve unsent comment text and uploaded attachment links.
    await Promise.all([page.waitForURL(origin + created), page.locator('.gw-main[aria-pressed="true"]').click()]);
    await ball.waitFor();
    await ball.click();
    const samePageComment = page.getByRole('textbox', { name: '评论内容', exact: true });
    await samePageComment.waitFor();
    await samePageComment.fill('Keep across same-page close');
    const [samePagePicker] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '添加附件', exact: true }).click(),
    ]);
    await samePagePicker.setFiles({ name: 'reopen.png', mimeType: 'image/png', buffer: png });
    await page.getByText('已添加 1 个附件。', { exact: true }).waitFor();
    const expectedReopenComment = `Keep across same-page close\n![reopen.png](${imageUrl})\n`;
    assert.equal(await samePageComment.inputValue(), expectedReopenComment);
    await page.locator('.gw-main[aria-pressed="true"]').click();
    await ball.waitFor();
    await ball.click();
    await samePageComment.waitFor();
    assert.equal(await samePageComment.inputValue(), expectedReopenComment);
    await page.getByText('已添加 1 个附件。', { exact: true }).waitFor();

    const deleteButton = page.getByRole('button', { name: '删除 Gist', exact: true });
    const deletePrompt = page.getByRole('dialog', { name: '永久删除 Gist？', exact: true });
    await more.click();
    await deleteButton.click();
    await deletePrompt.getByRole('button', { name: '取消' }).click();
    await deletePrompt.waitFor({ state: 'hidden' });
    assert.deepEqual(mutations, ['publish']);
    await more.click();
    await deleteButton.click();
    await deletePrompt.getByRole('button', { name: '确认删除' }).click();
    await deletePrompt.getByText('GitHub Gist 返回 HTTP 503。', { exact: true }).waitFor();
    assert.equal(saved.size, 3);
    await deletePrompt.getByRole('button', { name: '确认删除' }).click();
    await page.getByText('Gist 已删除', { exact: true }).waitFor();
    await page.getByRole('button', { name: '打开 Language exhibit', exact: true }).waitFor();
    assert.deepEqual(mutations, ['publish', 'delete', 'delete']);
    assert.equal(saved.size, 0);
    assert.deepEqual(browserDialogs, []);

    await checkBidirectionalRouting(page);
    await checkCommentRaces(browser);
    await checkListing(browser);
    await checkReviewFixes(browser);
    await checkDetailPerf(browser);
    await checkPhase2Rest(browser);
    await checkPhase3Startup(browser, null, mode);
    await checkPhase3Editor(browser);
    await checkPhase3Comments(browser);

    const external = await browser.newPage();
    await external.goto('https://other.test/');
    const externalBall = external.getByRole('button', { name: '打开 Gist 工作台', exact: true });
    await externalBall.waitFor();
    await externalBall.hover();
    const externalCreate = external.getByRole('button', { name: '创建 Gist', exact: true });
    await externalCreate.waitFor();
    const [createdFromExternal] = await Promise.all([browser.waitForEvent('page'), externalCreate.click()]);
    await createdFromExternal.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
    assert.equal(createdFromExternal.url(), origin + '/');
    await createdFromExternal.close();

    await external.bringToFront();
    const [library] = await Promise.all([browser.waitForEvent('page'), externalBall.click()]);
    await library.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    assert.equal(library.url(), origin + '/discover');
    assert.equal(external.url(), 'https://other.test/');
    await checkFabLayout(library);
    await checkMobileLibrary(browser, library);
    assert.deepEqual(errors, []);
    console.log(`PASS ${mode}: localized desktop and mobile views, light/dark syntax, search, 52-language chip folding, word wrap and source fidelity, previews, inline renaming, comment image upload and rendering, draft confirmations, publish/delete with cancellation and retry, unified control panel, bidirectional URL routing, launcher and routing.`);
  } finally {
    await browser?.close();
    fixture?.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

async function preview(page, name) {
  if (process.env.GIST_PREVIEWS) {
    await page.screenshot({ path: path.join(process.env.GIST_PREVIEWS, name + '.png'), animations: 'disabled' });
  }
}

async function verifyControlPanel(panel, { english, checked }) {
  const header = english ? 'Control panel' : '控制面板';
  const dismissLabel = english ? 'Close control panel' : '关闭控制面板';
  const switchLabel = english ? 'Show floating orb' : '显示悬浮球';
  assert.equal(await panel.locator('.gw-panel-header span').textContent(), header);
  assert.equal(await panel.getByRole('button', { name: dismissLabel, exact: true }).textContent(), '×');
  assert.deepEqual(await panel.locator('.gw-choice').allTextContents(),
    english ? ['中文', 'English', 'System', 'Light', 'Dark'] : ['中文', 'English', '跟随系统', '浅色', '深色']);
  assert.equal(await panel.getByRole('switch', { name: switchLabel, exact: true }).getAttribute('aria-checked'), String(checked));
  const text = await panel.textContent();
  assert(!text.includes(deletedHelperText), 'Deleted Chinese hide helper text must not appear');
  assert(!deletedHelperPattern.test(text), 'Deleted hide helper text must not appear');
  assert.equal(await panel.locator('p:visible').count(), 0);
}

async function checkBidirectionalRouting(page) {
  const openOrb = () => page.getByRole('button', { name: '打开 Gist 工作台', exact: true });
  const closeOrb = () => page.locator('.gw-main[aria-pressed="true"]');

  // Open on /discover → 代码库 → switch to 我的 Gist → close via floating orb → /fixture
  await page.goto(origin + '/discover');
  await openOrb().click();
  await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
  await page.getByRole('button', { name: '我的 Gist', exact: true }).click();
  await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
  await Promise.all([page.waitForURL(origin + '/fixture'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /fixture → 我的 Gist → switch to 我的收藏 → close → /fixture/starred
  await openOrb().click();
  await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await page.getByRole('button', { name: '打开 Saved sample', exact: true }).waitFor();
  await Promise.all([page.waitForURL(origin + '/fixture/starred'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /fixture/starred → 我的收藏 → switch to 创建 → close → /
  await openOrb().click();
  await page.getByRole('heading', { name: '我的收藏', exact: true }).waitFor();
  await page.getByRole('button', { name: '打开 Saved sample', exact: true }).waitFor();
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
  await Promise.all([page.waitForURL(origin + '/'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on / → Create view → switch to 代码库 + public search with sort → close → /search?q=fixture&s=stars&o=desc
  await openOrb().click();
  await page.getByRole('textbox', { name: '文件内容', exact: true }).waitFor();
  await page.getByRole('button', { name: '代码库', exact: true }).click();
  await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
  await page.locator('#library-query').fill('fixture');
  await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
  await page.getByRole('button', { name: '打开 Public result', exact: true }).waitFor();
  await page.locator('#library-sort summary').click();
  await page.getByRole('menuitemradio', { name: '收藏最多', exact: true }).click();
  await page.getByRole('button', { name: '打开 Public result', exact: true }).waitFor();
  await Promise.all([page.waitForURL(origin + '/search?q=fixture&s=stars&o=desc'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /search?q=fixture&s=stars&o=desc → 代码库 with public search & sort preserved → close stays on same URL
  await openOrb().click();
  await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
  await page.getByRole('button', { name: '打开 Public result', exact: true }).waitFor();
  assert.equal(await page.locator('#library-query').inputValue(), 'fixture');
  assert.match(await page.locator('#library-sort summary').textContent(), /收藏最多/);
  await page.getByRole('button', { name: '清除搜索', exact: true }).click();
  await page.getByText('Language exhibit', { exact: true }).waitFor();
  await Promise.all([page.waitForURL(origin + '/discover'), closeOrb().click()]);
  await openOrb().waitFor();

  // Reopen on /discover → open detail exhibit → close → /fixture/10000 → reopen → detail → edit → close → /fixture/10000/edit → reopen → edit
  await openOrb().click();
  await page.getByRole('button', { name: '打开 Language exhibit', exact: true }).click();
  await page.getByRole('button', { name: '.gitignore', exact: true }).waitFor();
  await Promise.all([page.waitForURL(origin + exhibit), closeOrb().click()]);
  await openOrb().waitFor();

  await openOrb().click();
  await page.getByRole('button', { name: '.gitignore', exact: true }).waitFor();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
  await Promise.all([page.waitForURL(origin + exhibit + '/edit'), closeOrb().click()]);
  await openOrb().waitFor();

  await openOrb().click();
  await page.getByRole('button', { name: '保存修改', exact: true }).waitFor();
  await closeOrb().click();
  await openOrb().waitFor();
  assert.equal(page.url(), origin + exhibit + '/edit');

  // Global /starred and /forked map to Code Library, not My Starred / My Gists.
  for (const globalPath of ['/starred', '/forked']) {
    await page.goto(origin + globalPath);
    await openOrb().click();
    await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
    await Promise.all([page.waitForURL(origin + '/discover'), closeOrb().click()]);
    await openOrb().waitFor();
  }
}

async function choosePreference(page, value) {
  const menu = page.locator('.preferences-menu');
  await menu.locator('summary').click();
  const option = menu.locator('button[value="' + value + '"]');
  await option.click();
  await menu.locator('button[value="' + value + '"][aria-pressed="true"]').waitFor();
  await page.keyboard.press('Escape');
  await menu.locator('> .gw-panel').waitFor({ state: 'hidden' });
}

async function checkCard(page) {
  const card = page.locator('.card[data-path="' + exhibit + '"]');
  const toggle = card.locator('.chip-toggle');
  const languages = card.locator('.language:visible');
  const tags = card.locator('.tag-chip:not(.chip-toggle):visible');
  await card.locator('.language').nth(51).waitFor({ state: 'attached' });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await toggle.textContent(), '+52');
  assert.equal(await languages.count(), 3);
  assert.equal(await tags.count(), 3);
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await toggle.textContent(), '收起');
  assert.deepEqual(await languages.allTextContents(), samples.map(([name]) => name));
  assert.equal(await tags.count(), 6);
  // Refreshing the library replaces item objects; expanded card state must persist by path.
  await page.evaluate(targetPath => {
    const root = document.querySelector('#gist-workspace-extension').shadowRoot;
    window.__cardBeforeRefresh = root.querySelector(`.card[data-path="${targetPath}"]`);
  }, exhibit);
  await page.locator('#library-refresh').click();
  await page.waitForFunction(targetPath => {
    const root = document.querySelector('#gist-workspace-extension').shadowRoot;
    const refresh = root.getElementById('library-refresh');
    const next = root.querySelector(`.card[data-path="${targetPath}"]`);
    return refresh?.getAttribute('aria-busy') === 'false' && next && next !== window.__cardBeforeRefresh &&
      next.querySelectorAll('.language').length >= 52;
  }, exhibit);
  await page.evaluate(() => { delete window.__cardBeforeRefresh; });
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await toggle.textContent(), '收起');
  assert.deepEqual(await languages.allTextContents(), samples.map(([name]) => name));
  assert.equal(await tags.count(), 6);
  await choosePreference(page, 'en');
  assert.equal(await toggle.textContent(), 'Show less');
  assert.equal(await page.locator('#library-count').textContent(), '1 gist');
  assert.equal(await page.locator('.card-stat').first().getAttribute('title'), 'Stars 0');
  assert.match(await card.locator('.card-meta time').getAttribute('title'), /^Created .+ · .+/);
  await toggle.click();
  assert.equal(await languages.count(), 3);
  const query = page.locator('#library-query');
  await query.fill('Dockerfile #hidden');
  await card.waitFor();
  await query.fill('');
  await card.locator('.share-chip').click();
  const share = page.getByRole('dialog', { name: 'Share Gist' });
  await share.getByRole('textbox', { name: 'Share content' }).waitFor();
  await share.locator('summary').click();
  await share.getByRole('menuitemradio', { name: 'Embed' }).click();
  assert.match(await share.locator('input').inputValue(), /^<script src=/);
  await page.keyboard.press('Escape');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.locator('dialog[data-theme="dark"]').waitFor();
  await page.locator('dialog[open]').evaluate(el => { el.scrollTop = 0; });
  await page.mouse.move(1, 1);
  await preview(page, 'library-dark-en');
  if (process.env.GIST_PREVIEWS) {
    await page.locator('.preferences-menu summary').click();
    await preview(page, 'settings-dark-en');
    await page.keyboard.press('Escape');
  }
  await choosePreference(page, 'zh-CN');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('dialog[data-theme="light"]').waitFor();
  await preview(page, 'library-light-zh');
  // Searching inside the language facet must only update language options without rebuilding result cards.
  const languageSearch = page.locator('#language-facet-search');
  await page.evaluate(targetPath => {
    const root = document.querySelector('#gist-workspace-extension').shadowRoot;
    window.__stableLibraryGrid = root.querySelector('#library-results .grid');
    window.__stableLibraryCard = root.querySelector(`.card[data-path="${targetPath}"]`);
  }, exhibit);
  await languageSearch.focus();
  await languageSearch.fill('MATLAB');
  await page.locator('#language-list input[data-language="MATLAB"]').waitFor();
  assert.equal(await page.locator('#language-list input[data-language="Python"]').count(), 0);
  assert.deepEqual(await page.evaluate(targetPath => {
    const root = document.querySelector('#gist-workspace-extension').shadowRoot;
    return {
      sameGrid: root.querySelector('#library-results .grid') === window.__stableLibraryGrid,
      sameCard: root.querySelector(`.card[data-path="${targetPath}"]`) === window.__stableLibraryCard,
      searchFocused: root.activeElement === root.getElementById('language-facet-search'),
    };
  }, exhibit), { sameGrid: true, sameCard: true, searchFocused: true });
  await languageSearch.fill('纯文本');
  await page.locator('#language-list input[data-language="Plain Text"]').waitFor();
  await languageSearch.fill('提示词');
  const promptCheckbox = page.locator('#language-list input[data-language="Prompt"]');
  await promptCheckbox.waitFor();
  assert.equal(await page.evaluate(targetPath => {
    const root = document.querySelector('#gist-workspace-extension').shadowRoot;
    return root.querySelector(`.card[data-path="${targetPath}"]`) === window.__stableLibraryCard;
  }, exhibit), true);
  await promptCheckbox.check();
  assert.equal(await promptCheckbox.isChecked(), true);
  assert.equal(await page.locator('#library-reset-filters').isVisible(), true);
  await promptCheckbox.uncheck();
  await languageSearch.fill('');
  await page.evaluate(() => {
    delete window.__stableLibraryGrid;
    delete window.__stableLibraryCard;
  });
}

async function checkDetailTheme(page) {
  await page.getByRole('button', { name: 'javascript-demo.js', exact: true }).click();
  const keyword = page.locator('.detail-source .token-keyword').first();
  const color = () => keyword.evaluate(node => getComputedStyle(node).color);
  await choosePreference(page, 'en');
  assert.equal(await page.locator('.editor-footer span').last().textContent(), '3 of 52 files');
  assert.equal(await color(), 'rgb(29, 78, 172)');
  await preview(page, 'detail-light-en');
  await choosePreference(page, 'dark');
  assert.equal(await color(), 'rgb(137, 186, 250)');
  await page.getByRole('button', { name: 'Back to list' }).waitFor();
  await page.getByRole('button', { name: 'Wrap', exact: true }).waitFor();
  await choosePreference(page, 'system');
  await choosePreference(page, 'zh-CN');
}

async function checkCompactSettings(page, width, mobile) {
  const menu = page.locator('.preferences-menu');
  const topPanel = menu.locator('> .gw-panel');
  await menu.locator('summary').click();
  await topPanel.waitFor();
  const bounds = await topPanel.boundingBox();
  assert(bounds.x >= 0 && bounds.x + bounds.width <= width);
  assert.equal(await topPanel.locator('button').evaluateAll(nodes => nodes.every(node => node.offsetHeight >= 44)), true);
  await verifyControlPanel(topPanel, { english: false, checked: true });
  const compactProfile = topPanel.locator('.compact-profile');
  if (width <= 389) {
    assert.equal(await compactProfile.isVisible(), true, 'Compact profile link should be visible at ' + width);
    assert.equal(await compactProfile.textContent(), '@fixture ↗');
    assert((await compactProfile.boundingBox()).height >= 44);
  } else {
    assert.equal(await compactProfile.isVisible(), false, 'Compact profile link should stay hidden at ' + width);
  }
  await topPanel.locator('[value="en"]').click();
  await topPanel.locator('[value="en"][aria-pressed="true"]').waitFor();
  await verifyControlPanel(topPanel, { english: true, checked: true });
  await topPanel.getByRole('button', { name: 'Close control panel', exact: true }).click();
  await topPanel.waitFor({ state: 'hidden' });
  assert.equal(await menu.locator('summary').evaluate(node => node.getRootNode().activeElement === node), true);
  await page.getByRole('heading', { name: 'Library', exact: true }).waitFor();
  const nav = page.locator('.nav');
  assert(await nav.evaluate(el => el.scrollWidth === el.clientWidth), 'English navigation fits at ' + width);
  await page.locator('.library-filter-toggle').click();
  await page.getByRole('button', { name: 'Languages', exact: true }).waitFor();
  assert(await nav.evaluate(el => el.closest('dialog').scrollWidth === innerWidth));
  if (process.env.GIST_PREVIEWS) {
    // Playwright's page.screenshot resets custom CDP mobile metrics.
    const { data } = await mobile.send('Page.captureScreenshot');
    await fs.writeFile(path.join(process.env.GIST_PREVIEWS, 'mobile-' + width + '-en.png'), Buffer.from(data, 'base64'));
  }
  await page.locator('.library-filter-toggle').click();
  const chip = page.locator('.chip-toggle').first();
  assert((await chip.boundingBox()).height >= 44);
  await chip.click();
  assert.equal(await chip.textContent(), 'Show less');
  assert(await nav.evaluate(el => el.closest('dialog').scrollWidth === innerWidth));
  await chip.click();
  await page.locator('.gw-main').hover();
  await page.locator('.gw-settings').click();
  const panel = page.getByRole('dialog', { name: 'Control panel' });
  await verifyControlPanel(panel, { english: true, checked: true });
  const panelBox = await panel.boundingBox();
  assert(panelBox.x >= 0 && panelBox.x + panelBox.width <= width);
  assert(await panel.evaluate(el => el.scrollWidth === el.clientWidth &&
    [...el.querySelectorAll('button')].every(button => button.offsetHeight >= 44)));
  await panel.locator('button[value="zh-CN"]').click();
  await page.keyboard.press('Escape');
  await page.getByRole('heading', { name: '代码库', exact: true }).waitFor();
}

async function checkMobileLibrary(browser, page) {
  const mobile = await browser.newCDPSession(page);
  const card = page.locator('.card').first();
  await card.waitFor();
  for (const [width, height] of [[320, 640], [375, 667], [390, 664], [430, 776], [440, 830], [523, 697], [550, 800]]) {
    await mobile.send('Emulation.setDeviceMetricsOverride', { width, height, mobile: true, deviceScaleFactor: 1 });
    await page.waitForFunction(expected => {
      const orb = document.querySelector('#gist-workspace-extension').shadowRoot.querySelector('dialog .gw-main');
      return orb.getBoundingClientRect().right === expected - 4;
    }, width);
    const layout = await card.evaluate(node => {
      const workspace = node.closest('dialog');
      const preview = node.querySelector('.card-preview').getBoundingClientRect();
      const launcher = workspace.querySelector('.gw-main').getBoundingClientRect();
      const content = workspace.querySelector('.content').getBoundingClientRect();
      const nav = workspace.querySelector('.nav');
      return {
        width: workspace.clientWidth, scrollWidth: workspace.scrollWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        previewInView: preview.bottom <= visualViewport.height,
        launcherHeight: launcher.height, launcherInView: launcher.left >= 0 && launcher.right <= innerWidth,
        contentFits: content.left >= 5 && content.right <= innerWidth - 5 && innerWidth - content.right <= 8,
        navigationFits: nav.scrollWidth === nav.clientWidth,
      };
    });
    assert.deepEqual(layout, {
      width, scrollWidth: width, docScrollWidth: width, previewInView: true, launcherHeight: 44,
      launcherInView: true, contentFits: true, navigationFits: true,
    });
    if (width === 320 || width === 390) await checkCompactSettings(page, width, mobile);
  }
  await mobile.send('Emulation.setDeviceMetricsOverride', { width: 440, height: 830, mobile: true, deviceScaleFactor: 1 });
  await choosePreference(page, 'en');
  await page.locator('.card-title').first().click();
  await page.getByRole('button', { name: 'README.md', exact: true }).click();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const compactDialog = page.locator('dialog[open]');
  assert(await compactDialog.evaluate(el => el.scrollWidth === el.clientWidth));
  assert(await page.locator('.editor-tools').evaluate(el =>
    [...el.children].every(tool => tool.offsetHeight >= 44 && tool.getBoundingClientRect().right <= innerWidth)));
  await page.getByRole('button', { name: 'Back to list', exact: true }).click();
  await choosePreference(page, 'zh-CN');
  const filters = page.getByRole('button', { name: /^筛选/ });
  const language = page.getByRole('button', { name: /^编程语言/ });
  await language.waitFor({ state: 'hidden' });
  await filters.click();
  await language.click();
  await page.getByRole('searchbox', { name: '搜索语言' }).fill('MATLAB');
  await page.getByRole('checkbox', { name: 'MATLAB', exact: true }).check();
  assert.match(await filters.textContent(), /筛选 · 1/);
  await filters.click();
  await language.waitFor({ state: 'hidden' });
  await card.waitFor();
  await filters.click();
  await page.getByRole('button', { name: '清除筛选' }).click();
  assert.equal(await filters.textContent(), '筛选');
  await page.locator('#library-query').fill('fixture');
  await page.getByRole('button', { name: '搜索公开 Gist', exact: true }).click();
  await page.getByRole('button', { name: '打开 Public result', exact: true }).click();
  await page.getByRole('button', { name: 'public.py', exact: true }).waitFor();
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  await page.getByRole('button', { name: '我的 Gist', exact: true }).click();
  await page.getByRole('button', { name: '打开 Language exhibit', exact: true }).waitFor();
  await page.getByRole('button', { name: '创建', exact: true }).click();
  const toolbar = await page.locator('.draft-toolbar').boundingBox();
  const metadata = await page.locator('.draft-settings summary').boundingBox();
  assert(toolbar.height <= 48, 'The default create toolbar should occupy one touch row');
  assert(metadata.y + metadata.height <= 440, 'Title and tags should be near the editor');
  await page.getByRole('button', { name: '编程语言：Plain Text', exact: true }).click();
  await page.getByRole('combobox', { name: '编程语言', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('combobox', { name: '编程语言', exact: true }).waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '我的 Gist', exact: true }).click();

  await mobile.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const orb = page.locator('.gw-main');
  const workspace = page.getByRole('dialog', { name: 'Gist 工作台', exact: true });
  const collapse = page.getByRole('button', { name: '收起快捷操作', exact: true });
  const settings = page.locator('.gw-settings');
  const create = page.locator('.gw-create');
  await collapse.waitFor({ state: 'hidden' });
  await mobile.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await centerOf(orb)] });
  await collapse.waitFor();
  await mobile.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const stack = await Promise.all([orb, create, settings, collapse].map(control => control.boundingBox()));
  for (const [index, box] of stack.entries()) {
    assert.deepEqual([box.x, box.width, box.height], [stack[0].x, 44, 44]);
    assert.equal(box.y - stack[0].y, index * 47, 'The mobile shortcuts use a vertical stack with separate touch targets');
  }
  await mobile.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await centerOf(collapse)] });
  await mobile.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await collapse.waitFor({ state: 'hidden' });
  await settings.waitFor({ state: 'hidden' });
  assert.equal(await orb.getAttribute('aria-pressed'), 'true', 'Collapsing the shortcuts must leave the workspace open');

  const scrollBeforeDrag = await workspace.evaluate(node => node.scrollTop);
  await dragTouchOrb(mobile, orb, 1, 190);
  const left = await orb.boundingBox();
  assert.equal(left.x, 4);
  assert.equal(await orb.getAttribute('aria-pressed'), 'true', 'A drag in the open workspace must not toggle it');
  assert.equal(await workspace.evaluate(node => node.scrollTop), scrollBeforeDrag, 'Dragging the orb must not scroll the workspace');
  const leftCard = await page.locator('.card').first().boundingBox();
  assert(leftCard.x >= 5 && leftCard.x + leftCard.width <= 435, 'Cards should keep the mobile gutters after the orb docks left');
  assert(await workspace.evaluate(node => node.scrollWidth === node.clientWidth && document.documentElement.scrollWidth <= innerWidth));
  await Promise.all([page.waitForURL(origin + '/fixture'), orb.click()]);
  await page.getByRole('button', { name: '打开 Gist 工作台', exact: true }).waitFor();
  assert.equal((await orb.boundingBox()).x, 4);
  await dragTouchOrb(mobile, orb, 439, 825);
  const right = await orb.boundingBox();
  assert.deepEqual([right.x + right.width, right.y + right.height], [436, 826]);
  assert.equal(await orb.getAttribute('aria-pressed'), 'false', 'A drag on the native page must not open the workspace');
  await orb.click();
  await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
  assert.equal((await orb.boundingBox()).x + right.width, 436);

  await mobile.send('Emulation.setDeviceMetricsOverride', { width: 440, height: 320, mobile: true, deviceScaleFactor: 1 });
  await page.waitForFunction(() => {
    const workspace = document.querySelector('#gist-workspace-extension').shadowRoot.querySelector('dialog[open]');
    return workspace.scrollHeight > workspace.clientHeight && workspace.clientHeight === 320;
  });
  await page.mouse.move(145, 273);
  await page.mouse.wheel(0, 160);
  await page.waitForFunction(() => document.querySelector('#gist-workspace-extension').shadowRoot.querySelector('dialog[open]').scrollTop > 0);
  assert.equal(await orb.getAttribute('aria-pressed'), 'true');
  await page.getByRole('heading', { name: '我的 Gist', exact: true }).waitFor();
}

async function dragTouchOrb(mobile, orb, x, y) {
  await swipeTouch(mobile, await centerOf(orb), { x, y });
}

async function centerOf(control) {
  const box = await control.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function swipeTouch(mobile, from, to) {
  await mobile.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [from],
  });
  await mobile.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [{ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }],
  });
  await mobile.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
  await mobile.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function editFileName(page, current, next) {
  await page.getByRole('button', { name: current, exact: true }).press('F2');
  const name = page.getByRole('textbox', { name: '修改文件名', exact: true });
  await name.fill(next);
  return name;
}

async function installUserscript(page, id) {
  await page.goto(`chrome://extensions/?id=${id}`);
  const allow = page.getByRole('button', { name: /允许运行用户脚本|Allow User Scripts/i });
  if (await allow.getAttribute('aria-pressed') !== 'true') await allow.click();
  await page.goto(`chrome-extension://${id}/options.html`);
  await page.getByRole('tab', { name: '' }).click();
  const code = await fs.readFile(path.join(dist, 'gist-workspace.user.js'), 'utf8');
  await page.locator('.CodeMirror').evaluate((editor, source) => { editor.CodeMirror.setValue(source); editor.CodeMirror.focus(); }, code);
  const editor = page.getByRole('tabpanel', { name: /^(编辑器|Editor)$/ });
  await editor.getByText(/^(文件|File)$/).click();
  await page.getByText(/^(保存|Save)$/).filter({ visible: true }).last().click();
  await page.getByRole('tab', { name: /已安装脚本|Installed Userscripts/i }).click();
  await page.getByText('Gist 工作台', { exact: true }).filter({ visible: true }).first().waitFor();
}

(async () => {
  for (const mode of process.argv.slice(2).length ? process.argv.slice(2) : ['chrome', 'tampermonkey']) await run(mode);
})().catch(error => { console.error(error); process.exitCode = 1; });
