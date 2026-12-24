(() => {
  'use strict';

  if (location.origin !== 'https://gist.github.com' || /\/(?:raw|archive)(?:\/|$)/.test(location.pathname) || document.contentType !== 'text/html') return;

  const platform = globalThis.gistWorkspacePlatform;
  const login = document.querySelector('meta[name="user-login"]')?.content;
  const profilePath = '/' + login;
  const starredPath = profilePath + '/starred';
  const avatarUrl = [...document.querySelectorAll('img.avatar')].find(img => img.alt === '@' + login)?.src ||
    'https://github.com/' + encodeURIComponent(login || '') + '.png?size=80';
  const descriptionField = 'gist[description]';
  const contentsPrefix = 'gist[contents][]';
  const legacyOpenParam = 'gist-workspace';
  const discoverPath = '/discover';
  const librarySorts = {
    'created-desc': ['最近创建', 'created', 'desc'],
    'created-asc': ['最早创建', 'created', 'asc'],
    'updated-desc': ['最近更新', 'updated', 'desc'],
    'updated-asc': ['最早更新', 'updated', 'asc'],
  };
  const searchSorts = {
    best: ['最佳匹配', '', ''],
    'stars-desc': ['星标最多', 'stars', 'desc'],
    'stars-asc': ['星标最少', 'stars', 'asc'],
    'forks-desc': ['Fork 最多', 'forks', 'desc'],
    'forks-asc': ['Fork 最少', 'forks', 'asc'],
    'updated-desc': ['最近更新', 'updated', 'desc'],
    'updated-asc': ['最早更新', 'updated', 'asc'],
  };
  const gistPath = /^\/([A-Za-z0-9-]+)\/([a-f0-9]{5,64})\/?$/i;
  const tagPattern = /^(?=.{1,24}$)(?=[^/]*[\p{L}\p{N}])[\p{L}\p{M}\p{N}+#.-]+(?:\/(?=[^/]*[\p{L}\p{N}])[\p{L}\p{M}\p{N}+#.-]+)?$/u;


  function readDescription(value = '') {
    const text = value.trim();
    const legacy = text.match(/(?:^|\s)\[gist:(?:auto|prompt|java|markdown|code|other)((?:\s+#[^\s\]]+)*)\]$/u);
    const trailing = legacy || text.match(/(?:^|\s)((?:#[ \t]*[^\s\[\]]+(?:\s+|$))+)$/u);
    const title = (trailing ? text.slice(0, trailing.index) : text).trimEnd();
    const tags = [...(trailing?.[1].matchAll(/#[ \t]*([^\s\[\]]+)/gu) || [])].map(([, original]) => {
      const cleaned = cleanTag(original);
      return tagPattern.test(cleaned) ? cleaned : original;
    });
    return {
      title,
      tags: uniqueTags(tags),
    };
  }

  function writeDescription({ title, tags }) {
    return [title, ...uniqueTags(tags).map(tag => '#' + tag)].filter(Boolean).join(' ');
  }

  function isMarkdown(filename) {
    return /\.(?:md|markdown|mdx|prompt)$/i.test(filename) && !namedFileFormat(filename);
  }

  function cleanTag(value) {
    return value.normalize('NFKC').trim().replace(/^#+\s*/, '')
      .split('/').map(part => part.trim().replace(/[\s_\p{Pd}]+/gu, '-').replace(/^-+|-+$/g, '')).join('/');
  }

  function tagKey(value) {
    return cleanTag(value).toLowerCase();
  }

  function uniqueTags(tags) {
    const unique = new Map();
    for (const tag of tags) {
      const key = tagKey(tag) || tag;
      if (!unique.has(key)) unique.set(key, tag);
    }
    return [...unique.values()];
  }

  const tagSeparator = /[,，、\r\n]+|[ \t]+(?=[#＃])/u;
  function readTags(value) {
    const tags = value.trim().split(tagSeparator).filter(tag => tag.trim()).map(cleanTag);
    if (tags.some(tag => !tagPattern.test(tag))) {
      throw new Error('标签最多 24 个字符，可用文字、数字、- . + #，也可以写成「主题/子主题」。');
    }
    return uniqueTags(tags);
  }

  function sameSite(path) {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) throw new Error('GitHub Gist 返回了意外的地址。');
    return url;
  }

  async function requestPage(path, options) {
    const response = await fetch(sameSite(path), {
      cache: 'no-store',
      mode: 'same-origin',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(25000),
      ...options,
    });
    if (response.status === 401 || response.status === 403) throw new Error('GitHub 拒绝了请求，请检查 Gist 登录状态后重试。');
    if (!response.ok) throw new Error('GitHub Gist 返回 HTTP ' + response.status + '。');
    const url = sameSite(response.url);
    const html = await response.text();
    options?.signal?.throwIfAborted();
    return { doc: new DOMParser().parseFromString(html, 'text/html'), url };
  }


  function secretLabel(container) {
    return [...container.querySelectorAll('.Label')].some(label => /^secret$/i.test(label.textContent.trim()));
  }

  function listingItem(row) {
    const meta = row.querySelector('.gist-snippet-meta');
    const link = meta?.querySelector('a:has(strong.css-truncate-target)');
    const path = link?.getAttribute('href');
    const match = path?.match(gistPath);
    if (!match) return null;
    const filename = link.textContent.trim();
    const summary = readDescription(meta.querySelector('.f6.color-fg-muted:not(:has(relative-time))')?.textContent);
    const code = [...row.querySelectorAll('.blob-code-inner, .blob-code:not(:has(.blob-code-inner))')].slice(0, 10)
      .map(line => line.textContent.replace(/\n$/, '')).join('\n');
    const markdown = [...(row.querySelector('.markdown-body')?.querySelectorAll('h1,h2,h3,h4,p,li') || [])]
      .slice(0, 10).map(line => line.textContent.trim()).join('\n');
    const preview = code || markdown || row.querySelector('.blob')?.textContent.trim().slice(0, 850) || '';
    const count = suffix => meta.querySelector('a[href$="' + suffix + '"]')?.textContent.trim().split(/\s+/)[0] || '0';
    return {
      ...summary, path, owner: match[1], filename,
      avatar: [...row.querySelectorAll('img.avatar, img.avatar-user')].find(img =>
        img.alt.toLowerCase() === '@' + match[1].toLowerCase())?.getAttribute('src'),
      languages: [detectLanguage(filename, preview).name],
      fileCount: Number.parseInt(meta.querySelector('a:has(.octicon-code-square)')?.textContent.trim(), 10) || 1,
      isPublic: !secretLabel(meta),
      date: meta.querySelector('relative-time')?.getAttribute('datetime'),
      preview,
      stars: count('/stargazers'), forks: count('/forks'), comments: count('#comments'),
    };
  }

  async function readLibrary(path, scope, sort, signal) {
    const root = scope === 'starred' ? starredPath : profilePath;
    const requestUrl = sameSite(path || root);
    const [, field, direction] = librarySorts[sort];
    if (sort !== 'created-desc') {
      requestUrl.searchParams.set('direction', direction);
      requestUrl.searchParams.set('sort', field);
    }
    const { doc, url } = await requestPage(requestUrl, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
    });
    if (doc.querySelector('meta[name="user-login"]')?.content !== login) throw new Error('GitHub 登录已变更，请重新打开工作台。');
    const rows = [...doc.querySelectorAll('.gist-snippet')];
    const page = Number(url.searchParams.get('page')) || 1;
    const next = [...doc.querySelectorAll('a[rel="next"], .pagination a, .paginate-container a, a[href*="page="], a[href*="since="]')]
      .map(link => ({ link, target: link.hasAttribute('href') && URL.parse(link.getAttribute('href'), url) }))
      .find(({ link, target }) => {
        if (!target || target.origin !== location.origin || target.pathname !== root) return false;
        if (target.searchParams.has('page')) return Number(target.searchParams.get('page')) === page + 1;
        const label = link.getAttribute('aria-label') || link.textContent.trim();
        const forward = direction === 'asc' ? /next|newer/i : /next|older/i;
        return link.rel === 'next' || forward.test(label);
      })?.target.href;
    const items = rows.map(listingItem).filter(item => item && (scope === 'starred' || item.owner.toLowerCase() === login.toLowerCase()));
    return { items, next };
  }

  async function readListingFiles(item, signal) {
    try {
      const { doc } = await requestPage(item.path, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      });
      const files = nativePageFiles(doc, 32);
      if (!files.length) return item;
      const languages = [...new Set(files.map(file => detectLanguage(file.name, file.visibleCode).name))];
      return { ...item, languages };
    } catch {
      return item;
    }
  }

  const listingDetails = { active: 0, foreground: [], background: [] };

  function drainListingDetails() {
    while (listingDetails.active < 4) {
      const job = listingDetails.foreground.shift() || listingDetails.background.shift();
      if (!job) return;
      const { item, signal, resolve } = job;
      if (signal.aborted) {
        resolve(item);
        continue;
      }
      listingDetails.active++;
      void readListingFiles(item, signal).then(resolve).finally(() => {
        listingDetails.active--;
        drainListingDetails();
      });
    }
  }

  function enrichListingItems(items, signal, foreground = false) {
    const queue = foreground ? listingDetails.foreground : listingDetails.background;
    return Promise.all(items.map(item => {
      if (item.fileCount <= 1 || signal.aborted) return item;
      return new Promise(resolve => {
        queue.push({ item, signal, resolve });
        drainListingDetails();
      });
    }));
  }

  function readNativeFiles(form) {
    return [...form.querySelectorAll('.js-gist-files > .js-gist-file')].map(row => {
      const fields = field => row.querySelector('[name="' + contentsPrefix + '[' + field + ']"]:not(:disabled)');
      const name = row.querySelector('.js-gist-filename')?.value;
      const content = row.querySelector('textarea.js-blob-contents');
      return { name, content: content?.value, oid: fields('oid')?.value || '' };
    }).filter(file => file.name);
  }

  async function getNativeForm(path = '') {
    const { doc } = await requestPage(path ? path + '/edit' : '/');
    if (doc.querySelector('meta[name="user-login"]')?.content !== login) throw new Error('请先登录 GitHub Gist。');
    const input = doc.querySelector('[name="' + descriptionField + '"]');
    const form = input?.form;
    if (!form || form.method.toLowerCase() !== 'post' ||
        sameSite(form.getAttribute('action')).pathname !== (path || '/') ||
        !form.querySelector('[name="authenticity_token"]') ||
        !form.querySelector('textarea.js-blob-contents')) {
      throw new Error('GitHub 的编辑表单不可用，请打开原始 Gist 查看。');
    }
    return { form, description: input.value, maxDescription: input.maxLength, files: readNativeFiles(form) };
  }

  function fingerprint(native) {
    return JSON.stringify([native.description, ...native.files.map(file => [file.name, file.oid, file.content])]);
  }

  function writeFiles(body, files) {
    for (const file of files) {
      body.append(contentsPrefix + '[oid]', file.oid);
      body.append(contentsPrefix + '[name]', file.name);
      body.append(contentsPrefix + '[value]', file.content ?? '');
      if (file.delete) body.append(contentsPrefix + '[delete]', 'true');
    }
  }

  async function saveGist(draft, description, files) {
    const native = await getNativeForm(draft.path);
    if (draft.path && fingerprint(native) !== draft.original) {
      throw new Error('这条 Gist 在别处更新过。请复制你的改动，取消编辑后重新打开它。');
    }
    if (native.maxDescription > 0 && description.length > native.maxDescription) {
      throw new Error('标题和标签合计最多 ' + native.maxDescription + ' 个字符。');
    }
    const body = new URLSearchParams();
    for (const [key, value] of new FormData(native.form)) {
      if (!key.startsWith(contentsPrefix) && !['new_filename', 'content_changed', 'gist[public]'].includes(key)) {
        body.append(key, value);
      }
    }
    body.set(descriptionField, description);
    // A rename is submitted as a native delete followed by a new file.
    const replaced = native.files.filter(original => !files.some(file => file.originalName === original.name && file.name === original.name));
    writeFiles(body, replaced.map(file => ({ ...file, content: '', delete: true })));
    writeFiles(body, files.map(file => ({ ...file, oid: file.name === file.originalName ? file.oid : '' })));
    if (!draft.path) body.set('gist[public]', draft.isPublic ? '1' : '0');

    let result;
    try {
      result = await requestPage(draft.path || '/', { method: 'POST', body });
    } catch (error) {
      if (error.name === 'TimeoutError' || error instanceof TypeError) {
        throw new Error('未收到 GitHub 的保存结果。请先到原生 Gist 页面确认，再决定是否重试。');
      }
      throw error;
    }
    const savedPath = result.url.pathname.replace(/\/$/, '');
    const match = savedPath.match(gistPath);
    if (!match || match[1].toLowerCase() !== login.toLowerCase() ||
        (draft.path && savedPath !== draft.path) ||
        ![...result.doc.querySelectorAll('a[href]')].some(a => a.getAttribute('href') === savedPath + '/edit')) {
      const message = result.doc.querySelector('.flash-error, .flash-warn, .errors, [role="alert"].flash')?.textContent.trim();
      throw new Error(message || 'GitHub 未返回保存后的 Gist，请检查标题和文件名。');
    }
    return savedPath;
  }

  const host = document.createElement('div');
  host.id = 'gist-workspace-extension';
  const shadow = host.attachShadow({ mode: 'open' });
  document.documentElement.append(host);
  const libraryCache = new Map();
  const libraryTagSuggestions = new WeakMap();
  const wordWrapSetting = 'wordWrap';
  let editorResizeObserver;
  let syncWordWrap;
  let wordWrapChanged = false;
  let publicSearch;
  let refineTimer;
  let libraryRenderFrame;
  let mobileFiltersExpanded = false;
  const state = {
    open: false, view: 'library', items: [], next: null, loading: false, loaded: false,
    error: '', tag: '', query: '', publicQuery: '', detail: null, draft: null,
    selection: 0, saving: false, detailRequest: 0, wordWrap: true, libraryScroll: 0,
    scope: 'mine', page: 1, visibility: 'all', languages: [],
    personalSort: 'created-desc', publicSort: 'best', starredSort: 'created-desc',
  };

  const styles = `
:host{all:initial;--bg:#101110;--surface:#181a18;--raised:#20221f;--hover:#292d26;--code:#1b1d1b;--input:#131512;--line:#343831;--edge:#454b40;--ink:#eff1eb;--muted:#aeb4a8;--subtle:#969e91;--lime:#e4ff56;--lime-hover:#efff94;--on-accent:#1a210b;--accent-bg:#2b341b;--accent-line:#637538;--danger:#ffb8aa;--warning:#e6c588;--radius:12px;--control-radius:8px;--control-height:36px;--nav-height:60px;--gap:8px;--mono:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;--sans:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
*,*::before,*::after{box-sizing:border-box}
button,input,textarea,select{font:inherit}
button,summary{cursor:pointer}
button:disabled{cursor:default;opacity:.52}
button,a,input,textarea,select,summary{-webkit-tap-highlight-color:transparent}
[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--lime);outline-offset:2px}
a{color:inherit;text-decoration:none}
h1,h2,p{margin:0}
h1{font-size:clamp(22px,2.4vw,30px);font-weight:680;line-height:1.25;overflow-wrap:anywhere}
h2{font-size:16px;line-height:1.35;font-weight:650}
::selection{color:var(--ink);background:#596a3a}
dialog{margin:0;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;border:0;padding:0;overflow:auto;overscroll-behavior:contain;background:var(--bg);color:var(--ink);color-scheme:dark;scrollbar-color:var(--edge) var(--bg);font:14px/1.55 var(--sans);scroll-padding-top:calc(var(--nav-height) + 32px);scroll-padding-bottom:20px}
dialog::backdrop{background:var(--bg)}
.shell{width:min(1160px,calc(100% - 48px));margin-inline:auto}
.content{padding-block:24px 54px}
.top-wrap{position:sticky;top:0;z-index:5;padding-block:18px 10px;background:linear-gradient(var(--bg) 74%,transparent)}
.top{width:min(1200px,calc(100% - 32px));min-height:var(--nav-height);display:flex;align-items:center;gap:24px;padding-inline:18px 12px;border:1px solid var(--line);border-radius:999px;background:var(--surface);box-shadow:0 6px 18px #0004}
.identity,.actions,.inline,.account-link{display:flex;align-items:center;gap:var(--gap);min-width:0}
.actions{flex-wrap:wrap}
.identity{flex:none;color:var(--ink);padding:0;border:0;border-radius:var(--control-radius);background:transparent;gap:9px}
button.identity:hover,.account-link:hover{color:var(--lime)}
.brand{white-space:nowrap;font-size:15px;font-weight:680}
.nav{display:flex;gap:3px;align-items:center;min-width:0;overflow:auto;scrollbar-width:none;padding:4px}
.nav-item{min-height:var(--control-height);border:1px solid transparent;border-radius:999px;padding:5px 12px;background:transparent;color:var(--muted);white-space:nowrap;font-size:13px;font-weight:620}
.nav-item:hover{color:var(--ink);background:var(--hover)}
.nav-item.active{color:var(--lime);border-color:var(--accent-line);background:var(--accent-bg)}
.top .actions{margin-left:auto;flex:none;flex-wrap:nowrap}
.avatar{display:block;width:30px;height:30px;border:1px solid var(--edge);border-radius:50%;object-fit:cover;flex:none;background:var(--raised)}
.account-link{border-radius:var(--control-radius);color:var(--muted);font-size:13px}
.account-name{max-width:17ch;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ui-icon{width:16px;height:16px;flex:none;vertical-align:middle}
.btn{--button-edge:var(--edge);--button-fill:var(--raised);display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:var(--control-height);padding:5px 12px;border:1px solid var(--button-edge);border-radius:var(--control-radius);background:var(--button-fill);color:var(--ink);white-space:nowrap;font-size:13px;font-weight:570}
.btn:hover:not(:disabled){--button-edge:var(--subtle);--button-fill:var(--hover)}
.btn.primary{--button-edge:var(--lime);--button-fill:var(--lime);color:var(--on-accent);font-weight:700}
.btn.primary:hover:not(:disabled){--button-edge:var(--lime-hover);--button-fill:var(--lime-hover)}
.btn.ghost{--button-edge:transparent;--button-fill:transparent;color:var(--muted)}
.btn.ghost:hover:not(:disabled){--button-edge:transparent;color:var(--ink)}
.btn.icon{width:var(--control-height);padding:0}
.btn.refresh-button{position:relative;flex:none}
.btn.refresh-button:focus-visible,.btn.refresh-button:hover:not([aria-disabled="true"]){--button-edge:var(--accent-line);--button-fill:var(--accent-bg);color:var(--lime)}
.btn.icon.refresh-button[aria-busy="true"]{color:var(--lime);cursor:progress}
.refresh-button .ui-icon{width:20px;height:20px;stroke-width:2}
.refresh-button::after{content:attr(aria-label);position:absolute;z-index:3;top:calc(100% + 5px);left:50%;transform:translateX(-50%);padding:4px 8px;border:1px solid var(--edge);border-radius:6px;background:var(--input);color:var(--ink);font:500 12px/1.4 var(--sans);white-space:nowrap;pointer-events:none;visibility:hidden}
.refresh-button:focus-visible::after{visibility:visible}
@media(hover:hover){.refresh-button:hover::after{visibility:visible}}
@media(prefers-reduced-motion:no-preference){.refresh-button[aria-busy="true"] .ui-icon{animation:refresh-spin 1s linear infinite}}
@keyframes refresh-spin{to{transform:rotate(1turn)}}
.btn.danger{color:var(--danger)}
.btn[aria-pressed="true"],.btn[aria-pressed="true"]:hover:not(:disabled),.pager [aria-current="page"]{--button-edge:var(--accent-line);--button-fill:var(--accent-bg);color:var(--lime)}
input:not([type=checkbox],[type=radio]),select,textarea:not(.editor-input){min-width:0;color:var(--ink);border:1px solid var(--edge);border-radius:var(--control-radius);background:var(--input)}
input:not([type=checkbox],[type=radio]),select{min-height:var(--control-height);padding:5px 10px}
input::placeholder,textarea::placeholder{color:var(--subtle);opacity:1}
input[type=checkbox],input[type=radio]{accent-color:var(--lime)}
.workspace-mark{display:block;width:32px;height:32px;object-fit:contain;pointer-events:none;flex:none}
@media(min-width:1321px){dialog:not(:has(.gw-launcher[hidden],.gw-launcher[data-orbs-hidden])) .workspace-close{display:none}}
/* Dropdowns */
.dropdown-trigger{--dropdown-edge:var(--edge);font-size:13px;font-weight:400}
.dropdown-trigger:hover{--dropdown-edge:var(--subtle)}
.btn.dropdown-trigger,.btn.dropdown-trigger:hover:not(:disabled){--button-edge:var(--dropdown-edge);--button-fill:var(--input);color:var(--ink)}
input.dropdown-trigger{border-color:var(--dropdown-edge);background:var(--input);color:var(--ink)}
.btn.dropdown-trigger:not(.icon){justify-content:space-between}
.dropdown-trigger>.ui-icon{color:var(--muted)}
.dropdown-trigger:is(:focus-visible,[aria-expanded="true"]),details[open]>.dropdown-trigger{--dropdown-edge:var(--accent-line);box-shadow:0 0 0 2px var(--accent-bg)}
.dropdown-trigger:focus-visible{outline-offset:1px}
.dropdown-panel{position:absolute;z-index:4;top:calc(100% + 6px);padding:4px;border:1px solid var(--edge);border-radius:var(--radius);background:var(--raised);box-shadow:0 12px 28px #0008}
.dropdown-list{max-height:min(288px,44dvh);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.dropdown-option,.card-menu-actions .btn{display:flex;align-items:center;justify-content:flex-start;gap:8px;width:100%;min-height:34px;padding:6px 10px;border:0;border-radius:5px;background:transparent;color:var(--ink);font-size:13px;font-weight:400;line-height:1.55;text-align:left;white-space:normal;overflow-wrap:anywhere}
.dropdown-option{cursor:pointer}
.dropdown-option:is(:hover,:focus-within,[data-active]):not(:disabled),.card-menu-actions .btn:is(:hover,:focus-visible):not(:disabled){background:var(--accent-bg)}
.dropdown-option:is([aria-selected="true"],[aria-checked="true"],[aria-pressed="true"],:has(:checked)){background:var(--accent-bg);color:var(--lime);font-weight:650}
.dropdown-option:focus-visible,.card-menu-actions .btn:focus-visible{outline-offset:-2px}
.dropdown-option:has(:focus-visible){outline:2px solid var(--lime);outline-offset:-2px}
/* Library */
.page-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px}
.heading-meta,.hint{color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.page-heading .heading-meta{margin-top:6px}
.library-search-row{display:flex;gap:var(--gap);margin-bottom:16px}
.search{flex:1;min-width:0;display:flex;align-items:center;gap:6px;padding:3px 7px 3px 12px;border:1px solid var(--edge);border-radius:var(--control-radius);background:var(--input);color:var(--muted)}
.search:focus-within,.tag-entry:focus-within{outline:2px solid var(--lime);outline-offset:1px}
.search input:not([type=checkbox],[type=radio]){flex:1;width:100%;min-height:36px;border:0;background:transparent;outline:0;padding-inline:3px}
.search input::-webkit-search-cancel-button{display:none}
.search-clear.btn{--control-height:30px}
.headline{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;padding:9px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.library-heading{min-width:0;display:flex;align-items:center;gap:8px;padding-inline:4px;overflow-wrap:anywhere}
.library-heading h2{font-size:14px}
.library-heading .heading-meta{white-space:nowrap}
.library-controls{display:flex;align-items:center;flex-wrap:wrap;gap:var(--gap);min-width:0}
.library-controls select,.library-controls input,.facet-menu{font-size:13px}
.library-tag-picker{position:relative;width:124px;max-width:100%}
.library-tag-picker .library-tag-search{width:100%;padding-inline-start:28px}
.library-tag-icon{position:absolute;top:50%;inset-inline-start:8px;transform:translateY(-50%);color:var(--muted);pointer-events:none}
.library-tag-picker .dropdown-panel{inset-inline:0}
.reset-filters{color:var(--lime)!important}
.language-layout{display:grid;grid-template-columns:222px minmax(0,1fr);gap:16px;align-items:start}
.language-panel{min-width:0;padding:12px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.language-panel h2{padding:2px 4px 10px;font-size:14px}
.language-panel-toggle,.library-filter-toggle,.mobile-copy{display:none}
.facet-menu,.card-menu,.file-format{position:relative}
.disclosure{list-style:none}
.disclosure::-webkit-details-marker{display:none}
.disclosure::marker{content:""}
.facet-menu.is-filtered>.dropdown-trigger{color:var(--lime)}
.facet-popover{left:0;width:min(235px,75vw)}
.facet-search{width:100%;margin-bottom:6px}
.language-panel .facet-options{max-height:min(480px,55dvh)}
.library-filter-trigger-label{color:var(--muted);font-weight:400}
.library-filter-menu .facet-popover{width:max-content;min-width:100%;max-width:min(235px,75vw)}
.library-filter-menu .facet-option[aria-checked="false"]>.ui-icon{visibility:hidden}
.facet-option input{margin:0;flex:none}
.facet-count{margin-left:auto;color:var(--muted);font:11px var(--mono)}
.facet-empty,.format-empty{padding:9px;color:var(--muted);font-size:13px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.language-results .grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.card{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.card:hover,.card:focus-within{border-color:var(--edge)}
.card-header{display:flex;align-items:center;gap:9px;min-width:0}
.card-header .avatar{width:36px;height:36px}
.flex-text{min-width:0;flex:1}
.card-title,.card-file{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card-title{max-width:100%;padding:0;border:0;border-radius:3px;background:transparent;text-align:left;color:var(--ink);font-weight:680}
.card-title:hover{color:var(--lime)}
.card-meta{display:flex;align-items:center;gap:6px;min-width:0}
.card-meta time{margin-left:auto;flex:none}
.card-file,.card-meta time{color:var(--muted);font:11px/1.6 var(--mono)}
.card-menu{flex:none}
.card-menu-actions .btn.danger{color:var(--danger)}
.card-menu-actions .btn.danger:is(:hover,:focus-visible){background:#37231e}
.card-menu-actions>div:empty{display:none}
.card-menu-actions{right:0;width:max-content;max-width:min(250px,76vw)}
.card-preview{display:block;min-width:0;padding:0;border:1px solid var(--line);border-radius:var(--control-radius);background:var(--code);text-align:left}
.card-preview:hover{border-color:var(--accent-line)}
.preview{display:block;height:153px;padding:8px 8px 8px 1px;overflow:hidden;border-radius:inherit}
.preview .line{min-width:0;height:17px;font-size:11px;line-height:17px}
.preview .text{overflow:hidden;text-overflow:clip}
.preview-placeholder{display:grid;place-items:center;color:var(--muted);font-size:12px}
.card-foot,.card-actions,.detail-tags{display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:0}
.card-bottom{display:contents}
.card-actions{margin-top:auto;padding-top:8px;border-top:1px solid var(--line);color:var(--muted)}
.card-stat{font:12px var(--mono);padding-inline:6px}
.share-chip{margin-inline-start:auto}
.pill,.tag-chip{display:inline-flex;align-items:center;max-width:100%;padding:3px 8px;border:1px solid var(--edge);border-radius:999px;background:var(--raised);color:var(--muted);font-size:11px;line-height:1.35;overflow-wrap:anywhere}
.pill.language{color:#b2d5ee;background:#202c36;border-color:#3b5363}
.pill.secret{color:var(--warning);background:#2e271b;border-color:#695335}
.tag-chip{--tag-bg:#242c21;--tag-line:#404e38;color:#c0d0b1;background:var(--tag-bg);border-color:var(--tag-line)}
button.tag-chip:hover,.tag-chip[aria-pressed="true"]{background:var(--accent-bg);border-color:var(--accent-line);color:var(--lime)}
.empty,.pending,.notice{padding:16px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);color:var(--muted);overflow-wrap:anywhere}
.empty{text-align:center;padding:26px 16px}
.empty .actions{justify-content:center;margin-top:12px}
.notice{border-color:#744c44;background:#2d201d;color:var(--danger);white-space:pre-wrap}
.notice:not(:last-child){margin-bottom:12px}
.pending:not(:last-child){margin-bottom:12px}
.pending::before{content:"";display:inline-block;vertical-align:-2px;width:13px;height:13px;margin-right:8px;border:2px solid var(--edge);border-top-color:var(--lime);border-radius:50%;animation:spin .7s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.pager{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:6px;margin-top:16px;color:var(--muted)}
.pager .btn{min-width:var(--control-height);padding-inline:8px}
/* File workspace: identical frame and toolbar for reading and editing. */
.back{margin-bottom:10px}
.editor,.surface-panel{min-width:0;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.detail-title,.editor-title{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding:14px 16px}
.detail-heading{min-width:0;display:flex;align-items:center;gap:10px}
.detail-heading h1{min-width:0;font-size:clamp(17px,2vw,22px)}
.detail-heading{flex:1 1 240px}
.rename-title>span{min-width:0;overflow-wrap:anywhere}
.window-dots{display:inline-flex;gap:5px;align-items:center;margin-inline-end:5px;flex:none}
.window-dots i{width:8px;height:8px;background:#ef7568;border-radius:50%}
.window-dots i:nth-child(2){background:#f2c15d}
.window-dots i:nth-child(3){background:#70c763}
.editor-title .rename-title{display:inline-flex;align-items:center;gap:8px;max-width:100%;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;text-align:left;overflow-wrap:anywhere}
.rename-title .ui-icon{color:var(--muted)}
.rename-title:hover,.rename-title:hover .ui-icon{color:var(--lime)}
.editor-head{display:flex;align-items:center;gap:8px;padding:7px 9px;border-block:1px solid var(--line);background:var(--raised)}
.tabs{display:flex;align-items:center;gap:4px;min-width:0;flex:1;overflow:auto;scrollbar-width:thin;padding:3px}
.tab,.draft-tab{max-width:240px;background:transparent;color:var(--muted);flex:none}
.tab{font:12px var(--mono)}
.tab-name{display:flex;align-items:baseline;min-width:0;overflow:hidden;white-space:nowrap}
.tab-stem,.tab-suffix{overflow:hidden;text-overflow:ellipsis}
.tab-suffix{flex:none;max-width:100%}
.draft-tab{display:flex;align-items:center;border:1px solid transparent;border-radius:var(--control-radius);background:var(--surface)}
.draft-tab.active{border-color:var(--accent-line);background:var(--accent-bg);color:var(--lime)}
.draft-tab input{flex:0 1 auto;width:auto;min-width:min(180px,42vw);field-sizing:content}
.draft-tab .tab{min-width:0;min-height:calc(var(--control-height) - 2px);border:0;background:transparent;color:inherit}
.draft-tab .draft-tab-remove{--control-height:32px;flex:none}
.draft-tab-remove:hover:not(:disabled){color:var(--danger)}
.editor-tools,.draft-tools{display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-width:0}
.file-format{position:relative;width:174px}
.file-format input{width:100%;padding-right:33px}
.format-icon{position:absolute;top:50%;right:9px;transform:translateY(-50%);color:var(--muted);pointer-events:none}
.format-popup{right:0;width:100%}
.format-list{position:relative}
.format-trigger,.wrap-control .ui-icon{display:none}
.editor-body{min-width:0;background:var(--code);border-radius:0 0 var(--radius) var(--radius)}
.source{font:12px/1.65 var(--mono);tab-size:4;font-variant-ligatures:none;color:var(--ink)}
.source .line{display:flex;min-width:max-content}
.source .line>.number{flex:none;min-width:3.7ch;padding-right:1ch;color:var(--subtle);text-align:right;user-select:none}
.source .text{white-space:pre;min-width:0}
.source.detail-source{--line-step:20px;min-height:155px;max-height:65dvh;overflow:auto;padding-block:10px;font:13px/var(--line-step) var(--mono);outline-offset:-3px}
.detail-editor .rendered-md{min-height:155px;max-height:65dvh}
.source.detail-source .line{min-height:var(--line-step)}
.source.detail-source .line>.number{width:max(4.3ch,var(--line-number-width,0ch));margin-right:12px;border-right:1px solid var(--line);background:var(--code);position:sticky;left:0}
.source.detail-source .text{padding-right:12px}
.editor.word-wrap .detail-source .line{min-width:0}
.editor.word-wrap .detail-source .text{white-space:pre-wrap;overflow-wrap:anywhere}
.source .token-comment,.source .token-prolog,.source .token-doctype{color:#a4b296}
.source .token-keyword,.source .token-important,.source .token-atrule,.source .token-tag,.source .token-code-language{color:#89bafa}
.source .token-string,.source .token-char,.source .token-attr-value,.source .token-regex,.source .token-url,.source .token-header-value{color:#e6ae96}
.source .token-number,.source .token-boolean,.source .token-inserted{color:#b5d7a8}
.source .token-function,.source .token-annotation,.source .token-interpolation-punctuation{color:#e1d89f}
.source .token-class-name,.source .token-builtin,.source .token-namespace{color:#8bd6c2}
.source .token-attr-name,.source .token-key,.source .token-property,.source .token-variable{color:#abd7f2}
.source .token-operator,.source .token-selector,.source .token-directive{color:#c7b5ef}
.source .token-punctuation{color:#aab3a3}
.source .token-constant,.source .token-symbol,.source .token-entity{color:#b5d7a8}
.source .token-title{color:#e1d89f;font-weight:700}
.source .token-bold{font-weight:700}
.source .token-italic{font-style:italic}
.source .token-deleted{color:var(--danger)}
.editor-footer{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;padding:7px 12px;border-top:1px solid var(--line);border-radius:0 0 var(--radius) var(--radius);background:var(--surface);color:var(--muted);font:11px/1.6 var(--mono)}
.editor-notice{padding:7px 12px;color:var(--warning);font-size:12px}
.detail-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:10px 0}
.detail-foot .account-link{margin-inline-end:3px}
.action-rail{display:flex;align-items:center;flex-wrap:wrap;gap:5px;padding-block:4px 8px;border-bottom:1px solid var(--line)}
.action-rail .btn{padding-inline:7px}
.detail-nav{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;padding-block:0 8px}
.detail-nav .back{margin:0}
.gist-comments{margin-top:18px;padding:16px}
.comment-heading,.share-heading{display:flex;justify-content:space-between;align-items:center;gap:8px}
.comment{border-top:1px solid var(--line);margin-top:10px;padding-top:12px}
.comment .inline{flex-wrap:wrap}
.comment-form{display:grid;gap:8px;margin-top:12px}
.comment-form textarea{display:block;width:100%;min-height:100px;resize:vertical;padding:9px 12px}
.comment-controls{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.comment-controls>.primary{margin-left:auto}
.comment .rendered-md img{max-width:100%;height:auto;vertical-align:middle}
.rendered-md{padding:16px 20px;line-height:1.7;overflow:auto;overflow-wrap:anywhere}
.rendered-md > :first-child{margin-top:0}
.rendered-md > :last-child{margin-bottom:0}
.rendered-md h1,.rendered-md h2,.rendered-md h3{margin:14px 0 6px}
.rendered-md p{margin:0 0 10px}
.rendered-md a{color:#abd7f2;text-decoration:underline;text-underline-offset:2px}
.rendered-md pre,.rendered-md :not(pre)>code{padding:2px 4px;background:var(--input);border-radius:4px;font-family:var(--mono)}
.rendered-md pre{white-space:pre;overflow-x:auto;overflow-wrap:normal;padding:10px}
.editor.word-wrap .rendered-md pre{white-space:pre-wrap;overflow-wrap:anywhere}
.rendered-md blockquote{margin-inline:0;padding-left:12px;color:var(--muted);border-left:3px solid var(--edge)}
.rendered-md table{border-collapse:collapse}
.rendered-md th,.rendered-md td{padding:4px 8px;border:1px solid var(--edge)}
/* Create/edit metadata, editor layers and save controls. */
.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.field{min-width:0;display:grid;gap:5px;align-content:start}
.field label,.share-label{font-size:13px;font-weight:620;color:var(--ink)}
.draft-settings{margin-top:12px}
.draft-settings summary{display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 12px;border-radius:var(--radius);font-weight:620}
.draft-settings[open] summary{border-bottom:1px solid var(--line);border-radius:var(--radius) var(--radius) 0 0}
.draft-settings[open] summary .ui-icon{transform:rotate(90deg)}
.draft-settings summary:hover{background:var(--hover)}
.draft-settings .form-grid{padding:12px}
.tag-entry{display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:3px 5px;min-height:var(--control-height);background:var(--input);border:1px solid var(--edge);border-radius:var(--control-radius)}
.tag-entry input:not([type=checkbox],[type=radio]){flex:1;min-width:min(120px,100%);width:0;min-height:28px;padding:1px 4px;border:0;outline:0;background:transparent}
.tag-note{font-size:12px;color:var(--muted)}
.tag-note[role="alert"]{color:var(--danger)}
.inline-filename{width:min(180px,42vw);margin-inline:2px;font:12px var(--mono)}
.editor-title .inline-filename{width:min(420px,58vw);font:inherit}
.edit-surface{--gutter:0px;--inset:12px;position:relative}
.edit-surface.numbered{--gutter:45px}
.editor-input,.edit-highlight,.edit-gutter{margin:0;font:13px/20px var(--mono);tab-size:4;font-variant-ligatures:none}
.editor-input{position:relative;display:block;width:100%;min-height:clamp(250px,42dvh,490px);resize:vertical;padding:10px var(--inset) 10px calc(var(--gutter) + var(--inset));border:0;background:transparent;color:var(--ink);caret-color:var(--ink);outline-offset:-3px}
.edit-highlight,.edit-gutter{position:absolute;inset:0;overflow:hidden;pointer-events:none;user-select:none;white-space:pre}
.edit-highlight.source{padding:10px var(--inset) 10px calc(var(--gutter) + var(--inset));color:var(--ink);font:13px/20px var(--mono);font-variant-ligatures:none}
.editor.word-wrap .edit-highlight{white-space:pre-wrap;overflow-wrap:break-word}
.edit-line{display:block;position:relative;min-height:20px;unicode-bidi:plaintext}
.edit-line[data-number]::before{content:attr(data-number);position:absolute;top:0;left:calc(-1 * (var(--gutter) + var(--inset)));width:var(--gutter);padding-right:8px;color:var(--subtle);text-align:right}
.edit-surface:not(.highlighted) .edit-highlight{color:transparent}
.edit-highlight .token{font-weight:inherit!important;font-style:normal!important}
.edit-gutter{inset-inline-end:auto;width:var(--gutter);padding:10px 8px;border-right:1px solid var(--line);color:var(--subtle);text-align:right}
.edit-surface.highlighted .editor-input{color:transparent}
.edit-preview{min-height:clamp(250px,42dvh,490px);max-height:65dvh;overflow:auto}
.edit-controls{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:14px}
.edit-controls>.actions{margin-left:auto}
.visibility-field{display:grid;gap:5px;min-width:0}
.draft-visibility{display:flex;width:max-content;padding:2px;border:1px solid var(--edge);border-radius:var(--control-radius);background:var(--input)}
.visibility-option{position:relative;display:flex;cursor:pointer}
.visibility-option input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:inherit}
.visibility-segment{display:grid;place-items:center;min-height:32px;padding:3px 10px;border:1px solid transparent;border-radius:6px;color:var(--muted);white-space:nowrap}
.visibility-option:hover .visibility-segment{color:var(--ink)}
.visibility-option input:checked+.visibility-segment{border-color:var(--accent-line);background:var(--accent-bg);color:var(--lime)}
.visibility-option input:focus-visible+.visibility-segment{outline:2px solid var(--lime);outline-offset:-2px}
.visibility-option input:disabled+.visibility-segment{opacity:.52}
/* Share dialog and feedback. */
:is(.share-dialog,.confirm-dialog){margin:auto;width:min(510px,calc(100% - 24px));height:max-content;max-height:90dvh;padding:16px;border:1px solid var(--edge);border-radius:var(--radius);background:var(--surface);box-shadow:0 18px 60px #0009}
:is(.share-dialog,.confirm-dialog)::backdrop{background:#000a}
.confirm-dialog{width:min(440px,calc(100% - 24px));padding:20px}
.confirm-dialog h2{margin:0;font-size:18px}
.confirm-dialog p{margin:10px 0;overflow-wrap:anywhere}
.confirm-dialog .actions{justify-content:flex-end;margin-top:16px}
.share-controls{display:grid;gap:7px;margin:14px 0 9px}
.share-controls #share-type{justify-self:start;max-width:100%}
@media(min-height:520px){.share-dialog:has(#share-type[open]){overflow:visible}}
@media(max-height:519px){.share-controls #share-type .dropdown-panel{position:static;margin-top:6px}}
.share-value{display:flex;gap:var(--gap)}
.share-value input{flex:1;width:100%;font:12px var(--mono)}
.share-value .btn{flex:none}
.share-status{min-height:1.55em;color:var(--muted);font-size:12px}
.share-dialog>.notice{padding:8px 10px;font-size:12px}
.toast{position:fixed;bottom:max(16px,env(safe-area-inset-bottom));right:16px;z-index:6;max-width:calc(100% - 32px);padding:9px 13px;border:1px solid var(--accent-line);border-radius:var(--control-radius);background:var(--accent-bg);color:var(--ink);box-shadow:0 8px 22px #0008;overflow-wrap:anywhere}
@media(max-width:1000px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.top{gap:12px}.language-layout{grid-template-columns:185px minmax(0,1fr);gap:12px}}
@media(max-width:760px){:host{--nav-height:52px}.shell{width:calc(100% - 28px)}.top-wrap{padding-block:10px 7px}.top{width:calc(100% - 16px);gap:6px;padding-inline:8px}.nav-item{padding-inline:9px}.account-name,.brand{display:none}.content{padding-top:14px}.language-results .grid{grid-template-columns:minmax(0,1fr)}.editor-head{flex-wrap:wrap}.editor-head .tabs{flex-basis:100%}.editor-tools,.draft-tools{margin-left:auto}}
@media(max-width:550px){
  :host{
    --control-height:44px;
    --nav-height:44px;
    --radius:8px;
    --control-radius:7px;
    --gap:4px;
    --mobile-pad:6px;
    --mobile-section-gap:6px;
    --mobile-gutter-start:max(6px,env(safe-area-inset-left));
    --mobile-gutter-end:max(6px,env(safe-area-inset-right));
    --mobile-orb-rail:48px;
    --mobile-text:13px;
    --mobile-meta:12px;
    --mobile-title:17px;
    --mobile-leading:1.35;
    --mobile-input-size:16px;
  }
  dialog{
    font-size:var(--mobile-text);
    line-height:var(--mobile-leading);
    -webkit-text-size-adjust:100%;
    text-size-adjust:100%;
    scroll-padding-top:calc(var(--nav-height) + 12px + env(safe-area-inset-top));
  }
  h1{font-size:var(--mobile-title);line-height:1.2}
  h2{font-size:14px}
  .heading-meta,.hint{font-size:var(--mobile-meta)}
  .shell{width:auto;margin-inline:var(--mobile-gutter-start) var(--mobile-gutter-end)}
  .content{padding-block:var(--mobile-section-gap) calc(16px + env(safe-area-inset-bottom))}
  dialog:has(.gw-launcher[data-edge="left"]:not([hidden],[data-orbs-hidden]))>.content{
    margin-inline-start:calc(var(--mobile-gutter-start) + var(--mobile-orb-rail));
  }
  dialog:has(.gw-launcher[data-edge="right"]:not([hidden],[data-orbs-hidden]))>.content{
    margin-inline-end:calc(var(--mobile-gutter-end) + var(--mobile-orb-rail));
  }
  .top-wrap{padding-block:env(safe-area-inset-top) 1px}
  .top{position:relative;isolation:isolate;gap:0;padding:0;border:0;background:none;box-shadow:none}
  .top::before{content:"";position:absolute;z-index:-1;inset:3px 0;border:1px solid var(--line);border-radius:inherit;background:var(--surface)}
  .top .identity,.top .account-link{display:grid;place-items:center;width:44px;height:44px}
  .top:has(.nav:not(:empty)) .identity{display:none}
  .top .avatar,.top .workspace-mark{width:21px;height:21px}
  .top .actions,.nav{gap:0}
  .nav{flex:1;display:grid;grid-template-columns:repeat(4,minmax(max-content,1fr));padding:0 2px}
  .nav-item{
    position:relative;isolation:isolate;min-width:var(--control-height);padding:0 5px;
    border:0;background:none;font-size:var(--mobile-meta);
  }
  .nav-item.active,.nav-item:hover{background:none}
  .nav-item.active::before{
    content:"";position:absolute;z-index:-1;inset:7px 0;
    border:1px solid var(--accent-line);border-radius:inherit;background:var(--accent-bg);
  }
  .nav-item:focus-visible{outline-offset:-2px}
  .btn:not(.icon){padding-inline:7px}
  .btn,.dropdown-option,.card-menu-actions .btn{font-size:var(--mobile-meta);gap:4px}
  .btn{position:relative;isolation:isolate}
  .btn,.btn:hover:not(:disabled),.btn.dropdown-trigger,.btn.dropdown-trigger:hover:not(:disabled){
    background:none;border-color:transparent;
  }
  .btn::before{
    content:"";position:absolute;z-index:-1;inset:6px 0;border:1px solid var(--button-edge);
    border-radius:inherit;background:var(--button-fill);pointer-events:none;
  }
  .btn.icon::before{inset:6px}
  .card-menu-actions .btn::before,.draft-tab .tab::before{content:none}
  .ui-icon{width:14px;height:14px}
  .refresh-button .ui-icon{width:17px;height:17px}
  .dropdown-option,.card-menu-actions .btn{min-height:var(--control-height)}
  input:not([type=checkbox],[type=radio]),textarea:not(.editor-input),select{font-size:var(--mobile-input-size)}

  .page-heading{align-items:center;gap:var(--gap);margin-bottom:var(--mobile-section-gap)}
  .page-heading .heading-meta{margin-top:2px}
  .library-search-row{margin-bottom:var(--gap)}
  .search{min-height:var(--control-height);padding:0 0 0 var(--mobile-pad);gap:3px;border-block-width:0;box-shadow:inset 0 0 0 1px var(--edge)}
  .search input:not([type=checkbox],[type=radio]){min-height:var(--control-height);padding-inline:2px}
  .search-clear.btn{width:var(--control-height);flex:none}
  .desktop-copy{display:none}
  .mobile-copy{display:inline}
  .headline{
    display:grid;
    grid-template-columns:minmax(0,1fr) auto;
    gap:0 var(--gap);
    margin-bottom:var(--gap);
    padding:0 2px;
  }
  .library-heading{gap:3px}
  .library-heading h2{
    min-width:0;font-size:var(--mobile-text);overflow:hidden;
    display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;
  }
  .library-heading .refresh-button{margin-inline-start:auto}
  .library-filter-toggle{display:inline-flex}
  .library-filter-toggle.is-filtered{color:var(--lime)}
  .library-filter-toggle[aria-expanded="true"] .ui-icon,
  .language-panel-toggle[aria-expanded="true"] .ui-icon{transform:rotate(180deg)}
  .library-controls{
    grid-column:1/-1;
    display:grid;
    grid-template-columns:repeat(2,minmax(0,1fr));
    align-items:start;
    padding:var(--mobile-pad) 4px;
    border-top:1px solid var(--line);
  }
  .library-filter-toggle[aria-expanded="false"]+.library-controls{display:none}
  .library-controls .dropdown-trigger,.library-tag-picker{width:100%}
  .library-controls .facet-popover{inset-inline:0;width:100%;max-width:none}
  .library-controls .reset-filters{justify-self:start}
  .library-controls .language-panel{padding:0;border:0;background:none;position:relative}
  .language-panel h2,.language-panel-toggle[aria-expanded="false"]+.facet-panel-body{display:none}
  .language-panel-toggle{display:flex;width:100%;justify-content:space-between}
  .language-panel.is-filtered>.language-panel-toggle{color:var(--lime)}
  .language-panel .facet-panel-body{
    position:absolute;z-index:4;inset-inline-start:0;top:calc(100% + 6px);
    width:min(235px,72vw);padding:4px;border:1px solid var(--edge);
    border-radius:var(--radius);background:var(--raised);box-shadow:0 12px 28px #0008;
  }
  .language-panel .facet-options{max-height:min(230px,38dvh)}
  .grid,.language-layout,.form-grid{grid-template-columns:minmax(0,1fr);gap:var(--mobile-section-gap)}
  .card{gap:var(--gap);padding:var(--mobile-pad)}
  .card-header{gap:var(--gap)}
  .card-header .avatar{width:23px;height:23px}
  .card-header .flex-text{display:grid;align-content:center;min-height:var(--control-height);position:relative}
  .card-title{line-height:1.2;white-space:normal;overflow-wrap:anywhere}
  .card-title::before{content:"";position:absolute;inset:0}
  .card-file,.card-meta time{line-height:1.35}
  .preview{height:auto;min-height:42px;max-height:58px;padding-block:3px}
  .preview .line{height:13px;line-height:13px}
  .card-bottom{display:flex;align-items:center;flex-wrap:wrap;gap:0 var(--gap);border-top:1px solid var(--line)}
  .card-actions{gap:2px;padding-top:0;border-top:0;margin-inline-start:auto}
  .card-stat{min-width:var(--control-height)}
  .card-foot{flex:1 1 auto;row-gap:0}
  .pill,.tag-chip{padding:2px 6px}
  button.tag-chip{position:relative;isolation:isolate;min-height:var(--control-height);background:none;border-color:transparent}
  button.tag-chip::before{
    content:"";position:absolute;inset:9px -1px;z-index:-1;
    border:1px solid var(--tag-line);border-radius:inherit;background:var(--tag-bg);
  }
  button.tag-chip:is(:hover,[aria-pressed="true"]){background:none;border-color:transparent}
  button.tag-chip:is(:hover,[aria-pressed="true"])::before{border-color:var(--accent-line);background:var(--accent-bg)}
  .empty,.pending,.notice{padding:var(--mobile-pad)}
  .empty{padding-block:10px}
  .pager{margin-top:var(--mobile-section-gap)}

  .detail-nav{padding-bottom:var(--gap)}
  .detail-title,.editor-title{padding:0 var(--mobile-pad);gap:var(--gap)}
  .detail-heading{gap:var(--gap);flex:1 1 132px}
  .detail-heading h1{font-size:var(--mobile-title)}
  .editor-title{flex-wrap:nowrap;min-height:var(--control-height)}
  .editor-title>.pill{flex:none}
  .editor-title .rename-title{min-height:var(--control-height)}
  .window-dots{display:none}
  .editor-head,.tabs{padding:0 2px;gap:2px}
  .editor-head .tabs{flex-basis:0}
  .tab,.draft-tab{max-width:min(182px,56vw)}
  .tab{font-size:11px}
  .draft-tab,.draft-tab.active{position:relative;isolation:isolate;background:none;border-color:transparent}
  .draft-tab::before{
    content:"";position:absolute;z-index:-1;inset:6px 0;
    border:1px solid transparent;border-radius:inherit;background:var(--surface);
  }
  .draft-tab.active::before{border-color:var(--accent-line);background:var(--accent-bg)}
  .draft-tab .draft-tab-remove{--control-height:44px}
  .draft-tab .tab{min-height:var(--control-height)}
  .draft-tab-add{position:sticky;inset-inline-end:0;z-index:1;flex:none;background:var(--raised)}
  .editor-tools,.draft-tools{justify-content:flex-end;margin-inline-start:auto;gap:1px;flex:none}
  .editor-head:has(.editor-tools>:nth-child(3)) .tabs,
  .draft-toolbar:has(.draft-tools .btn.preview-file:not([hidden]) + .rename-file) .tabs{flex-basis:100%}
  .wrap-control{width:var(--control-height)}
  .wrap-control span{display:none}
  .wrap-control .ui-icon{display:inline-block}
  .file-format{width:clamp(82px,23vw,108px)}
  .file-format .format-trigger{display:flex;width:100%}
  .format-trigger span{overflow:hidden;text-overflow:ellipsis}
  .file-format .format-search,.format-icon{display:none}
  .file-format:has(.format-popup:not([hidden])) .format-search{
    display:block;position:absolute;inset-inline-end:0;top:100%;
    z-index:5;width:210px;padding-inline:8px;
  }
  .file-format .format-popup{width:210px;top:calc(100% + var(--control-height) + 3px)}
  .edit-surface{--inset:6px;--edit-font:13px;--edit-line-height:17px}
  .edit-surface:focus-within,.edit-surface:has(.editor-input:active){--edit-font:var(--mobile-input-size);--edit-line-height:20px}
  .edit-surface.numbered{--gutter:30px}
  .editor-input,.edit-highlight.source,.edit-gutter{font-size:var(--edit-font);line-height:var(--edit-line-height);padding-block:6px}
  .edit-line{min-height:var(--edit-line-height)}
  .editor-input,.edit-preview{min-height:clamp(124px,23svh,192px)}
  .source.detail-source{--line-step:16px;min-height:82px;padding-block:4px;font-size:12px}
  .source.detail-source .line>.number{margin-right:6px}
  .detail-editor .rendered-md{min-height:82px}
  .editor-footer,.editor-notice{padding:3px var(--mobile-pad)}
  .editor-footer{line-height:var(--mobile-leading)}
  .detail-foot{padding-block:var(--gap);gap:var(--gap)}
  .detail-foot .account-link{min-height:var(--control-height)}
  .detail-foot .avatar{width:24px;height:24px}
  .action-rail{gap:3px}
  .gist-comments,.draft-settings,.edit-controls{margin-top:var(--mobile-section-gap)}
  .gist-comments,.rendered-md,.draft-settings .form-grid{padding:var(--mobile-pad)}
  .rendered-md{line-height:1.45}
  .rendered-md img{max-width:100%;height:auto}
  .draft-settings summary{padding:0 var(--mobile-pad);gap:var(--gap)}
  .visibility-field,.field{gap:var(--gap)}
  .draft-visibility{padding:0;border:0;background:none}
  .visibility-segment{position:relative;isolation:isolate;min-height:var(--control-height);padding:0 8px}
  .visibility-option input:checked+.visibility-segment{border-color:transparent;background:none}
  .visibility-option input:checked+.visibility-segment::before{
    content:"";position:absolute;z-index:-1;inset:6px 0;border:1px solid var(--accent-line);
    border-radius:inherit;background:var(--accent-bg);
  }
  .tag-entry input:not([type=checkbox],[type=radio]){min-height:var(--control-height)}
  :is(.share-dialog,.confirm-dialog){padding:var(--mobile-section-gap)}
  .share-dialog:has(#share-type[open]){overflow:auto}
  .share-controls #share-type .dropdown-panel{position:static;margin-top:4px}
  .share-controls{margin-block:var(--mobile-pad)}
  .share-value input{font-size:var(--mobile-input-size)}
  .confirm-dialog .actions{margin-top:var(--mobile-section-gap)}
  .toast{right:var(--mobile-gutter-end);bottom:calc(4px + env(safe-area-inset-bottom))}
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, onClick, className = 'btn') {
    const node = element('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function setWordWrap(value) {
    wordWrapChanged = true;
    if (state.wordWrap === value) return;
    state.wordWrap = value;
    syncWordWrap?.();
  }

  function wordWrapButton(editor, updateEditor) {
    const toggle = button('', async () => {
      setWordWrap(!state.wordWrap);
      try {
        await platform.writeSetting(wordWrapSetting, state.wordWrap);
      } catch {
        inform('无法保存换行设置');
      }
    }, 'btn ghost wrap-control');
    toggle.append(icon('wrap'), element('span', '', '换行'));
    toggle.setAttribute('aria-label', '换行');
    toggle.title = '换行';
    syncWordWrap = () => {
      toggle.setAttribute('aria-pressed', String(state.wordWrap));
      editor.classList.toggle('word-wrap', state.wordWrap);
      updateEditor?.();
    };
    return toggle;
  }

  const iconPaths = {
    wrap: 'M3 6h18M3 12h14a3 3 0 0 1 0 6h-5m3-3-3 3 3 3M3 18h5',
    search: 'm21 21-4.3-4.3M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
    check: 'm5 12 4 4L19 6',
    close: 'm6 6 12 12M18 6 6 18', plus: 'M12 5v14M5 12h14',
    left: 'm15 6-6 6 6 6', right: 'm9 6 6 6-6 6', down: 'm6 9 6 6 6-6',
    back: 'M19 12H5m7-7-7 7 7 7',
    more: 'M12 5h.01M12 12h.01M12 19h.01',
    refresh: 'M19.6 16.7A8.7 8.7 0 1 1 20.5 9.1M20.5 3.5v5.6h-5.6',
    share: 'M12 15V3m-4 4 4-4 4 4M6 11H4v9h16v-9h-2',
    edit: 'm14 6 4 4M4 20l4.5-.9L20 7.6 16.4 4 5 15.5 4 20Z',
    star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-3-5.5 3 1-6.2L3 9.6l6.2-.9L12 3Z',
    fork: 'M8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm12 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-6 13a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM6 8v1a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V8m-6 4v5',
    comment: 'M21 15a2 2 0 0 1-2 2H9l-5 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2Z',
    download: 'M12 4v11m-4-4 4 4 4-4M5 16v4h14v-4',
    history: 'M4 11a8 8 0 1 1 2 6M4 6v5h5m3-3v5l3 2',
  };

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ui-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', name === 'more' ? '3' : '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', iconPaths[name]);
    svg.append(path);
    return svg;
  }

  function iconButton(name, label, onClick, className = 'btn ghost icon') {
    const control = button('', onClick, className);
    control.append(icon(name));
    control.title = label;
    control.setAttribute('aria-label', label);
    return control;
  }

  function withIcon(control, name) {
    control.prepend(icon(name));
    return control;
  }

  function visibilityPill(isPublic) {
    return pill(publicLabel(isPublic), isPublic ? 'visibility' : 'visibility secret');
  }

  function link(text, href, className = 'btn') {
    const node = element('a', className, text);
    node.href = sameSite(href).href;
    node.target = '_blank';
    node.rel = 'noopener';
    return node;
  }

  function pill(text, kind = '') {
    return element('span', 'pill ' + kind, text);
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(date) : '';
  }

  function titleOf(item) {
    return item.title || item.filename || item.files?.[0]?.name || '未命名 Gist';
  }

  function publicLabel(isPublic) {
    return isPublic ? '公开' : 'Secret';
  }

  const workspaceName = 'Gist 工作台';
  const workspaceIconUrl = '__GIST_ICON__';

  function workspaceIcon() {
    const img = element('img', 'workspace-mark');
    img.alt = '';
    img.src = workspaceIconUrl;
    return img;
  }

  const compactLayout = matchMedia('(max-width: 550px)');
  const style = new CSSStyleSheet();
  style.replaceSync(styles);
  shadow.adoptedStyleSheets = [style];
  const workspaceLauncher = globalThis.gistWorkspaceLauncher.mount(shadow, {
    open: toggleWorkspace,
    create: () => openWorkspace('create'),
  });
  workspaceLauncher.setOpen(false);
  const dialog = element('dialog');
  dialog.setAttribute('aria-label', workspaceName);
  const topWrap = element('div', 'top-wrap');
  const top = element('header', 'shell top');
  const brand = login ? button('', () => setScope('language'), 'identity') : element('div', 'identity');
  if (login) {
    brand.setAttribute('aria-label', 'Gist 工作台，返回代码库');
    brand.title = '返回代码库';
  }
  brand.append(workspaceIcon(), element('span', 'brand', workspaceName));
  const nav = element('nav', 'nav');
  nav.setAttribute('aria-label', '工作台导航');
  const topActions = element('div', 'actions');
  top.append(brand, nav, topActions);
  topWrap.append(top);
  const main = element('main', 'shell content');
  const workspaceClose = iconButton('close', '关闭 Gist 工作台', closeWorkspace, 'btn ghost icon workspace-close');
  const toast = element('div', 'toast');
  toast.hidden = true;
  toast.setAttribute('role', 'status');
  dialog.append(topWrap, main, toast);
  shadow.append(dialog);

  let toastTimeout;
  let confirmation;
  function inform(message) {
    clearTimeout(toastTimeout);
    toast.textContent = message;
    toast.hidden = false;
    toastTimeout = setTimeout(() => { toast.hidden = true; }, 3200);
  }

  function confirmAction({ title, message, label, action, working, success, trigger = shadow.activeElement }) {
    if (!state.open || confirmation?.open || state.saving || state.actionPending) return;
    const prompt = element('dialog', 'confirm-dialog');
    const heading = element('h2', '', title);
    heading.id = 'confirm-heading';
    const description = element('p', 'heading-meta', message);
    description.id = 'confirm-description';
    prompt.setAttribute('aria-labelledby', heading.id);
    prompt.setAttribute('aria-describedby', description.id);
    const status = element('p', 'heading-meta');
    status.setAttribute('role', 'status');
    status.hidden = true;
    const cancel = button('取消', () => prompt.close(), 'btn ghost');
    cancel.autofocus = true;
    const approve = button(label, async event => {
      if (!event.isTrusted || !prompt.open || state.actionPending) return;
      if (!working) {
        prompt.close('confirmed');
        action();
        return;
      }
      state.actionPending = true;
      cancel.disabled = approve.disabled = true;
      status.hidden = false;
      status.classList.remove('notice');
      status.textContent = working;
      try {
        await action();
        prompt.close('confirmed');
        inform(success);
      } catch (error) {
        status.classList.add('notice');
        status.textContent = error.message;
      } finally {
        state.actionPending = false;
        cancel.disabled = approve.disabled = false;
      }
    }, 'btn danger');
    const actions = element('div', 'actions');
    actions.append(cancel, approve);
    prompt.append(heading, description, status, actions);
    prompt.addEventListener('cancel', event => {
      event.stopPropagation();
      if (state.actionPending) event.preventDefault();
    });
    prompt.addEventListener('close', () => {
      prompt.remove();
      if (confirmation === prompt) confirmation = undefined;
      if (prompt.returnValue !== 'confirmed') trigger?.focus({ preventScroll: true });
    });
    dialog.append(prompt);
    confirmation = prompt;
    prompt.showModal();
  }

  function workspaceOpenKey() {
    const entry = window.navigation?.currentEntry;
    return entry ? 'gist-workspace-open:' + entry.key : '';
  }

  function rememberedWorkspaceEntry() {
    const key = workspaceOpenKey();
    if (key) {
      try {
        const entry = sessionStorage.getItem(key);
        if (entry !== null) return entry === '1' ? 'current' : (entry === '0' ? null : entry);
      } catch {}
    }
    return history.state?.gistWorkspaceEntry || (history.state?.gistWorkspaceOpen ? 'current' : null);
  }

  function rememberWorkspaceEntry(destination) {
    const key = workspaceOpenKey();
    if (key) {
      try {
        sessionStorage.setItem(key, destination || '0');
        return;
      } catch {}
    }
    history.replaceState({ ...history.state, gistWorkspaceEntry: destination, gistWorkspaceOpen: Boolean(destination) }, '');
  }

  let restoreTabIdentity;
  let workspaceViewport;

  function placeLibraryLanguage() {
    const panel = main.querySelector('.language-panel');
    if (!panel) return;
    const destination = main.querySelector(compactLayout.matches ? '.library-controls' : '.language-layout');
    if (panel.parentElement !== destination) destination.prepend(panel);
  }

  compactLayout.addEventListener('change', () => {
    if (!state.open) return;
    placeLibraryLanguage();
  });

  function showWorkspaceTabIdentity() {
    const head = document.head;
    const icon = element('link');
    icon.rel = 'icon';
    icon.type = 'image/png';
    icon.href = workspaceIconUrl;
    const nativeIcons = new Map();
    let titleNode;
    let nativeTitle;

    function update() {
      const currentTitle = head.querySelector(':scope > title');
      if (currentTitle !== titleNode || currentTitle?.textContent !== workspaceName) {
        nativeTitle = currentTitle?.textContent;
        document.title = workspaceName;
        titleNode = head.querySelector(':scope > title');
      }
      for (const link of head.querySelectorAll('link[rel~="icon" i]')) {
        if (link === icon) continue;
        const original = link.getAttribute('rel');
        const inactive = original.split(/\s+/).filter(value => value.toLowerCase() !== 'icon').join(' ');
        nativeIcons.set(link, { original, inactive });
        link.setAttribute('rel', inactive);
      }
      if (icon.parentNode !== head) head.append(icon);
    }

    update();
    // GitHub can update the document head without reloading the userscript.
    const observer = new MutationObserver(update);
    observer.observe(head, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['rel'],
    });

    return () => {
      observer.disconnect();
      if (titleNode?.parentNode === head && titleNode.textContent === workspaceName) {
        if (nativeTitle === undefined) titleNode.remove();
        else titleNode.textContent = nativeTitle;
      }
      icon.remove();
      for (const [link, { original, inactive }] of nativeIcons) {
        if (link.getAttribute('rel') === inactive) link.setAttribute('rel', original);
      }
    };
  }

  function notifyWorkspaceState() {
    platform.notifyWorkspaceState();
  }

  function toggleWorkspace() {
    if (state.open) closeWorkspace({ restorePage: true });
    else openWorkspace();
  }

  function openWorkspace(destination = 'current', content = '') {
    if (state.open) {
      if (destination === 'create' && login) leaveDraft(() => newGist(false, content));
      return;
    }
    state.open = true;
    rememberWorkspaceEntry(destination);
    if (!document.head.querySelector('meta[name="viewport" i]')) {
      workspaceViewport = element('meta');
      workspaceViewport.name = 'viewport';
      workspaceViewport.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
      document.head.append(workspaceViewport);
    }
    workspaceLauncher.setOpen(true);
    dialog.append(workspaceLauncher.element);
    dialog.showModal();
    workspaceLauncher.place();
    restoreTabIdentity = showWorkspaceTabIdentity();
    if (login && destination === 'library') setScope('language');
    else if (login && destination === 'create') newGist(true, content);
    else openCurrentPage();
    notifyWorkspaceState();
  }

  function isStarredPath(path) {
    return path === '/starred' || path === starredPath.toLowerCase();
  }

  function openCurrentPage() {
    if (!login) {
      render();
      return;
    }
    const path = location.pathname.replace(/\/$/, '');
    if (!path) {
      setScope('language');
      return;
    }
    const gist = path.replace(/\/edit$/, '');
    const match = gist.match(gistPath);
    if (match) {
      const edit = path !== gist && match[1].toLowerCase() === login.toLowerCase();
      const selection = state.detail?.path === gist ? state.selection : 0;
      void openDetail(gist, null, { selection, hash: location.hash, edit });
      return;
    }
    const lowerPath = path.toLowerCase();
    if (isStarredPath(lowerPath)) {
      setScope('starred');
    } else if (lowerPath === discoverPath || lowerPath === '/search') {
      const params = new URLSearchParams(lowerPath === '/search' ? location.search : '');
      const sort = Object.keys(searchSorts).find(key => {
        const [, field, direction] = searchSorts[key];
        return field === params.get('s') && direction === params.get('o');
      });
      setScope('language', params.get('q') || '', sort || 'best');
    } else {
      setScope('mine');
    }
  }

  function isDirty() {
    if (!state.draft) return false;
    return JSON.stringify(state.draft) !== state.draftStart ||
      [...main.querySelectorAll('input.inline-filename')].some(edit => edit.value !== edit.defaultValue);
  }

  function leaveDraft(action) {
    if (state.saving || confirmation?.open) return;
    if (isDirty()) {
      confirmAction({
        title: '放弃未保存的修改？',
        message: '离开后，这次草稿中的修改会丢失。',
        label: '放弃修改',
        action,
      });
    } else action();
  }

  function nativeWorkspacePath() {
    if (state.view === 'edit') return state.draft.path ? state.draft.path + '/edit' : '/';
    if (state.view === 'detail') return state.detail.path + (state.detail.openInEditor ? '/edit' : '');
    if (state.scope === 'language') return discoverPath;
    return state.scope === 'starred' ? starredPath : profilePath;
  }

  function closeWorkspace({ restorePage = false } = {}) {
    leaveDraft(() => finishCloseWorkspace(restorePage));
  }

  function finishCloseWorkspace(restorePage) {
    const nativePath = login ? nativeWorkspacePath() : location.pathname;
    const currentPath = location.pathname.toLowerCase().replace(/\/$/, '') || '/';
    const samePage = currentPath === nativePath.toLowerCase() ||
      (nativePath === starredPath && isStarredPath(currentPath));
    if (state.view === 'library') state.libraryScroll = dialog.scrollTop;
    editorResizeObserver?.disconnect();
    syncWordWrap = undefined;
    stopPublicSearch();
    state.detailRequest++;
    state.open = false;
    if (state.draft) {
      state.draft = null;
      state.view = state.detail ? 'detail' : 'library';
      state.selection = state.detail ? state.previousSelection : 0;
    }
    rememberWorkspaceEntry(null);
    restoreTabIdentity?.();
    restoreTabIdentity = undefined;
    dialog.close();
    workspaceViewport?.remove();
    workspaceViewport = undefined;
    shadow.append(workspaceLauncher.element);
    workspaceLauncher.setOpen(false);
    workspaceLauncher.place();
    notifyWorkspaceState();
    if (!restorePage && !samePage) location.assign(nativePath);
    else workspaceLauncher.focus();
  }

  dialog.addEventListener('cancel', event => {
    if (event.target !== dialog) return;
    event.preventDefault();
    closeWorkspace();
  });

  dialog.addEventListener('click', event => {
    const path = event.composedPath();
    for (const menu of main.querySelectorAll('.pop-disclosure[open]')) {
      if (!path.includes(menu)) menu.open = false;
    }
    const language = main.querySelector('.language-panel');
    if (compactLayout.matches && language && !path.includes(language)) {
      language.querySelector('.language-panel-toggle').setAttribute('aria-expanded', 'false');
    }
  });

  window.addEventListener('beforeunload', event => {
    if (!isDirty() && !state.saving) return;
    event.preventDefault();
    event.returnValue = '';
  });

  platform.connectWorkspace({ toggle: toggleWorkspace, create: () => openWorkspace('create'), isOpen: () => state.open });


  function librarySource(scope) {
    return scope === 'starred' ? 'starred' : 'mine';
  }

  function renderLoadedLibrary() {
    if (libraryRenderFrame !== undefined || !state.open || state.view !== 'library') return;
    libraryRenderFrame = requestAnimationFrame(() => {
      libraryRenderFrame = undefined;
      if (state.open && state.view === 'library') renderLibraryResults();
    });
  }

  function syncLibrary(entry) {
    Object.assign(state, {
      items: entry?.items || [],
      loaded: Boolean(entry?.loaded),
      loading: Boolean(entry?.loading),
      error: entry?.error || '',
    });
  }

  function invalidateLibrary(scope) {
    for (const [source, entry] of libraryCache) {
      if (scope && source !== scope) continue;
      entry.controller.abort();
      libraryCache.delete(source);
    }
  }

  async function scanLibrary(entry) {
    const { scope, sort, controller } = entry;
    const { signal } = controller;
    const results = new Map();
    const seen = new Set();
    const enrichments = [];
    const isCurrent = () => scope === librarySource(state.scope) && libraryCache.get(scope) === entry && !usingPublicSearch();
    const publish = () => {
      entry.items = [...results.values()];
      entry.loaded = true;
      if (isCurrent()) {
        syncLibrary(entry);
        renderLoadedLibrary();
      }
    };
    let path = null;
    try {
      do {
        const result = await readLibrary(path, scope, sort, signal);
        signal.throwIfAborted();
        for (const item of result.items) if (!results.has(item.path)) results.set(item.path, item);
        publish();
        const multiFileItems = result.items.filter(item => item.fileCount > 1 && results.get(item.path) === item);
        if (multiFileItems.length) {
          enrichments.push(enrichListingItems(multiFileItems, signal).then(items => {
            if (signal.aborted) return;
            for (const item of items) results.set(item.path, item);
            publish();
          }));
        }
        path = result.next;
        if (!path || seen.has(path)) break;
        seen.add(path);
      } while (path);
    } catch (error) {
      if (!signal.aborted) entry.error = error.message;
    } finally {
      await Promise.all(enrichments);
      entry.loading = false;
      if (!signal.aborted && isCurrent()) {
        syncLibrary(entry);
        renderLoadedLibrary();
      }
    }
  }

  function loadLibrary({ force = false } = {}) {
    if (usingPublicSearch()) return;
    const scope = librarySource(state.scope);
    const sort = scope === 'starred' ? state.starredSort : state.personalSort;
    const previous = libraryCache.get(scope);
    const cached = previous?.sort === sort ? previous : null;
    if (!force && cached && !cached.error) {
      syncLibrary(cached);
      renderLoadedLibrary();
      return cached.promise;
    }
    previous?.controller.abort();
    const entry = {
      scope, sort, controller: new AbortController(), error: '',
      loading: true, items: cached?.items || [], loaded: Boolean(cached?.loaded),
    };
    libraryCache.set(scope, entry);
    syncLibrary(entry);
    renderLoadedLibrary();
    entry.promise = scanLibrary(entry);
    return entry.promise;
  }

  function usingPublicSearch() {
    return state.scope === 'language' && Boolean(state.publicQuery);
  }

  function refreshingLibrary() {
    return usingPublicSearch() ? Boolean(publicSearch?.loading) : state.loading;
  }

  function libraryFilterQuery() {
    const query = state.query.trim();
    return usingPublicSearch() && query === state.publicQuery ? '' : query;
  }

  function refiningPublicSearch() {
    return usingPublicSearch() &&
      Boolean(libraryFilterQuery() || state.tag || state.languages.length);
  }

  function stopPublicSearch() {
    clearTimeout(refineTimer);
    refineTimer = undefined;
    if (!publicSearch) return;
    publicSearch.controller.abort();
    publicSearch = undefined;
  }

  function libraryItems() {
    if (!usingPublicSearch()) return state.items;
    if (!publicSearch) return [];
    if (!refiningPublicSearch()) return publicSearch.results.get(publicSearch.page)?.items || [];
    const items = new Map();
    const pages = [...publicSearch.results.entries()].sort(([first], [second]) => first - second);
    for (const [, result] of pages) {
      for (const item of result.items) {
        if (state.languages.length && !result.enriched && item.fileCount > 1) continue;
        if (!items.has(item.path)) items.set(item.path, item);
      }
    }
    return [...items.values()];
  }

  async function readPublicPage(request, page, includeFileDetails) {
    if (!request.results.has(page) && !request.pending.has(page)) {
      const url = sameSite('/search');
      url.searchParams.set('q', request.query);
      const [, key, order] = searchSorts[request.sort] || searchSorts.best;
      if (key) {
        url.searchParams.set('s', key);
        url.searchParams.set('o', order);
      }
      if (page > 1) url.searchParams.set('p', page);
      const { signal } = request.controller;
      const pending = requestPage(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) })
        .then(({ doc, url: responseUrl }) => {
          signal.throwIfAborted();
          if (responseUrl.pathname !== '/search') throw new Error('GitHub 未返回搜索结果。');
          const items = [...doc.querySelectorAll('.gist-snippet')].map(listingItem).filter(item => item?.isPublic);
          const count = [...doc.querySelectorAll('h2, h3')]
            .map(node => node.textContent.trim().match(/^([\d,]+) gist results?$/i)).find(Boolean);
          if (count) request.total = Number(count[1].replace(/,/g, ''));
          const marker = doc.querySelector('.pagination [data-total-pages]');
          request.pages = Number(marker?.dataset.totalPages) || request.pages;
          const result = { items, enriched: items.every(item => item.fileCount <= 1) };
          request.results.set(page, result);
          return result;
        }).finally(() => request.pending.delete(page));
      request.pending.set(page, pending);
    }
    const result = request.results.get(page) || await request.pending.get(page);
    if (includeFileDetails && !result.enriched) {
      result.details ||= enrichListingItems(result.items, request.controller.signal, true)
        .then(items => { result.items = items; result.enriched = true; });
      await result.details;
    }
    return result;
  }

  function renderPublicResults(request) {
    if (request === publicSearch && state.open && state.view === 'library') renderLibraryResults();
  }

  function refinePublicResults() {
    clearTimeout(refineTimer);
    refineTimer = undefined;
    const request = publicSearch;
    if (!request || !refiningPublicSearch() || request.scanning || request.loading || request.error) return;
    const morePages = request.results.size < request.pages;
    const needsDetails = state.languages.length && [...request.results.values()].some(result => !result.enriched);
    if (!morePages && !needsDetails) return;
    refineTimer = setTimeout(() => {
      refineTimer = undefined;
      void scanPublicResults();
    }, 150);
    renderLoadedLibrary();
  }

  async function scanPublicResults() {
    const request = publicSearch;
    if (!request || !refiningPublicSearch() || request.scanning || request.loading || request.error) return;
    request.scanning = true;
    request.refineError = '';
    renderLoadedLibrary();
    let prefetched;
    try {
      while (request === publicSearch && refiningPublicSearch()) {
        const needsDetails = state.languages.length > 0;
        let page = 1;
        while (page <= request.pages) {
          const result = request.results.get(page);
          if (!result || (needsDetails && !result.enriched)) break;
          page++;
        }
        if (page > request.pages) break;
        const result = await (prefetched?.page === page ? prefetched.promise : readPublicPage(request, page, false));
        prefetched = null;
        if (request === publicSearch && state.languages.length && !result.enriched) {
          // Keep at most one search page ahead while the active page's languages are read.
          if (page < request.pages && !request.results.has(page + 1)) {
            const promise = readPublicPage(request, page + 1, false);
            void promise.catch(() => {}); // Later awaited if the user keeps this filter.
            prefetched = { page: page + 1, promise };
          }
          await readPublicPage(request, page, true);
        }
        if (request === publicSearch && refiningPublicSearch()) renderLoadedLibrary();
      }
    } catch (error) {
      if (!request.controller.signal.aborted) request.refineError = error.message;
    } finally {
      request.scanning = false;
      if (request === publicSearch) renderLoadedLibrary();
    }
  }

  async function startPublicSearch(page = 1, { focusPage = false, reuse = false } = {}) {
    if (!reuse || !publicSearch) {
      stopPublicSearch();
      publicSearch = {
        query: state.publicQuery, sort: state.publicSort, page, total: null, pages: 1,
        results: new Map(), pending: new Map(), controller: new AbortController(),
      };
    }
    const request = publicSearch;
    const load = Symbol();
    request.activeLoad = load;
    request.page = page;
    request.loading = true;
    request.error = '';
    renderPublicResults(request);
    let loaded = false;
    try {
      await readPublicPage(request, page, false);
      loaded = true;
    } catch (error) {
      if (!request.controller.signal.aborted && request.activeLoad === load) request.error = error.message;
    } finally {
      if (request === publicSearch && request.activeLoad === load) {
        request.loading = false;
        renderPublicResults(request);
        if (focusPage && state.view === 'library') shadow.getElementById('page-' + page)?.focus({ preventScroll: true });
        void refinePublicResults();
      }
    }
    if (loaded && request === publicSearch && request.activeLoad === load) {
      await readPublicPage(request, page, true);
      if (request === publicSearch && request.activeLoad === load) renderLoadedLibrary();
    }
  }

  function avatar(url, owner = login) {
    const img = element('img', 'avatar');
    img.alt = owner ? '@' + owner : '';
    const fallback = owner && owner.toLowerCase() === login?.toLowerCase() ? avatarUrl :
      'https://github.com/' + encodeURIComponent(owner || 'ghost') + '.png?size=80';
    const src = URL.parse(url || fallback, location.origin);
    img.src = src?.protocol === 'https:' && /(^|\.)github(?:usercontent)?\.com$/i.test(src.hostname) ? src.href : fallback;
    return img;
  }

  function setScope(scope, query, sort) {
    leaveDraft(() => openScope(scope, query, sort));
  }

  function openScope(scope, query, sort) {
    const changed = scope !== state.scope;
    if (changed) {
      mobileFiltersExpanded = false;
      stopPublicSearch();
      Object.assign(state, {
        scope, query: '', publicQuery: '',
        tag: '', visibility: 'all', languages: [], publicSort: 'best',
        page: 1, libraryScroll: 0,
      });
    }
    if (query !== undefined || (scope === 'language' && state.publicQuery)) {
      stopPublicSearch();
      state.publicQuery = query?.trim() || '';
      state.query = state.publicQuery;
      state.publicSort = sort || 'best';
      state.page = 1;
      state.libraryScroll = 0;
    }
    toLibrary();
  }

  function renderTop() {
    if (!workspaceClose.isConnected) {
      if (login) {
        const create = button('创建', () => leaveDraft(() => newGist()), 'nav-item');
        const library = button('代码库', () => setScope('language'), 'nav-item');
        const mine = button('我的 Gist', () => setScope('mine'), 'nav-item');
        const starred = button('我的收藏', () => setScope('starred'), 'nav-item');
        nav.append(create, library, mine, starred);
        const account = link('', profilePath, 'account-link');
        account.setAttribute('aria-label', '打开 GitHub Gist 个人页');
        account.title = '@' + login;
        account.append(avatar(), element('span', 'account-name', '@' + login));
        topActions.prepend(account);
      }
      topActions.append(workspaceClose);
    }
    const active = state.view === 'edit' ? (state.draft?.path ? '' : 'create') : state.scope;
    [...nav.children].forEach((control, index) => {
      const current = ['create', 'language', 'mine', 'starred'][index] === active;
      control.classList.toggle('active', current);
      if (current) control.setAttribute('aria-current', 'page');
      else control.removeAttribute('aria-current');
    });
  }

  function render() {
    renderTop();
    editorResizeObserver?.disconnect();
    syncWordWrap = undefined;
    main.replaceChildren();
    if (!login) {
      main.append(element('h1', '', '我的 Gist'), element('p', 'empty', '登录 GitHub Gist 后重新打开工作台。'));
      return;
    }
    if (state.view === 'library') {
      renderLibrary();
      dialog.scrollTop = state.libraryScroll;
      return;
    }
    if (state.view === 'detail') renderDetail();
    if (state.view === 'edit') renderEditor();
    dialog.scrollTop = 0;
  }


  function renderLibrary() {
    const byLanguage = state.scope === 'language';
    const remote = usingPublicSearch();
    const starred = state.scope === 'starred';
    const pageTitle = byLanguage ? '代码库' : state.scope === 'starred' ? '我的收藏' : '我的 Gist';
    const intro = byLanguage ? '按语言整理我的 Gist，也可以用关键词搜索 GitHub 上的公开 Gist。' :
      state.scope === 'starred' ? '查找你收藏过的代码片段、文档和提示词。' : '查找和管理你创建的代码片段、文档和提示词。';
    const pageHeader = element('div', 'page-heading');
    const caption = element('div');
    const description = element('p', 'heading-meta');
    if (byLanguage) description.append(element('span', 'desktop-copy', intro),
      element('span', 'mobile-copy', '按语言浏览我的 Gist，也可以搜索公开 Gist。'));
    else description.textContent = intro;
    caption.append(element('h1', '', pageTitle), description);
    pageHeader.append(caption);
    const header = element('div', 'headline');
    const heading = element('div', 'library-heading');
    const summary = element('span', 'heading-meta');
    summary.id = 'library-count';
    const title = element('h2', '', byLanguage ? '我的 Gist' : '全部结果');
    if (byLanguage) title.id = 'code-library-heading';
    heading.append(title, summary);

    const controls = element('div', 'library-controls');
    controls.id = 'library-controls';
    const filterToggle = button('', () => {
      mobileFiltersExpanded = !mobileFiltersExpanded;
      filterToggle.setAttribute('aria-expanded', String(mobileFiltersExpanded));
    }, 'btn dropdown-trigger library-filter-toggle');
    filterToggle.setAttribute('aria-controls', controls.id);
    filterToggle.setAttribute('aria-expanded', String(mobileFiltersExpanded));
    filterToggle.append(element('span', '', '筛选'), icon('down'));
    controls.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !compactLayout.matches || !mobileFiltersExpanded) return;
      event.preventDefault();
      event.stopPropagation();
      mobileFiltersExpanded = false;
      filterToggle.setAttribute('aria-expanded', 'false');
      filterToggle.focus({ preventScroll: true });
    });
    const search = element('div', 'search');
    search.setAttribute('role', 'search');
    const query = element('input');
    query.type = 'search';
    query.id = 'library-query';
    query.value = state.query;
    const discover = button('', () => {
      const text = query.value.trim();
      if (!text) return;
      const alreadySearching = usingPublicSearch();
      state.publicQuery = text;
      state.query = query.value;
      state.page = 1;
      if (!alreadySearching) {
        state.visibility = 'all';
        state.publicSort = 'best';
        state.libraryScroll = 0;
        render();
      }
      void startPublicSearch();
      shadow.getElementById('library-query').focus({ preventScroll: true });
    }, 'btn');
    discover.id = 'discover-gist';
    discover.setAttribute('aria-label', '搜索公开 Gist');
    discover.append(element('span', 'desktop-copy', '搜索公开 Gist'), element('span', 'mobile-copy', '公开搜索'));
    discover.title = '用当前关键词搜索 GitHub 的公开 Gist';
    function updateQuery() {
      if (query.value === state.query) return;
      state.query = query.value;
      state.page = 1;
      renderLibraryResults();
      void refinePublicResults();
    }
    query.addEventListener('input', event => { if (!event.isComposing) updateQuery(); });
    query.addEventListener('compositionend', updateQuery);
    const refresh = iconButton('refresh', '刷新结果', () => {
      if (refreshingLibrary()) return;
      if (usingPublicSearch()) void startPublicSearch(publicSearch?.page);
      else void loadLibrary({ force: true });
    }, 'btn ghost icon refresh-button');
    refresh.id = 'library-refresh';
    refresh.removeAttribute('title');
    search.append(icon('search'), query);
    const clear = iconButton('close', '清除搜索', () => {
      if (usingPublicSearch()) {
        stopPublicSearch();
        Object.assign(state, {
          query: '', publicQuery: '', page: 1, libraryScroll: 0,
          tag: '', visibility: 'all', languages: [], publicSort: 'best',
        });
        toLibrary();
        shadow.getElementById('library-query').focus({ preventScroll: true });
        return;
      }
      query.value = '';
      updateQuery();
      query.focus({ preventScroll: true });
    }, 'btn ghost icon search-clear');
    clear.id = 'library-query-clear';
    search.append(clear);
    const visibility = remote ? null : libraryFilterMenu('library-visibility', '类型', [
      ['all', '全部'], ['public', '公开'], ['secret', 'Secret'],
    ], state.visibility, value => {
      state.visibility = value;
      state.page = 1;
      renderLibraryResults();
    });
    if (visibility) controls.append(visibility.menu);
    const sortOptions = Object.entries(remote ? searchSorts : librarySorts)
      .map(([key, [label]]) => [key, label]);
    const currentSort = remote ? state.publicSort : starred ? state.starredSort : state.personalSort;
    const sort = libraryFilterMenu('library-sort', '排序', sortOptions, currentSort, value => {
      state.page = 1;
      if (remote) {
        state.publicSort = value;
        void startPublicSearch();
      } else {
        if (starred) state.starredSort = value;
        else state.personalSort = value;
        void loadLibrary();
      }
    });
    controls.append(sort.menu);
    const { field: tagPicker, search: tag } = libraryTagPicker();
    const reset = button('清除筛选', () => {
      Object.assign(state, { tag: '', visibility: 'all', languages: [], page: 1 });
      visibility?.setValue('all');
      tag.value = '';
      renderLibraryResults();
      void refinePublicResults();
      query.focus({ preventScroll: true });
    }, 'btn ghost reset-filters');
    reset.id = 'library-reset-filters';
    controls.append(tagPicker, reset);
    const language = languageFacet(byLanguage);
    if (!byLanguage) {
      controls.prepend(language);
      const current = location.pathname.replace(/\/$/, '').match(gistPath);
      if (current) pageHeader.append(button('此页 Gist', () => openDetail(current[0])));
    }
    heading.append(refresh);
    header.append(heading, filterToggle, controls);
    const results = element('div');
    results.id = 'library-results';
    const searchRow = element('div', 'library-search-row');
    searchRow.append(search);
    if (byLanguage) searchRow.append(discover);
    main.append(pageHeader, searchRow);
    if (byLanguage) {
      const shell = element('div', 'language-layout');
      const content = element('div', 'language-results');
      content.append(header, results);
      shell.append(language, content);
      main.append(shell);
      placeLibraryLanguage();
    } else {
      main.append(header, results);
    }
    renderLibraryResults();
  }

  function libraryFilterMenu(id, label, options, value, onChange) {
    const menu = element('details', 'facet-menu library-filter-menu');
    menu.id = id;
    const trigger = element('summary', 'btn disclosure dropdown-trigger');
    trigger.setAttribute('aria-haspopup', 'menu');
    const caption = element('span');
    const current = element('span');
    caption.append(element('span', 'library-filter-trigger-label', label + '：'), current);
    trigger.append(caption, icon('down'));
    const panel = element('div', 'facet-popover dropdown-panel');
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', label);
    let selected;
    const controls = options.map(([key, text]) => {
      const choice = button('', () => {
        menu.open = false;
        trigger.focus({ preventScroll: true });
        if (key === value) return;
        setValue(key);
        onChange(key);
      }, 'facet-option dropdown-option');
      choice.tabIndex = -1;
      choice.setAttribute('role', 'menuitemradio');
      choice.append(icon('check'), text);
      return choice;
    });
    function setValue(next) {
      value = next;
      selected = options.findIndex(([key]) => key === value);
      current.textContent = options[selected][1];
      controls.forEach((choice, index) => choice.setAttribute('aria-checked', String(index === selected)));
    }
    panel.append(...controls);
    menu.append(trigger, panel);
    dismissibleDisclosure(menu);
    menu.addEventListener('toggle', () => {
      if (menu.open && shadow.activeElement === trigger) controls[selected].focus({ preventScroll: true });
    });
    menu.addEventListener('focusout', event => {
      if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
    });
    menu.addEventListener('keydown', event => {
      const { key } = event;
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
      event.preventDefault();
      const active = controls.indexOf(shadow.activeElement);
      let next;
      if (key === 'Home') next = 0;
      else if (key === 'End') next = controls.length - 1;
      else if (active === -1) next = selected;
      else next = (active + (key === 'ArrowDown' ? 1 : controls.length - 1)) % controls.length;
      menu.open = true;
      controls[next].focus({ preventScroll: true });
    });
    setValue(value);
    return { menu, setValue };
  }

  function libraryTagPicker() {
    const field = element('div', 'library-tag-picker');
    const search = element('input', 'library-tag-search dropdown-trigger');
    search.id = 'library-tag';
    search.type = 'search';
    search.placeholder = '搜索标签';
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.value = state.tag ? '#' + state.tag : '';
    search.setAttribute('aria-label', search.placeholder);
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-expanded', 'false');
    const magnifier = icon('search');
    magnifier.classList.add('library-tag-icon');
    const popup = element('div', 'dropdown-panel');
    popup.hidden = true;
    const list = element('div', 'dropdown-list');
    list.id = 'library-tag-options';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '标签建议');
    search.setAttribute('aria-controls', list.id);
    const empty = element('div', 'format-empty', '没有匹配的标签');
    empty.setAttribute('role', 'status');
    popup.append(list, empty);
    field.append(search, magnifier, popup);
    let tags = [];
    let active = null;
    let composing = false;

    function activate(option, reveal = false) {
      active?.removeAttribute('data-active');
      active = option;
      if (!active) {
        search.removeAttribute('aria-activedescendant');
        return;
      }
      active.setAttribute('data-active', '');
      search.setAttribute('aria-activedescendant', active.id);
      if (reveal) active.scrollIntoView({ block: 'nearest' });
    }

    function showMatches() {
      const query = tagKey(search.value);
      const activeTag = active?.dataset.tag;
      const matches = tags.filter(tag => tagKey(tag).includes(query));
      list.replaceChildren(...matches.map((tag, index) => {
        const value = '#' + tag;
        const option = element('div', 'dropdown-option', value);
        option.id = list.id + '-' + index;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(query === tagKey(tag)));
        option.dataset.tag = value;
        return option;
      }));
      empty.hidden = matches.length > 0;
      activate([...list.children].find(option => option.dataset.tag === activeTag) || null);
    }

    function open() {
      if (!popup.hidden) return;
      popup.hidden = false;
      search.setAttribute('aria-expanded', 'true');
      showMatches();
      list.scrollTop = 0;
    }

    function close() {
      popup.hidden = true;
      search.setAttribute('aria-expanded', 'false');
      activate(null);
    }

    function updateFilter() {
      const next = tagKey(search.value);
      if (next === state.tag) return false;
      state.tag = next;
      state.page = 1;
      renderLibraryResults();
      void refinePublicResults();
      return true;
    }

    function choose(option) {
      search.value = option.dataset.tag;
      close();
      updateFilter();
    }

    function edit() {
      activate(null);
      list.scrollTop = 0;
      if (shadow.activeElement === search) open();
      if (!updateFilter() && !popup.hidden) showMatches();
    }

    search.addEventListener('focus', open);
    search.addEventListener('click', open);
    search.addEventListener('blur', close);
    search.addEventListener('compositionstart', () => { composing = true; });
    search.addEventListener('compositionend', () => {
      composing = false;
      edit();
    });
    search.addEventListener('input', event => {
      if (!event.isComposing && !composing) edit();
    });
    list.addEventListener('mousedown', event => {
      if (event.target.closest('[role="option"]')) event.preventDefault();
    });
    list.addEventListener('click', event => {
      const option = event.target.closest('[role="option"]');
      if (option) choose(option);
    });
    search.addEventListener('keydown', event => {
      if (event.isComposing || composing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        open();
        const options = [...list.children];
        if (!options.length) return;
        const index = options.indexOf(active);
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const next = index < 0 ? (step > 0 ? 0 : options.length - 1) : (index + step + options.length) % options.length;
        activate(options[next], true);
      } else if (!popup.hidden && event.key === 'Enter') {
        event.preventDefault();
        if (active) choose(active);
        else close();
      } else if (!popup.hidden && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    });
    libraryTagSuggestions.set(search, values => {
      tags = values;
      if (!popup.hidden && !composing) showMatches();
    });
    return { field, search };
  }

  function languageFacet(byLanguage) {
    const panel = element(byLanguage ? 'aside' : 'details', byLanguage ? 'language-panel' : 'facet-menu');
    const heading = element(byLanguage ? 'h2' : 'summary', byLanguage ? '' : 'btn disclosure dropdown-trigger');
    if (!byLanguage) {
      heading.append(element('span'), icon('down'));
      dismissibleDisclosure(panel);
    } else heading.textContent = '编程语言';
    heading.id = 'language-facet-label';
    const body = element('div', byLanguage ? 'facet-panel-body' : 'facet-popover dropdown-panel');
    const search = element('input', 'facet-search');
    search.id = 'language-facet-search';
    search.type = 'search';
    search.placeholder = '搜索语言';
    search.setAttribute('aria-label', search.placeholder);
    search.addEventListener('input', renderLibraryResults);
    const options = element('div', 'facet-options dropdown-list');
    options.id = 'language-list';
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', '编程语言选项');
    body.append(search, options);
    panel.append(heading);
    if (byLanguage) {
      body.id = 'language-facet-body';
      const toggle = button('', () => {
        toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
      }, 'btn language-panel-toggle dropdown-trigger');
      toggle.id = 'language-facet-toggle';
      toggle.setAttribute('aria-controls', body.id);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.append(element('span', '', '编程语言'), icon('down'));
      panel.append(toggle);
      panel.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !compactLayout.matches || toggle.getAttribute('aria-expanded') !== 'true') return;
        event.preventDefault();
        event.stopPropagation();
        toggle.setAttribute('aria-expanded', 'false');
        toggle.focus({ preventScroll: true });
      });
    }
    panel.append(body);
    return panel;
  }

  function renderLanguageFacet(items, searching) {
    const options = shadow.getElementById('language-list');
    const search = shadow.getElementById('language-facet-search');
    const heading = shadow.getElementById('language-facet-label');
    const focusedLanguage = shadow.activeElement?.dataset.language;
    const scroll = options.scrollTop;
    const query = search.value.trim().toLowerCase().replace(/^\./, '');
    const counts = new Map();
    for (const item of items) {
      for (const language of item.languages) counts.set(language, (counts.get(language) || 0) + 1);
    }
    const selectedCount = state.languages.length;
    const label = selectedCount ? '编程语言 · ' + selectedCount : '编程语言';
    const trigger = shadow.getElementById('language-facet-toggle') || heading;
    trigger.firstElementChild.textContent = label;
    heading.parentElement.classList.toggle('is-filtered', selectedCount > 0);
    const clear = button('全部语言', () => {
      state.languages = [];
      state.page = 1;
      renderLibraryResults();
      void refinePublicResults();
    }, 'facet-option dropdown-option');
    clear.dataset.language = '';
    clear.setAttribute('aria-pressed', String(selectedCount === 0));
    clear.append(element('span', 'facet-count', String(items.length)));
    options.replaceChildren(clear);
    const formats = searching ? fileFormats.filter(({ name }) => counts.has(name))
      .sort((first, second) => counts.get(second.name) - counts.get(first.name)) : fileFormats;
    for (const { name, extensions } of formats) {
      if (!name.toLowerCase().includes(query) && !extensions.some(extension => extension.startsWith(query))) continue;
      const label = element('label', 'facet-option dropdown-option');
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.language = name;
      checkbox.checked = state.languages.includes(name);
      checkbox.addEventListener('change', () => {
        state.languages = checkbox.checked ? [...state.languages, name] : state.languages.filter(value => value !== name);
        state.page = 1;
        renderLibraryResults();
        void refinePublicResults();
      });
      const count = element('span', 'facet-count', String(counts.get(name) || 0));
      count.setAttribute('aria-hidden', 'true');
      label.append(checkbox, element('span', '', name), count);
      options.append(label);
    }
    if (options.childElementCount === 1) options.append(element('p', 'facet-empty', '没有匹配的语言'));
    options.scrollTop = scroll;
    if (focusedLanguage !== undefined) {
      [...options.querySelectorAll('[data-language]')].find(control => control.dataset.language === focusedLanguage)?.focus({ preventScroll: true });
    }
  }

  function renderLibraryResults() {
    const results = shadow.getElementById('library-results');
    if (!results) return;
    results.replaceChildren();

    const remote = usingPublicSearch();
    const visibility = remote ? 'all' : state.visibility;
    const refining = refiningPublicSearch();
    const items = libraryItems();
    const loading = remote ? !publicSearch || publicSearch.loading ||
      (refining && (publicSearch.scanning || refineTimer !== undefined)) : state.loading || (!state.loaded && !state.error);
    const error = remote ? publicSearch?.error : state.error;
    const refresh = shadow.getElementById('library-refresh');
    const refreshing = refreshingLibrary();
    refresh.setAttribute('aria-busy', String(refreshing));
    refresh.setAttribute('aria-disabled', String(refreshing));
    const title = shadow.getElementById('code-library-heading');
    if (title) title.textContent = remote ? 'GitHub 搜索「' + state.publicQuery + '」' : '我的 Gist';
    const query = shadow.getElementById('library-query');
    query.placeholder = remote ? '在结果中搜索' : '搜索标题、文件名、语言或标签';
    query.setAttribute('aria-label', remote ? '在结果中搜索' : '搜索 Gist');
    shadow.getElementById('library-reset-filters').hidden = !state.tag && !state.languages.length && visibility === 'all';
    const filterToggle = main.querySelector('.library-filter-toggle');
    const selectedFilters = state.languages.length + Number(Boolean(state.tag)) + Number(visibility !== 'all');
    filterToggle.firstElementChild.textContent = selectedFilters ? '筛选 · ' + selectedFilters : '筛选';
    filterToggle.classList.toggle('is-filtered', selectedFilters > 0);
    const discover = shadow.getElementById('discover-gist');
    if (discover) {
      const keyword = state.query.trim();
      const newKeyword = keyword !== state.publicQuery;
      discover.disabled = !keyword || (!newKeyword && Boolean(publicSearch?.loading));
      discover.classList.toggle('primary', Boolean(keyword) && newKeyword);
    }
    const clear = shadow.getElementById('library-query-clear');
    if (clear) clear.hidden = !state.query && !remote;

    const tags = new Map();
    for (const item of items) {
      for (const tag of item.tags) {
        const key = tagKey(tag) || tag;
        if (!tags.has(key)) tags.set(key, tag);
        if (key.includes('/')) {
          const group = key.split('/')[0];
          if (!tags.has(group)) tags.set(group, tag.split('/')[0]);
        }
      }
    }
    const updateTags = libraryTagSuggestions.get(shadow.getElementById('library-tag'));
    updateTags([...tags.values()].sort((a, b) => a.localeCompare(b, 'zh-CN')));
    const exactTag = tags.has(state.tag);

    const words = libraryFilterQuery().toLowerCase().split(/\s+/).filter(Boolean);
    const candidates = items.filter(item => {
      if (visibility !== 'all' && item.isPublic !== (visibility === 'public')) return false;
      if (state.tag && !item.tags.some(tag => {
        const key = tagKey(tag) || tag;
        return exactTag ? key === state.tag || key.startsWith(state.tag + '/') : key.includes(state.tag);
      })) return false;
      if (!words.length) return true;
      const searchText = [item.title, item.filename, ...item.languages, ...item.tags.flatMap(tag => [tag, '#' + tag]), remote ? item.preview : '']
        .join(' ').toLowerCase();
      return words.every(word => searchText.includes(word));
    });
    const searching = remote || words.length > 0;
    renderLanguageFacet(searching ? candidates : items, searching);
    const matches = state.languages.length ? candidates.filter(item =>
      item.languages.some(language => state.languages.includes(language))) : candidates;
    const count = shadow.getElementById('library-count');
    const serverPaging = remote && !refining;
    const total = serverPaging ? publicSearch?.total ?? matches.length : matches.length;
    count.textContent = (remote ? !error && (!loading || refining) : state.loaded) ? total + ' 条' : '';
    state.visiblePaths = matches.map(item => item.path);
    const pageSize = 12;
    const pages = serverPaging ? publicSearch?.pages || 1 : Math.max(1, Math.ceil(matches.length / pageSize));
    if (!serverPaging) state.page = Math.min(state.page, pages);
    const currentPage = serverPaging ? publicSearch?.page || 1 : state.page;

    if (error) {
      const message = element('p', 'notice', error);
      message.setAttribute('role', 'alert');
      results.append(message);
    }
    if (refining && publicSearch?.refineError) results.append(element('p', 'notice', '部分搜索结果加载失败。' + publicSearch.refineError));
    if (matches.length) {
      const grid = element('div', 'grid');
      const visible = serverPaging ? matches : matches.slice((currentPage - 1) * pageSize, currentPage * pageSize);
      for (const item of visible) grid.append(gistCard(item));
      results.append(grid);
    } else if (!loading && !error) {
      results.append(element('p', 'empty', remote || items.length ? '没有符合条件的 Gist。' :
        state.scope === 'starred' ? '还没有收藏的 Gist。' : '还没有 Gist。可以从顶部新建一条。'));
    }
    if (pages > 1) {
      const pager = element('nav', 'pager');
      pager.setAttribute('aria-label', '结果分页');
      const selectPage = page => {
        dialog.scrollTop = 0;
        if (serverPaging) void startPublicSearch(page, { focusPage: true, reuse: true });
        else {
          state.page = page;
          renderLibraryResults();
          shadow.getElementById('page-' + page)?.focus({ preventScroll: true });
        }
      };
      const addPage = (label, destination, disabled = false) => {
        const control = button(label, () => selectPage(destination));
        control.disabled = disabled;
        if (typeof label === 'number') {
          control.id = 'page-' + label;
          if (destination === currentPage) control.setAttribute('aria-current', 'page');
          control.setAttribute('aria-label', '第 ' + label + ' 页');
        } else {
          const previous = label === '‹';
          control.replaceChildren(icon(previous ? 'left' : 'right'));
          control.setAttribute('aria-label', previous ? '上一页' : '下一页');
        }
        pager.append(control);
      };
      addPage('‹', currentPage - 1, currentPage <= 1);
      const visiblePages = new Set([1, pages, currentPage, Math.max(1, currentPage - 1), Math.min(pages, currentPage + 1)]);
      let previous = 0;
      for (const page of [...visiblePages].sort((a, b) => a - b)) {
        if (previous && previous + 1 < page) pager.append(element('span', '', '…'));
        addPage(page, page);
        previous = page;
      }
      addPage('›', currentPage + 1, currentPage >= pages);
      results.append(pager);
    }
    if (loading) {
      const status = refining && (publicSearch?.scanning || refineTimer !== undefined) ?
        '正在筛选 GitHub 搜索结果…' : remote ? '正在搜索 GitHub Gist…' : '正在读取 Gist…';
      const pending = element('p', 'pending', status);
      pending.setAttribute('role', 'status');
      results.prepend(pending);
    }
  }

  function formatDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return formatDate(value);
    return new Intl.DateTimeFormat('sv-SE', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).format(date);
  }

  function gistCard(item) {
    const card = element('article', 'card');
    card.dataset.path = item.path;
    const header = element('div', 'card-header');
    const titles = element('div', 'flex-text');
    const title = button(titleOf(item), () => openDetail(item.path), 'card-title card-open');
    title.setAttribute('aria-label', '打开 ' + titleOf(item));
    title.title = titleOf(item);
    const filename = element('span', 'card-file', item.filename);
    filename.title = item.filename;
    const meta = element('div', 'card-meta');
    meta.append(filename);
    if (item.date) {
      const date = element('time', '', formatDate(item.date));
      date.dateTime = item.date;
      date.title = '创建于 ' + formatDateTime(item.date);
      meta.append(date);
    }
    titles.append(title, meta);
    header.append(avatar(item.avatar, item.owner), titles);

    const menuActions = [link('原始 Gist ↗', item.path), link('修订记录 ↗', item.path + '/revisions')];
    if (item.owner === login) menuActions.push(link('原生编辑 ↗', item.path + '/edit'));
    header.append(moreMenu(titleOf(item) + ' 操作', menuActions));

    const preview = button('', () => openDetail(item.path), 'card-preview');
    preview.tabIndex = -1;
    preview.setAttribute('aria-label', '查看 ' + titleOf(item));
    if (item.preview.trim()) preview.append(sourceBlock(item.preview, item.filename, true));
    else preview.append(element('span', 'preview preview-placeholder', '暂无代码预览，请打开 Gist 查看'));

    const tags = element('div', 'card-foot');
    tags.append(visibilityPill(item.isPublic));
    for (const language of item.languages) tags.append(pill(language, 'language'));
    for (const tag of item.tags.slice(0, 4)) {
      const key = tagKey(tag) || tag;
      const chip = button('#' + tag, () => {
        state.tag = state.tag === key ? '' : key;
        state.page = 1;
        const search = shadow.getElementById('library-tag');
        search.value = state.tag ? '#' + tag : '';
        renderLibraryResults();
        void refinePublicResults();
        const toggle = main.querySelector('.library-filter-toggle');
        (compactLayout.matches && !mobileFiltersExpanded ? toggle : search).focus({ preventScroll: true });
      }, 'tag-chip');
      chip.setAttribute('aria-pressed', String(state.tag === key));
      tags.append(chip);
    }
    const footer = element('div', 'card-actions');
    for (const [name, label, count, path] of [
      ['star', '收藏', item.stars, '/stargazers'], ['fork', 'Fork', item.forks, '/forks'],
      ['comment', '评论', item.comments, '#comments'],
    ]) {
      const stat = withIcon(link(count, item.path + path, 'btn ghost card-stat'), name);
      stat.setAttribute('aria-label', label + ' ' + count);
      stat.title = label + ' ' + count;
      footer.append(stat);
    }
    footer.append(withIcon(button('分享', event => showShare(item, event.currentTarget), 'btn ghost share-chip'), 'share'));
    const bottom = element('div', 'card-bottom');
    bottom.append(tags, footer);
    card.append(header, preview, bottom);
    return card;
  }

  /* __GIST_VENDOR_LIBRARIES__ */

  const additionalLanguagesByExtension = {
    svg: ['markup', 'SVG'], properties: ['properties', 'Properties'],
    diff: ['diff', 'Diff'], toml: ['toml', 'TOML'],
  };
  const grammarByFormat = {
    Java: 'java', JavaScript: 'javascript', Python: 'python', C: 'c', 'C++': 'cpp', 'C#': 'csharp',
    SQL: 'sql', HTML: 'markup', Go: 'go', TypeScript: 'typescript', Vue: 'vue', JSON: 'json',
    Php: 'php', Markdown: 'markdown', Prompt: 'markdown', XML: 'markup', Shell: 'bash',
    CSS: 'css', YAML: 'yaml', Kotlin: 'kotlin', Verilog: 'verilog', Bash: 'bash', MySQL: 'sql',
    Bat: 'batch', Nginx: 'nginx', MATLAB: 'matlab', Lua: 'lua', Rust: 'rust', PowerShell: 'powershell',
    TSX: 'tsx', Git: 'ignore', SystemVerilog: 'verilog', Scala: 'scala', LaTeX: 'latex',
    Glsl: 'glsl', Dart: 'dart', 'VB.net': 'vbnet', R: 'r', Protobuf: 'protobuf',
    Groovy: 'groovy', ABAP: 'abap', Http: 'http', Fortran: 'fortran', Swift: 'swift',
    Ruby: 'ruby', Perl: 'perl', 'Objective-C': 'objectivec', Less: 'less', Julia: 'julia',
    JSX: 'jsx', Dockerfile: 'docker',
  };

  // Order and display names follow the language list on CodeCopy's search page.
  const fileFormats = [
    ['Plain Text', 'txt', 'text'],
    ['Java', 'java'],
    ['JavaScript', 'js', 'mjs cjs'],
    ['Python', 'py', 'pyw pyi'],
    ['C', 'c', 'h'],
    ['C++', 'cpp', 'cc cxx c++ hpp hh hxx'],
    ['C#', 'cs'],
    ['SQL', 'sql'],
    ['HTML', 'html', 'htm'],
    ['Go', 'go'],
    ['TypeScript', 'ts', 'mts cts'],
    ['Vue', 'vue'],
    ['JSON', 'json', 'jsonc'],
    ['Php', 'php', 'phtml'],
    ['Markdown', 'md', 'mdx markdown'],
    ['Prompt', 'prompt'],
    ['XML', 'xml', 'xsd xsl xslt'],
    ['Shell', 'sh', 'zsh fish ksh'],
    ['CSS', 'css'],
    ['YAML', 'yaml', 'yml'],
    ['Kotlin', 'kt', 'kts'],
    ['Verilog', 'v', 'vh'],
    ['Bash', 'bash'],
    ['MySQL', 'sql', 'mysql', { sharedExtension: true }],
    ['Bat', 'bat', 'cmd'],
    ['Nginx', '', 'nginx nginxconf vhost', {
      filename: 'nginx.conf', filenamePattern: /^(?:nginx(?:\.[^.]+)?|.+\.nginx)\.conf$/i,
    }],
    ['MATLAB', 'm', 'matlab', { sharedExtension: true }],
    ['Lua', 'lua'],
    ['Rust', 'rs'],
    ['PowerShell', 'ps1', 'psm1 psd1'],
    ['TSX', 'tsx'],
    ['Git', '', 'gitignore gitattributes gitconfig', {
      filename: '.gitignore', filenamePattern: /^\.(?:gitignore|gitattributes|gitconfig)(?:\.\d+)?$/i,
    }],
    ['SystemVerilog', 'sv', 'svh'],
    ['Scala', 'scala', 'sc'],
    ['LaTeX', 'tex', 'latex sty cls'],
    ['Glsl', 'glsl', 'vert frag geom'],
    ['Dart', 'dart'],
    ['VB.net', 'vb', 'vbnet'],
    ['R', 'r', 'rmd'],
    ['Protobuf', 'proto'],
    ['Groovy', 'groovy', 'gradle gvy'],
    ['ABAP', 'abap'],
    ['Http', 'http', 'rest'],
    ['Fortran', 'f90', 'f for f77 f95 f03 f08'],
    ['Swift', 'swift'],
    ['Ruby', 'rb', 'rake'],
    ['Perl', 'pl', 'pm'],
    ['Objective-C', 'm'],
    ['Less', 'less'],
    ['Julia', 'jl'],
    ['JSX', 'jsx'],
    ['Dockerfile', '', 'dockerfile containerfile', {
      filename: 'Dockerfile', filenamePattern: /^(?:dockerfile|containerfile)(?:\.[^.]+)*$/i,
    }],
  ].map(([name, extension, aliases = '', options = {}]) => ({
    name, extension, extensions: [extension, ...aliases.split(' ')].filter(Boolean), ...options,
  }));
  const formatsByName = new Map(fileFormats.map(format => [format.name, format]));
  const namedFormats = fileFormats.filter(format => format.filenamePattern);
  const formatsByExtension = new Map();
  for (const format of fileFormats) {
    for (const extension of format.extensions) {
      if (!formatsByExtension.has(extension)) formatsByExtension.set(extension, format);
    }
  }
  for (const format of fileFormats) {
    if (format.extension && !format.sharedExtension) formatsByExtension.set(format.extension, format);
  }
  const languageSampleLimit = 8192;
  const draftFileFormats = new WeakMap();

  function namedFileFormat(filename) {
    return namedFormats.find(format => format.filenamePattern.test(filename));
  }

  function fileExtension(filename) {
    return filename.trim().match(/\.([^.]+)$/)?.[1].toLowerCase();
  }

  function maskText(token) {
    return token.replace(/[^\r\n]+/g, ' ');
  }

  function cFamilySample(sample) {
    return sample.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:\\[^\r\n]|[^'\\\r\n])*'/g, token =>
      token[0] === '/' ? maskText(token) : token[0].repeat(2));
  }

  function hasObjectiveCSyntax(code) {
    return /^[\t ]*#[\t ]*import\b|^[\t ]*@(interface|implementation|protocol|class|import|property|synthesize|dynamic)[\t (]|^[\t ]*@(?:autoreleasepool|end)\b|(?:[=(,:]|\breturn[\t ]+)[\t ]*@""/m.test(code);
  }

  const ambiguousFormats = {
    m(sample) {
      const withoutCComments = cFamilySample(sample);
      const code = withoutCComments.replace(/^[\t ]*%\{[\s\S]*?(?:^[\t ]*%\}|(?![\s\S]))|^[\t ]*%[^\r\n]*/gm, maskText);
      if (hasObjectiveCSyntax(code)) return 'Objective-C';
      if (/^[\t ]*%/m.test(withoutCComments) ||
          /^[\t ]*(?:function|classdef)[\t ]+|^[\t ]*end(?:function|classdef)\b/m.test(code) ||
          /^[\t ]*\w+[\t ]*=[\t ]*[-+]?\d+(?:\.\d+)?[\t ]*:[\t ]*(?:[-+]?\d|\w)|[\w)\]]\s*\.[*\/\\^]/m.test(code) ||
          /^[\t ]*\w+[\t ]*=[\t ]*\[[\t ]*[-+]?\d+(?:\.\d+)?[\t ,;]+[-+]?\d[\d.eE+\-\t ,;]*\]/m.test(code)) {
        return 'MATLAB';
      }
    },
    sql(sample) {
      if (/^[\t ]*\/\*!\d{5,6}\s/m.test(sample)) return 'MySQL';
      const code = sample.replace(/\/\*[\s\S]*?(?:\*\/|$)|--[^\r\n]*|#[^\r\n]*|'(?:''|\\[^\r\n]|[^'\\])*'|"(?:""|\\[^\r\n]|[^"\\])*"|`(?:``|[^`\r\n])*`/g, maskText);
      if (/^[\t ]*DELIMITER[\t ]+\S|\bON\s+DUPLICATE\s+KEY\s+UPDATE\b|\bAUTO_INCREMENT\s*=\s*\d|\)\s*ENGINE\s*=\s*(?:InnoDB|MyISAM|MEMORY|Aria|NDB)\b/im.test(code) ||
          /\b(?:tinyint|smallint|mediumint|int(?:eger)?|bigint)\s*(?:\(\d+\))?(?:\s+(?:unsigned|zerofill|not\s+null))*\s+auto_increment\b/i.test(code)) return 'MySQL';
    },
    h(sample) {
      const code = cFamilySample(sample);
      if (hasObjectiveCSyntax(code)) return 'Objective-C';
      if (/^[\t ]*#[\t ]*include[\t ]*<(?:algorithm|array|chrono|iostream|map|memory|optional|string|string_view|tuple|type_traits|unordered_map|utility|variant|vector)>|\bstd::|^[\t ]*(?:namespace\s+\w|template\s*<|class\s+\w+\s*[:{])/m.test(code)) return 'C++';
    },
    ts(sample) {
      const opening = /^(?:\s|<\?xml\b[^?]*\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+TS\s*>)*<TS(?=[\s/>])[^>]*>/.exec(sample)?.[0];
      if (opening && (/<\?xml|<!DOCTYPE\s+TS\b|\b(?:version|language|sourcelanguage)\s*=|\/>$/.test(opening) ||
          /<\/TS\s*>/.test(sample))) return 'XML';
    },
    v(sample) {
      const code = cFamilySample(sample);
      if (/^[\t ]*(?:always_(?:comb|ff|latch)\b|end(?:interface|package|class|program|property|sequence)\b|typedef\s+(?:enum|struct|union|logic)\b)|(?:^[\t ]*|\b(?:input|output|inout)\s+)logic\s+(?:\[|\w)/m.test(code)) {
        return 'SystemVerilog';
      }
    },
  };

  function fileFormat(filename, content = '') {
    const name = filename.trim();
    const named = namedFileFormat(name);
    if (named) return named;
    const extension = fileExtension(name);
    const classify = Object.hasOwn(ambiguousFormats, extension) && ambiguousFormats[extension];
    const inferred = classify && content && formatsByName.get(classify(content.slice(0, languageSampleLimit)));
    return inferred || formatsByExtension.get(extension) || fileFormats[0];
  }

  function detectLanguage(filename = '', content = '', format = fileFormat(filename, content)) {
    const name = filename.trim().toLowerCase();
    const extension = name.match(/\.([^.]+)$/)?.[1];
    if (format === fileFormats[0] && Object.hasOwn(additionalLanguagesByExtension, extension)) {
      const [grammar, name] = additionalLanguagesByExtension[extension];
      return { grammar, name };
    }
    if (format.name === 'Git' && /^\.gitconfig(?:\.\d+)?$/.test(name)) {
      return { grammar: 'ini', name: format.name };
    }
    return { grammar: grammarByFormat[format.name] || '', name: format.name };
  }

  const sourceTextLimit = 160000;
  const editorTextLimit = 30000;
  const sourceSegmentLimit = 16000;
  const sourceLineLimit = 4096;
  const vueBlockStart = /^<(script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>/i;
  const vueBlockEnd = /<\/(?:script|style)\s*>$/i;
  const vueQuotedExpression = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/;
  const vueExpressionPart = '(?:[^{}"\'`]|' + vueQuotedExpression.source + ')';
  let vueNestedExpression = vueExpressionPart;
  for (let depth = 0; depth < 3; depth++) {
    vueNestedExpression = '(?:' + vueExpressionPart + '|\\{' + vueNestedExpression + '*\\})';
  }
  highlighter.languages.vue = highlighter.languages.extend('markup', {});
  highlighter.languages.vue.tag.inside['special-attr'].unshift({
    pattern: /(^|["'\s])(?:v-[\w.:-]+|[:@#][\w.:-]+)\s*=\s*(?:"[^"]*"|'[^']*')/,
    lookbehind: true,
    inside: {
      'attr-name': /^[^\s=]+/,
      'attr-value': {
        pattern: /=[\s\S]+/,
        inside: {
          expression: {
            pattern: /(^=\s*["'])[\s\S]+(?=["']$)/,
            lookbehind: true,
            inside: highlighter.languages.javascript,
          },
          punctuation: /(^=\s*)|["']$/,
        },
      },
    },
  });
  highlighter.languages.insertBefore('vue', 'script', {
    'vue-block': {
      pattern: /<(script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>/i,
      greedy: true,
    },
    'vue-expression': {
      pattern: new RegExp('\\{\\{' + vueNestedExpression + '*\\}\\}'),
      inside: {
        expression: { pattern: /(^\{\{)[\s\S]+(?=\}\}$)/, lookbehind: true, inside: highlighter.languages.javascript },
        punctuation: /\{\{|\}\}/,
      },
    },
  });

  function hasGrammar(grammar) {
    return Object.hasOwn(highlighter.languages, grammar) &&
      typeof highlighter.languages[grammar] === 'object' && highlighter.languages[grammar] !== highlighter.languages.plain;
  }

  function fenceGrammar(language) {
    const label = language.trim().split(/\s+/, 1)[0].toLowerCase().replace(/\+\+/g, 'pp').replace(/#/g, 'sharp');
    const aliases = { js: 'javascript', ts: 'typescript', html: 'markup', 'html-basic': 'markup',
      mysql: 'sql', systemverilog: 'verilog', sv: 'verilog', 'vb.net': 'vbnet' };
    const grammar = Object.hasOwn(aliases, label) ? aliases[label] : label;
    if (hasGrammar(grammar)) return grammar;
    const inferred = detectLanguage('code.' + label).grammar;
    return hasGrammar(inferred) ? inferred : '';
  }

  function tokenizeSource(code, language, depth = 0) {
    if (!hasGrammar(language)) return [code];
    const env = { code, language, grammar: highlighter.languages[language] };
    highlighter.hooks.run('before-tokenize', env);
    env.tokens = highlighter.tokenize(env.code, env.grammar);
    highlighter.hooks.run('after-tokenize', env);
    if (depth < 3 && (language === 'markdown' || language === 'md' || language === 'vue')) {
      const visit = tokens => {
        for (const token of tokens) {
          if (typeof token === 'string') continue;
          if (token.type === 'code-block' && typeof token.content === 'string') {
            const aliases = [token.alias].flat();
            const grammar = fenceGrammar(aliases.find(alias => alias?.startsWith('language-'))?.slice(9) || '');
            if (grammar) token.content = tokenizeSource(token.content, grammar, depth + 1);
          } else if (token.type === 'vue-block') {
            const block = token.content;
            const open = vueBlockStart.exec(block);
            const close = vueBlockEnd.exec(block);
            if (!open || !close) continue;
            const attrs = open[0].slice(open[1].length + 1, -1);
            const lang = [...attrs.matchAll(/\s+([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
              .find(([, name]) => name.toLowerCase() === 'lang')?.slice(2).find(value => value !== undefined);
            const grammar = lang ? fenceGrammar(lang) : open[1].toLowerCase() === 'script' ? 'javascript' : 'css';
            token.content = [
              ...tokenizeSource(open[0], 'markup', depth + 1),
              ...tokenizeSource(block.slice(open[0].length, close.index), grammar, depth + 1),
              ...tokenizeSource(close[0], 'markup', depth + 1),
            ];
          } else if (Array.isArray(token.content)) {
            visit(token.content);
          }
        }
      };
      visit(env.tokens);
    }
    return env.tokens;
  }

  function withinHighlightBudget(content, maxChars) {
    if (content.length > maxChars) return false;
    if (content.length <= sourceLineLimit) return true;
    let start = 0;
    for (let end = content.indexOf('\n'); end !== -1; end = content.indexOf('\n', start)) {
      if (end - start > sourceLineLimit) return false;
      start = end + 1;
    }
    if (content.length - start > sourceLineLimit) return false;

    // Embedded grammars can repeatedly scan for a closer when there are many unmatched starts.
    const open = { '[': 0, '{{': 0, script: 0, style: 0 };
    for (const [delimiter, tag] of content.matchAll(/<\/?(script|style)\b|\{\{|\}\}|[\[\]]/gi)) {
      const group = tag?.toLowerCase() || (delimiter.length === 1 ? '[' : '{{');
      const closing = delimiter === ']' || delimiter === '}}' || delimiter.startsWith('</');
      open[group] = closing ? Math.max(0, open[group] - 1) : open[group] + 1;
      if (open[group] > 128) return false;
    }
    return true;
  }

  function tokenLines(content, grammar, limit = Infinity, maxChars = sourceTextLimit) {
    function plainLines() {
      const lines = content.split('\n', Number.isFinite(limit) ? limit + 1 : undefined);
      return { lines: lines.slice(0, limit).map(text => text ? [[text, []]] : []),
        truncated: lines.length > limit, colored: false };
    }
    if (!hasGrammar(grammar)) return plainLines();
    let context = content;
    if (content.length > maxChars) {
      if (!Number.isFinite(limit)) return plainLines();
      context = content.slice(0, maxChars);
      let end = -1;
      for (let row = 0; row < limit; row++) {
        end = context.indexOf('\n', end + 1);
        if (end < 0) return plainLines();
      }
      // Use whole visible lines and a little lookahead without tokenizing the rest of a large Gist.
      context = context.slice(0, context.lastIndexOf('\n', end + 8192) + 1);
    }
    if (!withinHighlightBudget(context, maxChars)) return plainLines();
    try {
      const lines = [[]];
      let segmentCount = 0;
      function collect(tokens, scope) {
        for (const token of tokens) {
          if (lines.length > limit) return true;
          if (typeof token !== 'string') {
            const aliases = Array.isArray(token.alias) ? token.alias : token.alias ? [token.alias] : [];
            const classes = [token.type, ...aliases].map(name => 'token-' + name);
            const children = Array.isArray(token.content) ? token.content : [token.content];
            if (!collect(children, [...scope, 'token ' + classes.join(' ')])) return false;
            continue;
          }
          let start = 0;
          while (lines.length <= limit) {
            const end = token.indexOf('\n', start);
            const text = token.slice(start, end < 0 ? undefined : end);
            if (text) {
              if (++segmentCount > sourceSegmentLimit) return false;
              lines.at(-1).push([text, scope]);
            }
            if (end < 0) break;
            lines.push([]);
            start = end + 1;
          }
        }
        return true;
      }
      if (collect(tokenizeSource(context, grammar), [])) {
        return { lines: lines.slice(0, limit), truncated: lines.length > limit, colored: true };
      }
    } catch {
      // The original source remains readable if a grammar rejects a malformed file.
    }
    return plainLines();
  }

  function appendTokenLine(target, segments) {
    const nodes = [target];
    let previous = [];
    for (const [text, scope] of segments) {
      let shared = 0;
      while (shared < scope.length && scope[shared] === previous[shared]) shared++;
      nodes.length = shared + 1;
      for (let index = shared; index < scope.length; index++) {
        const node = element('span', scope[index]);
        nodes.at(-1).append(node);
        nodes.push(node);
      }
      nodes.at(-1).append(text);
      previous = scope;
    }
  }

  const cardHighlightCache = new Map();

  function cardTokenLines(content, grammar, limit) {
    if (!grammar || content.length > 1024) return tokenLines(content, grammar, limit);
    const key = grammar + '\0' + limit + '\0' + content;
    const cached = cardHighlightCache.get(key);
    if (cached) return cached;
    const result = tokenLines(content, grammar, limit);
    if (cardHighlightCache.size >= 48) cardHighlightCache.delete(cardHighlightCache.keys().next().value);
    cardHighlightCache.set(key, result);
    return result;
  }

  function sourceBlock(content, filename, preview = false, language = detectLanguage(filename, content)) {
    const source = element(preview ? 'span' : 'div', 'source ' + (preview ? 'preview' : 'detail-source'));
    if (preview) source.setAttribute('aria-hidden', 'true');
    else {
      source.tabIndex = 0;
      source.setAttribute('aria-label', filename + ' 源码');
    }
    const limit = preview ? 8 : 2500;
    const normalized = content.replace(/\r\n?/g, '\n').replace(/\n$/, '');
    // Tokenize before limiting visible rows so a closing delimiter below the fold still sets the grammar context.
    const { grammar } = language;
    const { lines, truncated } = preview ? cardTokenLines(normalized, grammar, limit) : tokenLines(normalized, grammar, limit);
    if (!preview) source.style.setProperty('--line-number-width', (String(lines.length).length + 1.5) + 'ch');
    for (const [index, segments] of lines.entries()) {
      const row = element('span', 'line');
      const number = element('span', 'number', String(index + 1));
      number.setAttribute('aria-hidden', 'true');
      const text = element('span', 'text');
      appendTokenLine(text, segments);
      row.append(number, text);
      source.append(row);
    }
    if (!preview && truncated) source.append(element('p', 'editor-notice', '预览到第 ' + limit + ' 行，可复制全文或打开 Raw。'));
    return source;
  }

  function toLibrary() {
    state.detailRequest++;
    state.detail = null;
    state.draft = null;
    state.view = 'library';
    if (!usingPublicSearch()) syncLibrary(libraryCache.get(librarySource(state.scope)));
    render();
    if (usingPublicSearch()) {
      if (publicSearch?.query !== state.publicQuery || publicSearch.sort !== state.publicSort) void startPublicSearch();
      else void refinePublicResults();
    } else if ((!state.loaded && !state.loading) || state.error) void loadLibrary();
  }

  function nativePageFiles(doc, lineLimit = Infinity) {
    return [...doc.querySelectorAll('.file:has(a[href*="/raw/"])')].map(section => {
      const link = section.querySelector('.file-info a[href^="#"]') || section.querySelector('.file-info a');
      const raw = section.querySelector('a[href*="/raw/"]').getAttribute('href');
      const name = link?.textContent.trim() || decodeURIComponent(sameSite(raw).pathname.split('/').at(-1));
      const markdown = section.querySelector('.markdown-body');
      const rows = section.querySelectorAll('.blob-code-inner, .blob-code:not(:has(.blob-code-inner))');
      const visibleCode = Array.from({ length: Math.min(rows.length, lineLimit) }, (_, index) =>
        rows[index].textContent.replace(/\n$/, '')).join('\n');
      return { name, anchor: link?.getAttribute('href'), raw, markdown, visibleCode };
    });
  }

  async function readPublicFile(file) {
    try {
      const result = await fetch(sameSite(file.raw), {
        mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(8000), cache: 'force-cache',
      });
      if (!result.ok) throw new Error('Raw ' + result.status);
      if (!/^https:\/\/gist(?:\.github|\.githubusercontent)\.com\//i.test(result.url)) throw new Error('Unexpected Raw origin');
      return { ...file, content: await result.text() };
    } catch {
      return { ...file, content: file.visibleCode, incomplete: true };
    }
  }

  function currentComments(doc) {
    const bodies = doc.querySelectorAll('.js-comment-container .comment-body:not(.js-preview-body), .timeline-comment .comment-body:not(.js-preview-body)');
    return [...bodies].map(body => {
      const node = body.closest('[id^="gistcomment-"], .timeline-comment') || body.closest('.js-comment-container');
      return {
        body,
        author: node.querySelector('a.author')?.textContent.trim() || 'GitHub 用户',
        avatar: node.querySelector('img.avatar')?.getAttribute('src'),
        date: node.querySelector('relative-time')?.getAttribute('datetime'),
        anchor: node.closest('[id^="gistcomment-"]')?.id,
      };
    });
  }

  function readAction(doc, path, method = 'post', selector = '') {
    const options = [...doc.querySelectorAll('form')].filter(form =>
      form.getAttribute('action') && sameSiteOrNull(form.getAttribute('action'))?.pathname === path &&
      (form.querySelector('[name="_method"]')?.value.toLowerCase() || form.method.toLowerCase()) === method &&
      form.querySelector('[name="authenticity_token"]') && (!selector || form.querySelector(selector))
    );
    return options.find(form => form.querySelector('[name="context"]')) || options[0] || null;
  }

  function sameSiteOrNull(value) {
    try { return sameSite(value); }
    catch { return null; }
  }

  function articleActions(doc, path, owner) {
    const isStarred = Boolean(doc.querySelector('.js-social-container.on, .starring-container.on, .js-toggler-container.on:has(form[action$="/unstar"])'));
    return {
      isStarred,
      star: readAction(doc, path + (isStarred ? '/unstar' : '/star')),
      fork: owner === login ? null : readAction(doc, path + '/fork'),
      delete: owner === login ? readAction(doc, path, 'delete') : null,
      comment: readAction(doc, path + '/comments', 'post', 'textarea[name="comment[body]"]'),
      zip: doc.querySelector('a[href*="/archive/"][href$=".zip"]')?.getAttribute('href'),
      desktop: doc.querySelector('a[href^="x-github-client:"]')?.getAttribute('href'),
      subscriptions: doc.querySelector('include-fragment[src$="/subscription"]')?.getAttribute('src'),
    };
  }

  async function openDetail(path, hint = null, { selection = 0, hash = '', edit = false } = {}) {
    const match = path.match(gistPath);
    if (!match) return;
    if (state.view === 'library') state.libraryScroll = dialog.scrollTop;
    const requestId = ++state.detailRequest;
    const item = hint || libraryItems().find(row => row.path === path);
    const owner = match[1];
    const editable = owner.toLowerCase() === login.toLowerCase();
    const sameDetail = state.detail?.path === path;
    state.draft = null;
    state.selection = selection;
    if (!sameDetail) {
      state.markdownView = false;
      state.commentDraft = { body: '', uploading: false, status: '' };
    }
    state.detail = { path, pending: true, openInEditor: edit };
    state.view = 'detail';
    render();
    try {
      const [native, page] = await Promise.all([editable ? getNativeForm(path) : null, requestPage(path)]);
      if (requestId !== state.detailRequest) return;
      const publicFiles = nativePageFiles(page.doc);
      const files = native ? native.files.map(file => ({ ...publicFiles.find(entry => entry.name === file.name), ...file })) :
        await Promise.all(publicFiles.map(readPublicFile));
      if (requestId !== state.detailRequest) return;
      if (!files.length) throw new Error('GitHub 未返回可查看的文件。');
      const detailsDescription = page.doc.querySelector('.gist-content [itemprop="about"], .gist-content .gist-description, .gist-description');
      const description = native?.description ?? detailsDescription?.textContent?.trim() ??
        item?.title ?? page.doc.querySelector('meta[property="og:title"]')?.content ?? '';
      const summary = readDescription(description);
      const header = page.doc.querySelector('.gisthead') || page.doc.querySelector('main') || page.doc;
      state.detail = {
        ...summary, path, owner, editable,
        original: native && fingerprint(native), files,
        date: item?.date || header.querySelector('relative-time')?.getAttribute('datetime'),
        avatar: header.querySelector('img.avatar')?.getAttribute('src') || item?.avatar,
        isPublic: !secretLabel(header),
        actions: articleActions(page.doc, path, owner),
        comments: currentComments(page.doc),
      };
      if (hash.startsWith('#file-')) {
        const anchor = hash.replace(/-L\d+(?:-L\d+)?$/i, '');
        const file = files.findIndex(file => file.anchor === hash || file.anchor === anchor);
        if (file >= 0) state.selection = file;
      }
      if (state.selection >= state.detail.files.length) state.selection = 0;
      void readSubscription(state.detail);
    } catch (error) {
      if (requestId !== state.detailRequest) return;
      state.detail = { path, error: error.message, openInEditor: edit };
    }
    if (!state.open) return;
    if (edit && state.detail.editable) {
      editGist({ fromNative: true });
      return;
    }
    render();
    if (/^#(?:comments|gistcomment-\d+)$/.test(hash)) shadow.getElementById('gist-comments')?.scrollIntoView();
  }

  async function readSubscription(item) {
    const fragment = item.actions.subscriptions;
    if (!fragment || fragment !== item.path + '/subscription') return;
    try {
      const { doc } = await requestPage(fragment, { headers: { Accept: 'text/html' } });
      if (state.detail !== item) return;
      const unsubscribe = readAction(doc, item.path + '/unsubscribe');
      const subscribe = readAction(doc, item.path + '/subscribe');
      item.subscription = unsubscribe || subscribe;
      item.isSubscribed = Boolean(unsubscribe || subscribe?.querySelector('[name="id"][value="unsubscribe"]'));
      if (state.open && state.view === 'detail') updateSubscription(item);
    } catch {
      // Native Gist remains the fallback if a subscription fragment is unavailable.
    }
  }

  async function postNativeForm(form, values = {}) {
    const body = new URLSearchParams(new FormData(form));
    for (const [name, value] of Object.entries(values)) body.set(name, value);
    const response = await fetch(sameSite(form.getAttribute('action')), {
      method: 'POST', body, mode: 'same-origin', credentials: 'same-origin',
      headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error('GitHub Gist 返回 HTTP ' + response.status + '。');
    return response;
  }

  async function runAction(item, form, { message, values, verify } = {}) {
    if (!form || state.actionPending) return false;
    state.actionPending = true;
    const selection = state.selection;
    try {
      await postNativeForm(form, values);
      if (state.detail === item) {
        if (values?.['comment[body]']) state.commentDraft = { body: '', uploading: false, status: '' };
        await openDetail(item.path, null, { selection });
        if (verify && !verify(state.detail)) throw new Error('GitHub 返回的状态未更新，请到原始 Gist 确认。');
      }
      inform(message || 'GitHub 已接收操作');
      return true;
    } catch (error) {
      inform(error.message);
      return false;
    } finally {
      state.actionPending = false;
    }
  }

  async function toggleStar(item) {
    const wasStarred = item.actions.isStarred;
    const saved = await runAction(item, item.actions.star, {
      message: wasStarred ? '已取消 Star' : '已 Star',
      verify: next => next.actions && next.actions.isStarred !== wasStarred,
    });
    if (saved) invalidateLibrary('starred');
    if (saved && state.scope === 'starred') void loadLibrary();
  }

  async function deleteGist(item) {
    await postNativeForm(item.actions.delete);
    const check = await fetch(sameSite(item.path), {
      cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', signal: AbortSignal.timeout(20000),
    });
    if (check.status !== 404) throw new Error('GitHub 未确认删除，请打开原始 Gist 检查。');
    invalidateLibrary();
    if (usingPublicSearch()) void startPublicSearch(publicSearch?.page);
    toLibrary();
  }

  async function publishGist(item) {
    const { doc } = await requestPage(item.path + '/edit');
    const action = readAction(doc, item.path + '/make_public', 'put');
    if (!action) throw new Error('GitHub 未提供转为公开的表单，请打开原始 Gist 检查。');
    await postNativeForm(action);
    const selection = state.selection;
    await openDetail(item.path, null, { selection });
    if (state.detail.isPublic !== true) {
      state.detail = item;
      state.selection = selection;
      render();
      throw new Error('GitHub 未确认公开，请打开原始 Gist 检查。');
    }
    invalidateLibrary();
    void loadLibrary();
  }

  async function forkGist(item) {
    if (state.actionPending) return;
    state.actionPending = true;
    try {
      const response = await postNativeForm(item.actions.fork);
      const path = sameSite(response.url).pathname.replace(/\/$/, '');
      if (path === item.path || path.match(gistPath)?.[1]?.toLowerCase() !== login.toLowerCase()) {
        throw new Error('GitHub 没有返回新 Fork，请在原始 Gist 确认。');
      }
      await openDetail(path);
      invalidateLibrary('mine');
      inform('已 Fork 到我的 Gist');
      if (librarySource(state.scope) === 'mine') void loadLibrary();
    } catch (error) {
      inform(error.message);
    } finally {
      state.actionPending = false;
    }
  }

  function updateSubscription(item) {
    const container = shadow.getElementById('gist-subscription');
    if (!container || !item.subscription) return;
    const subscribed = item.isSubscribed;
    const control = button(subscribed ? '取消订阅' : '订阅', async () => {
      if (state.actionPending) return;
      state.actionPending = true;
      control.disabled = true;
      try {
        await postNativeForm(item.subscription);
        await readSubscription(item);
        if (item.isSubscribed === subscribed) throw new Error('GitHub 未返回新的订阅状态。');
        inform(subscribed ? '已取消订阅' : '已订阅');
      } catch (error) {
        inform(error.message);
      } finally {
        control.disabled = false;
        state.actionPending = false;
      }
    }, 'btn ghost');
    container.replaceChildren(control);
  }

  function dismissibleDisclosure(disclosure) {
    disclosure.classList.add('pop-disclosure');
    disclosure.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !disclosure.open) return;
      event.preventDefault();
      event.stopPropagation();
      disclosure.open = false;
      disclosure.querySelector('summary').focus({ preventScroll: true });
    });
  }

  function moreMenu(label, children) {
    const menu = element('details', 'card-menu');
    const summary = element('summary', 'btn icon disclosure dropdown-trigger');
    summary.append(icon('more'));
    summary.setAttribute('aria-label', label);
    summary.title = label;
    const panel = element('div', 'card-menu-actions dropdown-panel');
    panel.append(...children);
    panel.addEventListener('click', event => {
      if (event.target.closest('.btn')) {
        menu.open = false;
        if (!confirmation?.open) summary.focus({ preventScroll: true });
      }
    });
    menu.append(summary, panel);
    dismissibleDisclosure(menu);
    return menu;
  }

  function newExternalLink(text, href, className = 'btn') {
    const url = new URL(href, location.origin);
    if (!['https:', 'http:', 'x-github-client:'].includes(url.protocol)) throw new Error('Unsupported link');
    const anchor = element('a', className, text);
    anchor.href = url.href;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  }

  function showShare(item, trigger, file) {
    const share = element('dialog', 'share-dialog');
    share.setAttribute('aria-labelledby', 'share-heading');
    const heading = element('div', 'share-heading');
    const title = element('h2', '', '分享 Gist');
    title.id = 'share-heading';
    heading.append(title, iconButton('close', '关闭分享面板', () => share.close()));
    const origin = location.origin;
    const url = sameSite(item.path).href;
    const id = item.path.match(gistPath)[2];
    const values = [
      ['链接', url], ['嵌入', '<script src="' + url + '.js"><' + '/script>'],
      ['HTTPS', origin + '/' + id + '.git'], ['SSH', 'git@gist.github.com:' + id + '.git'],
    ];
    if (file?.raw) values.push(['Raw', sameSite(file.raw).href]);
    const pick = libraryFilterMenu('share-type', '分享方式', values.map(([name]) => [name, name]), '链接', update);
    const field = element('input');
    field.readOnly = true;
    field.setAttribute('aria-label', '分享内容');
    const status = element('p', 'share-status');
    status.setAttribute('role', 'status');
    const copy = button('复制', async () => {
      const value = field.value;
      try {
        await navigator.clipboard.writeText(value);
        if (field.value === value) status.textContent = '已复制到剪贴板。';
      } catch {
        if (field.value !== value) return;
        field.focus();
        field.select();
        status.textContent = '无法自动复制，请手动复制选中的内容。';
      }
    }, 'btn primary');
    copy.autofocus = true;
    function update(type) {
      field.value = values.find(([name]) => name === type)[1];
      status.textContent = '';
    }
    update('链接');
    const choices = element('div', 'share-controls');
    const value = element('div', 'share-value');
    value.append(field, copy);
    choices.append(pick.menu, value, status);
    share.append(heading, element('p', 'heading-meta', titleOf(item)), choices);
    if (!item.isPublic) share.append(element('p', 'notice', 'Secret Gist 未公开列出，但任何知道链接的人都可以访问。'));
    share.append(link('在 GitHub 打开 ↗', item.path, 'btn ghost'));
    share.addEventListener('click', event => {
      if (!event.composedPath().includes(pick.menu)) pick.menu.open = false;
    });
    share.addEventListener('close', () => {
      share.remove();
      trigger?.focus();
    });
    dialog.append(share);
    share.showModal();
  }

  function windowDots() {
    const dots = element('span', 'window-dots');
    dots.setAttribute('aria-hidden', 'true');
    dots.append(element('i'), element('i'), element('i'));
    return dots;
  }

  function renderDetail() {
    const item = state.detail;
    const detailNav = element('div', 'detail-nav');
    const back = withIcon(button('返回列表', () => {
      toLibrary();
      const card = [...main.querySelectorAll('.card')].find(node => node.dataset.path === item.path);
      (card?.querySelector('.card-title') || shadow.getElementById('library-query'))?.focus({ preventScroll: true });
    }, 'btn ghost back'), 'back');
    detailNav.append(back);
    main.append(detailNav);
    if (item.pending) {
      const pending = element('p', 'pending', '正在读取文件…');
      pending.setAttribute('role', 'status');
      main.append(pending);
      return;
    }
    if (item.error) {
      const error = element('p', 'notice', item.error);
      error.setAttribute('role', 'alert');
      main.append(error, link('打开原始 Gist ↗', item.path));
      return;
    }

    const sequence = state.visiblePaths || state.items.map(row => row.path);
    const place = sequence.indexOf(item.path);
    if (place >= 0 && sequence.length > 1) {
      const adjacent = element('div', 'actions');
      const previous = iconButton('left', '上一条 Gist', () => openDetail(sequence[place - 1]));
      const next = iconButton('right', '下一条 Gist', () => openDetail(sequence[place + 1]));
      previous.disabled = place === 0;
      next.disabled = place + 1 === sequence.length;
      adjacent.append(previous, element('span', 'heading-meta', (place + 1) + ' / ' + sequence.length), next);
      detailNav.append(adjacent);
    }

    const editor = element('div', 'editor detail-editor');
    const header = element('div', 'detail-title');
    const heading = element('div', 'detail-heading');
    heading.append(windowDots(), element('h1', '', titleOf(item)));
    const actions = element('div', 'actions');
    if (item.editable) actions.append(withIcon(button('编辑', editGist), 'edit'));
    const share = withIcon(button('分享', () => showShare(item, share, item.files[state.selection]), 'btn primary'), 'share');
    const extra = [
      link('原始 Gist ↗', item.path), link('Star 列表 ↗', item.path + '/stargazers'),
      link('Fork 列表 ↗', item.path + '/forks'),
    ];
    const subscription = element('div', 'subscription');
    subscription.id = 'gist-subscription';
    if (item.actions.subscriptions) extra.push(subscription);
    if (item.actions.desktop) extra.push(newExternalLink('在 GitHub Desktop 打开', item.actions.desktop));
    if (item.editable && !item.isPublic) extra.push(button('转为公开', event => confirmAction({
      title: '将 Gist 转为公开？',
      message: '「' + titleOf(item) + '」将出现在公开列表和搜索结果中，公开后无法改回 Secret。',
      label: '确认公开',
      working: '正在公开 Gist…',
      success: 'Gist 已公开',
      action: () => publishGist(item),
      trigger: event.currentTarget.closest('details').querySelector('summary'),
    }), 'btn danger'));
    if (item.actions.delete) extra.push(button('删除 Gist', event => confirmAction({
      title: '永久删除 Gist？',
      message: '「' + titleOf(item) + '」将从 GitHub Gist 永久删除。',
      label: '确认删除',
      working: '正在删除 Gist…',
      success: 'Gist 已删除',
      action: () => deleteGist(item),
      trigger: event.currentTarget.closest('details').querySelector('summary'),
    }), 'btn danger'));
    actions.append(share, moreMenu('更多 Gist 操作', extra));
    header.append(heading, actions);

    const bar = element('div', 'editor-head');
    bar.append(fileTabs(item.files, index => {
      if (state.selection === index) return;
      state.selection = index;
      state.markdownView = false;
      renderDetailFile(editor, item);
    }));
    editor.append(header, bar);
    const footer = element('div', 'detail-foot');
    const owner = link(item.owner, '/' + item.owner, 'account-link');
    owner.prepend(avatar(item.avatar, item.owner));
    const labels = element('div', 'detail-tags');
    labels.append(owner, visibilityPill(item.isPublic));
    for (const tag of item.tags) labels.append(element('span', 'tag-chip', '#' + tag));
    footer.append(labels);
    if (item.date) {
      const date = element('time', 'heading-meta', '创建于 ' + formatDateTime(item.date));
      date.dateTime = item.date;
      footer.append(date);
    }

    const rail = element('div', 'action-rail');
    rail.setAttribute('role', 'group');
    rail.setAttribute('aria-label', 'Gist 常用操作');
    if (item.actions.star) {
      const star = withIcon(button(item.actions.isStarred ? '已收藏' : '收藏', () => toggleStar(item), 'btn ghost'), 'star');
      star.setAttribute('aria-pressed', String(item.actions.isStarred));
      rail.append(star);
    }
    rail.append(
      withIcon(link('下载 ZIP', item.actions.zip || item.path + '/archive/main.zip', 'btn ghost'), 'download'),
      withIcon(link('修订记录', item.path + '/revisions', 'btn ghost'), 'history'),
    );
    if (item.actions.fork) rail.append(withIcon(button('Fork', () => forkGist(item), 'btn ghost'), 'fork'));
    const comments = renderComments(item);
    if (comments) {
      rail.append(withIcon(button(item.comments.length ? item.comments.length + ' 个评论' : '评论', () => {
        comments.querySelector('h2').focus({ preventScroll: true });
        comments.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }, 'btn ghost'), 'comment'));
    }
    main.append(editor, footer, rail);
    if (comments) main.append(comments);
    updateSubscription(item);
    renderDetailFile(editor, item);
  }

  function githubAttachmentUrl(value) {
    const url = new URL(value || '', location.origin);
    return ['https://gist.github.com', 'https://github.com'].includes(url.origin) &&
      !url.username && !url.password && /^\/user-attachments\/assets\/[\w-]+$/.test(url.pathname) ? url : null;
  }

  function commentImageUrl(value) {
    try {
      const url = new URL(value || '', location.origin);
      const imageOrigins = ['https://camo.githubusercontent.com', 'https://media.githubusercontent.com',
        'https://private-user-images.githubusercontent.com', 'https://secured-user-images.githubusercontent.com',
        'https://user-images.githubusercontent.com', 'https://raw.githubusercontent.com'];
      if (imageOrigins.includes(url.origin) && !url.username && !url.password) return url;
      return githubAttachmentUrl(value);
    } catch {
      return null;
    }
  }

  function trustedMarkup(raw, commentImages = false) {
    const safe = new Set(['A','B','BLOCKQUOTE','BR','CODE','DEL','DETAILS','DIV','EM','H1','H2','H3','H4','H5','H6','HR','I','KBD','LI','OL','P','PRE','S','SPAN','STRONG','SUB','SUMMARY','SUP','TABLE','TBODY','TD','TH','THEAD','TR','UL']);
    const sink = element('div', 'rendered-md');
    let codeBudget = sourceTextLimit;
    function copyNodes(from, to) {
      for (const child of from.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) { to.append(child.textContent); continue; }
        if (child.nodeType !== Node.ELEMENT_NODE || ['IFRAME','SCRIPT','STYLE','SVG'].includes(child.tagName)) continue;
        if (child.tagName === 'IMG') {
          const src = commentImages && commentImageUrl(child.getAttribute('src'));
          if (src) {
            const img = element('img');
            img.alt = child.alt;
            img.loading = src.hostname === 'private-user-images.githubusercontent.com' ? 'eager' : 'lazy';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';
            for (const dimension of ['width', 'height']) {
              const size = child.getAttribute(dimension);
              if (/^[1-9]\d{0,4}$/.test(size)) img.setAttribute(dimension, size);
            }
            img.src = src.href;
            to.append(img);
          } else if (child.alt) to.append(child.alt);
          continue;
        }
        if (child.tagName === 'INPUT' && child.type === 'checkbox') { to.append(child.checked ? '☑ ' : '☐ '); continue; }
        if (!safe.has(child.tagName)) { copyNodes(child, to); continue; }
        const node = element(child.tagName.toLowerCase());
        if (child.tagName === 'PRE') {
          const code = child.firstElementChild?.tagName === 'CODE' ? child.firstElementChild : null;
          const language = /(?:^|\s)language-([^\s]+)/.exec(code?.className || child.className)?.[1] ||
            /(?:^|\s)highlight-(?:source|text)-([^\s]+)/.exec(child.closest('.highlight')?.className || '')?.[1];
          const grammar = language && fenceGrammar(language);
          const content = (code || child).textContent;
          if (grammar && content.length <= codeBudget && content.length <= editorTextLimit) {
            codeBudget -= content.length;
            const { lines, truncated, colored } = tokenLines(content, grammar, 2500);
            if (colored && !truncated) {
              node.classList.add('source');
              const target = code ? element('code') : node;
              for (const [index, line] of lines.entries()) {
                if (index) target.append('\n');
                appendTokenLine(target, line);
              }
              if (code) node.append(target);
              to.append(node);
              continue;
            }
          }
        }
        if (child.tagName === 'A') {
          try {
            const url = new URL(child.getAttribute('href'), location.origin);
            if (['https:', 'http:'].includes(url.protocol)) {
              node.href = url.href;
              node.target = '_blank';
              node.rel = 'noopener noreferrer';
            }
          } catch {}
        }
        copyNodes(child, node);
        to.append(node);
      }
    }
    copyNodes(raw, sink);
    return sink;
  }

  function markdownPreview(text) {
    const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = markdownParser.parse(text, {
      gfm: true,
      renderer: Object.assign(new markdownParser.Renderer(), {
        html: token => escape(token.text),
        image: token => escape(token.text),
      }),
    });
    return trustedMarkup(new DOMParser().parseFromString(html, 'text/html').body);
  }

  function commentUploadSettings(form) {
    const attachment = form.querySelector('file-attachment[data-upload-policy-url]');
    const policy = sameSiteOrNull(attachment?.dataset.uploadPolicyUrl);
    const token = attachment?.querySelector('.js-data-upload-policy-url-csrf')?.value;
    if (policy?.pathname !== '/upload/policies/assets' || !token) return null;
    const { subjectType, subjectParam, uploadRepositoryId, uploadContainerType, uploadContainerId } = attachment.dataset;
    return {
      policy,
      accept: attachment.querySelector('input[type=file]')?.accept || '',
      fields: { authenticity_token: token, subject_type: subjectType, subject: subjectParam,
        repository_id: uploadRepositoryId, upload_container_type: uploadContainerType, upload_container_id: uploadContainerId },
    };
  }

  function githubUploadUrl(value) {
    const url = new URL(value, location.origin);
    if (value && !url.username && !url.password && [location.origin, 'https://uploads.github.com',
      'https://github-production-user-asset-6210df.s3.amazonaws.com', 'https://github-cloud.s3.amazonaws.com'].includes(url.origin)) return url;
    throw new Error('GitHub 未返回有效的附件上传地址。');
  }

  async function uploadCommentAttachment(settings, file) {
    const headers = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
    const nonce = document.querySelector('meta[name="fetch-nonce"]')?.content;
    const version = document.querySelector('meta[name="release"]')?.content;
    if (nonce) headers['X-Fetch-Nonce'] = nonce;
    if (version) headers['X-GitHub-Client-Version'] = version;
    const body = new FormData();
    body.set('name', file.name);
    body.set('size', String(file.size));
    body.set('content_type', file.type);
    for (const [key, value] of Object.entries(settings.fields)) if (value) body.set(key, value);
    const response = await fetch(settings.policy, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error('GitHub 拒绝了附件上传（HTTP ' + response.status + '）。');
    const policy = await response.json();

    const upload = new FormData();
    if (policy.same_origin && policy.upload_authenticity_token) upload.set('authenticity_token', policy.upload_authenticity_token);
    for (const [key, value] of Object.entries(policy.form || {})) if (value) upload.set(key, value);
    upload.set('file', file);
    const uploaded = await fetch(githubUploadUrl(policy.upload_url), {
      method: 'POST', headers: policy.header, body: upload, redirect: 'error', signal: AbortSignal.timeout(120000),
    });
    if (uploaded.status !== 204 && uploaded.status !== 201) throw new Error('附件上传失败（HTTP ' + uploaded.status + '）。');
    const asset = uploaded.status === 201 ? await uploaded.json() : null;
    const href = githubAttachmentUrl(asset?.href || policy.asset?.href);
    if (!href) throw new Error('GitHub 未返回有效的附件地址。');

    if (policy.asset_upload_url && policy.asset_upload_authenticity_token) {
      const complete = new FormData();
      complete.set('authenticity_token', policy.asset_upload_authenticity_token);
      for (const name of ['X-Digest-Sha256', 'X-Digest-Sha256-Hmac']) {
        const digest = uploaded.headers.get(name);
        if (digest) headers[name] = digest;
      }
      const result = await fetch(githubUploadUrl(policy.asset_upload_url), {
        method: 'PUT', headers, body: complete, redirect: 'error', signal: AbortSignal.timeout(20000),
      });
      if (!result.ok) throw new Error('GitHub 未确认附件上传（HTTP ' + result.status + '）。');
    }
    const label = file.name.replace(/[\[\]\\]/g, '\\$&');
    const image = file.type.startsWith('image/') || /\.(?:gif|jpe?g|png|svg|webp)$/i.test(file.name);
    return (image ? '!' : '') + '[' + label + '](' + href.href + ')';
  }

  function commentComposer(item) {
    const draft = state.commentDraft;
    const form = element('form', 'comment-form');
    const area = element('textarea');
    area.placeholder = '发表评论，支持 Markdown';
    area.setAttribute('aria-label', '评论内容');
    const controls = element('div', 'comment-controls');
    const send = element('button', 'btn primary', '发表评论');
    send.type = 'submit';
    const settings = commentUploadSettings(item.actions.comment);
    const status = element('span', 'hint');
    status.setAttribute('role', 'status');
    const picker = element('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.hidden = true;
    const choose = button('添加附件', () => picker.click(), 'btn ghost');

    function update() {
      if (area.value !== draft.body) area.value = draft.body;
      send.disabled = !draft.body.trim() || area.readOnly || draft.uploading;
      choose.disabled = area.readOnly || draft.uploading;
      status.textContent = draft.status || '粘贴或拖入图片即可上传';
    }

    async function attach(files) {
      if (!files.length || draft.uploading || area.readOnly) return;
      const original = draft.body;
      const start = area.selectionStart;
      const end = area.selectionEnd;
      draft.uploading = true;
      draft.status = '正在上传附件…';
      draft.update();
      const links = [];
      const errors = [];
      for (const file of files) {
        try { links.push(await uploadCommentAttachment(settings, file)); }
        catch (error) { errors.push(error.message); }
      }
      const changed = draft.body !== original;
      let caret;
      if (links.length) {
        const before = draft.body.slice(0, changed ? draft.body.length : start);
        const after = changed ? '' : draft.body.slice(end);
        const lead = before && !before.endsWith('\n') ? '\n' : '';
        const added = lead + links.join('\n') + '\n';
        draft.body = before + added + after;
        caret = before.length + added.length;
      }
      draft.uploading = false;
      const success = links.length ? '已添加 ' + links.length + ' 个附件。' : '';
      draft.status = errors.length ? success + errors.length + ' 个附件上传失败。' + errors[0] : success;
      draft.update();
      if (caret !== undefined && area.isConnected && shadow.activeElement === area) area.setSelectionRange(caret, caret);
    }

    if (settings) {
      picker.accept = settings.accept;
      picker.addEventListener('change', () => {
        void attach([...picker.files]);
        picker.value = '';
      });
      area.addEventListener('paste', event => {
        const files = [...(event.clipboardData?.files || [])];
        if (!files.length) return;
        event.preventDefault();
        void attach(files);
      });
      form.addEventListener('dragover', event => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
      });
      form.addEventListener('drop', event => {
        const files = [...(event.dataTransfer?.files || [])];
        if (!files.length) return;
        event.preventDefault();
        void attach(files);
      });
      controls.append(picker, choose, status);
    }
    controls.append(send);
    area.addEventListener('input', () => {
      draft.body = area.value;
      update();
    });
    form.append(area, controls);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!draft.body.trim() || state.actionPending || draft.uploading) return;
      area.readOnly = true;
      send.textContent = '正在发表…';
      update();
      await runAction(item, item.actions.comment, {
        values: { 'comment[body]': draft.body },
        message: '评论已发表',
        verify: next => next.comments && next.comments.length > item.comments.length,
      });
      if (form.isConnected) {
        area.readOnly = false;
        send.textContent = '发表评论';
        update();
      }
      shadow.getElementById('gist-comments')?.scrollIntoView();
    });
    draft.update = update;
    update();
    return form;
  }

  function renderComments(item) {
    if (!item.actions.comment && !item.comments.length) return null;
    const section = element('section', 'surface-panel gist-comments');
    section.id = 'gist-comments';
    const heading = element('div', 'comment-heading');
    const title = element('h2', '', item.comments.length + ' 个评论');
    title.tabIndex = -1;
    heading.append(title, link('GitHub 评论 ↗', item.path + '#comments', 'btn ghost'));
    section.append(heading);

    for (const comment of item.comments) {
      const article = element('article', 'comment');
      const user = element('div', 'inline');
      user.append(avatar(comment.avatar, comment.author), element('strong', '', comment.author));
      if (comment.date) user.append(element('time', 'heading-meta', formatDateTime(comment.date)));
      if (comment.anchor) user.append(link('↗', item.path + '#' + comment.anchor, 'btn ghost'));
      article.append(user, trustedMarkup(comment.body, true));
      section.append(article);
    }
    if (item.actions.comment) section.append(commentComposer(item));
    return section;
  }

  function fileTabs(files, select) {
    const tabs = element('div', 'tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Gist 文件');
    for (const [index, file] of files.entries()) {
      const tab = button('', () => select(index), 'btn ghost tab');
      tab.append(element('span', 'tab-name'));
      const name = file.name || '未命名文件';
      setFileTabName(tab, name);
      tab.title = name;
      tab.setAttribute('aria-pressed', String(index === state.selection));
      tabs.append(tab);
    }
    return tabs;
  }

  async function copyContent(content) {
    try {
      await navigator.clipboard.writeText(content);
      inform('已复制文件内容');
    } catch {
      inform('复制失败，可以选中文件内容手动复制。');
    }
  }


  function renderDetailFile(editor, item) {
    const file = item.files[state.selection] || item.files[0];
    const content = file.content ?? '';
    const language = detectLanguage(file.name, content);
    const bar = editor.querySelector('.editor-head');
    [...bar.querySelectorAll('.tab')].forEach((tab, index) =>
      tab.setAttribute('aria-pressed', String(index === state.selection))
    );
    bar.querySelector('.editor-tools')?.remove();
    const tools = element('div', 'editor-tools');
    const canPreview = file.markdown || (isMarkdown(file.name) && file.content !== undefined);
    if (canPreview) {
      const markdown = button(state.markdownView ? '源码' : '预览', () => {
        state.markdownView = !state.markdownView;
        renderDetailFile(editor, item);
        bar.querySelector('.markdown-toggle').focus({ preventScroll: true });
      }, 'btn ghost markdown-toggle');
      markdown.setAttribute('aria-pressed', String(state.markdownView));
      tools.append(markdown);
    }
    if (file.raw) tools.append(link('Raw', file.raw, 'btn ghost'));
    if (!file.incomplete && file.content !== undefined) {
      tools.append(button('复制', () => copyContent(file.content), 'btn ghost'));
    }
    tools.append(wordWrapButton(editor));
    syncWordWrap();
    bar.append(tools);

    editor.querySelector('.editor-body')?.remove();
    const body = element('div', 'editor-body');
    if (canPreview && state.markdownView) body.append(file.markdown ? trustedMarkup(file.markdown) : markdownPreview(file.content));
    else body.append(sourceBlock(content, file.name, false, language));
    if (file.incomplete || file.content === undefined) body.append(element('p', 'editor-notice', '当前仅显示 GitHub 网页返回的内容。Raw 可查看原文件。'));
    const footer = element('div', 'editor-footer');
    footer.append(element('span', '', language.name),
      element('span', '', (state.selection + 1) + ' / ' + item.files.length + ' 个文件'));
    body.append(footer);
    editor.append(body);
  }

  function beginDraft(draft, { selection = 0, fromNative = false, content = '' } = {}) {
    state.draft = draft;
    state.draftStart = JSON.stringify(draft);
    if (content) draft.files[selection].content = content;
    state.draftFromNative = fromNative;
    state.draftSettingsOpen = false;
    state.nextDraftFileNumber = draft.files.length + 1;
    state.previousSelection = state.selection;
    state.view = 'edit';
    state.selection = selection;
    state.saveError = '';
    render();
    if (fromNative) shadow.querySelector('.editor-input')?.focus({ preventScroll: true });
  }

  function newGist(fromNative = false, content = '') {
    if (state.view === 'library') state.libraryScroll = dialog.scrollTop;
    state.detailRequest++;
    if (fromNative || state.detail?.pending) state.detail = null;
    const activeTag = !fromNative && state.tag && state.items.flatMap(item => item.tags).find(tag => tagKey(tag) === state.tag);
    beginDraft({
      path: '', title: '', tags: activeTag ? [activeTag] : [],
      tagInput: '', isPublic: true,
      files: [{ name: numberedFilename(1), content: '', oid: '', originalName: '' }],
    }, { fromNative, content });
  }

  function editGist({ fromNative = false } = {}) {
    const detail = state.detail;
    beginDraft({
      path: detail.path, original: detail.original, title: detail.title,
      tags: [...detail.tags], tagInput: '', isPublic: detail.isPublic,
      files: detail.files.map(({ name, content, oid }) => ({ name, content, oid, originalName: name })),
    }, { selection: state.selection, fromNative });
  }

  function cancelEdit() {
    if (state.draftFromNative) {
      closeWorkspace();
      return;
    }
    leaveDraft(() => {
      if (!state.detail) {
        toLibrary();
        return;
      }
      state.draft = null;
      state.selection = state.previousSelection;
      state.view = 'detail';
      render();
    });
  }

  function field(label, control) {
    const container = element('div', 'field');
    const labelNode = element('label', '', label);
    labelNode.htmlFor = control.id;
    container.append(labelNode, control);
    return container;
  }

  function input(id, value, placeholder, onChange) {
    const control = element('input');
    control.id = id;
    control.value = value;
    control.placeholder = placeholder;
    control.addEventListener('input', () => onChange(control.value));
    return control;
  }

  function splitFilename(name) {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? { stem: name.slice(0, dot), suffix: name.slice(dot) } : { stem: name, suffix: '' };
  }

  function setFileTabName(tab, name) {
    const { stem, suffix } = splitFilename(name);
    tab.querySelector('.tab-name').replaceChildren(
      element('span', 'tab-stem', stem),
      element('span', 'tab-suffix', suffix),
    );
    tab.setAttribute('aria-label', name);
  }

  function numberedFilename(number) {
    return '代码 ' + number + '.txt';
  }

  function filenameForFormat(file, format, files) {
    const name = file.name.trim();
    if (format.filenamePattern?.test(name)) return name;
    const { stem, suffix } = splitFilename(name);
    const named = namedFileFormat(name);
    const extension = suffix.slice(1).toLowerCase();
    if (!format.filename && !named &&
        (format.extensions.includes(extension) ||
          (Object.hasOwn(ambiguousFormats, extension) && fileFormat(name, file.content) === format))) return name;
    const basename = named ? 'snippet' : stem.replace(/^\./, '') || 'snippet';
    const preferred = format.filename || basename + '.' + format.extension;
    if (!format.filename && !named) return preferred;
    const { stem: preferredStem, suffix: preferredSuffix } = splitFilename(preferred);
    const used = new Set(files.filter(other => other !== file).map(other => other.name.toLowerCase()));
    let candidate = preferred;
    for (let number = 2; used.has(candidate.toLowerCase()); number++) {
      candidate = preferredStem + '.' + number + preferredSuffix;
    }
    return candidate;
  }

  function checkFilename(name) {
    if (!name || /[\\/\r\n\0]/.test(name) || ['.', '..'].includes(name)) {
      throw new Error('请输入有效的文件名，文件名不能包含斜杠。');
    }
  }

  function finishInlineRenames(scope) {
    const active = shadow.activeElement;
    if (active?.matches('input.inline-filename') && scope.contains(active)) active.blur();
    return scope.querySelector('input.inline-filename:invalid')?.reportValidity() ?? true;
  }

  function inlineRename(trigger, { label, value, commit, placeholder = '', stem = false, click = false }) {
    function start() {
      if (trigger.disabled || trigger.hidden) return;
      const edit = element('input', 'inline-filename');
      edit.type = 'text';
      edit.defaultValue = value();
      edit.placeholder = placeholder;
      edit.spellcheck = false;
      edit.autocomplete = 'off';
      edit.setAttribute('aria-label', label);
      trigger.after(edit);
      trigger.hidden = true;
      let finished = false;
      let composing = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        trigger.hidden = false;
        edit.remove();
      };
      function apply() {
        try {
          if (edit.value !== edit.defaultValue) commit(edit.value.trim());
        } catch (error) {
          edit.setCustomValidity(error.message);
          return false;
        }
        finish();
        return true;
      }
      edit.addEventListener('blur', () => {
        if (!finished && !apply()) inform(edit.validationMessage);
      });
      edit.addEventListener('pointerleave', event => {
        if (event.pointerType === 'mouse' && !event.buttons && !composing && edit.value !== edit.defaultValue) edit.blur();
      });
      edit.addEventListener('compositionstart', () => { composing = true; });
      edit.addEventListener('compositionend', () => { composing = false; });
      edit.addEventListener('input', () => edit.setCustomValidity(''));
      edit.addEventListener('keydown', event => {
        if (composing || event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Enter' && !apply()) {
          edit.reportValidity();
          return;
        }
        if (event.key === 'Escape') finish();
        trigger.focus({ preventScroll: true });
      });
      edit.focus();
      edit.setSelectionRange(0, stem ? splitFilename(edit.value).stem.length : edit.value.length);
    }
    if (!click) trigger.addEventListener('dblclick', start);
    trigger.addEventListener('keydown', event => {
      if (event.key === 'F2') {
        event.preventDefault();
        start();
      }
    });
    if (click) trigger.addEventListener('click', start);
    return start;
  }

  function fileFormatPicker(file, onSelect) {
    const field = element('div', 'file-format');
    const caption = element('span');
    const trigger = button('', () => {
      if (!popup.hidden) {
        close();
        return;
      }
      open();
      search.focus({ preventScroll: true });
    }, 'btn dropdown-trigger format-trigger');
    trigger.append(caption, icon('down'));
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-haspopup', 'listbox');
    const search = element('input', 'dropdown-trigger format-search');
    search.type = 'text';
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-label', '编程语言');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-expanded', 'false');
    const magnifier = icon('search');
    magnifier.classList.add('format-icon');
    const popup = element('div', 'format-popup dropdown-panel');
    popup.hidden = true;
    const list = element('div', 'format-list dropdown-list');
    list.id = 'gist-file-formats';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '编程语言');
    search.setAttribute('aria-controls', list.id);
    trigger.setAttribute('aria-controls', list.id);
    const empty = element('div', 'format-empty', '没有匹配的语言');
    empty.setAttribute('role', 'status');
    popup.append(list, empty);
    field.append(trigger, search, magnifier, popup);
    let selected;
    let displayName;
    let matches = [];
    let activeIndex = -1;

    function syncSelection() {
      selected = draftFileFormats.get(file) || fileFormat(file.name, file.content);
      const language = detectLanguage(file.name, file.content, selected);
      displayName = language.name;
      caption.textContent = displayName;
      trigger.setAttribute('aria-label', '编程语言：' + displayName);
      if (popup.hidden && search.value !== displayName) search.value = displayName;
      return language;
    }

    function activate(index) {
      list.children[activeIndex]?.removeAttribute('data-active');
      activeIndex = index;
      const option = list.children[index];
      if (!option) {
        search.removeAttribute('aria-activedescendant');
        return;
      }
      option.setAttribute('data-active', '');
      search.setAttribute('aria-activedescendant', option.id);
      if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
      const bottom = option.offsetTop + option.offsetHeight;
      if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }

    function close() {
      popup.hidden = true;
      search.value = displayName;
      search.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-expanded', 'false');
      activate(-1);
    }

    function choose(format) {
      if (!onSelect(format)) return;
      close();
      if (compactLayout.matches) trigger.focus({ preventScroll: true });
      else search.select();
    }

    function showMatches() {
      const query = search.value.trim().toLowerCase().replace(/^\./, '');
      matches = fileFormats.filter(({ name, extensions, filename }) => name.toLowerCase().includes(query) ||
        extensions.some(extension => extension.startsWith(query)) ||
        filename?.toLowerCase().replace(/^\./, '').includes(query) ||
        (name === 'Plain Text' && '纯文本'.includes(query)) || (name === 'Prompt' && '提示词'.includes(query)));
      if (query) {
        const isExact = format => format.name.toLowerCase() === query || format.extension === query;
        matches.sort((a, b) => Number(isExact(b)) - Number(isExact(a)));
      }
      list.replaceChildren(...matches.map((format, index) => {
        const option = element('div', 'format-option dropdown-option');
        option.id = list.id + '-' + index;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(format === selected));
        option.textContent = format.name;
        option.addEventListener('click', () => choose(format));
        return option;
      }));
      empty.hidden = matches.length > 0;
      list.scrollTop = 0;
      activate(matches.length ? query ? 0 : Math.max(0, matches.indexOf(selected)) : -1);
    }

    function open(query = '') {
      if (!popup.hidden) return;
      search.value = query;
      search.placeholder = displayName;
      search.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-expanded', 'true');
      popup.hidden = false;
      showMatches();
    }

    trigger.addEventListener('pointerdown', event => {
      if (!popup.hidden) event.preventDefault();
    });
    search.addEventListener('focus', () => open());
    search.addEventListener('click', () => open());
    search.addEventListener('blur', close);
    search.addEventListener('input', () => {
      if (popup.hidden) open(search.value);
      else showMatches();
    });
    list.addEventListener('mousedown', event => {
      if (event.target.closest('.format-option')) event.preventDefault();
    });
    search.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape' && !popup.hidden) {
        event.preventDefault();
        event.stopPropagation();
        close();
        if (compactLayout.matches) trigger.focus({ preventScroll: true });
        else search.select();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (popup.hidden) open();
        else if (matches[activeIndex]) choose(matches[activeIndex]);
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (popup.hidden) open();
        else if (matches.length) {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          activate((activeIndex + step + matches.length) % matches.length);
        }
      }
    });

    return { field, syncSelection };
  }

  function tagEditor(draft) {
    const box = element('div', 'field');
    const label = element('label', '', '标签');
    label.htmlFor = 'gist-tags';
    const entry = element('div', 'tag-entry');
    const control = element('input');
    control.id = label.htmlFor;
    control.type = 'text';
    control.value = draft.tagInput;
    control.placeholder = '添加标签';
    control.autocomplete = 'off';
    const help = '回车或逗号添加。例 #Java、#DateTime';
    const note = element('small', 'tag-note', help);
    note.id = 'gist-tags-note';
    control.setAttribute('aria-describedby', note.id);
    box.append(label, entry, note);
    entry.append(control);

    function renderTags() {
      entry.querySelectorAll('.tag-chip').forEach(chip => chip.remove());
      for (const tag of draft.tags) {
        const chip = button('#' + tag + ' ×', () => {
          draft.tags = draft.tags.filter(value => value !== tag);
          renderTags();
          control.focus();
        }, 'tag-chip');
        chip.setAttribute('aria-label', '移除标签 #' + tag);
        entry.insertBefore(chip, control);
      }
    }

    function commitTags() {
      try {
        draft.tags = uniqueTags([...draft.tags, ...readTags(control.value)]);
        draft.tagInput = control.value = '';
        note.removeAttribute('role');
        control.removeAttribute('aria-invalid');
        note.textContent = help;
        renderTags();
      } catch (error) {
        note.setAttribute('role', 'alert');
        control.setAttribute('aria-invalid', 'true');
        note.textContent = error.message;
      }
    }

    control.addEventListener('input', event => {
      draft.tagInput = control.value;
      if (!event.isComposing && /[,，、]$/u.test(control.value)) commitTags();
    });
    control.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      commitTags();
    });
    control.addEventListener('paste', event => {
      const text = event.clipboardData?.getData('text/plain');
      if (!text || !tagSeparator.test(text)) return;
      event.preventDefault();
      // Preserve pasted separators before the single-line field removes line breaks.
      const from = control.selectionStart;
      const to = control.selectionEnd;
      control.value = control.value.slice(0, from) + text.replace(/[\r\n]+/g, ',') + control.value.slice(to);
      draft.tagInput = control.value;
      commitTags();
    });
    renderTags();
    return box;
  }

  function renderEditor() {
    const draft = state.draft;
    const isNew = !draft.path;
    const header = element('div', 'editor-title');
    const titleGroup = element('div', 'detail-heading');
    const heading = element('h1');
    const titleButton = element('button', 'rename-title');
    const titleText = element('span');
    titleButton.type = 'button';
    titleButton.title = '修改标题，移开鼠标或离开输入框确认';
    titleButton.setAttribute('aria-keyshortcuts', 'F2');
    titleButton.append(titleText, icon('edit'));
    heading.append(titleButton);
    titleGroup.append(windowDots(), heading);
    header.append(titleGroup, element('span', 'pill', isNew ? '新建草稿' : '编辑草稿'));
    const form = element('form');
    form.noValidate = true;
    form.addEventListener('submit', event => {
      event.preventDefault();
      void submitDraft();
    });

    const error = element('p', 'notice', state.saveError);
    error.id = 'save-error';
    error.hidden = !state.saveError;
    error.setAttribute('role', 'alert');
    error.tabIndex = -1;

    function updateTitle(value) {
      draft.title = value;
      titleText.textContent = value.trim() || (isNew ? '创建 Gist' : '编辑 Gist');
      heading.setAttribute('aria-label', titleText.textContent);
      titleButton.setAttribute('aria-label', '修改标题：' + titleText.textContent);
    }
    const titleInput = input('gist-title', draft.title, '留空时使用文件名', updateTitle);
    updateTitle(draft.title);
    inlineRename(titleButton, {
      label: '修改标题', value: () => draft.title, click: true,
      placeholder: isNew ? '输入 Gist 标题' : '',
      commit: value => {
        titleInput.value = value;
        updateTitle(value);
      },
    });
    const fields = element('div', 'form-grid');
    fields.append(field('标题', titleInput), tagEditor(draft));

    const editor = element('div', 'editor');
    const bar = element('div', 'editor-head draft-toolbar');
    const tabs = element('div', 'tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Gist 文件');
    const tools = element('div', 'draft-tools');
    editor.append(header, bar);
    bar.append(tabs, tools);
    const renameActions = new WeakMap();
    let syncFileEditor;
    const activeFile = () => draft.files[state.selection];

    function updateTabs() {
      [...tabs.querySelectorAll('.draft-tab')].forEach((wrapper, index) => {
        const file = draft.files[index];
        const tab = wrapper.querySelector('.tab');
        const active = file === activeFile();
        wrapper.classList.toggle('active', active);
        tab.setAttribute('aria-pressed', String(active));
        setFileTabName(tab, file.name);
        tab.title = file.name + '\n双击修改文件名，移开鼠标或离开输入框确认';
        const remove = wrapper.querySelector('.draft-tab-remove');
        if (remove) remove.setAttribute('aria-label', '删除文件 ' + file.name);
      });
    }

    function rename(file, name, format) {
      checkFilename(name);
      if (draft.files.some(other => other !== file && other.name.toLowerCase() === name.toLowerCase())) {
        throw new Error('同一条 Gist 中的文件名不能重复。');
      }
      if (format) draftFileFormats.set(file, format);
      else if (fileExtension(name) !== fileExtension(file.name) ||
          namedFileFormat(name) !== namedFileFormat(file.name)) draftFileFormats.delete(file);
      file.name = name;
      updateTabs();
      if (file === activeFile()) syncFileEditor();
    }

    function renameStem(file, name) {
      checkFilename(name);
      if (name === splitFilename(file.name).stem) return;
      const suffix = fileFormat(file.name).filename ? '' : splitFilename(file.name).suffix;
      rename(file, suffix && !name.toLowerCase().endsWith(suffix.toLowerCase()) ? name + suffix : name);
    }

    function selectFile(file) {
      state.selection = draft.files.indexOf(file);
      updateTabs();
      syncFileEditor = renderEditFile(editor, tools, (name, format) => rename(file, name, format),
        () => renameActions.get(file)?.());
    }

    function addFile() {
      if (!finishInlineRenames(tabs)) return;
      const stems = new Set(draft.files.map(file => splitFilename(file.name).stem));
      let name;
      do { name = numberedFilename(state.nextDraftFileNumber++); }
      while (stems.has(splitFilename(name).stem));
      const file = { name, content: '', oid: '', originalName: '' };
      draft.files.push(file);
      renderTabs();
      selectFile(file);
      tabs.scrollLeft = tabs.scrollWidth;
      editor.querySelector('.editor-input').focus({ preventScroll: true });
    }

    function removeFile(file) {
      if (draft.files.length === 1 || !finishInlineRenames(tabs)) return;
      if (file.content || file.originalName) {
        confirmAction({
          title: '从草稿移除文件？',
          message: '将从当前草稿移除「' + file.name + '」。',
          label: '移除文件',
          action: () => removeDraftFile(file),
        });
      } else removeDraftFile(file);
    }

    function removeDraftFile(file) {
      const selected = activeFile();
      const index = draft.files.indexOf(file);
      const scroll = tabs.scrollLeft;
      draft.files.splice(index, 1);
      renderTabs();
      if (selected === file) selectFile(draft.files[Math.min(index, draft.files.length - 1)]);
      else {
        state.selection = draft.files.indexOf(selected);
        updateTabs();
      }
      tabs.scrollLeft = scroll;
      tabs.querySelector('.draft-tab.active .tab')?.focus({ preventScroll: true });
    }

    function renderTabs() {
      const labels = draft.files.map(file => {
        const wrapper = element('div', 'draft-tab');
        const tab = button('', () => { if (file !== activeFile()) selectFile(file); }, 'btn tab');
        tab.append(element('span', 'tab-name'));
        tab.setAttribute('aria-keyshortcuts', 'F2');
        renameActions.set(file, inlineRename(tab, {
          label: '修改文件名', value: () => file.name, stem: true,
          commit: name => {
            if (name === file.name) return;
            if (splitFilename(name).suffix || /^\.[^.]/.test(name) || namedFileFormat(name)) rename(file, name);
            else renameStem(file, name);
          },
        }));
        wrapper.append(tab);
        if (draft.files.length > 1) wrapper.append(iconButton('close', '删除文件', () => removeFile(file), 'btn ghost icon draft-tab-remove'));
        return wrapper;
      });
      const add = iconButton('plus', '新增文件', addFile, 'btn icon draft-tab-add');
      tabs.replaceChildren(...labels, add);
    }

    const controls = element('div', 'edit-controls');
    if (isNew) {
      const access = element('div', 'visibility-field');
      const label = element('span', 'share-label', '可见范围');
      const note = element('p', 'hint');
      note.id = 'gist-visibility-note';
      const visibility = element('div', 'draft-visibility');
      const describe = () => {
        note.textContent = draft.isPublic ? '公开 Gist 可以被他人搜索和查看。' : 'Secret Gist 不会公开列出，但任何知道链接的人都可以访问。';
      };
      visibility.setAttribute('role', 'radiogroup');
      visibility.setAttribute('aria-label', '可见范围');
      for (const [value, label] of [['public', '公开'], ['secret', 'Secret']]) {
        const option = element('label', 'visibility-option');
        const radio = element('input');
        radio.type = 'radio';
        radio.name = 'gist-visibility';
        radio.value = value;
        radio.checked = draft.isPublic === (value === 'public');
        radio.addEventListener('change', () => {
          draft.isPublic = radio.value === 'public';
          describe();
        });
        radio.setAttribute('aria-describedby', note.id);
        option.append(radio, element('span', 'visibility-segment', label));
        visibility.append(option);
      }
      describe();
      access.append(label, visibility, note);
      controls.append(access);
    } else {
      controls.append(visibilityPill(draft.isPublic));
    }

    const actions = element('div', 'actions');
    const save = element('button', 'btn primary', state.saving ? '正在保存…' : (isNew ? '创建 Gist' : '保存修改'));
    save.type = 'submit';
    actions.append(button('取消', cancelEdit), save);
    controls.append(actions);
    const settings = element('details', 'surface-panel draft-settings');
    const summary = element('summary', 'disclosure', '标题和标签');
    summary.prepend(icon('right'));
    settings.open = state.draftSettingsOpen;
    settings.append(summary, fields);
    settings.addEventListener('toggle', () => { if (settings.isConnected) state.draftSettingsOpen = settings.open; });
    form.append(error, editor, settings, controls);
    main.append(form);
    renderTabs();
    selectFile(activeFile());
    if (state.saving) form.querySelectorAll('input,textarea,select,button').forEach(control => { control.disabled = true; });
  }

  function renderEditFile(editor, tools, rename, startRename) {
    editorResizeObserver?.disconnect();
    const draft = state.draft;
    const file = draft.files[state.selection];
    const body = element('div', 'editor-body');
    const picker = fileFormatPicker(file, format => {
      try {
        rename(filenameForFormat(file, format, draft.files), format);
        return true;
      } catch (error) {
        inform(error.message);
        return false;
      }
    });
    const surface = element('div', 'edit-surface');
    const gutter = element('pre', 'edit-gutter');
    const highlight = element('pre', 'source edit-highlight');
    gutter.setAttribute('aria-hidden', 'true');
    highlight.setAttribute('aria-hidden', 'true');
    const area = element('textarea', 'editor-input');
    area.value = file.content ?? '';
    area.spellcheck = false;
    area.placeholder = '在这里输入代码、Markdown 或提示词…';
    area.setAttribute('aria-label', '文件内容');
    const footer = element('div', 'editor-footer');
    const lines = element('span');
    footer.append(element('span', '', '⌘ / Ctrl + Enter 保存'), lines);
    let composing = false;
    let gutterCount = 0;
    let highlightTimer;
    let previewOpen = false;
    const previewPane = element('div', 'edit-preview');
    previewPane.hidden = true;
    const previewButton = button('预览', () => {
      previewOpen = !previewOpen;
      updatePreview();
      if (!previewOpen) area.focus({ preventScroll: true });
    }, 'btn ghost preview-file');
    function updatePreview() {
      const canPreview = isMarkdown(file.name);
      if (!canPreview) previewOpen = false;
      previewButton.hidden = !canPreview;
      previewButton.textContent = previewOpen ? '源码' : '预览';
      previewButton.setAttribute('aria-pressed', String(previewOpen));
      previewPane.hidden = !previewOpen;
      surface.hidden = previewOpen;
      if (previewOpen) previewPane.replaceChildren(area.value.trim() ? markdownPreview(area.value) :
        element('p', 'rendered-md heading-meta', '输入 Markdown 内容后，预览将显示在这里。'));
    }
    function syncScroll() {
      if (surface.hidden) return;
      const bottom = (area.offsetHeight - area.clientHeight) + 'px';
      gutter.style.bottom = bottom;
      highlight.style.bottom = bottom;
      highlight.style.right = (area.offsetWidth - area.clientWidth) + 'px';
      gutter.scrollTop = area.scrollTop;
      highlight.scrollTop = area.scrollTop;
      highlight.scrollLeft = area.scrollLeft;
    }
    function paintOverlay(content, grammar, wrappedNumbers) {
      if (!area.isConnected) return;
      const { lines, colored } = grammar || wrappedNumbers ? tokenLines(content, grammar, 2500, editorTextLimit) :
        { lines: [], colored: false };
      highlight.hidden = !colored && !wrappedNumbers;
      surface.classList.toggle('highlighted', colored);
      const rows = document.createDocumentFragment();
      if (!highlight.hidden) {
        for (const [index, segments] of lines.entries()) {
          // Each logical line grows with its text and carries just one number.
          const row = element('span', 'edit-line');
          if (wrappedNumbers) row.dataset.number = index + 1;
          appendTokenLine(row, segments);
          rows.append(row);
        }
      }
      highlight.replaceChildren(rows);
      syncScroll();
    }
    function updateEditor(deferHighlight = false) {
      const content = area.value;
      let count = 1;
      for (let offset = content.indexOf('\n'); offset !== -1; offset = content.indexOf('\n', offset + 1)) count++;
      lines.textContent = count + ' 行';
      const numbered = count <= 2500;
      const wrappedNumbers = numbered && state.wordWrap;
      surface.classList.toggle('numbered', numbered);
      gutter.hidden = !numbered;
      const unwrappedCount = numbered && !state.wordWrap ? count : 0;
      if (unwrappedCount !== gutterCount) {
        gutterCount = unwrappedCount;
        gutter.textContent = Array.from({ length: gutterCount }, (_, index) => index + 1).join('\n');
      }
      const { grammar } = picker.syncSelection();
      const canHighlight = !composing && count <= 2500 && content.length > 0 &&
        content.length <= editorTextLimit && hasGrammar(grammar);
      clearTimeout(highlightTimer);
      if (canHighlight && deferHighlight) {
        paintOverlay(content, null, wrappedNumbers);
        highlightTimer = setTimeout(() => paintOverlay(content, grammar, wrappedNumbers), 70);
      } else {
        paintOverlay(content, canHighlight ? grammar : null, wrappedNumbers);
      }
    }
    area.addEventListener('input', () => {
      file.content = area.value;
      updateEditor(true);
    });
    area.addEventListener('scroll', syncScroll);
    editorResizeObserver = new ResizeObserver(syncScroll);
    editorResizeObserver.observe(area);
    area.addEventListener('compositionstart', () => {
      composing = true;
      updateEditor();
    });
    area.addEventListener('compositionend', () => {
      composing = false;
      updateEditor();
    });
    area.addEventListener('keydown', event => {
      if (!event.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void submitDraft();
      }
    });

    surface.append(gutter, highlight, area);
    body.append(surface, previewPane, footer);
    tools.replaceChildren(previewButton);
    if (draft.path) tools.append(iconButton('edit', '修改文件名', startRename, 'btn ghost icon rename-file'));
    tools.append(picker.field, wordWrapButton(editor, () => {
      area.wrap = state.wordWrap ? 'soft' : 'off';
      updateEditor();
    }));
    const previous = editor.querySelector('.editor-body');
    if (previous) previous.replaceWith(body);
    else editor.append(body);
    syncWordWrap();
    updatePreview();
    return () => {
      updateEditor();
      updatePreview();
    };
  }

  function validatedFiles(files) {
    const result = files.map(file => ({ ...file, name: file.name.trim() }));
    const names = new Set();
    for (const file of result) {
      checkFilename(file.name);
      if (names.has(file.name.toLowerCase())) throw new Error('同一条 Gist 中的文件名不能重复。');
      names.add(file.name.toLowerCase());
      if (!file.originalName && !file.content?.length) throw new Error('请填写 ' + file.name + ' 的内容。');
    }
    return result;
  }

  function displaySaveError(message) {
    state.saveError = message;
    const box = shadow.getElementById('save-error');
    box.textContent = message;
    box.hidden = false;
    box.focus();
  }

  async function submitDraft() {
    const draft = state.draft;
    if (!draft || state.saving || !finishInlineRenames(main)) return;
    let files;
    let description;
    try {
      files = validatedFiles(draft.files);
      const typed = readDescription(draft.title);
      const tags = [...typed.tags, ...draft.tags, ...readTags(draft.tagInput)];
      description = writeDescription({ title: typed.title || files[0].name, tags });
    } catch (error) {
      displaySaveError(error.message);
      return;
    }

    state.saveError = '';
    state.saving = true;
    render();
    let path;
    try {
      path = await saveGist(draft, description, files);
    } catch (error) {
      state.saving = false;
      render();
      displaySaveError(error.message);
      return;
    }
    state.saving = false;
    invalidateLibrary();
    if (usingPublicSearch()) stopPublicSearch();
    await openDetail(path, { isPublic: draft.isPublic }, { selection: state.selection });
    inform(draft.path ? '已保存到 GitHub Gist' : '已在 GitHub 创建 Gist');
    await loadLibrary();
  }

  platform.watchSetting(wordWrapSetting, value => setWordWrap(value !== false));
  void Promise.resolve(platform.readSetting(wordWrapSetting, true)).then(value => {
    if (!wordWrapChanged) setWordWrap(value !== false);
  }).catch(() => {});

  const currentUrl = new URL(location.href);
  const launchHash = /^#gist-workspace=(library|create(?::([a-f0-9]{32}))?)$/.exec(currentUrl.hash);
  const selectionToken = launchHash?.[2];
  const intent = currentUrl.searchParams.get(legacyOpenParam) ?? (selectionToken ? 'create' : launchHash?.[1]) ?? null;
  function openIntent(entry) {
    const destination = typeof entry === 'string' ? entry : entry?.destination;
    const content = typeof entry?.content === 'string' ? entry.content : '';
    if ((!state.open || content) && (destination === 'library' || destination === 'create')) openWorkspace(destination, content);
  }

  if (intent !== null) {
    currentUrl.searchParams.delete(legacyOpenParam);
    if (launchHash) currentUrl.hash = '';
    history.replaceState(history.state, '', currentUrl);
    if (intent === 'create' && selectionToken) {
      void Promise.resolve().then(() => platform.takeIntent(selectionToken)).catch(() => null).then(entry => {
        openIntent(entry || 'create');
        if (!entry && login) inform('选区已失效，请回到原网页重新创建。');
      });
    } else if (intent === 'library' || intent === 'create') openWorkspace(intent);
    else if (intent === '1') openWorkspace();
    else rememberWorkspaceEntry(null);
  } else {
    const entry = rememberedWorkspaceEntry();
    if (entry) openWorkspace(entry);
    else void Promise.resolve(platform.takeIntent()).then(openIntent).catch(() => {});
  }
})();
