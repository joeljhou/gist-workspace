(() => {
  'use strict';

  if (location.origin !== 'https://gist.github.com' || /\/(?:raw|archive)(?:\/|$)/.test(location.pathname) || document.contentType !== 'text/html') return;

  const platform = globalThis.gistWorkspacePlatform;
  const { preferences } = platform;
  const { menus, listing } = globalThis.gistWorkspaceLocale;

  // Bind only UI strings. Gist content, filenames and typed text are never translated.
  // Updating individual text nodes keeps editor undo stacks, selections and open dialogs intact.
  const bindings = new WeakMap();
  const translate = (zh, en) => preferences.locale === 'zh-CN' ? zh : en;
  const t = (zh, en) => () => translate(zh, en);
  const textOf = value => typeof value === 'function' ? value() : value;

  function bind(node, key, value, write) {
    const update = () => write(textOf(value));
    if (typeof value === 'function') {
      if (!bindings.has(node)) {
        bindings.set(node, new Map());
        node.dataset.localized = '';
      }
      bindings.get(node).set(key, update);
    } else {
      bindings.get(node)?.delete(key);
    }
    update();
  }

  function setText(node, value) {
    const text = document.createTextNode('');
    node.replaceChildren(text);
    bind(node, 'text', value, next => { text.data = next; });
  }

  function attr(node, key, value) {
    bind(node, key, value, next => node.setAttribute(key, next));
  }

  function uiError(message) {
    return Object.assign(new Error(textOf(message)), { localized: message });
  }

  function errorMessage(error) {
    if (error.localized) return error.localized;
    if (error.name === 'TimeoutError') return t('请求超时，请重试。', 'The request timed out. Try again.');
    if (error instanceof TypeError && /network|fetch|connection/i.test(error.message)) {
      return t('无法连接 GitHub，请检查网络后重试。', 'Could not reach GitHub. Check your connection and try again.');
    }
    return t('GitHub 返回了无效的响应，请重试。', 'GitHub returned an invalid response. Try again.');
  }

  function commentCount(count) {
    return t(count + ' 个评论', count + (count === 1 ? ' comment' : ' comments'));
  }

  const login = document.querySelector('meta[name="user-login"]')?.content?.trim();
  const profilePath = '/' + login;
  const starredPath = profilePath + '/starred';
  const descriptionField = 'gist[description]';
  const contentsPrefix = 'gist[contents][]';
  const legacyOpenParam = 'gist-workspace';
  const discoverPath = '/discover';
  const librarySorts = {
    'created-desc': [t('最近创建', 'Newest first'), 'created', 'desc'],
    'created-asc': [t('最早创建', 'Oldest first'), 'created', 'asc'],
    'updated-desc': [t('最近更新', 'Recently updated'), 'updated', 'desc'],
    'updated-asc': [t('最早更新', 'Least recently updated'), 'updated', 'asc'],
  };
  const searchSorts = {
    best: [t('最佳匹配', 'Best match'), '', ''],
    'stars-desc': [t('收藏最多', 'Most stars'), 'stars', 'desc'],
    'stars-asc': [t('收藏最少', 'Fewest stars'), 'stars', 'asc'],
    'forks-desc': [t('Fork 最多', 'Most forks'), 'forks', 'desc'],
    'forks-asc': [t('Fork 最少', 'Fewest forks'), 'forks', 'asc'],
    'updated-desc': [t('最近更新', 'Recently updated'), 'updated', 'desc'],
    'updated-asc': [t('最早更新', 'Least recently updated'), 'updated', 'asc'],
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
      throw uiError(t('标签最多 24 个字符，可用文字、数字、- . + #，也可以写成「主题/子主题」。', 'Tags can contain up to 24 characters. Use letters, numbers, - . + # or a topic/subtopic pair.'));
    }
    return uniqueTags(tags);
  }

  function sameSite(path) {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) throw uiError(t('GitHub Gist 返回了意外的地址。', 'GitHub Gist returned an unexpected URL.'));
    return url;
  }

  const priority = { interaction: 0, page: 1, filter: 2, background: 3 };
  const reads = {
    active: new Set(), queue: new Set(), shared: new Map(), generation: 0,
    retryAt: 0, wake: null, frozen: false, scheduled: false,
  };
  const listingDetails = { limit: 4, failures: 0, fast: 0 };

  function readError(kind, message, extra) {
    return Object.assign(uiError(message), { kind }, extra);
  }

  function normalizeLogin(value) {
    return String(value || '').trim().toLowerCase();
  }

  function sameLogin(left, right) {
    return Boolean(normalizeLogin(left)) && normalizeLogin(left) === normalizeLogin(right);
  }

  function hostLogin() {
    return document.querySelector('meta[name="user-login"]')?.content;
  }

  function documentLogin(doc) {
    return doc?.querySelector('meta[name="user-login"]')?.content;
  }

  function viewerMismatch(value) {
    return Boolean(login) && normalizeLogin(value) !== normalizeLogin(login);
  }

  function assertHostViewer() {
    if (!login || reads.frozen) return;
    if (viewerMismatch(hostLogin() || '')) {
      freezeWorkspace();
      throw readError('identity', t(...listing.changed));
    }
  }

  function listingKey(path) {
    return path ? normalizedPathname(path) : '';
  }

  const semanticQueryKeys = ['q', 'p', 's', 'o', 'page', 'since', 'direction', 'sort'];

  function semanticParam(url, key) {
    const value = url.searchParams.get(key);
    if (value == null || value === '') {
      if (key === 'page' || key === 'p') return '1';
      if (normalizedPathname(url.pathname) !== '/search') {
        if (key === 'sort') return 'created';
        if (key === 'direction') return 'desc';
      }
      return '';
    }
    return key === 'q' ? value.trim() : value;
  }

  function sameSemanticRequest(requested, actual) {
    return normalizedPathname(requested.pathname) === normalizedPathname(actual.pathname) &&
      semanticQueryKeys.every(key => semanticParam(requested, key) === semanticParam(actual, key));
  }

  function checkResponse(response) {
    const { status } = response;
    if (status === 429) {
      const value = response.headers.get('Retry-After')?.trim() || '';
      const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
      const wait = Number.isFinite(delay) ? Math.max(0, delay) : 60000;
      reads.retryAt = Math.max(reads.retryAt, Date.now() + wait);
      throw readError('rateLimit', t(...listing.limited(Math.ceil(wait / 1000))), { status, retryAt: reads.retryAt });
    }
    if (status === 401 || status === 403) {
      throw readError('auth', t(...listing.denied(status)), { status });
    }
    if (!response.ok) throw readError('http', t('GitHub Gist 返回 HTTP ' + status + '。', 'GitHub Gist returned HTTP ' + status + '.'), { status });
  }

  function confirmDocumentViewer(doc, { fragment = false, required = true } = {}) {
    const viewer = documentLogin(doc);
    if (reads.frozen) {
      throw readError('identity', t(...listing.changed));
    }
    if (viewer != null && viewerMismatch(viewer)) {
      freezeWorkspace();
      throw readError('identity', t(...listing.changed));
    }
    if (required && !fragment && viewerMismatch(viewer || '')) {
      freezeWorkspace();
      throw readError('identity', t(...listing.changed));
    }
  }

  function scheduleReads() {
    if (reads.scheduled || reads.frozen) return;
    reads.scheduled = true;
    queueMicrotask(drainReads);
  }

  function drainReads() {
    reads.scheduled = false;
    if (reads.frozen || !reads.queue.size) return;
    const delay = reads.retryAt - Date.now();
    if (delay > 0) {
      clearTimeout(reads.wake);
      reads.wake = setTimeout(scheduleReads, Math.min(delay, 2147483647));
      return;
    }
    while (reads.active.size < 4 && reads.queue.size) {
      const active = [...reads.active];
      const reserved = active.filter(job => job.slot !== priority.interaction).length >= 3;
      const enrichment = active.filter(job => job.slot >= priority.filter);
      const background = enrichment.filter(job => job.slot === priority.background);
      let next;
      for (const job of reads.queue) {
        if (next && next.rank <= job.rank) continue;
        if (job.rank !== priority.interaction && reserved) continue;
        if (job.rank >= priority.filter && enrichment.length >= listingDetails.limit) continue;
        if (job.rank === priority.background && background.length >= 2) continue;
        next = job;
        if (job.rank === priority.interaction) break;
      }
      if (!next) break;
      reads.queue.delete(next);
      next.slot = next.rank;
      reads.active.add(next);
      for (const consumer of next.consumers) consumer.start();
      void performRead(next);
    }
  }

  function forgetRead(job) {
    reads.queue.delete(job);
    if (reads.shared.get(job.key) === job) reads.shared.delete(job.key);
  }

  async function performRead(job) {
    let result, failure;
    try {
      result = await job.run(job.controller.signal);
    } catch (error) {
      failure = job.controller.signal.reason || error;
      if (failure instanceof TypeError) failure.kind = 'network';
    } finally {
      reads.active.delete(job);
      forgetRead(job);
      for (const consumer of job.consumers) consumer.finish(failure, result);
      scheduleReads();
    }
  }

  // Deadlines belong to consumers, not the shared fetch. Time waiting for a
  // slot (or Retry-After) is not counted as time spent reading the response.
  function scheduleRead(run, { key, signal, rank = priority.interaction, timeout = 25000, onStart, track } = {}) {
    return new Promise((resolve, reject) => {
      if (reads.frozen) throw readError('identity', t(...listing.changed));
      signal?.throwIfAborted();
      let job = key && reads.shared.get(key);
      if (!job) {
        job = { key, run, rank, consumers: new Set(), controller: new AbortController() };
        reads.queue.add(job);
        if (key) reads.shared.set(key, job);
      }
      let timer;
      const cancel = () => consumer.finish(signal.reason);
      const consumer = {
        rank,
        start() {
          onStart?.();
          timer = setTimeout(() => this.finish(new DOMException('Timed out', 'TimeoutError')), timeout);
        },
        finish(error, value) {
          if (!job.consumers.delete(this)) return;
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          if (!job.consumers.size) {
            forgetRead(job);
            if (reads.active.has(job)) job.controller.abort(error);
          } else if (reads.queue.has(job)) {
            job.rank = Math.min(...[...job.consumers].map(entry => entry.rank));
          }
          if (error) reject(error);
          else resolve(value);
        },
      };
      job.consumers.add(consumer);
      signal?.addEventListener('abort', cancel, { once: true });
      job.rank = Math.min(job.rank, rank);
      if (reads.active.has(job)) consumer.start();
      track?.(next => {
        if (!job.consumers.has(consumer) || next >= consumer.rank) return;
        consumer.rank = next;
        job.rank = Math.min(job.rank, next);
        scheduleReads();
      });
      scheduleReads();
    });
  }

  async function readDocument(url, signal, options = {}) {
    if (reads.frozen) throw readError('identity', t(...listing.changed));
    const { fragment = false, headers, ...fetchOptions } = options;
    const response = await fetch(url, {
      cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', signal, headers, ...fetchOptions,
    });
    signal.throwIfAborted();
    if (response.status === 429) checkResponse(response);
    const finalUrl = sameSite(response.url);
    const html = await response.text();
    signal.throwIfAborted();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    confirmDocumentViewer(doc, { fragment, required: response.ok });
    checkResponse(response);
    // Creation follows a 303 to a newly assigned Gist. saveGist validates it.
    if (fetchOptions.method !== 'POST' && !sameSemanticRequest(url, finalUrl)) {
      throw readError('path', t(...listing.unexpected));
    }
    return { doc, url: finalUrl };
  }

  function requestPage(path, { headers, fragment, ...options } = {}) {
    const url = sameSite(path);
    const key = [login, reads.generation, fragment ? 'fragment' : 'page', normalizedPathname(url.pathname), url.search].join('|');
    return scheduleRead(signal => readDocument(url, signal, { headers, fragment }), { ...options, key });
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
    const fileCount = Number.parseInt(meta.querySelector('a:has(.octicon-code-square)')?.textContent.trim(), 10) || 1;
    const date = meta.querySelector('relative-time')?.getAttribute('datetime');
    const previous = openedLanguages.get(normalizedPathname(path));
    const sameFiles = previous?.filenames.length === fileCount && previous.filenames.includes(filename);
    const versioned = Boolean(date && previous?.date && previous.date === date);
    const known = sameFiles && (versioned || (!date && !previous?.date)) ? previous : null;
    const provisional = Boolean(known && !versioned);
    return {
      ...summary, path, owner: match[1], filename,
      avatar: [...row.querySelectorAll('img.avatar, img.avatar-user')].find(img =>
        img.alt.toLowerCase() === '@' + match[1].toLowerCase())?.getAttribute('src'),
      languages: known?.languages || [detectLanguage(filename, preview).name],
      filenames: known?.filenames || [filename],
      fileCount, enrichmentStatus: fileCount > 1 && !known ? 'notRequested' : (fileCount > 1 && provisional ? 'provisional' : 'complete'),
      isPublic: !secretLabel(meta),
      date,
      preview,
      stars: count('/stargazers'), forks: count('/forks'), comments: count('#comments'),
    };
  }

  let hostReuseAvailable = true;
  let openingHostReuse = false;

  function invalidateHostReuse() {
    hostReuseAvailable = false;
    openingHostReuse = false;
  }

  function takeHostReuse() {
    if (!hostReuseAvailable || !openingHostReuse) return false;
    hostReuseAvailable = false;
    openingHostReuse = false;
    return Boolean(login) && !reads.frozen && sameLogin(hostLogin() || '', login);
  }

  function hostPageIsFirst() {
    const params = new URLSearchParams(location.search);
    const page = params.get('page') || params.get('p');
    return page == null || page === '' || page === '1';
  }

  function hostQueryKeysAllowed(allowed) {
    for (const key of new URLSearchParams(location.search).keys()) {
      if (!allowed.has(key)) return false;
    }
    return true;
  }

  function hostLibraryParamsMatch(sort) {
    const params = new URLSearchParams(location.search);
    if (params.has('since') || !hostQueryKeysAllowed(new Set(['page', 'sort', 'direction']))) return false;
    const [, field, direction] = librarySorts[sort] || librarySorts['created-desc'];
    const hostSort = params.get('sort') || 'created';
    const hostDirection = params.get('direction') || 'desc';
    return hostSort === field && hostDirection === direction;
  }

  function hostSearchParamsMatch(query, sort) {
    const params = new URLSearchParams(location.search);
    if (params.has('l') || !hostQueryKeysAllowed(new Set(['q', 'p', 'page', 's', 'o']))) return false;
    const [, field, direction] = searchSorts[sort] || searchSorts.best;
    return (params.get('q') || '').trim() === String(query || '').trim() &&
      (params.get('s') || '') === (field || '') &&
      (params.get('o') || '') === (direction || '');
  }

  function hostHasListingMarkup(doc) {
    return Boolean(doc.querySelector('.gist-snippet, .pagination, .paginate-container, .blankslate'));
  }

  function parseLibraryDocument(doc, url, scope, sort) {
    const root = scope === 'starred' ? starredPath : profilePath;
    const [, , direction] = librarySorts[sort];
    const rows = [...doc.querySelectorAll('.gist-snippet')];
    const page = Number(url.searchParams.get('page')) || 1;
    const next = [...doc.querySelectorAll('a[rel="next"], .pagination a, .paginate-container a, a[href*="page="], a[href*="since="]')]
      .map(link => ({ link, target: link.hasAttribute('href') && URL.parse(link.getAttribute('href'), url) }))
      .find(({ link, target }) => {
        if (!target || target.origin !== location.origin || normalizedPathname(target.pathname) !== normalizedPathname(root)) return false;
        if (target.searchParams.has('page')) return Number(target.searchParams.get('page')) === page + 1;
        const label = link.getAttribute('aria-label') || link.textContent.trim();
        const forward = direction === 'asc' ? /next|newer/i : /next|older/i;
        return link.rel === 'next' || forward.test(label);
      })?.target.href;
    const items = rows.map(listingItem).filter(item => item && (scope === 'starred' || sameLogin(item.owner, login)));
    return { items, next };
  }

  function hostLibrarySnapshot(scope, sort) {
    const root = scope === 'starred' ? starredPath : profilePath;
    if (normalizedPathname(location.pathname) !== normalizedPathname(root)) return null;
    if (!hostPageIsFirst() || !hostLibraryParamsMatch(sort) || !hostHasListingMarkup(document)) return null;
    return parseLibraryDocument(document, new URL(location.href), scope, sort);
  }

  function parsePublicDocument(doc, request) {
    const seen = new Set();
    const items = [...doc.querySelectorAll('.gist-snippet')].map(listingItem).filter(item => {
      if (!item?.isPublic) return false;
      const key = listingKey(item.path);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const count = [...doc.querySelectorAll('h2, h3')]
      .map(node => node.textContent.trim().match(/^([\d,]+) gist results?$/i)).find(Boolean);
    if (count) request.total = Number(count[1].replace(/,/g, ''));
    const marker = doc.querySelector('.pagination [data-total-pages]');
    request.pages = Number(marker?.dataset.totalPages) || request.pages;
    return { items: items.map(item => {
      const key = listingKey(item.path);
      if (!request.byPath.has(key)) request.byPath.set(key, item);
      return request.byPath.get(key);
    }) };
  }

  function hostSearchSnapshot(request, page) {
    if (page !== 1) return null;
    if (normalizedPathname(location.pathname) !== '/search' || !hostPageIsFirst()) return null;
    if (!hostSearchParamsMatch(request.query, request.sort) || !hostHasListingMarkup(document)) return null;
    return parsePublicDocument(document, request);
  }

  function hostDetailPreview(path) {
    const current = normalizedPathname(location.pathname);
    if (current !== normalizedPathname(path)) return null;
    if (/\/(?:edit|revisions|stargazers|forks)$/i.test(location.pathname.replace(/\/$/, ''))) return null;
    if (!document.querySelector('.file, .gisthead, .gist-content')) return null;
    const files = nativePageFiles(document).map(file => ({
      name: file.name, anchor: file.anchor, raw: file.raw, markdown: file.markdown,
      visibleCode: file.visibleCode || '', incomplete: true,
    }));
    if (!files.length) return null;
    const detailsDescription = document.querySelector('.gist-content [itemprop="about"], .gist-content .gist-description, .gist-description');
    const header = document.querySelector('.gisthead') || document.querySelector('main') || document;
    return {
      files,
      description: detailsDescription?.textContent?.trim() || '',
      date: header.querySelector('relative-time')?.getAttribute('datetime') || '',
      avatar: header.querySelector('img.avatar')?.getAttribute('src') || '',
      isPublic: !secretLabel(header),
    };
  }

  async function readLibrary(path, scope, sort, signal, { allowHost = false } = {}) {
    if (allowHost && !path) {
      const hosted = hostLibrarySnapshot(scope, sort);
      if (hosted) return hosted;
    }
    const root = scope === 'starred' ? starredPath : profilePath;
    const requestUrl = sameSite(path || root);
    const [, field, direction] = librarySorts[sort];
    if (sort !== 'created-desc') {
      requestUrl.searchParams.set('direction', direction);
      requestUrl.searchParams.set('sort', field);
    }
    const { doc, url } = await requestPage(requestUrl, { signal, rank: priority.page });
    return parseLibraryDocument(doc, url, scope, sort);
  }

  function readListingFiles(item, doc) {
    const files = nativePageFiles(doc, { listingOnly: true });
    if (!files.length) throw uiError(t(...listing.missingFiles));
    const languages = files.map(file => detectLanguage(file.name, file.visibleCode).name);
    const partial = files.length < item.fileCount;
    return {
      filenames: [...new Set([item.filename, ...files.map(file => file.name)])],
      languages: [...new Set(partial ? [...item.languages, ...languages] : languages)],
      enrichmentStatus: partial ? 'partial' : 'complete',
      enrichmentError: partial ? t(...listing.missingFiles) : null,
    };
  }

  const listingJobs = new WeakMap();
  // Only names and language labels, never the detail, raw files or form tokens.
  const openedLanguages = new Map();
  const cardHighlightCache = new Map();

  function backfillLanguages(path, files, date = '') {
    const key = normalizedPathname(path);
    const summary = {
      filenames: files.map(file => file.name),
      languages: [...new Set(files.map(file => detectLanguage(file.name, file.content ?? file.visibleCode).name))],
      date: date || '',
    };
    if (!openedLanguages.has(key) && openedLanguages.size >= 200) openedLanguages.delete(openedLanguages.keys().next().value);
    openedLanguages.set(key, summary);
    const fill = item => {
      if (normalizedPathname(item.path) !== key || item.fileCount > files.length) return;
      if (item.date && summary.date && item.date !== summary.date) return;
      listingJobs.get(item)?.controller.abort();
      Object.assign(item, summary, { enrichmentStatus: item.fileCount > 1 && !(summary.date && item.date === summary.date) ? 'provisional' : 'complete', enrichmentError: null });
    };
    for (const entry of libraryCache.values()) entry.items.forEach(fill);
    publicSearch?.byPath.forEach(fill);
  }

  function enrichmentFailed(item) {
    return item.enrichmentStatus === 'failed' || item.enrichmentStatus === 'partial';
  }

  // Change only the launch rate. Never interrupt useful reads to enforce a lower limit.
  function adjustListingConcurrency(elapsed, failed) {
    const queue = listingDetails;
    queue.failures = failed ? queue.failures + 1 : 0;
    if (failed || elapsed > 4000) {
      queue.fast = 0;
      if (queue.failures >= 2) queue.limit = 1;
      else if (elapsed > 4000) queue.limit = Math.min(2, queue.limit);
    } else if (queue.limit < 4 && ++queue.fast >= 3) {
      queue.limit++;
      queue.fast = 0;
    }
  }

  async function runListingDetail(item, source, rank, retry) {
    const controller = new AbortController();
    const signal = AbortSignal.any([source.controller.signal, controller.signal]);
    const job = { controller };
    listingJobs.set(item, job);
    item.enrichmentStatus = 'queued';
    item.enrichmentError = null;
    let started;
    try {
      const { doc } = await requestPage(item.path, {
        signal, rank, timeout: retry ? 25000 : 18000,
        track: promote => { job.promote = promote; },
        onStart() {
          started = performance.now();
          item.enrichmentStatus = 'active';
          if (source === currentListing()) renderLoadedLibrary();
        },
      });
      if (signal.aborted) return;
      Object.assign(item, readListingFiles(item, doc));
    } catch (error) {
      if (signal.aborted) return;
      item.enrichmentStatus = 'failed';
      item.enrichmentError = errorMessage(error);
    } finally {
      if (listingJobs.get(item) === job) listingJobs.delete(item);
    }
    adjustListingConcurrency(performance.now() - started, enrichmentFailed(item));
    if (source === currentListing()) renderLoadedLibrary();
  }

  function enrichListingItems(source, items, { retry = false, resume = false, foreground = false } = {}) {
    if (source.controller.signal.aborted || reads.frozen) return;
    const rank = retry || foreground ? priority.filter : priority.background;
    for (const item of items) {
      if (item.enrichmentStatus === 'queued') listingJobs.get(item)?.promote(rank);
      if (item.enrichmentStatus !== 'notRequested' && !((retry || resume) && enrichmentFailed(item))) continue;
      void runListingDetail(item, source, rank, retry);
    }
  }

  const firstBatchSize = 5;

  // Decide after filtering and paging: newly visible cards get the next slots.
  // Only issue a small batch so navigation never has to drain an entire index.
  function planEnrichment(source, items, visible) {
    if (!source || source.controller.signal.aborted || (source.seen && !source.seen.size)) return;
    if (state.languages.length || libraryFilterQuery() || source.allLanguages) {
      clearTimeout(source.idleTimer);
      source.idleTimer = undefined;
      enrichListingItems(source, items, { foreground: true });
      return;
    }
    const busy = items.reduce((count, item) => count + Number(listingJobs.has(item)), 0);
    if (busy >= 2 || !items.some(item => item.enrichmentStatus === 'notRequested')) return;
    const first = Math.max(0, firstBatchSize - (source.issued || 0));
    if (!first) {
      if (source.baseStatus !== 'complete' || source.scanning || source.refineError || busy || listingDetails.limit < 4) return;
      if (!source.continuing) {
        source.idleTimer ??= setTimeout(() => {
          source.idleTimer = undefined;
          if (source !== currentListing() || !state.open || state.view !== 'library') return;
          source.continuing = true;
          renderLoadedLibrary();
        }, 2000);
        return;
      }
    }
    const size = Math.min(first || 2, 2 - busy);
    const batch = visible.filter(item => item.enrichmentStatus === 'notRequested').slice(0, size);
    for (const item of items) {
      if (batch.length >= size) break;
      if (item.enrichmentStatus === 'notRequested' && !batch.includes(item)) batch.push(item);
    }
    source.issued = (source.issued || 0) + batch.length;
    enrichListingItems(source, batch);
  }

  function requestAllLanguages() {
    const source = currentListing();
    if (!source || source.allLanguages || source.controller.signal.aborted) return;
    source.allLanguages = true;
    enrichListingItems(source, libraryItems(), { foreground: true });
  }

  function abortListing(source) {
    clearTimeout(source.idleTimer);
    source.idleTimer = undefined;
    source.continuing = false;
    source.issued = 0;
    source.allLanguages = false;
    source.controller.abort();
    // A refresh can retain the previous rows until the first page succeeds.
    for (const item of source.items || []) {
      if (item.enrichmentStatus === 'active' || item.enrichmentStatus === 'queued') item.enrichmentStatus = 'notRequested';
    }
  }

  function readNativeFiles(form) {
    return [...form.querySelectorAll('.js-gist-files > .js-gist-file')].map(row => {
      const fields = field => row.querySelector('[name="' + contentsPrefix + '[' + field + ']"]:not(:disabled)');
      const name = row.querySelector('.js-gist-filename')?.value;
      const content = row.querySelector('textarea.js-blob-contents');
      return { name, content: content?.value, oid: fields('oid')?.value || '' };
    }).filter(file => file.name);
  }

  async function getNativeForm(path = '', signal) {
    const { doc } = await requestPage(path ? path + '/edit' : '/', { signal });
    const input = doc.querySelector('[name="' + descriptionField + '"]');
    const form = input?.form;
    if (!form || form.method.toLowerCase() !== 'post' ||
        normalizedPathname(sameSite(form.getAttribute('action')).pathname) !== normalizedPathname(path || '/') ||
        !form.querySelector('[name="authenticity_token"]') ||
        !form.querySelector('textarea.js-blob-contents')) {
      throw uiError(t('GitHub 的编辑表单不可用，请打开 GitHub 原页面查看。', 'The GitHub edit form is unavailable. Open the original Gist to check it.'));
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
    assertHostViewer();
    const native = await getNativeForm(draft.path);
    if (draft.path && fingerprint(native) !== draft.original) {
      throw uiError(t('这条 Gist 在别处更新过。请复制你的改动，取消编辑后重新打开它。', 'Someone updated this Gist. Copy your changes, cancel editing and reopen it.'));
    }
    if (native.maxDescription > 0 && description.length > native.maxDescription) {
      throw uiError(t(`标题和标签合计最多 ${native.maxDescription} 个字符。`, `Title and tags cannot exceed ${native.maxDescription} characters in total.`));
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
      assertHostViewer();
      result = await readDocument(sameSite(draft.path || '/'), AbortSignal.any([sessionWrites.signal, AbortSignal.timeout(25000)]), { method: 'POST', body });
      reads.generation++;
    } catch (error) {
      if (error.name === 'TimeoutError' || error instanceof TypeError) {
        throw uiError(t('未收到 GitHub 的保存结果。请先到 GitHub 原页面确认，再决定是否重试。', 'GitHub did not confirm the save. Check the original Gist before trying again.'));
      }
      throw error;
    }
    const savedPath = normalizedPathname(result.url.pathname);
    const match = savedPath.match(gistPath);
    if (!match || !sameLogin(match[1], login) ||
        (draft.path && savedPath !== normalizedPathname(draft.path)) ||
        ![...result.doc.querySelectorAll('a[href]')].some(a => normalizedPathname(a.getAttribute('href') || '') === savedPath + '/edit')) {
      const message = result.doc.querySelector('.flash-error, .flash-warn, .errors, [role="alert"].flash')?.textContent.trim();
      throw uiError(message || t('GitHub 未返回保存后的 Gist，请检查标题和文件名。', 'GitHub did not return the saved Gist. Check the title and filenames.'));
    }
    return { path: savedPath, result };
  }

  const host = document.createElement('div');
  host.id = 'gist-workspace-extension';
  const shadow = host.attachShadow({ mode: 'open' });
  document.documentElement.append(host);
  const libraryCache = new Map();
  const libraryTagSuggestions = new WeakMap();
  const languageFacetData = new WeakMap();
  const cardItems = new WeakMap();
  const tabOverflowWatchers = new WeakMap();
  const activeTabOverflowDisposers = new Set();
  const wordWrapSetting = 'wordWrap';
  let disposeEditor;
  let commentMountFrame;
  let commentMountGeneration = 0;
  let mountCommentAnchor;
  let commentScrollTop;
  let detailHash = '';
  let syncWordWrap;
  let wordWrapChanged = false;
  let publicSearch;
  let refineTimer;
  let libraryRenderFrame;
  let mobileFiltersExpanded = false;
  const state = {
    open: false, view: 'library', tag: '', query: '', publicQuery: '',
    detail: null, draft: null, draftStart: '',
    draftFromNative: false, commentDraft: null,
    selection: 0, saving: false, detailRequest: 0, wordWrap: true, libraryScroll: 0,
    scope: 'mine', page: 1, visibility: 'all', languages: [],
    personalSort: 'created-desc', publicSort: 'best', starredSort: 'created-desc',
  };

  function cancelLibraryRenderFrame() {
    if (libraryRenderFrame !== undefined) {
      cancelAnimationFrame(libraryRenderFrame);
      libraryRenderFrame = undefined;
    }
  }

  function cancelCommentMount() {
    commentMountGeneration++;
    mountCommentAnchor = undefined;
    if (commentMountFrame !== undefined) {
      cancelAnimationFrame(commentMountFrame);
      commentMountFrame = undefined;
    }
  }

  function disposeTabOverflowWatchers() {
    for (const dispose of [...activeTabOverflowDisposers]) dispose();
    activeTabOverflowDisposers.clear();
  }

  function clearDraft() {
    state.draft = null;
    state.draftStart = '';
    state.draftFromNative = false;
  }

  function commentDraftKey(path) {
    return path ? normalizedPathname(path) : '';
  }

  function createCommentDraft(path, account) {
    return {
      login: account,
      path: commentDraftKey(path),
      body: '',
      revision: 0,
      posting: false,
      uploading: false,
      status: null,
      update: undefined,
    };
  }

  function matchesCommentDraft(draft, path, account) {
    return Boolean(draft && path && account && draft.login === account && draft.path === commentDraftKey(path));
  }

  function hasCommentDraftData(draft) {
    return Boolean(draft && (draft.body || draft.posting || draft.uploading || draft.status));
  }

  function detachCommentDraft() {
    if (state.commentDraft) state.commentDraft.update = undefined;
  }

  function clearCommentDraft() {
    detachCommentDraft();
    state.commentDraft = null;
  }

  const styles = `
:host{
  all:initial;color-scheme:dark;
  --bg:#101110;--surface:#181a18;--raised:#20221f;--hover:#292d26;--code:#151715;--input:#131512;
  --line:#343831;--edge:#454b40;--ink:#eff1eb;--muted:#aeb4a8;--subtle:#969e91;
  --lime:#e4ff56;--lime-hover:#efff94;--on-accent:#171b0c;--accent:#e4ff56;--accent-bg:#2b341b;--accent-line:#708845;
  --selection:#48592c;--danger:#ffb8aa;--danger-bg:#2d201d;--danger-line:#744c44;--warning:#e6c588;
  --shadow:0 8px 22px #0004;--elevated:0 16px 40px #0008,0 2px 6px #0004;--scrim:#080907a8;
  --syntax-comment:#a4b296;--syntax-keyword:#89bafa;--syntax-string:#e6ae96;--syntax-number:#b5d7a8;
  --syntax-function:#e1d89f;--syntax-type:#8bd6c2;--syntax-property:#abd7f2;--syntax-operator:#c7b5ef;--syntax-punctuation:#aab3a3;
  --radius:14px;--control-radius:8px;--control-height:36px;--nav-height:62px;--gap:8px;
  --mono:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;--sans:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
}
:host([data-theme="light"]){
  color-scheme:light;--bg:#f5f6f2;--surface:#fff;--raised:#eef1e8;--hover:#e6ebdd;--code:#f8f9f6;--input:#fff;
  --line:#d8ddd0;--edge:#c5ccb9;--ink:#181c14;--muted:#57604f;--subtle:#626b59;
  --lime:#dff943;--lime-hover:#d0ec31;--accent:#3f5610;--accent-bg:#eaf3d1;--accent-line:#9ab356;
  --selection:#d2e6a1;--danger:#9b301d;--danger-bg:#fff3ef;--danger-line:#eac1b6;--warning:#80500c;
  --shadow:0 6px 18px #2333150a,0 1px 3px #23331506;--elevated:0 14px 38px #2438111c,0 2px 6px #2438110a;--scrim:#18200f59;
  --syntax-comment:#58674f;--syntax-keyword:#1d4eac;--syntax-string:#963b17;--syntax-number:#35611b;
  --syntax-function:#794a06;--syntax-type:#006659;--syntax-property:#16567b;--syntax-operator:#6d3698;--syntax-punctuation:#536046;
}
*,*::before,*::after{box-sizing:border-box}
button,input,textarea,select{font:inherit}
button,summary{cursor:pointer}
summary{appearance:none;-webkit-appearance:none;list-style:none}
summary::-webkit-details-marker{display:none}
button:disabled{cursor:default;opacity:.52}
button,a,input,textarea,select,summary{-webkit-tap-highlight-color:transparent}
[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
a{color:inherit;text-decoration:none}
h1,h2,p{margin:0}
h1{font-size:clamp(22px,2.4vw,30px);font-weight:680;line-height:1.25;overflow-wrap:anywhere}
h2{font-size:16px;line-height:1.35;font-weight:650}
::selection{color:var(--ink);background:var(--selection)}
dialog{margin:0;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;border:0;padding:0;overflow:auto;overscroll-behavior:contain;background:var(--bg);color:var(--ink);color-scheme:inherit;scrollbar-color:var(--edge) var(--bg);font:14px/1.55 var(--sans);scroll-padding-top:calc(var(--nav-height) + 32px);scroll-padding-bottom:20px}
dialog::backdrop{background:var(--bg)}
.shell{width:min(1160px,calc(100% - 48px));margin-inline:auto}
.content{padding-block:24px 54px}
.top-wrap{position:sticky;top:0;z-index:5;padding-block:18px 10px;background:linear-gradient(var(--bg) 54%,color-mix(in srgb,var(--bg) 88%,transparent) 78%,transparent)}
.top{width:min(1200px,calc(100% - 32px));min-height:var(--nav-height);display:flex;align-items:center;gap:28px;padding-inline:18px 14px;border:1px solid var(--line);border-radius:999px;background:var(--surface);box-shadow:var(--shadow)}
.identity,.actions,.inline,.account-link{display:flex;align-items:center;gap:var(--gap);min-width:0}
.actions{flex-wrap:wrap}
.identity{flex:none;color:var(--ink);padding:0;border:0;border-radius:var(--control-radius);background:transparent;gap:9px}
button.identity:hover,.account-link:hover{color:var(--accent)}
.brand{white-space:nowrap;font-size:15px;font-weight:680}
.nav{display:flex;gap:3px;align-items:center;min-width:0;overflow:auto;scrollbar-width:none;padding:4px}
.nav-item{min-height:var(--control-height);border:1px solid transparent;border-radius:999px;padding:5px 12px;background:transparent;color:var(--muted);white-space:nowrap;font-size:13px;font-weight:620}
.nav-item:hover{color:var(--ink);background:var(--hover)}
.nav-item.active{color:var(--on-accent);border-color:var(--lime);background:var(--lime)}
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
.btn.refresh-button:focus-visible,.btn.refresh-button:hover:not([aria-disabled="true"]){--button-edge:var(--accent-line);--button-fill:var(--accent-bg);color:var(--accent)}
.btn.icon.refresh-button[aria-busy="true"]{color:var(--accent);cursor:progress}
.refresh-button .ui-icon{width:20px;height:20px;stroke-width:2}
.refresh-button::after{content:attr(aria-label);position:absolute;z-index:3;top:calc(100% + 5px);left:50%;transform:translateX(-50%);padding:4px 8px;border:1px solid var(--edge);border-radius:6px;background:var(--input);color:var(--ink);font:500 12px/1.4 var(--sans);white-space:nowrap;pointer-events:none;visibility:hidden}
.refresh-button:focus-visible::after{visibility:visible}
@media(hover:hover){.refresh-button:hover::after{visibility:visible}}
@media(prefers-reduced-motion:no-preference){.refresh-button[aria-busy="true"] .ui-icon{animation:refresh-spin 1s linear infinite}}
@keyframes refresh-spin{to{transform:rotate(1turn)}}
.btn.danger{color:var(--danger)}
.btn[aria-pressed="true"],.btn[aria-pressed="true"]:hover:not(:disabled),.pager [aria-current="page"]{--button-edge:var(--accent-line);--button-fill:var(--accent-bg);color:var(--accent)}
input:not([type=checkbox],[type=radio]),select,textarea:not(.editor-input){min-width:0;color:var(--ink);border:1px solid var(--edge);border-radius:var(--control-radius);background:var(--input)}
input:not([type=checkbox],[type=radio]),select{min-height:var(--control-height);padding:5px 10px}
input::placeholder,textarea::placeholder{color:var(--subtle);opacity:1}
input[type=checkbox],input[type=radio]{accent-color:var(--accent)}
.workspace-mark{display:block;width:32px;height:32px;object-fit:contain;pointer-events:none;flex:none}
@media(min-width:551px){dialog:not(:has(.gw-launcher[hidden],.gw-launcher[data-orbs-hidden])) .workspace-close{display:none}}
/* Dropdowns */
.dropdown-trigger{--dropdown-edge:var(--edge);font-size:13px;font-weight:400}
.dropdown-trigger:hover{--dropdown-edge:var(--subtle)}
.btn.dropdown-trigger,.btn.dropdown-trigger:hover:not(:disabled){--button-edge:var(--dropdown-edge);--button-fill:var(--input);color:var(--ink)}
input.dropdown-trigger{border-color:var(--dropdown-edge);background:var(--input);color:var(--ink)}
.btn.dropdown-trigger:not(.icon){justify-content:space-between}
.dropdown-trigger>.ui-icon{color:var(--muted)}
.dropdown-trigger:is(:focus-visible,[aria-expanded="true"]),details[open]>.dropdown-trigger{--dropdown-edge:var(--accent-line);box-shadow:0 0 0 2px var(--accent-bg)}
.dropdown-trigger:focus-visible{outline-offset:1px}
.dropdown-panel{position:absolute;z-index:4;top:calc(100% + 6px);padding:4px;border:1px solid var(--edge);border-radius:var(--radius);background:var(--raised);box-shadow:var(--elevated)}
.dropdown-list{max-height:min(288px,44dvh);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.dropdown-option,.card-menu-actions .btn{display:flex;align-items:center;justify-content:flex-start;gap:8px;width:100%;min-height:34px;padding:6px 10px;border:0;border-radius:5px;background:transparent;color:var(--ink);font-size:13px;font-weight:400;line-height:1.55;text-align:left;white-space:normal;overflow-wrap:anywhere}
.dropdown-option{cursor:pointer}
.dropdown-option:is(:hover,:focus-within,[data-active]):not(:disabled),.card-menu-actions .btn:is(:hover,:focus-visible):not(:disabled){background:var(--accent-bg)}
.dropdown-option:is([aria-selected="true"],[aria-checked="true"],[aria-pressed="true"],:has(:checked)){background:var(--accent-bg);color:var(--accent);font-weight:650}
.dropdown-option:focus-visible,.card-menu-actions .btn:focus-visible{outline-offset:-2px}
.dropdown-option:has(:focus-visible){outline:2px solid var(--accent);outline-offset:-2px}
/* Library */
.page-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px}
.heading-meta,.hint{color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.page-heading .heading-meta{margin-top:6px}
.library-search-row{display:flex;align-items:stretch;gap:var(--gap);margin-bottom:16px}
.library-search-row>#discover-gist{flex:none}
.search{flex:1;min-width:0;display:flex;align-items:center;gap:6px;padding:3px 7px 3px 12px;border:1px solid var(--edge);border-radius:var(--control-radius);background:var(--input);color:var(--muted)}
.search:focus-within,.tag-entry:focus-within{outline:2px solid var(--accent);outline-offset:1px}
.search input:not([type=checkbox],[type=radio]){flex:1;width:100%;min-height:36px;border:0;background:transparent;outline:0;padding-inline:3px}
.search input::-webkit-search-cancel-button{display:none}
.search-clear.btn{--control-height:30px}
.headline{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;padding:8px 10px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.library-heading{min-width:0;display:flex;align-items:center;gap:8px;padding-inline:4px;overflow-wrap:anywhere}
.library-heading h2,.library-heading .heading-meta{line-height:1.3}
.library-heading h2{font-size:14px}
.library-heading .heading-meta{white-space:nowrap}
.library-controls{display:flex;align-items:center;flex-wrap:wrap;gap:var(--gap);min-width:0}
.library-controls select,.library-controls input,.facet-menu{font-size:13px}
.library-tag-picker{position:relative;width:124px;max-width:100%}
.library-tag-picker .library-tag-search{width:100%;padding-inline-start:28px}
.library-tag-icon{position:absolute;top:50%;inset-inline-start:8px;transform:translateY(-50%);color:var(--muted);pointer-events:none}
.library-tag-picker .dropdown-panel{inset-inline:0}
.reset-filters{color:var(--accent)!important}
.language-layout{display:grid;grid-template-columns:222px minmax(0,1fr);gap:16px;align-items:start}
.language-panel{min-width:0;padding:12px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.language-panel h2{padding:2px 4px 10px;font-size:14px}
.language-panel-toggle,.library-filter-toggle,.mobile-copy{display:none}
.facet-menu,.card-menu,.file-format{position:relative}
.disclosure{list-style:none}
.disclosure::-webkit-details-marker{display:none}
.disclosure::marker{content:""}
.facet-menu.is-filtered>.dropdown-trigger{color:var(--accent)}
.facet-popover{left:0;width:min(235px,75vw)}
.facet-search{width:100%;margin-bottom:6px}
.language-panel .facet-options{max-height:min(480px,55dvh)}
.library-filter-trigger-label{color:var(--muted);font-weight:400}
.library-filter-menu .facet-popover{width:max-content;min-width:100%;max-width:min(235px,75vw)}
.library-filter-menu .facet-option[aria-checked="false"]>.ui-icon{visibility:hidden}
.facet-option input{margin:0;flex:none;width:15px;height:15px}
.facet-count{margin-left:auto;color:var(--muted);font:11px var(--mono)}
.facet-empty,.format-empty{padding:9px;color:var(--muted);font-size:13px}
.language-progress,.language-failure,.scan-error{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px}
.language-progress{margin-bottom:8px;color:var(--muted)}
.language-progress.has-failures,.language-failure{color:var(--warning)}
.language-progress .btn,.language-failure .btn,.scan-error .btn{--control-height:28px;padding-inline:8px;font-size:12px}
.language-failure{flex-basis:100%}
@media(min-width:551px){.language-panel .language-progress{display:none}}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.language-results .grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.card{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.card:hover,.card:focus-within{border-color:var(--edge)}
.card-header{display:flex;align-items:center;gap:9px;min-width:0}
.card-header .avatar{width:36px;height:36px}
.flex-text{min-width:0;flex:1}
.card-title,.card-file{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card-title{max-width:100%;padding:0;border:0;border-radius:3px;background:transparent;text-align:left;color:var(--ink);font-weight:680}
.card-title:hover{color:var(--accent)}
.card-meta{display:flex;align-items:center;gap:6px;min-width:0}
.card-meta time{margin-left:auto;flex:none}
.card-file,.card-meta time{color:var(--muted);font:11px/1.6 var(--mono)}
.card-menu{flex:none}
.card-menu-actions .btn.danger{color:var(--danger)}
.card-menu-actions .btn.danger:is(:hover,:focus-visible){background:var(--danger-bg)}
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
.card-actions{margin-top:auto;padding-top:8px;border-top:1px solid var(--line);color:var(--ink)}
.card-stat,.share-chip{color:var(--muted)}
.card-stat:hover,.share-chip:hover{color:var(--accent)}
.card-stat{font:12px var(--mono);padding-inline:6px}
.share-chip{margin-inline-start:auto}
.pill,.tag-chip{display:inline-flex;align-items:center;max-width:100%;padding:3px 8px;border:1px solid var(--edge);border-radius:999px;background:var(--raised);color:var(--muted);font-size:11px;line-height:1.35;overflow-wrap:anywhere}
.pill.language{color:#b2d5ee;background:#202c36;border-color:#3b5363}
.pill.secret{color:var(--warning);background:#2e271b;border-color:#695335}
.tag-chip{--tag-bg:#242c21;--tag-line:#404e38;color:#c0d0b1;background:var(--tag-bg);border-color:var(--tag-line)}
button.tag-chip:hover,.tag-chip[aria-pressed="true"]{background:var(--accent-bg);border-color:var(--accent-line);color:var(--accent)}
.empty,.pending,.notice{padding:16px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);color:var(--muted);overflow-wrap:anywhere}
.empty{text-align:center;padding:26px 16px}
.empty .actions{justify-content:center;margin-top:12px}
.notice{border-color:var(--danger-line);background:var(--danger-bg);color:var(--danger);white-space:pre-wrap}
.notice:not(:last-child){margin-bottom:12px}
.pending:not(:last-child){margin-bottom:12px}
.pending::before{content:"";display:inline-block;vertical-align:-2px;width:13px;height:13px;margin-right:8px;border:2px solid var(--edge);border-top-color:var(--accent);border-radius:50%;animation:spin .7s linear infinite}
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
.editor-title .rename-title{display:inline-flex;align-items:center;gap:8px;max-width:100%;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;text-align:left;overflow-wrap:anywhere}
.rename-title .ui-icon{color:var(--muted)}
.rename-title:hover,.rename-title:hover .ui-icon{color:var(--accent)}
.editor-head{display:flex;align-items:center;gap:8px;padding:7px 9px;border-block:1px solid var(--line);background:var(--raised)}
.tab-strip{position:relative;display:flex;align-items:center;min-width:0;flex:1;gap:2px}
.tabs{display:flex;align-items:center;gap:4px;min-width:0;flex:1;width:100%;overflow:auto;scrollbar-width:none;padding:3px;scroll-padding-inline:28px}
.tabs::-webkit-scrollbar{display:none}
.tab-scroll{--control-height:28px;width:28px;flex:none;color:var(--muted)}
.tab-scroll:hover:not(:disabled){color:var(--ink)}
.tab-fade{position:absolute;top:0;bottom:0;z-index:2;width:56px;pointer-events:none;opacity:0}
.tab-fade-start{left:0;background:linear-gradient(90deg,var(--raised) 12%,transparent)}
.tab-fade-end{right:0;background:linear-gradient(90deg,transparent,var(--raised) 88%)}
.tab-strip[data-overflow="start"] .tab-fade-start,.tab-strip[data-overflow="both"] .tab-fade-start,.tab-strip[data-overflow="end"] .tab-fade-end,.tab-strip[data-overflow="both"] .tab-fade-end{opacity:1}
.tab-strip:has(.tab-scroll-prev:not([hidden])) .tab-fade-start{left:30px}
.tab-strip:has(.tab-scroll-next:not([hidden])) .tab-fade-end{right:30px}
.tab-strip:has(.draft-tab-add) .tab-fade-end{opacity:0}
.draft-tab-add{position:sticky;inset-inline-end:0;z-index:3;flex:none;background:var(--raised);box-shadow:-12px 0 10px var(--raised)}
.tab,.draft-tab{max-width:240px;background:transparent;color:var(--muted);flex:none}
.tab{font:12px var(--mono)}
.tab-name{display:flex;align-items:baseline;min-width:0;overflow:hidden;white-space:nowrap}
.tab-stem,.tab-suffix{overflow:hidden;text-overflow:ellipsis}
.tab-suffix{flex:none;max-width:100%}
.draft-tab{display:flex;align-items:center;border:1px solid transparent;border-radius:var(--control-radius);background:var(--surface)}
.draft-tab.active{border-color:var(--accent-line);background:var(--accent-bg);color:var(--accent)}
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
.source .token-comment,.source .token-prolog,.source .token-doctype{color:var(--syntax-comment)}
.source .token-keyword,.source .token-important,.source .token-atrule,.source .token-tag,.source .token-code-language{color:var(--syntax-keyword)}
.source .token-string,.source .token-char,.source .token-attr-value,.source .token-regex,.source .token-url,.source .token-header-value{color:var(--syntax-string)}
.source .token-number,.source .token-boolean,.source .token-inserted{color:var(--syntax-number)}
.source .token-function,.source .token-annotation,.source .token-interpolation-punctuation{color:var(--syntax-function)}
.source .token-class-name,.source .token-builtin,.source .token-namespace{color:var(--syntax-type)}
.source .token-attr-name,.source .token-key,.source .token-property,.source .token-variable{color:var(--syntax-property)}
.source .token-operator,.source .token-selector,.source .token-directive{color:var(--syntax-operator)}
.source .token-punctuation{color:var(--syntax-punctuation)}
.source .token-constant,.source .token-symbol,.source .token-entity{color:var(--syntax-number)}
.source .token-title{color:var(--syntax-function);font-weight:700}
.source .token-bold{font-weight:700}
.source .token-italic{font-style:italic}
.source .token-deleted{color:var(--danger)}
.editor-footer{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;padding:7px 12px;border-top:1px solid var(--line);border-radius:0 0 var(--radius) var(--radius);background:var(--surface);color:var(--muted);font:11px/1.6 var(--mono)}
.editor-notice{padding:7px 12px;color:var(--warning);font-size:12px}
.detail-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:12px 2px 4px}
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
.rendered-md a{color:var(--syntax-property);text-decoration:underline;text-underline-offset:2px}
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
.draft-settings summary{display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 12px;border-radius:var(--radius);font-weight:620;color:var(--ink)}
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
.visibility-option input:checked+.visibility-segment{border-color:var(--accent-line);background:var(--accent-bg);color:var(--accent)}
.visibility-option input:focus-visible+.visibility-segment{outline:2px solid var(--accent);outline-offset:-2px}
.visibility-option input:disabled+.visibility-segment{opacity:.52}
/* Share dialog and feedback. */
:is(.share-dialog,.confirm-dialog){margin:auto;width:min(510px,calc(100% - 24px));height:max-content;max-height:90dvh;padding:16px;border:1px solid var(--edge);border-radius:var(--radius);background:var(--surface);box-shadow:var(--elevated)}
:is(.share-dialog,.confirm-dialog)::backdrop{background:var(--scrim)}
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
.toast{position:fixed;bottom:max(16px,env(safe-area-inset-bottom));right:16px;z-index:6;max-width:calc(100% - 32px);padding:9px 13px;border:1px solid var(--accent-line);border-radius:var(--control-radius);background:var(--accent-bg);color:var(--ink);box-shadow:var(--elevated);overflow-wrap:anywhere}
.preferences-menu{position:relative}
.compact-profile{display:none}
.preferences-menu>summary.btn{border-color:transparent;background:transparent}
.preferences-menu[open]>summary,.workspace-close:hover{color:var(--accent);--button-fill:var(--accent-bg)}
.workspace-close:hover{--button-edge:transparent}
.preferences-menu>.gw-panel{z-index:4;left:auto;right:0;top:calc(100% + 6px);--gw-panel-width:calc(100vw - 66px);--gw-panel-height:calc(100dvh - 94px)}
.preferences-menu summary .ui-icon{width:19px;height:19px}
.avatar-initial{display:grid;place-items:center;font-weight:650;font-size:13px;color:var(--accent);background:var(--accent-bg);border-color:var(--accent-line)}
:host([data-theme="light"]) .pill.language{color:#225675;background:#edf5fa;border-color:#c7deeb}
:host([data-theme="light"]) .pill.secret{background:#fcf3e3;border-color:#ebd2ad}
:host([data-theme="light"]) .tag-chip{--tag-bg:#f0f4e9;--tag-line:#d2dfc6;color:#415334}
.tag-chip.chip-toggle{justify-content:center;font-weight:700;font-variant-numeric:tabular-nums}
.card-meta{margin-top:2px}
.card-preview{box-shadow:inset 0 1px 2px #10160a05}
.card-header .dropdown-trigger:not(:hover){--dropdown-edge:transparent;--button-fill:transparent;color:var(--muted)}
.card-stat:hover .ui-icon,.share-chip:hover .ui-icon{color:var(--accent)}
.editor-tools,.draft-tools{padding-left:6px}
.tab[aria-pressed="true"]{font-weight:650}
.rendered-md th{background:var(--raised);text-align:left}
.rendered-md tbody tr:nth-child(even){background:var(--input)}
.rendered-md blockquote{margin-block:14px;padding-block:6px;border-color:var(--accent-line)}
.rendered-md blockquote p:last-child{margin:0}
.rendered-md pre{border:1px solid var(--line);border-radius:var(--control-radius);font-size:.93em}
.rendered-md :not(pre)>code{background:var(--raised);color:var(--syntax-string)}
.rendered-md h1,.rendered-md h2{padding-bottom:.32em;border-bottom:1px solid var(--line);letter-spacing:-.015em}
.comment .rendered-md{padding:12px 2px 4px}
.comment-controls .hint{flex:1 1 130px;min-width:0;overflow-wrap:anywhere}
.comment-form textarea:focus-visible{outline-offset:-2px}
.comment-form textarea{background:var(--code)}
:focus-visible:is(.btn,.nav-item,.tag-chip,.tab,.account-link){outline-offset:-2px}
@media(min-width:551px){
  .top .actions{gap:5px}
  .top .account-link{margin-right:5px}
  .account-link{padding:2px 4px}
  .nav{gap:5px}
  .card{padding:14px;gap:12px}
  .card-header{gap:11px}
  .card-actions{gap:4px;margin-inline:-2px;padding-top:9px}
  .card-stat,.share-chip{min-height:30px}
  .preview{padding-block:10px;height:156px}
  .preview .line{font-size:12px}
  .empty{padding-block:38px;border-style:dashed}
  .pending{padding:12px 16px;background:var(--raised)}
  .editor,.card:hover,.card:focus-within{box-shadow:var(--shadow)}
  .editor-head{padding:6px 10px}
  .editor-tools,.draft-tools{border-left:1px solid var(--edge)}
  .tabs{gap:6px}
  .action-rail{padding:8px;gap:8px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
  .comment-form{gap:4px;padding:6px;border:1px solid var(--line);border-radius:var(--radius);background:var(--raised)}
  .comment-controls{padding:2px 3px 0}
  .comment .inline{gap:10px}
  :is(.share-dialog,.confirm-dialog){padding:22px;border-radius:18px}
}
@media(prefers-reduced-motion:no-preference){
  .btn,.nav-item,.tag-chip,.card,.card-preview,.dropdown-option{transition:background-color 130ms,border-color 130ms,color 130ms,box-shadow 160ms}
  .dropdown-panel,.share-dialog[open],.confirm-dialog[open],.toast:not([hidden]){animation:appear 135ms ease-out}
}
@keyframes appear{from{opacity:0;transform:translateY(3px)}}
@media(max-width:940px){.account-name{display:none}}
@media(max-width:1000px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.top{gap:12px}.language-layout{grid-template-columns:185px minmax(0,1fr);gap:12px}}
@media(max-width:760px){:host{--nav-height:52px}.shell{width:calc(100% - 28px)}.top-wrap{padding-block:10px 7px}.top{width:calc(100% - 16px);gap:6px;padding-inline:8px}.nav-item{padding-inline:9px}.account-name,.brand{display:none}.content{padding-top:14px}.language-results .grid{grid-template-columns:minmax(0,1fr)}.editor-head{flex-wrap:wrap}.editor-head .tab-strip{flex-basis:100%}.editor-tools,.draft-tools{margin-left:auto}}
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
  .preferences-menu summary{height:44px}
  .top .avatar-initial{font-size:11px}
  .library-filter-menu .library-filter-trigger-label{font-size:11px}
  .library-filter-menu summary{gap:2px}
  .library-filter-menu summary>span{white-space:normal;line-height:1.1;overflow-wrap:anywhere}
  .nav-item{overflow:hidden;text-overflow:ellipsis}
  .editor-tools,.draft-tools{padding-left:0;max-width:100%}
  .card .chip-toggle{min-width:44px}
  .library-controls .dropdown-trigger>span{min-width:0;overflow:hidden;text-overflow:ellipsis}
  .library-controls .dropdown-trigger .ui-icon{flex:none}
  .language-panel-toggle>span{overflow:hidden;text-overflow:ellipsis}
  .library-tag-picker .library-tag-search{padding-right:2px}
  .comment-heading{flex-wrap:wrap}
  .comment-form{min-width:0;grid-template-columns:minmax(0,1fr)}
  .comment-controls>.primary{flex-shrink:0}
  .nav{flex:1;display:grid;grid-template-columns:repeat(4,minmax(max-content,1fr));padding:0 2px}
  .nav-item{
    position:relative;isolation:isolate;min-width:var(--control-height);padding:0 5px;
    border:0;background:none;font-size:var(--mobile-meta);
  }
  .nav-item.active,.nav-item:hover{background:none}
  .nav-item.active::before{
    content:"";position:absolute;z-index:-1;inset:7px 0;
    border:1px solid var(--lime);border-radius:inherit;background:var(--lime);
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
  .library-filter-toggle.is-filtered{color:var(--accent)}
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
  .language-panel.is-filtered>.language-panel-toggle{color:var(--accent)}
  .language-panel .facet-panel-body{
    position:absolute;z-index:4;inset-inline-start:0;top:calc(100% + 6px);
    width:min(235px,72vw);padding:4px;border:1px solid var(--edge);
    border-radius:var(--radius);background:var(--raised);box-shadow:var(--elevated);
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
  .editor-head,.tabs{padding:0 2px;gap:2px}
  .tab-scroll{display:none!important}
  .tab-fade{width:40px}
  .tabs{scroll-padding-inline:20px}
  .editor-head .tab-strip{flex-basis:0}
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
  .draft-tab-add{background:var(--raised);box-shadow:-12px 0 10px var(--raised)}
  .editor-tools,.draft-tools{justify-content:flex-end;margin-inline-start:auto;gap:1px;flex:none}
  .editor-head:has(.editor-tools>:nth-child(3)) .tab-strip,
  .draft-toolbar:has(.draft-tools .btn.preview-file:not([hidden]) + .rename-file) .tab-strip{flex-basis:100%}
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
@media(max-width:389px){
  .top:has(.nav:not(:empty)) .actions>.account-link{display:none}
  .preferences-menu .compact-profile{display:flex;align-items:center;min-height:44px;overflow-wrap:anywhere}
  .nav-item{padding-inline:3px}
}
@media(max-width:345px){
  .nav-item{padding-inline:1px;font-size:11px}
  .nav{grid-template-columns:repeat(4,minmax(44px,1fr))}
  .preferences-menu>.gw-panel{right:-12px}
  .library-controls{grid-template-columns:minmax(0,1fr)}
  .detail-title>.actions{margin-left:auto}
  .editor-head:has(.editor-tools) .tab-strip{flex-basis:100%}
  .editor-tools .btn:not(.icon){padding-inline:4px}
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
`;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof text === 'function') setText(node, text);
    else if (text !== undefined) node.textContent = text;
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
        inform(t('无法保存换行设置', 'Could not save the wrap setting'));
      }
    }, 'btn ghost wrap-control');
    toggle.append(icon('wrap'), element('span', '', t('换行', 'Wrap')));
    attr(toggle, 'aria-label', t('换行', 'Wrap'));
    attr(toggle, 'title', t('换行', 'Wrap'));
    syncWordWrap = () => {
      toggle.setAttribute('aria-pressed', String(state.wordWrap));
      editor.classList.toggle('word-wrap', state.wordWrap);
      updateEditor?.();
    };
    return toggle;
  }

  const iconPaths = {
    settings: 'M4 7h6m4 0h6M4 17h10m4 0h2M14 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm4 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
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
    if (name !== 'refresh') attr(control, 'title', label);
    attr(control, 'aria-label', label);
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

  function createdTooltip(value) {
    const seconds = (new Date(value).getTime() - Date.now()) / 1000;
    if (!Number.isFinite(seconds)) return '';
    const [unit, length] = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600],
      ['minute', 60], ['second', 1]].find(([, size]) => Math.abs(seconds) >= size) || ['second', 1];
    const relative = new Intl.RelativeTimeFormat(preferences.locale, { numeric: 'auto' }).format(Math.round(seconds / length), unit);
    return translate('创建于 ', 'Created ') + formatDateTime(value) + ' · ' + relative;
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(preferences.locale, {
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(date) : '';
  }

  function titleOf(item) {
    return item.title || item.filename || item.files?.[0]?.name || t('未命名 Gist', 'Untitled Gist');
  }

  function publicLabel(isPublic) {
    return isPublic ? t('公开', 'Public') : 'Secret';
  }

  const workspaceName = t('Gist 工作台', 'Gist Workspace');
  const workspaceIconUrl = '__GIST_ICON__';

  function workspaceIcon() {
    const img = element('img', 'workspace-mark');
    img.alt = '';
    img.src = workspaceIconUrl;
    return img;
  }

  const compactLayout = matchMedia('(max-width: 550px)');
  const workspaceLauncher = globalThis.gistWorkspaceLauncher.mount(shadow, {
    open: toggleWorkspace,
    create: () => openWorkspace('create'),
  });
  workspaceLauncher.setOpen(false);

  let avatarUrl;
  let dialog;
  let top;
  let brand;
  let nav;
  let topActions;
  let preferencesMenu;
  let preferencePanel;
  let main;
  let toast;

  function ensureWorkspace() {
    if (dialog) return;
    initializeFileFormats();
    ({ highlighter, markdownParser } = loadVendorLibraries());
    avatarUrl = [...document.querySelectorAll('img.avatar')].find(img => img.alt === '@' + login)?.src ||
      'https://github.com/' + encodeURIComponent(login || '') + '.png?size=80';
    const style = new CSSStyleSheet();
    style.replaceSync(styles);
    shadow.adoptedStyleSheets = [style, ...shadow.adoptedStyleSheets];
    dialog = element('dialog');
    attr(dialog, 'aria-label', workspaceName);
    const topWrap = element('div', 'top-wrap');
    top = element('header', 'shell top');
    brand = login ? button('', () => setScope('language'), 'identity') : element('div', 'identity');
    if (login) {
      attr(brand, 'aria-label', t('Gist 工作台，返回代码库', 'Gist Workspace, back to library'));
      attr(brand, 'title', t('返回代码库', 'Back to library'));
    }
    brand.append(workspaceIcon(), element('span', 'brand', workspaceName));
    nav = element('nav', 'nav');
    attr(nav, 'aria-label', t('工作台导航', 'Workspace navigation'));
    topActions = element('div', 'actions');
    preferencesMenu = element('details', 'preferences-menu');
    const preferencesTrigger = element('summary', 'btn ghost icon disclosure');
    const preferencesLabel = t('控制面板', 'Control panel');
    attr(preferencesTrigger, 'aria-label', preferencesLabel);
    attr(preferencesTrigger, 'title', preferencesLabel);
    preferencesTrigger.append(icon('settings'));
    preferencePanel = globalThis.gistWorkspaceLauncher.controlPanel({
      onDismiss: () => {
        preferencesMenu.open = false;
        preferencesTrigger.focus({ preventScroll: true });
      },
    });
    preferencesMenu.append(preferencesTrigger, preferencePanel);
    dismissibleDisclosure(preferencesMenu);
    preferencesMenu.addEventListener('focusout', event => {
      if (event.relatedTarget && !preferencesMenu.contains(event.relatedTarget)) preferencesMenu.open = false;
    });
    topActions.append(preferencesMenu);
    top.append(brand, nav, topActions);
    topWrap.append(top);
    main = element('main', 'shell content');
    main.addEventListener('click', followCommentLink);
    window.addEventListener('hashchange', followCommentHash);
    const workspaceClose = iconButton('close', () => menus[preferences.locale].close, closeWorkspace, 'btn ghost icon workspace-close');
    topActions.append(workspaceClose);
    toast = element('div', 'toast');
    toast.hidden = true;
    toast.setAttribute('role', 'status');
    dialog.append(topWrap, main, toast);
    shadow.append(dialog);
    let lastLocale;
    preferences.subscribe(() => {
      dialog.dataset.theme = preferences.scheme;
      if (lastLocale === preferences.locale) return;
      lastLocale = preferences.locale;
      dialog.lang = lastLocale;
      for (const node of shadow.querySelectorAll('[data-localized]')) {
        bindings.get(node)?.forEach(update => update());
      }
      if (state.open) document.title = workspaceName();
    });
    dialog.addEventListener('cancel', event => {
      if (event.target !== dialog) return;
      event.preventDefault();
      closeWorkspace();
    });
    dialog.addEventListener('click', event => {
      const path = event.composedPath();
      for (const menu of dialog.querySelectorAll('.pop-disclosure[open]')) {
        if (!path.includes(menu)) menu.open = false;
      }
      const language = main.querySelector('.language-panel');
      if (compactLayout.matches && language && !path.includes(language)) {
        language.querySelector('.language-panel-toggle').setAttribute('aria-expanded', 'false');
      }
    });
    compactLayout.addEventListener('change', () => {
      if (!state.open) return;
      placeLibraryLanguage();
      const query = shadow.getElementById('library-query');
      if (query) updateQueryPlaceholder(query);
    });
    window.addEventListener('beforeunload', event => {
      if (!isDirty() && !state.saving) return;
      event.preventDefault();
      event.returnValue = '';
    });
    platform.watchSetting(wordWrapSetting, value => setWordWrap(value !== false));
    void Promise.resolve(platform.readSetting(wordWrapSetting, true)).then(value => {
      if (!wordWrapChanged) setWordWrap(value !== false);
    }).catch(() => {});
  }

  let toastTimeout;
  let confirmation;
  let sessionWrites = new AbortController();
  function disposeTransientTimers() {
    clearTimeout(toastTimeout);
    toastTimeout = undefined;
    if (toast) toast.hidden = true;
  }
  function inform(message, href) {
    if (reads.frozen || !state.open) return;
    clearTimeout(toastTimeout);
    setText(toast, message);
    if (href) {
      const jump = element('a', 'toast-link', href);
      jump.href = href;
      jump.target = '_blank';
      jump.rel = 'noopener noreferrer';
      toast.append(document.createTextNode(' '), jump);
    }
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
    const cancel = button(t('取消', 'Cancel'), () => prompt.close(), 'btn ghost');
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
      setText(status, working);
      try {
        await action();
        prompt.close('confirmed');
        inform(success);
      } catch (error) {
        status.classList.add('notice');
        setText(status, errorMessage(error));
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

  function updateQueryPlaceholder(query) {
    const label = usingPublicSearch() ? t('在结果中搜索', 'Search within results') :
      compactLayout.matches ? t('搜索 Gist', 'Search Gists') :
      t('搜索标题、文件名、语言或标签', 'Search by title, filename, language or tag');
    attr(query, 'placeholder', label);
  }

  function placeLibraryLanguage() {
    const panel = main.querySelector('.language-panel');
    if (!panel) return;
    const destination = main.querySelector(compactLayout.matches ? '.library-controls' : '.language-layout');
    if (panel.parentElement !== destination) destination.prepend(panel);
  }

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
      if (currentTitle !== titleNode || currentTitle?.textContent !== workspaceName()) {
        nativeTitle = currentTitle?.textContent;
        document.title = workspaceName();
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
      if (titleNode?.parentNode === head && titleNode.textContent === workspaceName()) {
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
    if (state.open) closeWorkspace();
    else openWorkspace();
  }

  let detailController;
  function cancelDetail() {
    cancelCommentMount();
    detailHash = '';
    commentScrollTop = undefined;
    state.detailRequest++;
    detailController?.abort(new DOMException('Superseded', 'AbortError'));
    detailController = undefined;
    stopDetailRaws();
  }

  function freezeWorkspace() {
    if (reads.frozen) return;
    reads.frozen = true;
    invalidateHostReuse();
    sessionWrites.abort();
    sessionWrites = new AbortController();
    clearTimeout(reads.wake);
    disposeTransientTimers();
    disposeEditor?.();
    cancelDetail();
    invalidateLibrary();
    openedLanguages.clear();
    clearDetailCache();
    cardHighlightCache.clear();
    stopPublicSearch();
    const error = readError('identity', t(...listing.changed));
    for (const job of [...reads.queue, ...reads.active]) {
      for (const consumer of job.consumers) consumer.finish(error);
    }
    unfoldedCards.clear();
    clearCommentDraft();
    clearDraft();
    Object.assign(state, {
      view: 'library', detail: null, visiblePaths: [], tag: '', query: '', publicQuery: '',
      languages: [], saveError: '', saving: false, libraryScroll: 0,
    });
    if (!dialog) return;
    for (const popup of dialog.querySelectorAll('dialog')) {
      popup.close();
      popup.remove();
    }
    nav.replaceChildren();
    brand.disabled = true;
    top.querySelectorAll('.account-link,.compact-profile').forEach(node => node.remove());
    toast.hidden = true;
    setText(toast, '');
    render();
  }

  // A native navigation or sign-out can also update the host document in place.
  if (login) {
    let observedHead = document.head;
    const identityObserver = new MutationObserver(() => {
      if (document.head && document.head !== observedHead) {
        observedHead = document.head;
        identityObserver.observe(observedHead, { subtree: true, childList: true, attributes: true, attributeFilter: ['name', 'content'] });
      }
      if (sameLogin(hostLogin(), login)) return;
      identityObserver.disconnect();
      freezeWorkspace();
    });
    identityObserver.observe(document.documentElement, { childList: true });
    if (document.head) {
      identityObserver.observe(document.head, { subtree: true, childList: true, attributes: true, attributeFilter: ['name', 'content'] });
    }
  }

  function openWorkspace(destination = 'current', content = '') {
    if (state.open) {
      if (!reads.frozen && destination === 'create' && login) leaveDraft(() => newGist(false, content));
      return;
    }
    ensureWorkspace();
    if (viewerMismatch(hostLogin())) freezeWorkspace();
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
    openingHostReuse = hostReuseAvailable;
    if (reads.frozen) {
      brand.disabled = true;
      render();
    } else if (login && destination === 'library') setScope('language');
    else if (login && destination === 'create') newGist(true, content);
    else openCurrentPage();
    openingHostReuse = false;
    notifyWorkspaceState();
  }

  function normalizedPathname(pathname) {
    return pathname.toLowerCase().replace(/\/$/, '') || '/';
  }

  function isStarredPath(path) {
    return path === starredPath.toLowerCase();
  }

  function openCurrentPage() {
    if (!login) {
      render();
      return;
    }
    const path = location.pathname.replace(/\/$/, '');
    if (!path) {
      newGist(true);
      return;
    }
    const gist = path.replace(/\/edit$/i, '');
    const match = gist.match(gistPath);
    if (match) {
      const edit = path !== gist && sameLogin(match[1], login);
      const selection = state.detail?.path === gist ? state.selection : 0;
      void openDetail(gist, null, { selection, hash: location.hash, edit });
      return;
    }
    const lowerPath = path.toLowerCase();
    if (isStarredPath(lowerPath)) {
      setScope('starred');
    } else if (lowerPath === discoverPath || lowerPath === '/starred' || lowerPath === '/forked' || lowerPath === '/search') {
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
        title: t('放弃未保存的修改？', 'Discard unsaved changes?'),
        message: t('离开后，这次草稿中的修改会丢失。', 'Leaving will discard the changes in this draft.'),
        label: t('放弃修改', 'Discard changes'),
        action,
      });
    } else action();
  }

  function nativeWorkspacePath() {
    if (state.view === 'edit') return state.draft.path ? state.draft.path + '/edit' : '/';
    if (state.view === 'detail') return state.detail.path + (state.detail.openInEditor ? '/edit' : '');
    if (state.scope === 'language') {
      if (usingPublicSearch()) {
        const params = new URLSearchParams({ q: state.publicQuery });
        const [, field, direction] = searchSorts[state.publicSort] || searchSorts.best;
        if (field) {
          params.set('s', field);
          params.set('o', direction);
        }
        return '/search?' + params.toString();
      }
      return discoverPath;
    }
    return state.scope === 'starred' ? starredPath : profilePath;
  }

  function isSameNativePage(nativePath) {
    const target = new URL(nativePath, location.origin);
    const currentPath = normalizedPathname(location.pathname);
    const targetPath = normalizedPathname(target.pathname);
    if (currentPath !== targetPath) return false;
    if (targetPath !== '/search') return true;
    const currentParams = new URLSearchParams(location.search);
    return (currentParams.get('q') || '').trim() === (target.searchParams.get('q') || '').trim() &&
      (currentParams.get('s') || '') === (target.searchParams.get('s') || '') &&
      (currentParams.get('o') || '') === (target.searchParams.get('o') || '');
  }

  function closeWorkspace() {
    leaveDraft(finishCloseWorkspace);
  }

  function finishCloseWorkspace() {
    const nativePath = login && !reads.frozen ? nativeWorkspacePath() : location.pathname;
    const samePage = reads.frozen || !login || isSameNativePage(nativePath);
    if (state.view === 'library') state.libraryScroll = dialog.scrollTop;
    disposeEditor?.();
    disposeTabOverflowWatchers();
    disposeTransientTimers();
    cancelLibraryRenderFrame();
    syncWordWrap = undefined;
    pauseLibrary();
    stopPublicSearch();
    rememberDetail(state.detail);
    cancelDetail();
    state.open = false;
    if (state.draft) {
      clearDraft();
      state.view = state.detail ? 'detail' : 'library';
      state.selection = state.detail ? state.previousSelection : 0;
    }
    const keepCommentDraft = samePage && state.commentDraft?.path === commentDraftKey(state.detail?.path) &&
      hasCommentDraftData(state.commentDraft);
    if (keepCommentDraft) detachCommentDraft();
    else clearCommentDraft();
    state.detail = samePage && state.detail?.path ? { path: state.detail.path } : null;
    rememberWorkspaceEntry(null);
    restoreTabIdentity?.();
    restoreTabIdentity = undefined;
    preferencesMenu.open = false;
    main.replaceChildren();
    dialog.close();
    workspaceViewport?.remove();
    workspaceViewport = undefined;
    shadow.append(workspaceLauncher.element);
    workspaceLauncher.setOpen(false);
    workspaceLauncher.place();
    notifyWorkspaceState();
    if (!samePage) location.assign(nativePath);
    else workspaceLauncher.focus();
  }

  platform.connectWorkspace({ toggle: toggleWorkspace, create: () => openWorkspace('create'), isOpen: () => state.open });


  function librarySource(scope) {
    return scope === 'starred' ? 'starred' : 'mine';
  }

  function renderLoadedLibrary() {
    if (libraryRenderFrame !== undefined || !state.open || state.view !== 'library') return;
    libraryRenderFrame = requestAnimationFrame(() => {
      libraryRenderFrame = undefined;
      if (state.open && state.view === 'library') renderLibraryResults({ keepCards: true });
    });
  }

  function currentListing() {
    return usingPublicSearch() ? publicSearch : libraryCache.get(librarySource(state.scope));
  }

  const detailCache = new Map();
  const detailCacheLimit = 8;
  const detailCacheTtl = 45000;
  const detailCacheBytes = 2 * 1024 * 1024;

  function detailCacheKey(path) {
    return normalizeLogin(login) + '|' + normalizedPathname(path);
  }

  function detailEntryBytes(entry) {
    let bytes = String(entry.description || '').length * 2;
    for (const file of entry.files) {
      bytes += String(file.name || '').length * 2;
      bytes += String(file.content || '').length * 2;
      bytes += String(file.visibleCode || '').length * 2;
    }
    return bytes;
  }

  function pruneDetailCache() {
    const now = Date.now();
    for (const [key, entry] of detailCache) {
      if (now - entry.savedAt > detailCacheTtl) detailCache.delete(key);
    }
    let total = [...detailCache.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    while (detailCache.size > detailCacheLimit || total > detailCacheBytes) {
      const oldest = detailCache.keys().next().value;
      if (oldest == null) break;
      total -= detailCache.get(oldest).bytes;
      detailCache.delete(oldest);
    }
  }

  function rememberDetail(item) {
    if (!login || !item?.path || !item.files?.length || item.pending || item.error) return;
    const files = item.files.map(file => ({
      name: file.name,
      content: typeof file.content === 'string' ? file.content : undefined,
      visibleCode: file.visibleCode || '',
      incomplete: Boolean(file.incomplete),
      raw: plainRawUrl(file.raw),
      anchor: typeof file.anchor === 'string' ? file.anchor : undefined,
      oid: file.oid || '',
    }));
    if (files.some(file => file.content === undefined && !file.visibleCode)) return;
    const entry = {
      login: normalizeLogin(login), path: item.path, owner: item.owner,
      title: item.title || '', tags: [...(item.tags || [])], description: item.title || '',
      files, date: item.date || '', isPublic: item.isPublic,
      editable: Boolean(item.editable), savedAt: Date.now(),
    };
    entry.bytes = detailEntryBytes(entry);
    const key = detailCacheKey(item.path);
    if (entry.bytes > detailCacheBytes) {
      detailCache.delete(key);
      return;
    }
    detailCache.delete(key);
    detailCache.set(key, entry);
    pruneDetailCache();
  }

  function plainRawUrl(value) {
    if (typeof value !== 'string' || !value) return undefined;
    try {
      const url = new URL(value, location.origin);
      if (url.search || url.username || url.password) return url.origin + url.pathname;
      return value;
    } catch {
      return undefined;
    }
  }

  function takeDetailCache(path) {
    pruneDetailCache();
    const key = detailCacheKey(path);
    const entry = detailCache.get(key);
    if (!entry || entry.login !== normalizeLogin(login)) return null;
    detailCache.delete(key);
    detailCache.set(key, entry);
    return entry;
  }

  function forgetDetail(path) {
    if (path) detailCache.delete(detailCacheKey(path));
  }

  function clearDetailCache() {
    detailCache.clear();
  }

  const libraryDirty = new Set();

  function markLibraryDirty(scope) {
    if (scope) libraryDirty.add(scope);
    else {
      libraryDirty.add('mine');
      libraryDirty.add('starred');
    }
    if (publicSearch) publicSearch.dirty = true;
    invalidateHostReuse();
    for (const entry of libraryCache.values()) entry.allowHost = false;
  }

  function saveAffectsSort(scope) {
    const sort = scope === 'starred' ? state.starredSort : state.personalSort;
    return sort === 'updated-desc' || sort === 'updated-asc';
  }

  function updateListingSummaries(path, summary) {
    const key = listingKey(path);
    const apply = item => {
      if (listingKey(item.path) !== key) return;
      if (summary.title != null) item.title = summary.title;
      if (summary.tags) item.tags = [...summary.tags];
      if (summary.filename) item.filename = summary.filename;
      if (summary.filenames) item.filenames = [...summary.filenames];
      if (summary.languages) item.languages = [...summary.languages];
      if (summary.fileCount) item.fileCount = summary.fileCount;
      if (summary.date) item.date = summary.date;
      if (summary.isPublic != null) item.isPublic = summary.isPublic;
      if (summary.preview != null) item.preview = summary.preview;
    };
    for (const entry of libraryCache.values()) entry.items.forEach(apply);
    publicSearch?.byPath.forEach(apply);
    publicSearch?.results.forEach(result => result.items.forEach(apply));
  }

  function summaryFromSavedDetail(path, doc, files, description) {
    const header = doc.querySelector('.gisthead') || doc.querySelector('main') || doc;
    const parsed = readDescription(description || '');
    return {
      title: parsed.title,
      tags: parsed.tags,
      filename: files[0]?.name || '',
      filenames: files.map(file => file.name),
      languages: [...new Set(files.map(file => detectLanguage(file.name, file.content ?? file.visibleCode).name))],
      fileCount: files.length,
      date: header.querySelector('relative-time')?.getAttribute('datetime') || new Date().toISOString(),
      isPublic: !secretLabel(header),
      preview: files[0]?.visibleCode || files[0]?.content?.split('\n').slice(0, 10).join('\n') || '',
    };
  }

  function invalidateLibrary(scope) {
    invalidateHostReuse();
    if (scope !== 'starred') openedLanguages.clear();
    for (const [source, entry] of libraryCache) {
      if (scope && source !== scope) continue;
      abortListing(entry);
      libraryCache.delete(source);
      libraryDirty.delete(source);
    }
    if (!scope) libraryDirty.clear();
  }

  function pauseLibrary() {
    const entry = libraryCache.get(librarySource(state.scope));
    if (!entry || entry.controller.signal.aborted) return;
    abortListing(entry);
    if (entry.baseStatus === 'reading') entry.baseStatus = 'paused';
  }

  function libraryPageKey(value, root) {
    const url = new URL(value || root, location.origin);
    return listingKey(url.pathname) + url.search;
  }

  function numericLibraryPage(path) {
    if (!path) return 1;
    const url = new URL(path, location.origin);
    if (url.searchParams.has('since')) return null;
    const page = Number(url.searchParams.get('page'));
    return Number.isInteger(page) && page > 1 ? page : null;
  }

  function libraryPageHref(scope, sort, page) {
    const url = sameSite(scope === 'starred' ? starredPath : profilePath);
    const [, field, direction] = librarySorts[sort];
    if (sort !== 'created-desc') {
      url.searchParams.set('direction', direction);
      url.searchParams.set('sort', field);
    }
    if (page > 1) url.searchParams.set('page', String(page));
    return url.href;
  }

  function publishLibraryPage(entry, path, result) {
    const root = entry.scope === 'starred' ? starredPath : profilePath;
    if (!entry.seen.size) entry.items = [];
    for (const item of result.items) {
      const key = listingKey(item.path);
      if (entry.paths.has(key)) continue;
      entry.paths.add(key);
      entry.items.push(item);
    }
    if (result.next && (libraryPageKey(result.next, root) === libraryPageKey(path, root) ||
        [...entry.seen].some(seen => libraryPageKey(seen, root) === libraryPageKey(result.next, root)))) {
      throw uiError(t(...listing.repeatedPage));
    }
    entry.seen.add(path);
    entry.next = result.next;
    if (entry === currentListing()) renderLoadedLibrary();
  }

  function serialLibraryOnly(entry, error) {
    if (listingDetails.limit <= 1) return true;
    if (!error) return false;
    return error.kind === 'rateLimit' || error.name === 'TimeoutError' || error.kind === 'network' ||
      (error.kind === 'http' && error.status >= 500);
  }

  async function readLibraryPage(entry, path, signal) {
    const started = Date.now();
    const allowHost = !entry.seen.size && entry.allowHost;
    try {
      return await readLibrary(path, entry.scope, entry.sort, signal, { allowHost });
    } catch (error) {
      if (error?.kind === 'rateLimit') entry.serialOnly = true;
      throw error;
    } finally {
      if (!entry.seen.size) entry.allowHost = false;
      if (Date.now() - started > 4000) entry.serialOnly = true;
    }
  }

  async function speculateLibraryPages(entry, signal) {
    const start = numericLibraryPage(entry.next);
    if (!start) return false;
    const inflight = new Map();
    const buffered = new Map();
    let expect = start;
    let stop = false;
    const launch = page => {
      if (stop || inflight.size >= 2 || inflight.has(page) || buffered.has(page) || page < expect) return;
      const path = page === start ? entry.next : libraryPageHref(entry.scope, entry.sort, page);
      const local = new AbortController();
      const onAbort = () => local.abort(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      const pending = readLibraryPage(entry, path, local.signal).then(
        result => ({ page, path, result, local }),
        error => ({ page, path, error, local }),
      ).finally(() => signal.removeEventListener('abort', onAbort));
      inflight.set(page, { pending, local });
    };
    const dropLarger = page => {
      stop = true;
      for (const [number, job] of inflight) {
        if (number > page) job.local.abort();
      }
      for (const number of [...buffered.keys()]) if (number > page) buffered.delete(number);
    };
    launch(start);
    launch(start + 1);
    try {
      while (inflight.size) {
        const settled = await Promise.race([...inflight.values()].map(job => job.pending));
        inflight.delete(settled.page);
        if (stop && settled.page > expect) continue;
        buffered.set(settled.page, settled);
        while (buffered.has(expect)) {
          const item = buffered.get(expect);
          buffered.delete(expect);
          if (item.error) {
            if (signal.aborted) throw item.error;
            if (stop) continue;
            if (item.error.kind === 'rateLimit') {
              entry.serialOnly = true;
              dropLarger(expect - 1);
              throw item.error;
            }
            entry.pageFailures = (entry.pageFailures || 0) + 1;
            if (serialLibraryOnly(entry, item.error) || entry.pageFailures >= 2) {
              entry.serialOnly = true;
              dropLarger(expect - 1);
              entry.next = item.path;
              return true;
            }
            throw item.error;
          }
          entry.pageFailures = 0;
          publishLibraryPage(entry, item.path, item.result);
          if (!item.result.items.length || !item.result.next) {
            dropLarger(expect);
            entry.next = null;
            return true;
          }
          const nextPage = numericLibraryPage(item.result.next);
          if (nextPage !== expect + 1) {
            entry.serialOnly = true;
            dropLarger(expect);
            return true;
          }
          if (entry.serialOnly) {
            dropLarger(expect);
            return true;
          }
          expect++;
          launch(expect + 1);
        }
      }
      return true;
    } catch (error) {
      dropLarger(0);
      throw error;
    }
  }

  // Commit the cursor with the page, so interrupted reads resume at the first
  // uncommitted URL. The scan promise covers pagination only.
  async function scanLibrary(entry) {
    const { controller } = entry;
    const { signal } = controller;
    entry.baseStatus = 'reading';
    entry.error = '';
    try {
      if (!entry.seen.size) {
        const result = await readLibraryPage(entry, entry.next, signal);
        signal.throwIfAborted();
        publishLibraryPage(entry, entry.next, result);
      }
      while (entry.next) {
        signal.throwIfAborted();
        const nextPage = numericLibraryPage(entry.next);
        if (!entry.serialOnly && nextPage === (entry.seen.size + 1) && !serialLibraryOnly(entry)) {
          await speculateLibraryPages(entry, signal);
          continue;
        }
        const path = entry.next;
        const result = await readLibraryPage(entry, path, signal);
        signal.throwIfAborted();
        publishLibraryPage(entry, path, result);
      }
      entry.baseStatus = 'complete';
    } catch (error) {
      if (signal.aborted) return;
      entry.baseStatus = entry.seen.size ? 'partial' : 'failed';
      entry.error = errorMessage(error);
    }
    if (entry === currentListing()) renderLoadedLibrary();
  }

  function loadLibrary({ force = false, resume = false } = {}) {
    if (reads.frozen || usingPublicSearch()) return;
    const scope = librarySource(state.scope);
    const sort = scope === 'starred' ? state.starredSort : state.personalSort;
    let entry = libraryCache.get(scope);
    if (force || entry?.sort !== sort) {
      if (force) openedLanguages.clear();
      libraryDirty.delete(scope);
      reads.generation++;
      if (entry) abortListing(entry);
      entry = {
        scope, sort, controller: new AbortController(), error: '', baseStatus: 'idle',
        items: entry?.sort === sort ? entry.items : [], paths: new Set(), seen: new Set(), next: null,
        allowHost: !force && takeHostReuse(),
      };
      libraryCache.set(scope, entry);
    } else {
      if (entry.controller.signal.aborted) entry.controller = new AbortController();
      if (resume && entry.seen.size) enrichListingItems(entry, entry.items.filter(enrichmentFailed), { resume });
    }
    if (libraryDirty.has(scope) && entry.baseStatus === 'complete') {
      libraryDirty.delete(scope);
      abortListing(entry);
      entry.controller = new AbortController();
      entry.baseStatus = 'idle';
      entry.seen = new Set();
      entry.paths = new Set();
      entry.next = null;
      entry.allowHost = false;
      invalidateHostReuse();
    }
    if (entry.baseStatus !== 'reading' && entry.baseStatus !== 'complete') entry.promise = scanLibrary(entry);
    renderLoadedLibrary();
    return entry.promise;
  }

  function usingPublicSearch() {
    return state.scope === 'language' && Boolean(state.publicQuery);
  }

  function refreshingLibrary() {
    return currentListing()?.baseStatus === 'reading';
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
    abortListing(publicSearch);
    publicSearch = undefined;
  }

  function pausePublicRefine() {
    clearTimeout(refineTimer);
    refineTimer = undefined;
    if (!publicSearch) return;
    const active = publicSearch.scanning || publicSearch.pending.size || publicSearch.refinePaused;
    abortListing(publicSearch);
    publicSearch.controller = new AbortController();
    publicSearch.pending = new Map();
    publicSearch.scanning = false;
    publicSearch.refinePaused = Boolean(active || refiningPublicSearch());
  }

  function cancelPublicRefine() {
    if (!publicSearch) return;
    pausePublicRefine();
    publicSearch.refinePaused = false;
    publicSearch.refineCancelled = true;
    publicSearch.filterPage = 0;
    renderLoadedLibrary();
  }

  function resumePublicRefine() {
    if (!publicSearch) return;
    publicSearch.refinePaused = false;
    if (publicSearch.controller.signal.aborted) publicSearch.controller = new AbortController();
    refinePublicResults();
  }

  function libraryItems() {
    if (!usingPublicSearch()) return currentListing()?.items || [];
    if (!publicSearch) return [];
    if (!refiningPublicSearch()) return publicSearch.results.get(publicSearch.page)?.items || [];
    const items = new Map();
    const pages = [...publicSearch.results.entries()].sort(([first], [second]) => first - second);
    for (const [, result] of pages) {
      for (const item of result.items) {
        const key = listingKey(item.path);
        if (!items.has(key)) items.set(key, item);
      }
    }
    return [...items.values()];
  }

  async function readPublicPage(request, page) {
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
      const pending = requestPage(url, { signal, rank: priority.page, timeout: 20000 })
        .then(({ doc, url: responseUrl }) => {
          signal.throwIfAborted();
          if (normalizedPathname(responseUrl.pathname) !== '/search' || !sameSemanticRequest(url, responseUrl)) {
            throw uiError(t('GitHub 未返回搜索结果。', 'GitHub did not return search results.'));
          }
          // The same Gist may occur on more than one changing result page.
          const result = parsePublicDocument(doc, request);
          request.results.set(page, result);
          return result;
        }).finally(() => request.pending.delete(page));
      request.pending.set(page, pending);
    }
    return request.results.get(page) || request.pending.get(page);
  }

  function renderPublicResults(request) {
    if (request === publicSearch && state.open && state.view === 'library') renderLibraryResults();
  }

  function refinePublicResults() {
    clearTimeout(refineTimer);
    refineTimer = undefined;
    const request = publicSearch;
    if (!request || !refiningPublicSearch() || request.baseStatus === 'reading' || request.error) return;
    if (request.refinePaused) return;
    if (request.refineCancelled) return;
    if (state.languages.length || libraryFilterQuery()) enrichListingItems(request, request.byPath.values(), { foreground: true });
    if (request.scanning) return;
    if (request.results.size >= request.pages) {
      // A manual page change may have filled the gap left by a failed scan.
      if (request.refineError) {
        request.refineError = '';
        renderLoadedLibrary();
      }
      return;
    }
    refineTimer = setTimeout(() => {
      refineTimer = undefined;
      void scanPublicResults(request);
    }, 150);
    renderLoadedLibrary();
  }

  function publicRefineActive(request) {
    return request === publicSearch && refiningPublicSearch() && !request.refinePaused &&
      !request.refineCancelled && state.open && state.view === 'library';
  }

  async function scanPublicResults(request) {
    if (!publicRefineActive(request) || request.scanning || request.baseStatus === 'reading') return;
    request.scanning = true;
    request.refineError = '';
    renderLoadedLibrary();
    let prefetch = null;
    try {
      for (let page = 1; page <= request.pages; page++) {
        if (!publicRefineActive(request)) break;
        request.filterPage = page;
        renderLoadedLibrary();
        if (!request.results.has(page)) {
          const pending = prefetch?.page === page ? prefetch.promise : readPublicPage(request, page);
          prefetch = null;
          await pending;
        }
        if (!publicRefineActive(request)) break;
        const result = request.results.get(page);
        if (page < request.pages && !request.results.has(page + 1) && !request.pending.has(page + 1)) {
          const next = page + 1;
          prefetch = { page: next, promise: readPublicPage(request, next) };
          prefetch.promise.catch(() => {});
        }
        if (result && (state.languages.length || libraryFilterQuery())) {
          enrichListingItems(request, result.items, { foreground: true });
        }
        renderLoadedLibrary();
      }
    } catch (error) {
      if (!request.controller.signal.aborted) request.refineError = errorMessage(error);
    } finally {
      request.scanning = false;
      if (request === publicSearch) renderLoadedLibrary();
    }
  }

  async function startPublicSearch(page = 1, { focusPage = false, reuse = false } = {}) {
    if (reads.frozen) return;
    if (!reuse || !publicSearch) {
      reads.generation++;
      pauseLibrary();
      stopPublicSearch();
      publicSearch = {
        query: state.publicQuery, sort: state.publicSort, page, total: null, pages: 1,
        results: new Map(), byPath: new Map(), pending: new Map(), controller: new AbortController(),
        filterPage: 0, refinePaused: false, refineCancelled: false, dirty: false,
      };
    }
    const request = publicSearch;
    if (reuse) pausePublicRefine();
    request.refinePaused = false;
    request.refineCancelled = false;
    const load = Symbol();
    request.activeLoad = load;
    request.page = page;
    request.baseStatus = 'reading';
    request.error = '';
    renderPublicResults(request);
    try {
      const allowHost = takeHostReuse();
      const hosted = allowHost && page === 1 && !request.results.has(1) ? hostSearchSnapshot(request, page) : null;
      if (hosted) request.results.set(1, hosted);
      else await readPublicPage(request, page);
      if (request !== publicSearch || request.activeLoad !== load) return;
      request.baseStatus = 'complete';
    } catch (error) {
      if (request !== publicSearch || request.activeLoad !== load) return;
      request.error = errorMessage(error);
      request.baseStatus = 'failed';
    }
    renderPublicResults(request);
    if (focusPage && state.view === 'library') shadow.getElementById('page-' + page)?.focus({ preventScroll: true });
    refinePublicResults();
  }

  function avatar(url, owner = login) {
    const img = element('img', 'avatar');
    img.alt = owner ? '@' + owner : '';
    const fallback = owner && owner.toLowerCase() === login?.toLowerCase() ? avatarUrl :
      'https://github.com/' + encodeURIComponent(owner || 'ghost') + '.png?size=80';
    const src = URL.parse(url || fallback, location.origin);
    img.addEventListener('error', () => {
      const initial = element('span', 'avatar avatar-initial', (owner || '?')[0].toUpperCase());
      initial.setAttribute('aria-hidden', 'true');
      img.replaceWith(initial);
    }, { once: true });
    img.src = src?.protocol === 'https:' && /(^|\.)github(?:usercontent)?\.com$/i.test(src.hostname) ? src.href : fallback;
    return img;
  }

  function setScope(scope, query, sort) {
    leaveDraft(() => openScope(scope, query, sort));
  }

  function openScope(scope, query, sort) {
    const changed = scope !== state.scope;
    if (librarySource(scope) !== librarySource(state.scope)) pauseLibrary();
    if (usingPublicSearch()) pausePublicRefine();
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
    if (login && !nav.childElementCount) {
      const create = button(t('创建', 'Create'), () => leaveDraft(() => newGist()), 'nav-item');
      const library = button(t('代码库', 'Library'), () => setScope('language'), 'nav-item');
      const mine = button(t('我的 Gist', 'My Gists'), () => setScope('mine'), 'nav-item');
      const starred = button(t('我的收藏', 'Starred'), () => setScope('starred'), 'nav-item');
      nav.append(create, library, mine, starred);
      const account = link('', profilePath, 'account-link');
      attr(account, 'aria-label', t('打开 GitHub Gist 个人页', 'Open GitHub Gist profile'));
      attr(account, 'title', '@' + login);
      account.append(avatar(), element('span', 'account-name', '@' + login));
      topActions.prepend(account);
      const compactProfile = link('@' + login + ' ↗', profilePath, 'compact-profile');
      attr(compactProfile, 'aria-label', t('打开 GitHub Gist 个人页', 'Open GitHub Gist profile'));
      preferencePanel.append(compactProfile);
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
    const detailScroll = dialog.scrollTop;
    cancelCommentMount();
    if (state.view !== 'detail' || (commentScrollTop !== undefined && commentScrollTop !== detailScroll)) detailHash = '';
    commentScrollTop = undefined;
    if (!reads.frozen) renderTop();
    disposeEditor?.();
    disposeTabOverflowWatchers();
    cancelLibraryRenderFrame();
    detachCommentDraft();
    syncWordWrap = undefined;
    main.replaceChildren();
    if (reads.frozen) {
      if (state.open) {
        const warning = element('p', 'notice account-changed', t(...listing.changed));
        warning.setAttribute('role', 'alert');
        main.append(warning);
      }
      return;
    }
    if (!login) {
      main.append(element('h1', '', t('我的 Gist', 'My Gists')), element('p', 'empty', t('登录 GitHub Gist 后重新打开工作台。', 'Sign in to GitHub Gist and reopen the workspace.')));
      return;
    }
    if (state.view === 'library') {
      renderLibrary();
      dialog.scrollTop = state.libraryScroll;
      return;
    }
    const keepScroll = state.view === 'detail' && state.preserveDetailScroll;
    if (state.view === 'detail') renderDetail();
    if (state.view === 'edit') renderEditor();
    dialog.scrollTop = keepScroll ? detailScroll : 0;
    state.preserveDetailScroll = false;
    if (detailHash && state.detail?.displayReady) scrollToComment(detailHash);
  }


  function renderLibrary() {
    const byLanguage = state.scope === 'language';
    const remote = usingPublicSearch();
    const starred = state.scope === 'starred';
    const pageTitle = byLanguage ? t('代码库', 'Library') : state.scope === 'starred' ? t('我的收藏', 'Starred') : t('我的 Gist', 'My Gists');
    const intro = byLanguage ? t('按语言整理我的 Gist，也可以用关键词搜索 GitHub 上的公开 Gist。', 'Browse your Gists by language or search public Gists on GitHub.') :
      state.scope === 'starred' ? t('查找你收藏过的代码片段、文档和提示词。', 'Find snippets, documents and prompts you’ve starred.') : t('查找和管理你创建的代码片段、文档和提示词。', 'Find and manage your snippets, documents and prompts.');
    const pageHeader = element('div', 'page-heading');
    const caption = element('div');
    const description = element('p', 'heading-meta');
    if (byLanguage) description.append(element('span', 'desktop-copy', intro),
      element('span', 'mobile-copy', t('按语言浏览我的 Gist，也可以搜索公开 Gist。', 'Browse by language or search public Gists.')));
    else setText(description, intro);
    caption.append(element('h1', '', pageTitle), description);
    pageHeader.append(caption);
    const header = element('div', 'headline');
    const heading = element('div', 'library-heading');
    const summary = element('span', 'heading-meta');
    summary.id = 'library-count';
    const title = element('h2', '', byLanguage ? t('我的 Gist', 'My Gists') : t('全部结果', 'All results'));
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
    filterToggle.append(element('span', '', t('筛选', 'Filters')), icon('down'));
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
    attr(discover, 'aria-label', t('搜索公开 Gist', 'Search public Gists'));
    discover.append(element('span', 'desktop-copy', t('搜索公开 Gist', 'Search public Gists')), element('span', 'mobile-copy', t('搜索', 'Search')));
    attr(discover, 'title', t('用当前关键词搜索 GitHub 的公开 Gist', 'Search GitHub for public Gists using these keywords'));
    function updateQuery() {
      if (query.value === state.query) return;
      state.query = query.value;
      state.page = 1;
      if (publicSearch) publicSearch.refineCancelled = false;
      renderLibraryResults();
      void refinePublicResults();
    }
    query.addEventListener('input', event => { if (!event.isComposing) updateQuery(); });
    query.addEventListener('compositionend', updateQuery);
    const refresh = iconButton('refresh', t('刷新结果', 'Refresh results'), () => {
      if (refreshingLibrary()) return;
      invalidateHostReuse();
      if (usingPublicSearch()) {
        openedLanguages.clear();
        pausePublicRefine();
        void startPublicSearch(publicSearch?.page);
      } else void loadLibrary({ force: true });
    }, 'btn ghost icon refresh-button');
    refresh.id = 'library-refresh';
    search.append(icon('search'), query);
    const clear = iconButton('close', t('清除搜索', 'Clear search'), () => {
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
    const visibility = remote ? null : libraryFilterMenu('library-visibility', t('类型', 'Type'), [
      ['all', t('全部', 'All')], ['public', t('公开', 'Public')], ['secret', 'Secret'],
    ], state.visibility, value => {
      state.visibility = value;
      state.page = 1;
      renderLibraryResults();
    });
    if (visibility) controls.append(visibility.menu);
    const sortOptions = Object.entries(remote ? searchSorts : librarySorts)
      .map(([key, [label]]) => [key, label]);
    const currentSort = remote ? state.publicSort : starred ? state.starredSort : state.personalSort;
    const sort = libraryFilterMenu('library-sort', t('排序', 'Sort'), sortOptions, currentSort, value => {
      state.page = 1;
      if (remote) {
        state.publicSort = value;
        pausePublicRefine();
        void startPublicSearch();
      } else {
        if (starred) state.starredSort = value;
        else state.personalSort = value;
        void loadLibrary();
      }
    });
    controls.append(sort.menu);
    const { field: tagPicker, search: tag } = libraryTagPicker();
    const reset = button(t('清除筛选', 'Reset filters'), () => {
      Object.assign(state, { tag: '', visibility: 'all', languages: [], page: 1 });
      visibility?.setValue('all');
      tag.value = '';
      renderLibraryResults();
      if (publicSearch) publicSearch.refineCancelled = false;
      void refinePublicResults();
      query.focus({ preventScroll: true });
    }, 'btn ghost reset-filters');
    reset.id = 'library-reset-filters';
    controls.append(tagPicker, reset);
    const language = languageFacet(byLanguage);
    if (!byLanguage) {
      controls.prepend(language);
      const current = location.pathname.replace(/\/$/, '').match(gistPath);
      if (current) pageHeader.append(button(t('当前 Gist', 'Current Gist'), () => openDetail(current[0])));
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
    caption.append(element('span', 'library-filter-trigger-label', () => label() + translate('：', ': ')), current);
    trigger.append(caption, icon('down'));
    const panel = element('div', 'facet-popover dropdown-panel');
    panel.setAttribute('role', 'menu');
    attr(panel, 'aria-label', label);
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
      choice.append(icon('check'), element('span', '', text));
      return choice;
    });
    function setValue(next) {
      value = next;
      selected = options.findIndex(([key]) => key === value);
      setText(current, options[selected][1]);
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
    attr(search, 'placeholder', t('搜索标签', 'Filter by tag'));
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.value = state.tag ? '#' + state.tag : '';
    attr(search, 'aria-label', t('搜索标签', 'Filter by tag'));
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
    attr(list, 'aria-label', t('标签建议', 'Tag suggestions'));
    search.setAttribute('aria-controls', list.id);
    const empty = element('div', 'format-empty', t('没有匹配的标签', 'No matching tags'));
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
      if (publicSearch) publicSearch.refineCancelled = false;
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
    libraryTagSuggestions.set(search, (values, keepCards) => {
      if (keepCards && values.length === tags.length && values.every((value, index) => value === tags[index])) return;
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
    } else setText(heading, t('编程语言', 'Languages'));
    heading.id = 'language-facet-label';
    const body = element('div', byLanguage ? 'facet-panel-body' : 'facet-popover dropdown-panel');
    const search = element('input', 'facet-search');
    search.id = 'language-facet-search';
    search.type = 'search';
    attr(search, 'placeholder', t('搜索语言', 'Search languages'));
    attr(search, 'aria-label', t('搜索语言', 'Search languages'));
    const options = element('div', 'facet-options dropdown-list');
    options.id = 'language-list';
    options.setAttribute('role', 'group');
    attr(options, 'aria-label', t('编程语言选项', 'Language options'));
    search.addEventListener('focus', requestAllLanguages);
    search.addEventListener('input', () => {
      requestAllLanguages();
      renderLanguageFacetOptions(options, search);
    });
    if (!byLanguage) panel.addEventListener('toggle', () => {
      if (panel.open && panel.isConnected) requestAllLanguages();
    });
    const progress = element('div', 'language-progress');
    progress.id = 'language-facet-progress';
    body.append(search, progress, options);
    panel.append(heading);
    if (byLanguage) {
      body.id = 'language-facet-body';
      const toggle = button('', () => {
        toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
        if (toggle.getAttribute('aria-expanded') === 'true') requestAllLanguages();
      }, 'btn language-panel-toggle dropdown-trigger');
      toggle.id = 'language-facet-toggle';
      toggle.setAttribute('aria-controls', body.id);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.append(element('span', '', t('编程语言', 'Languages')), icon('down'));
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

  function matchesLanguage(name, query) {
    return name.toLowerCase().includes(query) ||
      (name === 'Plain Text' && '纯文本'.includes(query)) || (name === 'Prompt' && '提示词'.includes(query));
  }

  function renderLanguageFacetOptions(options, search) {
    const data = languageFacetData.get(options);
    if (!data) return;
    const { counts, total, formats } = data;
    const focusedLanguage = shadow.activeElement?.dataset.language;
    const scroll = options.scrollTop;
    const query = search.value.trim().toLowerCase().replace(/^\./, '');
    const selectedCount = state.languages.length;
    const clear = button(t('全部语言', 'All languages'), () => {
      state.languages = [];
      state.page = 1;
      renderLibraryResults();
      void refinePublicResults();
    }, 'facet-option dropdown-option');
    clear.dataset.language = '';
    clear.setAttribute('aria-pressed', String(selectedCount === 0));
    clear.append(element('span', 'facet-count', String(total)));
    options.replaceChildren(clear);
    for (const { name, extensions } of formats) {
      if (!matchesLanguage(name, query) && !extensions.some(extension => extension.startsWith(query))) continue;
      const label = element('label', 'facet-option dropdown-option');
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.language = name;
      checkbox.checked = state.languages.includes(name);
      checkbox.addEventListener('change', () => {
        state.languages = checkbox.checked ? [...state.languages, name] : state.languages.filter(value => value !== name);
        state.page = 1;
        if (publicSearch) publicSearch.refineCancelled = false;
        renderLibraryResults();
        void refinePublicResults();
      });
      const count = element('span', 'facet-count', String(counts.get(name) || 0));
      count.setAttribute('aria-hidden', 'true');
      label.append(checkbox, element('span', '', name), count);
      options.append(label);
    }
    if (options.childElementCount === 1 && !data.incomplete) {
      options.append(element('p', 'facet-empty', t('没有匹配的语言', 'No matching languages')));
    }
    options.scrollTop = scroll;
    if (focusedLanguage !== undefined) {
      [...options.querySelectorAll('[data-language]')].find(control => control.dataset.language === focusedLanguage)?.focus({ preventScroll: true });
    }
  }

  function renderLanguageFacet(items, searching, incomplete, keepCards) {
    const options = shadow.getElementById('language-list');
    const search = shadow.getElementById('language-facet-search');
    const heading = shadow.getElementById('language-facet-label');
    if (!options || !search || !heading) return;
    const counts = new Map();
    for (const item of items) {
      for (const language of item.languages) counts.set(language, (counts.get(language) || 0) + 1);
    }
    const selectedCount = state.languages.length;
    const label = selectedCount ? t('编程语言 · ' + selectedCount, 'Languages · ' + selectedCount) : t('编程语言', 'Languages');
    const trigger = shadow.getElementById('language-facet-toggle') || heading;
    setText(trigger.firstElementChild, label);
    heading.parentElement.classList.toggle('is-filtered', selectedCount > 0);
    const formats = searching ? fileFormats.filter(({ name }) => counts.has(name) || state.languages.includes(name))
      .sort((first, second) => (counts.get(second.name) || 0) - (counts.get(first.name) || 0)) : fileFormats;
    const previous = languageFacetData.get(options);
    languageFacetData.set(options, { counts, total: items.length, formats, incomplete });
    // A background completion usually changes counts only. Keep any focused
    // checkbox in place, including when the list is filtered by the search box.
    if (keepCards && previous && previous.incomplete === incomplete && formats.length === previous.formats.length &&
        formats.every((format, index) => format === previous.formats[index])) {
      for (const input of options.querySelectorAll('[data-language]')) {
        const name = input.dataset.language;
        const count = name ? input.parentElement.lastElementChild : input.lastElementChild;
        const next = String(name ? counts.get(name) || 0 : items.length);
        if (count.textContent !== next) count.textContent = next;
      }
      return;
    }
    renderLanguageFacetOptions(options, search);
  }

  function retryLanguages(source, items) {
    if (source !== currentListing() || source.controller.signal.aborted) return;
    enrichListingItems(source, items, { retry: true });
    renderLoadedLibrary();
  }

  function renderLanguageProgress(container, source, pending, failed, retryable) {
    container.replaceChildren();
    container.hidden = !pending && !failed;
    if (container.hidden) return;
    container.classList.toggle('has-failures', failed > 0);
    container.append(element('span', '', t(...listing.progress(pending, failed))));
    if (failed) {
      container.append(button(t(...listing.retryAll), () => retryLanguages(source, retryable.filter(enrichmentFailed)), 'btn retry-languages'));
    }
    const rest = retryable.filter(item => item.enrichmentStatus === 'notRequested');
    if (rest.length) {
      container.append(button(t(...listing.load(rest.length)), () => {
        if (source !== currentListing()) return;
        source.allLanguages = true;
        retryLanguages(source, rest);
      }, 'btn load-languages' + (failed ? '' : ' retry-languages')));
    }
  }

  function renderLibraryResults({ keepCards = false } = {}) {
    cancelLibraryRenderFrame();
    const results = shadow.getElementById('library-results');
    if (!results) return;
    const grid = keepCards && results.querySelector('.grid');
    for (const child of [...results.children]) if (child !== grid) child.remove();

    const source = currentListing();
    const remote = usingPublicSearch();
    const visibility = remote ? 'all' : state.visibility;
    const refining = refiningPublicSearch();
    const items = libraryItems();
    const scanning = refining && source && !source.error && !source.refineCancelled && !source.refinePaused &&
      (source.scanning || refineTimer !== undefined || (!source.refineError && source.results.size < source.pages));
    const loading = !source || source.baseStatus === 'reading' || scanning;
    const error = source?.error;
    results.dataset.baseStatus = source?.baseStatus || 'idle';
    const refresh = shadow.getElementById('library-refresh');
    const refreshing = refreshingLibrary();
    refresh.setAttribute('aria-busy', String(refreshing));
    refresh.setAttribute('aria-disabled', String(refreshing));
    const title = shadow.getElementById('code-library-heading');
    if (title) setText(title, remote ? t(`GitHub 搜索「${state.publicQuery}」`, `GitHub search for “${state.publicQuery}”`) : t('我的 Gist', 'My Gists'));
    const query = shadow.getElementById('library-query');
    updateQueryPlaceholder(query);
    attr(query, 'aria-label', remote ? t('在结果中搜索', 'Search within results') : t('搜索 Gist', 'Search Gists'));
    shadow.getElementById('library-reset-filters').hidden = !state.tag && !state.languages.length && visibility === 'all';
    const filterToggle = main.querySelector('.library-filter-toggle');
    const selectedFilters = state.languages.length + Number(Boolean(state.tag)) + Number(visibility !== 'all');
    setText(filterToggle.firstElementChild, selectedFilters ? t('筛选 · ' + selectedFilters, 'Filters · ' + selectedFilters) : t('筛选', 'Filters'));
    filterToggle.classList.toggle('is-filtered', selectedFilters > 0);
    const discover = shadow.getElementById('discover-gist');
    if (discover) {
      const keyword = state.query.trim();
      const newKeyword = keyword !== state.publicQuery;
      discover.disabled = !keyword || (!newKeyword && remote && refreshing);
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
    updateTags([...tags.values()].sort((a, b) => a.localeCompare(b, preferences.locale)), keepCards);
    const exactTag = tags.has(state.tag);

    const words = libraryFilterQuery().toLowerCase().split(/\s+/).filter(Boolean);
    if (state.languages.length || words.length) {
      for (const item of items) {
        if (item.enrichmentStatus === 'provisional') item.enrichmentStatus = 'notRequested';
      }
    }
    const retryable = [];
    let pending = 0;
    let failed = 0;
    const candidates = items.filter(item => {
      if (visibility !== 'all' && item.isPublic !== (visibility === 'public')) return false;
      if (state.tag && !item.tags.some(tag => {
        const key = tagKey(tag) || tag;
        return exactTag ? key === state.tag || key.startsWith(state.tag + '/') : key.includes(state.tag);
      })) return false;
      // Language names are searchable too. Count unresolved candidates before
      // the keyword and language filters can exclude a still-unknown match.
      if (enrichmentFailed(item)) {
        failed++;
        retryable.push(item);
      } else if (item.enrichmentStatus !== 'complete' && item.enrichmentStatus !== 'provisional') {
        pending++;
        if (item.enrichmentStatus === 'notRequested') retryable.push(item);
      }
      if (!words.length) return true;
      const searchText = [item.title, ...item.filenames, ...item.languages, ...item.tags.flatMap(tag => [tag, '#' + tag]), remote ? item.preview : '']
        .join(' ').toLowerCase();
      return words.every(word => searchText.includes(word) || item.languages.some(name => matchesLanguage(name, word)));
    });
    const searching = remote || words.length > 0;
    const uncertain = Boolean(pending || failed || (refining && publicSearch?.refineError));
    renderLanguageFacet(searching ? candidates : items, searching, Boolean(uncertain || loading || error), keepCards);
    const matches = state.languages.length ? candidates.filter(item =>
      item.languages.some(language => state.languages.includes(language))) : candidates;
    const count = shadow.getElementById('library-count');
    const serverPaging = remote && !refining;
    const total = serverPaging ? publicSearch?.total ?? matches.length : matches.length;
    setText(count, total || (!loading && !error && !uncertain) ? t(total + ' 条', total + (total === 1 ? ' gist' : ' gists')) : '');
    state.visiblePaths = matches.map(item => item.path);
    const pageSize = 12;
    const pages = serverPaging ? publicSearch?.pages || 1 : Math.max(1, Math.ceil(matches.length / pageSize));
    if (!serverPaging) state.page = Math.min(state.page, pages);
    const currentPage = serverPaging ? publicSearch?.page || 1 : state.page;
    const visible = serverPaging ? matches : matches.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    planEnrichment(source, items, visible);
    renderLanguageProgress(shadow.getElementById('language-facet-progress'), source, pending, failed, retryable);

    if (error || (refining && publicSearch?.refineError)) {
      const failure = error || publicSearch.refineError;
      const message = element('div', 'notice scan-error');
      message.setAttribute('role', 'alert');
      message.append(element('span', '', error || (() => translate('部分搜索结果加载失败。', 'Some results could not be loaded. ') + textOf(failure))));
      message.append(button(t(...listing.resume), () => {
        if (!remote) void loadLibrary();
        else if (error) void startPublicSearch(source.page, { reuse: true });
        else {
          if (publicSearch) publicSearch.refineCancelled = false;
          refinePublicResults();
        }
      }));
      results.insertBefore(message, grid || null);
    }
    if (pending || failed) {
      const progress = element('div', 'language-progress');
      progress.setAttribute('role', 'status');
      renderLanguageProgress(progress, source, pending, failed, retryable);
      results.insertBefore(progress, grid || null);
    }
    if (matches.length) {
      const cards = grid || element('div', 'grid');
      updateLibraryCards(cards, visible);
      if (!grid) results.append(cards);
    } else if (grid) grid.remove();
    if (!matches.length && !loading && !error && !uncertain) {
      results.append(element('p', 'empty', remote || items.length ? t('没有符合条件的 Gist。', 'No matching Gists.') :
        state.scope === 'starred' ? t('还没有收藏的 Gist。', 'You haven’t starred any Gists yet.') : t('还没有 Gist。选择「创建」即可新建。', 'No Gists yet. Choose Create to add one.')));
    }
    if (pages > 1) {
      const pager = element('nav', 'pager');
      attr(pager, 'aria-label', t('结果分页', 'Results pagination'));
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
          attr(control, 'aria-label', t('第 ' + label + ' 页', 'Page ' + label));
        } else {
          const previous = label === '‹';
          control.replaceChildren(icon(previous ? 'left' : 'right'));
          attr(control, 'aria-label', previous ? t('上一页', 'Previous page') : t('下一页', 'Next page'));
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
      const page = source?.filterPage || 1;
      const total = source?.pages || 1;
      const status = scanning ? t(...listing.filterPage(page, total)) :
        remote ? t('正在搜索 GitHub Gist…', 'Searching GitHub Gist…') : t('正在读取 Gist…', 'Loading Gists…');
      const pending = element('p', 'pending', status);
      pending.setAttribute('role', 'status');
      if (scanning) {
        pending.append(button(t(...listing.cancelFilter), () => cancelPublicRefine(), 'btn ghost cancel-filter'));
      }
      results.prepend(pending);
    }
  }

  function formatDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return formatDate(value);
    return new Intl.DateTimeFormat(preferences.locale, {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).format(date);
  }

  const unfoldedCards = new Set();
  const maxUnfoldedCards = 200;

  // Background pages and language completions share a frame. Preserve previews,
  // focused controls and open menus on cards that are already in the grid.
  function updateLibraryCards(grid, items) {
    const source = currentListing();
    const visible = new Set(items);
    const existing = new Map();
    for (const card of [...grid.children]) {
      const { item } = cardItems.get(card);
      if (!visible.has(item)) card.remove();
      else existing.set(item, card);
    }
    for (const [index, item] of items.entries()) {
      let card = existing.get(item);
      const previous = cardItems.get(card);
      // A fast retry can finish between two frames with the same status.
      if (!card) card = gistCard(item);
      else if (previous.languages !== item.languages || previous.error !== item.enrichmentError ||
          (previous.source !== source && enrichmentFailed(item))) {
        card.querySelector('.card-foot').replaceWith(cardTags(item));
      }
      cardItems.set(card, { item, source, languages: item.languages, error: item.enrichmentError });
      if (card.dataset.enrichmentStatus !== item.enrichmentStatus) card.dataset.enrichmentStatus = item.enrichmentStatus;
      if (card !== grid.children[index]) grid.insertBefore(card, grid.children[index] || null);
    }
  }

  function gistCard(item) {
    const card = element('article', 'card');
    card.dataset.path = item.path;
    const header = element('div', 'card-header');
    const titles = element('div', 'flex-text');
    const title = button(titleOf(item), () => openDetail(item.path), 'card-title card-open');
    attr(title, 'aria-label', () => translate('打开 ', 'Open ') + textOf(titleOf(item)));
    attr(title, 'title', titleOf(item));
    const filename = element('span', 'card-file', item.filename);
    attr(filename, 'title', item.filename);
    const meta = element('div', 'card-meta');
    meta.append(filename);
    if (item.date) {
      const date = element('time', '', () => formatDate(item.date));
      date.dateTime = item.date;
      attr(date, 'title', () => createdTooltip(item.date));
      meta.append(date);
    }
    titles.append(title, meta);
    header.append(avatar(item.avatar, item.owner), titles);

    const menuActions = [link(t('在 GitHub 查看 ↗', 'View on GitHub ↗'), item.path), link(t('修订记录 ↗', 'Revisions ↗'), item.path + '/revisions')];
    if (sameLogin(item.owner, login)) menuActions.push(link(t('在 GitHub 编辑 ↗', 'Edit on GitHub ↗'), item.path + '/edit'));
    header.append(moreMenu(() => textOf(titleOf(item)) + translate(' 操作', ' actions'), menuActions));

    const preview = button('', () => openDetail(item.path), 'card-preview');
    preview.tabIndex = -1;
    attr(preview, 'aria-label', () => translate('查看 ', 'View ') + textOf(titleOf(item)));
    if (item.preview.trim()) preview.append(sourceBlock(item.preview, item.filename, true));
    else preview.append(element('span', 'preview preview-placeholder', t('暂无代码预览，请打开 Gist 查看', 'No preview available. Open the Gist to view it.')));

    const footer = element('div', 'card-actions');
    for (const [name, label, count, path] of [
      ['star', t('收藏', 'Stars'), item.stars, '/stargazers'], ['fork', t('Fork', 'Forks'), item.forks, '/forks'],
      ['comment', t('评论', 'Comments'), item.comments, '#comments'],
    ]) {
      const stat = withIcon(link(count, item.path + path, 'btn ghost card-stat'), name);
      attr(stat, 'aria-label', () => label() + ' ' + count);
      attr(stat, 'title', () => label() + ' ' + count);
      footer.append(stat);
    }
    footer.append(withIcon(button(t('分享', 'Share'), event => showShare(item, event.currentTarget), 'btn ghost share-chip'), 'share'));
    const bottom = element('div', 'card-bottom');
    bottom.append(cardTags(item), footer);
    card.append(header, preview, bottom);
    return card;
  }

  function cardTags(item) {
    const tags = element('div', 'card-foot');
    tags.append(visibilityPill(item.isPublic));
    const overflow = [];
    // Reserve space for both kinds of metadata, even on very large multi-file Gists.
    const languageLimit = item.tags.length >= 3 ? 3 : 4;
    const tagLimit = Math.min(4, 6 - Math.min(languageLimit, item.languages.length));
    for (const [index, language] of item.languages.entries()) {
      const chip = pill(language, 'language');
      if (index >= languageLimit) overflow.push(chip);
      tags.append(chip);
    }
    for (const [index, tag] of item.tags.entries()) {
      const key = tagKey(tag) || tag;
      const chip = button('#' + tag, () => {
        state.tag = state.tag === key ? '' : key;
        state.page = 1;
        const search = shadow.getElementById('library-tag');
        search.value = state.tag ? '#' + tag : '';
        if (publicSearch) publicSearch.refineCancelled = false;
        renderLibraryResults();
        void refinePublicResults();
        const toggle = main.querySelector('.library-filter-toggle');
        (compactLayout.matches && !mobileFiltersExpanded ? toggle : search).focus({ preventScroll: true });
      }, 'tag-chip');
      chip.setAttribute('aria-pressed', String(state.tag === key));
      if (index >= tagLimit) overflow.push(chip);
      tags.append(chip);
    }
    if (overflow.length) {
      const key = normalizedPathname(item.path);
      const toggle = button('', () => {
        if (unfoldedCards.has(key)) unfoldedCards.delete(key);
        else {
          if (unfoldedCards.size >= maxUnfoldedCards) unfoldedCards.delete(unfoldedCards.values().next().value);
          unfoldedCards.add(key);
        }
        update();
      }, 'tag-chip chip-toggle');
      function update() {
        const expanded = unfoldedCards.has(key);
        for (const chip of overflow) chip.hidden = !expanded;
        toggle.setAttribute('aria-expanded', String(expanded));
        setText(toggle, expanded ? t('收起', 'Show less') : '+' + overflow.length);
        attr(toggle, 'aria-label', expanded ? t('收起', 'Show less') :
          t(`再显示 ${overflow.length} 个语言和标签`, `Show ${overflow.length} more languages and tags`));
      }
      update();
      tags.append(toggle);
    }
    if (enrichmentFailed(item)) {
      const source = currentListing();
      const failure = element('span', 'language-failure');
      const label = element('span', '', t(...listing.incomplete));
      attr(label, 'title', item.enrichmentError);
      const retry = button(t(...listing.retry), () => retryLanguages(source, [item]), 'btn retry-language');
      attr(retry, 'title', item.enrichmentError);
      failure.append(label, retry);
      tags.append(failure);
    }
    return tags;
  }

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

  let fileFormats;
  let formatsByName;
  let namedFormats;
  let formatsByExtension;

  function initializeFileFormats() {
    // Order and display names follow the language list on CodeCopy's search page.
    fileFormats = [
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
    formatsByName = new Map(fileFormats.map(format => [format.name, format]));
    namedFormats = fileFormats.filter(format => format.filenamePattern);
    formatsByExtension = new Map();
    for (const format of fileFormats) {
      for (const extension of format.extensions) {
        if (!formatsByExtension.has(extension)) formatsByExtension.set(extension, format);
      }
    }
    for (const format of fileFormats) {
      if (format.extension && !format.sharedExtension) formatsByExtension.set(format.extension, format);
    }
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
  let highlighter;
  let markdownParser;

  function loadVendorLibraries() {
    /* __GIST_VENDOR_LIBRARIES__ */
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
    return { highlighter, markdownParser };
  }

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
      attr(source, 'aria-label', t(filename + ' 源码', filename + ' source'));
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
    if (!preview && truncated) source.append(element('p', 'editor-notice', t(`预览到第 ${limit} 行，可复制全文或打开 Raw。`, `Showing the first ${limit} lines. Copy the full file or open Raw.`)));
    return source;
  }

  function toLibrary() {
    if (reads.frozen) return;
    rememberDetail(state.detail);
    cancelDetail();
    state.detail = null;
    clearDraft();
    clearCommentDraft();
    state.view = 'library';
    if (!usingPublicSearch()) void loadLibrary({ resume: true });
    render();
    if (!usingPublicSearch()) return;
    if (publicSearch?.dirty) {
      publicSearch.dirty = false;
      publicSearch.results.clear();
      void startPublicSearch(publicSearch.page);
      return;
    }
    if (publicSearch?.query !== state.publicQuery || publicSearch.sort !== state.publicSort) void startPublicSearch();
    else if (publicSearch.baseStatus === 'failed') void startPublicSearch(publicSearch.page, { reuse: true });
    else {
      enrichListingItems(publicSearch, libraryItems().filter(enrichmentFailed), { resume: true });
      resumePublicRefine();
      renderLoadedLibrary();
    }
  }

  // Stop traversal at the sample boundary. Reading textContent and slicing it
  // afterwards would still materialize an entire oversized line.
  function languageSample(section) {
    const rows = document.createTreeWalker(section, NodeFilter.SHOW_ELEMENT, node => {
      const line = node.classList.contains('blob-code-inner') ||
        (node.classList.contains('blob-code') && !node.querySelector('.blob-code-inner'));
      return line ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    });
    let sample = '';
    for (let index = 0; index < 32 && sample.length < languageSampleLimit; index++) {
      const row = rows.nextNode();
      if (!row) break;
      if (index) sample += '\n';
      const start = sample.length;
      const text = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      while (sample.length < languageSampleLimit) {
        const node = text.nextNode();
        if (!node) break;
        sample += node.substringData(0, languageSampleLimit - sample.length);
      }
      if (sample.length > start && sample.endsWith('\n')) sample = sample.slice(0, -1);
    }
    return sample;
  }

  const incompleteFileSelectors = [
    '[data-truncated]',
    '.truncated',
    '.blob-wrapper-truncated',
    '.js-truncated-notice',
    '.flash',
    '.render-container',
    '.js-render-target',
    '.render-notice',
    '.render-shell',
    '.js-blob-too-large',
    '.blob-wrapper-embedded',
    '.image',
    '.binary-file',
    '.empty-blob',
  ].join(', ');
  const incompleteFileNoticePattern = /\b(?:truncated|view the full file|binary file|too (?:big|large) to (?:show|display|render)|unable to (?:show|display|render))\b|can['’]t show files that are this big/i;

  function hasIncompleteFileNotice(section) {
    if (section.matches(incompleteFileSelectors) || section.querySelector(incompleteFileSelectors)) return true;
    const ownerDoc = section.ownerDocument || document;
    const walker = ownerDoc.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('.blob-code, .blob-code-inner, .blob-num, .file-info')) continue;
      text += ' ' + node.nodeValue;
    }
    return incompleteFileNoticePattern.test(text);
  }

  function nativePageFiles(doc, { listingOnly = false } = {}) {
    return [...doc.querySelectorAll('.file:has(a[href*="/raw/"])')].map(section => {
      const link = section.querySelector('.file-info a[href^="#"]') || section.querySelector('.file-info a');
      const raw = section.querySelector('a[href*="/raw/"]').getAttribute('href');
      const name = link?.textContent.trim() || decodeURIComponent(sameSite(raw).pathname.split('/').at(-1));
      if (listingOnly) {
        const visibleCode = Object.hasOwn(ambiguousFormats, fileExtension(name)) ? languageSample(section) : '';
        return { name, visibleCode };
      }
      const markdown = section.querySelector('.markdown-body');
      const rows = section.querySelectorAll('.blob-code-inner, .blob-code:not(:has(.blob-code-inner))');
      const visibleCode = Array.from(rows, row => row.textContent.replace(/\n$/, '')).join('\n');
      const domComplete = rows.length > 0 && visibleCode.length > 0 && !markdown && !isMarkdown(name) &&
        !hasIncompleteFileNotice(section);
      return { name, anchor: link?.getAttribute('href'), raw, markdown, visibleCode, domComplete };
    });
  }

  function parseRawPath(pathname) {
    const match = String(pathname || '').match(/^\/([^/]+)\/([a-f0-9]{5,64})\/raw\/(?:[a-f0-9]+\/)?([^/]+)$/i);
    if (!match) return null;
    try {
      const owner = decodeURIComponent(match[1]).toLowerCase();
      const gistId = match[2].toLowerCase();
      const filename = decodeURIComponent(match[3]);
      if (!owner || owner === '.' || owner === '..' || owner.includes('/')) return null;
      if (!filename || filename === '.' || filename === '..' || filename.includes('/')) return null;
      return { owner, gistId, filename };
    } catch {
      return null;
    }
  }

  function expectedRawResponse(result, file) {
    const url = URL.parse(result.url);
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    const trusted = url.origin === location.origin ||
      /^https:\/\/gist(?:\.github|\.githubusercontent)\.com$/i.test(url.origin);
    if (!trusted) return false;
    const type = result.headers?.get('Content-Type') || '';
    if (/text\/html/i.test(type)) return false;
    const expected = file.raw && URL.parse(file.raw, location.origin);
    const wanted = expected && parseRawPath(expected.pathname);
    const actual = parseRawPath(url.pathname);
    return Boolean(wanted && actual && wanted.owner === actual.owner &&
      wanted.gistId === actual.gistId && wanted.filename === actual.filename);
  }

  const rawReadTimeout = 18000;
  const rawRetryTimeout = 25000;
  const rawPrefetchBudget = 8;
  const rawConcurrency = 2;
  let detailRawSession = null;

  function previewPublicFile(file) {
    const complete = (typeof file.content === 'string' && !file.incomplete) || Boolean(file.domComplete);
    return {
      ...file,
      content: typeof file.content === 'string' && !file.incomplete ? file.content : (file.visibleCode || ''),
      incomplete: !complete,
      rawError: null,
      rawPending: false,
      rawQueued: false,
    };
  }

  function stopDetailRaws() {
    detailRawSession = null;
  }

  async function readPublicFile(file, signal, { retry = false, rank = priority.interaction } = {}) {
    try {
      const timeout = retry ? rawRetryTimeout : rawReadTimeout;
      const content = await scheduleRead(async transport => {
        const result = await platform.fetchRaw(sameSite(file.raw).href, { signal: transport, timeout });
        checkResponse(result);
        if (!expectedRawResponse(result, file)) throw uiError(t(...listing.unexpected));
        return typeof result.text === 'function' ? await result.text() : result.text;
      }, {
        signal, rank, timeout,
        key: [login, reads.generation, 'raw', file.raw || file.name].join('|'),
      });
      return { ...file, content, incomplete: false, rawError: null, rawPending: false };
    } catch (error) {
      if (signal.aborted || reads.frozen) throw error;
      return {
        ...file, content: file.visibleCode || file.content || '', incomplete: true,
        rawError: errorMessage(error), rawPending: false,
      };
    }
  }

  function remainingRawCount(item) {
    if (!item?.files || item.editable || !detailRawSession?.prefetchStarted || detailRawSession.loadAll) return 0;
    return item.files.filter(file => file.raw && file.incomplete && !file.rawPending && !file.rawQueued && !file.rawError).length;
  }

  function syncRemainingRawButton(item) {
    const remaining = remainingRawCount(item);
    const control = main.querySelector('.load-remaining-files');
    if (!remaining) {
      control?.remove();
      return;
    }
    if (control) setText(control, t(...listing.loadFiles(remaining)));
  }

  function settleRawJob(job, error) {
    if (job.settled) return;
    job.settled = true;
    if (error) job.reject(error);
    else job.resolve();
  }

  function pumpDetailRaws(session) {
    if (!session || detailRawSession !== session || session.signal.aborted) return;
    session.queue.sort((left, right) => left.priority - right.priority || left.index - right.index);
    while (session.active < rawConcurrency && session.queue.length) {
      const job = session.queue.shift();
      const file = state.detail?.files?.[job.index];
      if (!file || state.detailRequest !== session.requestId) {
        settleRawJob(job);
        continue;
      }
      file.rawQueued = false;
      file.rawPending = true;
      session.active++;
      session.inflight.set(job.index, job);
      void readPublicFile(file, session.signal, {
        retry: job.retry,
        rank: job.priority <= 0 ? priority.interaction : priority.background,
      }).then(result => {
        if (detailRawSession !== session || state.detailRequest !== session.requestId || state.detail?.path !== session.path) return;
        state.detail.files[job.index] = { ...state.detail.files[job.index], ...result, rawQueued: false };
        rememberDetail(state.detail);
        if (state.open && state.view === 'detail') {
          if (job.index === state.selection) {
            const editor = main.querySelector('.detail-editor');
            if (editor) renderDetailFile(editor, state.detail);
          }
          syncRemainingRawButton(state.detail);
        }
      }).catch(error => {
        if (error?.name !== 'AbortError' && !session.signal.aborted) settleRawJob(job, error);
      }).finally(() => {
        session.active--;
        session.inflight.delete(job.index);
        settleRawJob(job);
        pumpDetailRaws(session);
      });
    }
  }

  function enqueueDetailRaw(session, index, { priority = 2, retry = false, force = false } = {}) {
    if (!session || session.signal.aborted) return Promise.resolve();
    const file = state.detail?.files?.[index];
    if (!file?.raw) return Promise.resolve();
    if (!force && !retry && !file.incomplete && file.content !== undefined && !file.rawPending) return Promise.resolve();
    const existing = session.inflight.get(index) || session.queue.find(job => job.index === index);
    if (existing) {
      existing.priority = Math.min(existing.priority, priority);
      existing.retry = existing.retry || retry;
      pumpDetailRaws(session);
      return existing.promise;
    }
    let resolve, reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    promise.catch(() => {});
    const job = { index, priority, retry, promise, resolve, reject, settled: false };
    file.rawQueued = true;
    file.rawPending = true;
    if (force || retry) file.incomplete = true;
    session.queue.push(job);
    pumpDetailRaws(session);
    return promise;
  }

  function adjacentRawOrder(length, origin) {
    const order = [];
    for (let distance = 1; distance < length; distance++) {
      if (origin + distance < length) order.push(origin + distance);
      if (origin - distance >= 0) order.push(origin - distance);
    }
    return order;
  }

  function prefetchDetailRaws(session, { all = false } = {}) {
    if (!session || state.detail?.path !== session.path) return;
    const files = state.detail.files;
    const pending = adjacentRawOrder(files.length, state.selection)
      .filter(index => files[index].raw && files[index].incomplete && !files[index].rawPending && !files[index].rawQueued && !files[index].rawError);
    const budget = all || session.loadAll ? pending.length : Math.max(0, rawPrefetchBudget - session.prefetched);
    for (const index of pending.slice(0, budget)) {
      session.prefetched++;
      void enqueueDetailRaw(session, index, { priority: 2 });
    }
    session.loadAll = session.loadAll || all;
    session.prefetchStarted = true;
    if (pending.length || remainingRawCount(state.detail) || main.querySelector('.load-remaining-files')) {
      paintDetail({ preserve: true });
    }
  }

  async function startOtherDetailRaws(path, signal, requestId) {
    stopDetailRaws();
    const session = {
      path, signal, requestId, active: 0, queue: [], inflight: new Map(),
      prefetched: 0, loadAll: false, prefetchStarted: false,
    };
    detailRawSession = session;
    signal.addEventListener('abort', () => {
      if (detailRawSession === session) stopDetailRaws();
      for (const job of [...session.queue, ...session.inflight.values()]) settleRawJob(job);
      session.queue.length = 0;
    }, { once: true });
    const selected = state.detail?.files?.[state.selection];
    if (selected?.raw && (selected.incomplete || !selected.domComplete)) {
      await enqueueDetailRaw(session, state.selection, { priority: 0, force: !selected.domComplete });
    }
    if (signal.aborted || state.detailRequest !== requestId) return;
    prefetchDetailRaws(session);
  }

  function promoteDetailRaw(item, index) {
    if (!detailRawSession || item.editable || detailRawSession.path !== item.path) return;
    void enqueueDetailRaw(detailRawSession, index, { priority: 0 });
  }

  function retryDetailRaw(item, index) {
    if (!detailRawSession || detailRawSession.path !== item.path) return;
    const file = item.files[index];
    if (file) {
      file.incomplete = true;
      file.rawError = null;
    }
    void enqueueDetailRaw(detailRawSession, index, { priority: 0, retry: true });
    paintDetail({ preserve: true });
  }

  function loadRemainingDetailRaws(item) {
    if (!detailRawSession || detailRawSession.path !== item.path) return;
    prefetchDetailRaws(detailRawSession, { all: true });
  }

  function currentComments(doc) {
    const bodies = doc.querySelectorAll('.js-comment-container .comment-body:not(.js-preview-body), .timeline-comment .comment-body:not(.js-preview-body)');
    return [...bodies].map(body => {
      const node = body.closest('[id^="gistcomment-"], .timeline-comment') || body.closest('.js-comment-container');
      return {
        body,
        author: node.querySelector('a.author')?.textContent.trim(),
        avatar: node.querySelector('img.avatar')?.getAttribute('src'),
        date: node.querySelector('relative-time')?.getAttribute('datetime'),
        anchor: node.closest('[id^="gistcomment-"]')?.id,
      };
    });
  }

  function normalizeCommentPlain(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function commentPlainFromNode(root) {
    if (!root) return '';
    const parts = [];
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.textContent);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.tagName === 'IMG' || node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return;
      if (node.tagName === 'BR') {
        parts.push('\n');
        return;
      }
      const block = /^(?:P|DIV|LI|H[1-6]|PRE|BLOCKQUOTE|TR|UL|OL|TABLE|SECTION|ARTICLE)$/.test(node.tagName);
      if (block) parts.push('\n');
      for (const child of node.childNodes) walk(child);
      if (block) parts.push('\n');
    };
    walk(root);
    return normalizeCommentPlain(parts.join(''));
  }

  function commentAssetKeys(value) {
    const keys = new Set();
    if (!value) return keys;
    try {
      const url = new URL(value, location.origin);
      keys.add(url.href.toLowerCase());
      keys.add((url.origin + url.pathname).toLowerCase());
      keys.add(url.pathname.toLowerCase());
      const parts = url.pathname.split('/').filter(Boolean);
      const last = decodeURIComponent(parts.at(-1) || '');
      if (last) keys.add(last.toLowerCase());
      const asset = url.pathname.match(/\/user-attachments\/assets\/([^/]+)/i)?.[1];
      if (asset) keys.add(decodeURIComponent(asset).toLowerCase());
    } catch {}
    return keys;
  }

  function commentImageRecord(img) {
    const alt = (img.getAttribute('alt') || '').trim();
    const keys = commentAssetKeys(img.getAttribute('src'));
    for (const key of commentAssetKeys(img.closest('a')?.getAttribute('href'))) keys.add(key);
    if (alt) keys.add(alt.toLowerCase());
    return { alt, keys };
  }

  function commentImagesFrom(root) {
    return [...(root?.querySelectorAll('img') || [])].map(commentImageRecord);
  }

  function submittedCommentEvidence(submitted) {
    const html = markdownParser.parse(String(submitted || ''), { gfm: true });
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    return { text: commentPlainFromNode(doc.body), images: commentImagesFrom(doc.body) };
  }

  function commentImagesMatch(wanted, rendered) {
    if (!wanted.length) return true;
    if (rendered.length < wanted.length) return false;
    const used = new Set();
    return wanted.every(image => {
      const index = rendered.findIndex((candidate, position) => {
        if (used.has(position)) return false;
        for (const key of image.keys) {
          if (candidate.keys.has(key)) return true;
        }
        if (!/^image$/i.test(candidate.alt)) return false;
        return [...image.keys].some(key => [...candidate.keys].some(value => value.includes(key) || key.includes(value)));
      });
      if (index < 0) return false;
      used.add(index);
      return true;
    });
  }

  function commentHasContentEvidence(comment, submitted) {
    if (!comment.body) return false;
    const wanted = submittedCommentEvidence(submitted);
    if (wanted.text !== commentPlainFromNode(comment.body)) return false;
    const renderedImages = commentImagesFrom(comment.body);
    if (!wanted.images.length) return true;
    if (!renderedImages.length) return false;
    return commentImagesMatch(wanted.images, renderedImages);
  }

  function confirmedPostedComment(comments, { expected, anchors, viewerLogin, submitted }) {
    return comments.find(comment => {
      if (comment.anchor && anchors.has(comment.anchor)) return false;
      if (expected) return comment.anchor === expected && (!comment.author || sameLogin(comment.author, viewerLogin));
      if (!comment.author || !sameLogin(comment.author, viewerLogin)) return false;
      return commentHasContentEvidence(comment, submitted);
    });
  }

  function readAction(doc, path, method = 'post', selector = '') {
    const options = [...doc.querySelectorAll('form')].filter(form =>
      form.getAttribute('action') && normalizedPathname(sameSiteOrNull(form.getAttribute('action'))?.pathname || '') === normalizedPathname(path) &&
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
      fork: sameLogin(owner, login) ? null : readAction(doc, path + '/fork'),
      delete: sameLogin(owner, login) ? readAction(doc, path, 'delete') : null,
      comment: readAction(doc, path + '/comments', 'post', 'textarea[name="comment[body]"]'),
      zip: doc.querySelector('a[href*="/archive/"][href$=".zip"]')?.getAttribute('href'),
      desktop: doc.querySelector('a[href^="x-github-client:"]')?.getAttribute('href'),
      subscriptions: doc.querySelector('include-fragment[src$="/subscription"]')?.getAttribute('src'),
    };
  }

  function mergeNativeFiles(native, publicFiles = []) {
    const publicByName = new Map();
    for (const entry of publicFiles) {
      const bucket = publicByName.get(entry.name);
      if (bucket) bucket.items.push(entry);
      else publicByName.set(entry.name, { items: [entry], index: 0 });
    }
    return native.files.map(file => {
      const bucket = publicByName.get(file.name);
      if (!bucket) return { ...file };
      const entry = bucket.items[Math.min(bucket.index++, bucket.items.length - 1)];
      return { ...entry, ...file };
    });
  }

  function paintDetail({ preserve = false } = {}) {
    if (!state.open || state.view !== 'detail') return;
    state.preserveDetailScroll = preserve;
    render();
  }

  function applyHashSelection(files, hash, locked) {
    if (locked || !hash.startsWith('#file-')) return;
    const anchor = hash.replace(/-L\d+(?:-L\d+)?$/i, '');
    const file = files.findIndex(entry => entry.anchor === hash || entry.anchor === anchor);
    if (file >= 0) state.selection = file;
  }

  async function openDetail(path, hint = null, { selection = 0, hash = '', edit = false, display = null } = {}) {
    const match = path.match(gistPath);
    if (!match) return;
    if (reads.frozen || !state.open) return;
    if (state.view === 'library') state.libraryScroll = dialog.scrollTop;
    pausePublicRefine();
    rememberDetail(state.detail);
    cancelDetail();
    if (/^#(?:comments|gistcomment-\d+)$/.test(hash)) detailHash = hash;
    const requestId = state.detailRequest;
    const controller = detailController = new AbortController();
    const { signal } = controller;
    const item = hint || libraryItems().find(row => row.path === path);
    const owner = match[1];
    const editable = sameLogin(owner, login);
    const sameDetail = Boolean(state.detail?.path && commentDraftKey(state.detail.path) === commentDraftKey(path));
    clearDraft();
    state.selection = selection;
    if (!sameDetail) {
      state.markdownView = false;
      clearCommentDraft();
    }
    const cached = takeDetailCache(path);
    state.detail = cached ? {
      path, owner, editable, title: cached.title, tags: [...cached.tags],
      files: cached.files.map(file => ({ ...file })), date: cached.date,
      isPublic: cached.isPublic, fromCache: true, displayReady: false, actions: null, comments: null,
      openInEditor: edit,
    } : { path, pending: true, openInEditor: edit };
    if (!cached && !display && takeHostReuse()) {
      const preview = hostDetailPreview(path);
      if (preview) {
        const summary = readDescription(preview.description || item?.title || '');
        state.detail = {
          ...summary, path, owner, editable, files: preview.files,
          date: preview.date || item?.date, avatar: preview.avatar || item?.avatar,
          isPublic: preview.isPublic, fromCache: true, displayReady: false,
          actions: null, comments: null, openInEditor: edit,
        };
      }
    } else if (!display) takeHostReuse();
    state.view = 'detail';
    render();

    const current = () => requestId === state.detailRequest && state.detail?.path === path;
    let native = null;
    let page = null;
    let editError = null;
    let displayError = null;
    let renderedOnce = Boolean(state.detail?.files?.length);
    const paintOpenDetail = ({ preserve = false } = {}) => {
      paintDetail({ preserve: renderedOnce || preserve });
      if (state.open && state.view === 'detail' && state.detail?.files?.length) renderedOnce = true;
    };

    const showNative = value => {
      if (!current() || !value) return;
      native = value;
      const files = mergeNativeFiles(value, page ? nativePageFiles(page.doc) : []);
      const summary = readDescription(value.description);
      const previous = state.detail;
      state.detail = {
        ...summary, path, owner, editable, files,
        original: fingerprint(value),
        date: previous?.date || item?.date,
        avatar: previous?.avatar || item?.avatar,
        isPublic: previous?.isPublic ?? item?.isPublic,
        viewerLogin: previous?.viewerLogin || '',
        actions: previous?.actions || null,
        comments: previous?.comments || null,
        displayReady: Boolean(previous?.displayReady),
        displayError: previous?.displayError,
        fromCache: false, openInEditor: edit,
        userSelected: Boolean(previous?.userSelected),
      };
      if (!files.some(file => file.content === undefined)) {
        backfillLanguages(path, files, state.detail.date || item?.date || '');
      }
      if (!state.detail.displayReady) paintOpenDetail({ preserve: Boolean(cached || previous?.userSelected) });
    };

    const showDisplay = value => {
      if (!current() || !value) return;
      page = value;
      const publicFiles = nativePageFiles(value.doc);
      let files;
      if (native) files = mergeNativeFiles(native, publicFiles);
      else if (editable && state.detail?.files?.length && !editError) files = mergeNativeFiles({ files: state.detail.files }, publicFiles);
      else files = publicFiles;
      if (!files.length) throw uiError(t('GitHub 未返回可查看的文件。', 'GitHub did not return any files to display.'));
      const detailsDescription = value.doc.querySelector('.gist-content [itemprop="about"], .gist-content .gist-description, .gist-description');
      const description = native?.description ?? detailsDescription?.textContent?.trim() ??
        item?.title ?? value.doc.querySelector('meta[property="og:title"]')?.content ?? state.detail?.title ?? '';
      const summary = readDescription(description);
      const header = value.doc.querySelector('.gisthead') || value.doc.querySelector('main') || value.doc;
      const viewerLogin = commentDraftKey(value.url.pathname) === commentDraftKey(path)
        ? normalizeLogin(value.doc.querySelector('meta[name="user-login"]')?.content) : '';
      const userSelected = Boolean(state.detail?.userSelected);
      state.detail = {
        ...summary, path, owner, editable, viewerLogin,
        original: native ? fingerprint(native) : state.detail?.original,
        files,
        date: item?.date || header.querySelector('relative-time')?.getAttribute('datetime') || state.detail?.date,
        avatar: header.querySelector('img.avatar')?.getAttribute('src') || item?.avatar || state.detail?.avatar,
        isPublic: !secretLabel(header),
        actions: articleActions(value.doc, path, owner),
        comments: currentComments(value.doc),
        displayReady: true, displayError: null, editError,
        fromCache: Boolean(state.detail?.fromCache && !native), openInEditor: edit, userSelected,
      };
      if (state.commentDraft && viewerLogin && !matchesCommentDraft(state.commentDraft, path, viewerLogin)) {
        clearCommentDraft();
      }
      applyHashSelection(files, hash, userSelected);
      if (state.selection >= files.length) state.selection = 0;
      if (!files.some(file => file.incomplete && !file.visibleCode && Object.hasOwn(ambiguousFormats, fileExtension(file.name)))) {
        const headerDate = header.querySelector('relative-time')?.getAttribute('datetime');
        backfillLanguages(path, files, headerDate || item?.date || '');
      }
      void readSubscription(state.detail, signal);
      paintOpenDetail({ preserve: true });
    };

    try {
      const editTask = editable ? getNativeForm(path, signal).then(value => {
        showNative(value);
        return value;
      }).catch(error => {
        if (error.kind === 'identity' || signal.aborted) throw error;
        editError = error;
        return null;
      }) : Promise.resolve(null);
      const displayTask = (display && normalizedPathname(display.url.pathname) === normalizedPathname(path)
        ? Promise.resolve(display) : requestPage(path, { signal })).then(value => {
        page = value;
        if (editable && (native || state.detail?.files?.length)) showDisplay(value);
        return value;
      }).catch(error => {
        if (error.kind === 'identity' || signal.aborted) throw error;
        displayError = error;
        return null;
      });
      editTask.catch(() => {});
      displayTask.catch(() => {});

      if (editable) {
        await editTask;
        if (!current()) return;
      }

      const settledPage = page || await displayTask;
      if (!current()) return;
      if (editable && !native) await editTask;
      if (!current()) return;

      if (!settledPage && !native) {
        forgetDetail(path);
        controller.abort();
        state.detail = {
          path, openInEditor: edit,
          error: errorMessage(displayError || editError || uiError(t('GitHub 未返回可查看的文件。', 'GitHub did not return any files to display.'))),
        };
        renderedOnce = false;
      } else {
        if (settledPage && !state.detail?.displayReady) {
          if (!editable) {
            const publicFiles = nativePageFiles(settledPage.doc);
            const cachedFiles = new Map((state.detail?.files || []).map(file => [file.name, file]));
            const files = publicFiles.map(file => {
              const cachedFile = cachedFiles.get(file.name);
              if (cachedFile && !cachedFile.incomplete && typeof cachedFile.content === 'string' &&
                  cachedFile.raw && plainRawUrl(cachedFile.raw) === plainRawUrl(file.raw) &&
                  (cachedFile.visibleCode || '') === (file.visibleCode || '')) {
                return { ...file, content: cachedFile.content, incomplete: false, rawPending: false };
              }
              return previewPublicFile(file);
            });
            if (!current()) return;
            page = settledPage;
            const detailsDescription = settledPage.doc.querySelector('.gist-content [itemprop="about"], .gist-content .gist-description, .gist-description');
            const description = detailsDescription?.textContent?.trim() ?? item?.title ??
              settledPage.doc.querySelector('meta[property="og:title"]')?.content ?? '';
            const summary = readDescription(description);
            const header = settledPage.doc.querySelector('.gisthead') || settledPage.doc.querySelector('main') || settledPage.doc;
            const viewerLogin = commentDraftKey(settledPage.url.pathname) === commentDraftKey(path)
              ? normalizeLogin(settledPage.doc.querySelector('meta[name="user-login"]')?.content) : '';
            const userSelected = Boolean(state.detail?.userSelected);
            state.detail = {
              ...summary, path, owner, editable, viewerLogin, files,
              date: item?.date || header.querySelector('relative-time')?.getAttribute('datetime'),
              avatar: header.querySelector('img.avatar')?.getAttribute('src') || item?.avatar,
              isPublic: !secretLabel(header),
              actions: articleActions(settledPage.doc, path, owner),
              comments: currentComments(settledPage.doc),
              displayReady: true, openInEditor: edit, userSelected,
            };
            applyHashSelection(files, hash, userSelected);
            if (state.selection >= files.length) state.selection = 0;
            void readSubscription(state.detail, signal);
            paintOpenDetail({ preserve: Boolean(cached) });
            await startOtherDetailRaws(path, signal, requestId);
            if (!current()) return;
          } else {
            showDisplay(settledPage);
          }
        }
        if (editable && !native && settledPage) {
          const publicFiles = nativePageFiles(settledPage.doc);
          if (!state.detail?.displayReady) showDisplay(settledPage);
          state.detail.files = publicFiles.map(file => ({ ...file, content: file.visibleCode, incomplete: true }));
          state.detail.editError = errorMessage(editError || uiError(t(...listing.editFailed)));
          state.detail.original = null;
          state.detail.fromCache = false;
          paintOpenDetail({ preserve: true });
        } else if (editable && native && !settledPage) {
          state.detail.displayError = errorMessage(displayError || uiError(t(...listing.displayFailed)));
          state.detail.displayReady = false;
          paintOpenDetail({ preserve: true });
        }
        rememberDetail(state.detail);
      }
    } catch (error) {
      if (requestId !== state.detailRequest) return;
      if (state.detail?.files?.length) {
        state.detail.displayError = errorMessage(error);
        paintOpenDetail({ preserve: true });
      } else {
        controller.abort();
        state.detail = { path, error: errorMessage(error), openInEditor: edit };
      }
    }
    if (!state.open) return;
    if (edit && state.detail?.editable && state.detail.original) {
      await editGist({ fromNative: true });
      return;
    }
    if (!renderedOnce) paintDetail({ preserve: Boolean(cached) });
    return state.detail;
  }

  async function readSubscription(item, signal, { verify = false } = {}) {
    const fragment = item.actions.subscriptions;
    if (!fragment || normalizedPathname(fragment) !== normalizedPathname(item.path + '/subscription')) return { confirmed: false };
    const generation = reads.generation;
    const detailRequest = state.detailRequest;
    try {
      const { doc } = await requestPage(fragment, { signal, fragment: true, headers: { Accept: 'text/html' } });
      if (generation !== reads.generation || (state.detail && state.detailRequest !== detailRequest && verify)) {
        return { confirmed: false };
      }
      const unsubscribe = readAction(doc, item.path + '/unsubscribe');
      const subscribe = readAction(doc, item.path + '/subscribe');
      if (!unsubscribe && !subscribe) {
        if (!verify) {
          item.subscription = null;
          if (state.open && state.detail === item && state.view === 'detail') updateSubscription(item);
        }
        return { confirmed: false };
      }
      item.subscription = unsubscribe || subscribe;
      item.isSubscribed = Boolean(unsubscribe || subscribe?.querySelector('[name="id"][value="unsubscribe"]'));
      if (state.open && state.detail === item && state.view === 'detail') updateSubscription(item);
      return { confirmed: true };
    } catch (error) {
      if (error.kind === 'identity') throw error;
      if (!signal && !verify) throw error;
      // Native Gist remains the fallback if a subscription fragment is unavailable.
      return { confirmed: false };
    }
  }

  function nativeFormRequest(form) {
    return { url: sameSite(form.getAttribute('action')), body: new URLSearchParams(new FormData(form)) };
  }

  function postNativeForm(form) {
    return postFormRequest(nativeFormRequest(form));
  }

  async function postFormRequest({ url, body }) {
    if (reads.frozen) throw readError('identity', t(...listing.changed));
    assertHostViewer();
    const response = await fetch(url, {
      method: 'POST', body, mode: 'same-origin', credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'text/html' }, signal: AbortSignal.any([sessionWrites.signal, AbortSignal.timeout(20000)]),
    });
    if (reads.frozen) throw readError('identity', t(...listing.changed));
    assertHostViewer();
    checkResponse(response);
    sameSite(response.url);
    // A post-write verification must never join an older, pre-mutation GET.
    reads.generation++;
    return response;
  }

  async function runAction(item, form, { message, verify } = {}) {
    if (!form || state.actionPending) return false;
    state.actionPending = true;
    try {
      await postNativeForm(form);
      const { doc } = await requestPage(item.path);
      const actions = articleActions(doc, item.path, item.owner);
      if (verify && !verify({ actions })) throw uiError(t(...listing.unverified));
      if (state.detail === item) {
        item.actions = actions;
        if (state.view === 'detail') render();
      }
      inform(message || t('GitHub 已接收操作', 'GitHub received the request'));
      return true;
    } catch (error) {
      inform(errorMessage(error));
      return false;
    } finally {
      state.actionPending = false;
    }
  }

  async function toggleStar(item) {
    const wasStarred = item.actions.isStarred;
    const saved = await runAction(item, item.actions.star, {
      message: wasStarred ? t('已取消收藏', 'Unstarred') : t('已收藏', 'Starred'),
      verify: next => next.actions.star && next.actions.isStarred !== wasStarred,
    });
    if (saved) invalidateLibrary('starred');
    if (saved && state.open && state.scope === 'starred' && state.view === 'library') void loadLibrary();
  }

  async function deleteGist(item) {
    assertHostViewer();
    await postNativeForm(item.actions.delete);
    const check = await scheduleRead(async signal => {
      const response = await fetch(sameSite(item.path), {
        cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', signal,
      });
      const html = await response.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const viewer = documentLogin(doc);
      if (viewer && viewerMismatch(viewer)) {
        freezeWorkspace();
        throw readError('identity', t(...listing.changed));
      }
      if (response.status !== 404) checkResponse(response);
      if (normalizedPathname(sameSite(response.url).pathname) !== normalizedPathname(item.path)) throw uiError(t(...listing.unexpected));
      return { status: response.status, viewer };
    }, { timeout: 20000 });
    if (check.status !== 404) throw uiError(t('GitHub 未确认删除，请打开 GitHub 原页面检查。', 'GitHub did not confirm deletion. Check the original Gist.'));
    if (!sameLogin(check.viewer, login)) {
      const { doc } = await requestPage(profilePath);
      if (!sameLogin(documentLogin(doc), login)) {
        freezeWorkspace();
        throw readError('identity', t(...listing.changed));
      }
    }
    unfoldedCards.delete(normalizedPathname(item.path));
    forgetDetail(item.path);
    invalidateLibrary();
    if (state.open && usingPublicSearch()) void startPublicSearch(publicSearch?.page);
    if (state.open) toLibrary();
  }

  async function publishGist(item) {
    const { doc } = await requestPage(item.path + '/edit');
    const action = readAction(doc, item.path + '/make_public', 'put');
    if (!action) throw uiError(t('GitHub 未提供转为公开的表单，请打开 GitHub 原页面检查。', 'GitHub did not provide a form to make this Gist public. Check the original Gist.'));
    await postNativeForm(action);
    const selection = state.selection;
    forgetDetail(item.path);
    await openDetail(item.path, null, { selection });
    if (state.detail.isPublic !== true) {
      state.detail = item;
      state.selection = selection;
      render();
      throw uiError(t('GitHub 未确认公开，请打开 GitHub 原页面检查。', 'GitHub did not confirm the visibility change. Check the original Gist.'));
    }
    invalidateLibrary();
    if (state.open) void loadLibrary();
  }

  async function forkGist(item) {
    if (state.actionPending) return;
    state.actionPending = true;
    const started = {
      path: item.path, request: state.detailRequest, view: state.view,
      open: state.open, draft: Boolean(state.draft),
    };
    try {
      const response = await postNativeForm(item.actions.fork);
      const path = sameSite(response.url).pathname.replace(/\/$/, '');
      if (path === item.path || !sameLogin(path.match(gistPath)?.[1], login)) {
        throw uiError(t('GitHub 没有返回新 Fork，请在 GitHub 原页面确认。', 'GitHub did not return a new fork. Check the original Gist.'));
      }
      invalidateLibrary('mine');
      const canOpen = state.open && !reads.frozen && started.open && state.view === started.view &&
        state.detail?.path === started.path && state.detailRequest === started.request &&
        !state.draft && !started.draft && !isDirty() && !hasCommentDraftData(state.commentDraft);
      if (!canOpen) {
        if (state.open) {
          inform(t('已 Fork 到我的 Gist。当前草稿或页面已切换，未自动打开。', 'Forked to My Gists. The current draft or view was left unchanged.'), path);
        }
        if (state.open && state.view === 'library' && librarySource(state.scope) === 'mine') void loadLibrary();
        return;
      }
      const opened = await openDetail(path);
      if (!opened || opened.error) {
        inform(t('已 Fork，但未能打开新的 Gist。', 'Forked, but the new Gist could not be opened.'), path);
      } else {
        inform(t('已 Fork 到我的 Gist', 'Forked to My Gists'));
      }
      if (state.open && state.view === 'library' && librarySource(state.scope) === 'mine') void loadLibrary();
    } catch (error) {
      inform(errorMessage(error));
    } finally {
      state.actionPending = false;
    }
  }

  function updateSubscription(item) {
    const container = shadow.getElementById('gist-subscription');
    if (!container || !item.subscription) return;
    const subscribed = item.isSubscribed;
    const control = button(subscribed ? t('取消订阅', 'Unsubscribe') : t('订阅', 'Subscribe'), async () => {
      if (state.actionPending || !item.subscription) return;
      state.actionPending = true;
      control.disabled = true;
      try {
        await postNativeForm(item.subscription);
        const result = await readSubscription(item, undefined, { verify: true });
        if (!result?.confirmed) {
          throw uiError(t('GitHub 未返回可确认的订阅状态，请到原页面核实。', 'GitHub did not return a confirmable subscription state. Check the original Gist.'));
        }
        if (item.isSubscribed === subscribed) throw uiError(t('GitHub 未返回新的订阅状态。', 'GitHub did not return the new subscription status.'));
        inform(subscribed ? t('已取消订阅', 'Unsubscribed') : t('已订阅', 'Subscribed'));
      } catch (error) {
        inform(errorMessage(error));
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
    attr(summary, 'aria-label', label);
    attr(summary, 'title', label);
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
    if (!['https:', 'http:', 'x-github-client:'].includes(url.protocol)) throw uiError(t('不支持的链接。', 'Unsupported link.'));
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
    const title = element('h2', '', t('分享 Gist', 'Share Gist'));
    title.id = 'share-heading';
    heading.append(title, iconButton('close', t('关闭分享面板', 'Close share dialog'), () => share.close()));
    const origin = location.origin;
    const url = sameSite(item.path).href;
    const id = item.path.match(gistPath)[2];
    const values = [
      [t('链接', 'Link'), url], [t('嵌入', 'Embed'), '<script src="' + url + '.js"><' + '/script>'],
      ['HTTPS', origin + '/' + id + '.git'], ['SSH', 'git@gist.github.com:' + id + '.git'],
    ];
    if (file?.raw) values.push(['Raw', sameSite(file.raw).href]);
    const pick = libraryFilterMenu('share-type', t('分享方式', 'Share as'), values.map(([name], index) => [index, name]), 0, update);
    const field = element('input');
    field.readOnly = true;
    attr(field, 'aria-label', t('分享内容', 'Share content'));
    const status = element('p', 'share-status');
    status.setAttribute('role', 'status');
    const copy = button(t('复制', 'Copy'), async () => {
      const value = field.value;
      try {
        await navigator.clipboard.writeText(value);
        if (field.value === value) setText(status, t('已复制到剪贴板。', 'Copied to clipboard.'));
      } catch {
        if (field.value !== value) return;
        field.focus();
        field.select();
        setText(status, t('无法自动复制，请手动复制选中的内容。', 'Could not copy automatically. Copy the selected text manually.'));
      }
    }, 'btn primary');
    copy.autofocus = true;
    function update(type) {
      field.value = values[type][1];
      setText(status, '');
    }
    update(0);
    const choices = element('div', 'share-controls');
    const value = element('div', 'share-value');
    value.append(field, copy);
    choices.append(pick.menu, value, status);
    share.append(heading, element('p', 'heading-meta', titleOf(item)), choices);
    if (!item.isPublic) share.append(element('p', 'notice', t('Secret Gist 未公开列出，但任何知道链接的人都可以访问。', 'Secret Gists are unlisted, but anyone with the link can view them.')));
    share.append(link(t('在 GitHub 打开 ↗', 'Open on GitHub ↗'), item.path, 'btn ghost'));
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

  function renderDetail() {
    const item = state.detail;
    const detailNav = element('div', 'detail-nav');
    const back = withIcon(button(t('返回列表', 'Back to list'), () => {
      toLibrary();
      const card = [...main.querySelectorAll('.card')].find(node => node.dataset.path === item.path);
      (card?.querySelector('.card-title') || shadow.getElementById('library-query'))?.focus({ preventScroll: true });
    }, 'btn ghost back'), 'back');
    detailNav.append(back);
    main.append(detailNav);
    if (item.pending && !item.files?.length) {
      const pending = element('p', 'pending', t('正在读取文件…', 'Loading files…'));
      pending.setAttribute('role', 'status');
      main.append(pending);
      return;
    }
    if (item.error) {
      const error = element('p', 'notice', item.error);
      error.setAttribute('role', 'alert');
      main.append(error, button(t(...listing.retry), () => openDetail(item.path, null, { selection: state.selection }), 'btn retry-display'),
        link(t('在 GitHub 打开 ↗', 'Open on GitHub ↗'), item.path));
      return;
    }

    const sequence = state.visiblePaths || libraryItems().map(row => row.path);
    const place = sequence.indexOf(item.path);
    if (place >= 0 && sequence.length > 1) {
      const adjacent = element('div', 'actions');
      const previous = iconButton('left', t('上一条 Gist', 'Previous Gist'), () => openDetail(sequence[place - 1]));
      const next = iconButton('right', t('下一条 Gist', 'Next Gist'), () => openDetail(sequence[place + 1]));
      previous.disabled = place === 0;
      next.disabled = place + 1 === sequence.length;
      adjacent.append(previous, element('span', 'heading-meta', (place + 1) + ' / ' + sequence.length), next);
      detailNav.append(adjacent);
    }

    const editor = element('div', 'editor detail-editor');
    const header = element('div', 'detail-title');
    const heading = element('div', 'detail-heading');
    heading.append(element('h1', '', titleOf(item)));
    const actions = element('div', 'actions');
    if (item.editable) actions.append(withIcon(button(t('编辑', 'Edit'), editGist), 'edit'));
    const share = withIcon(button(t('分享', 'Share'), () => showShare(item, share, item.files[state.selection]), 'btn primary'), 'share');
    const extra = [
      link(t('在 GitHub 查看 ↗', 'View on GitHub ↗'), item.path), link(t('收藏列表 ↗', 'Stargazers ↗'), item.path + '/stargazers'),
      link(t('Fork 列表 ↗', 'Forks ↗'), item.path + '/forks'),
    ];
    const subscription = element('div', 'subscription');
    subscription.id = 'gist-subscription';
    if (item.actions?.subscriptions) extra.push(subscription);
    if (item.actions?.desktop) extra.push(newExternalLink(t('在 GitHub Desktop 打开', 'Open in GitHub Desktop'), item.actions.desktop));
    if (item.editable && item.isPublic === false) extra.push(button(t('转为公开', 'Make public'), event => confirmAction({
      title: t('将 Gist 转为公开？', 'Make this Gist public?'),
      message: () => translate(`「${textOf(titleOf(item))}」将出现在公开列表和搜索结果中，公开后无法改回 Secret。`,
        `“${textOf(titleOf(item))}” will appear in public listings and search results. You cannot make it secret again.`),
      label: t('确认公开', 'Confirm publication'),
      working: t('正在公开 Gist…', 'Making Gist public…'),
      success: t('Gist 已公开', 'Gist is now public'),
      action: () => publishGist(item),
      trigger: event.currentTarget.closest('details').querySelector('summary'),
    }), 'btn danger'));
    if (item.actions?.delete) extra.push(button(t('删除 Gist', 'Delete Gist'), event => confirmAction({
      title: t('永久删除 Gist？', 'Permanently delete this Gist?'),
      message: () => translate(`「${textOf(titleOf(item))}」将从 GitHub Gist 永久删除。`, `“${textOf(titleOf(item))}” will be permanently deleted from GitHub Gist.`),
      label: t('确认删除', 'Confirm deletion'),
      working: t('正在删除 Gist…', 'Deleting Gist…'),
      success: t('Gist 已删除', 'Gist deleted'),
      action: () => deleteGist(item),
      trigger: event.currentTarget.closest('details').querySelector('summary'),
    }), 'btn danger'));
    actions.append(share, moreMenu(t('更多 Gist 操作', 'More Gist actions'), extra));
    header.append(heading, actions);

    const bar = element('div', 'editor-head');
    bar.append(fileTabs(item.files, index => {
      item.userSelected = true;
      if (state.selection === index) return;
      state.selection = index;
      state.markdownView = false;
      renderDetailFile(editor, item);
      promoteDetailRaw(item, index);
    }));
    editor.append(header, bar);
    const footer = element('div', 'detail-foot');
    const owner = link(item.owner, '/' + item.owner, 'account-link');
    owner.prepend(avatar(item.avatar, item.owner));
    const labels = element('div', 'detail-tags');
    labels.append(owner);
    if (item.isPublic !== undefined) labels.append(visibilityPill(item.isPublic));
    for (const tag of item.tags || []) labels.append(element('span', 'tag-chip', '#' + tag));
    footer.append(labels);
    if (item.date) {
      const date = element('time', 'heading-meta', () => translate('创建于 ', 'Created ') + formatDateTime(item.date));
      date.dateTime = item.date;
      attr(date, 'title', () => createdTooltip(item.date));
      footer.append(date);
    }

    const rail = element('div', 'action-rail');
    rail.setAttribute('role', 'group');
    attr(rail, 'aria-label', t('Gist 常用操作', 'Gist actions'));
    if (item.actions?.star) {
      const star = withIcon(button(item.actions.isStarred ? t('已收藏', 'Starred') : t('收藏', 'Star'), () => toggleStar(item), 'btn ghost'), 'star');
      star.setAttribute('aria-pressed', String(item.actions.isStarred));
      rail.append(star);
    }
    rail.append(
      withIcon(link(t('下载 ZIP', 'Download ZIP'), item.actions?.zip || item.path + '/archive/main.zip', 'btn ghost'), 'download'),
      withIcon(link(t('修订记录', 'Revisions'), item.path + '/revisions', 'btn ghost'), 'history'),
    );
    if (item.actions?.fork) rail.append(withIcon(button('Fork', () => forkGist(item), 'btn ghost'), 'fork'));
    const comments = item.displayReady ? renderComments(item) : null;
    if (comments) {
      rail.append(withIcon(button(item.comments.length ? commentCount(item.comments.length) : t('评论', 'Comments'), () => {
        comments.querySelector('h2').focus({ preventScroll: true });
        comments.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }, 'btn ghost'), 'comment'));
    }
    main.append(editor, footer, rail);
    if (item.editError) {
      const notice = element('p', 'notice', item.editError);
      notice.setAttribute('role', 'alert');
      main.append(notice, button(t(...listing.retry), () => openDetail(item.path, null, { selection: state.selection }), 'btn retry-edit'));
    }
    if (!item.displayReady) {
      const pending = element('p', item.displayError ? 'notice' : 'pending', item.displayError || t(...listing.displayPending));
      pending.setAttribute('role', item.displayError ? 'alert' : 'status');
      main.append(pending);
      if (item.displayError) main.append(button(t(...listing.retry), () => openDetail(item.path, null, { selection: state.selection }), 'btn retry-display'));
    }
    if (comments) main.append(comments);
    if (item.displayReady) updateSubscription(item);
    const remaining = remainingRawCount(item);
    if (remaining) {
      main.append(button(t(...listing.loadFiles(remaining)), () => loadRemainingDetailRaws(item), 'btn load-remaining-files'));
    }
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
            const href = child.getAttribute('href');
            const url = new URL(/^#gistcomment-\d+$/.test(href) && state.detail ? state.detail.path + href : href, location.origin);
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
    throw uiError(t('GitHub 未返回有效的附件上传地址。', 'GitHub did not return a valid upload URL.'));
  }

  function uploadCache(url) {
    return url.origin === location.origin || /(^|\.)github\.com$/i.test(url.hostname) ? { cache: 'no-store' } : {};
  }

  function assertUploadSession() {
    if (reads.frozen || sessionWrites.signal.aborted) {
      throw readError('identity', t(...listing.changed));
    }
    assertHostViewer();
  }

  async function uploadCommentAttachment(settings, file) {
    assertUploadSession();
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
    const response = await fetch(settings.policy, {
      method: 'POST', headers, body, redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([sessionWrites.signal, AbortSignal.timeout(20000)]),
    });
    assertUploadSession();
    if (!response.ok) throw uiError(t(`GitHub 拒绝了附件上传（HTTP ${response.status}）。`, `GitHub rejected the upload (HTTP ${response.status}).`));
    const policy = await response.json();
    assertUploadSession();

    const upload = new FormData();
    if (policy.same_origin && policy.upload_authenticity_token) upload.set('authenticity_token', policy.upload_authenticity_token);
    for (const [key, value] of Object.entries(policy.form || {})) if (value) upload.set(key, value);
    upload.set('file', file);
    const uploadUrl = githubUploadUrl(policy.upload_url);
    const uploaded = await fetch(uploadUrl, {
      method: 'POST', headers: policy.header, body: upload, redirect: 'error', ...uploadCache(uploadUrl),
      signal: AbortSignal.any([sessionWrites.signal, AbortSignal.timeout(120000)]),
    });
    assertUploadSession();
    if (uploaded.status !== 204 && uploaded.status !== 201) throw uiError(t(`附件上传失败（HTTP ${uploaded.status}）。`, `Upload failed (HTTP ${uploaded.status}).`));
    const asset = uploaded.status === 201 ? await uploaded.json() : null;
    const href = githubAttachmentUrl(asset?.href || policy.asset?.href);
    if (!href) throw uiError(t('GitHub 未返回有效的附件地址。', 'GitHub did not return a valid attachment URL.'));

    if (policy.asset_upload_url && policy.asset_upload_authenticity_token) {
      const complete = new FormData();
      complete.set('authenticity_token', policy.asset_upload_authenticity_token);
      for (const name of ['X-Digest-Sha256', 'X-Digest-Sha256-Hmac']) {
        const digest = uploaded.headers.get(name);
        if (digest) headers[name] = digest;
      }
      const completeUrl = githubUploadUrl(policy.asset_upload_url);
      const result = await fetch(completeUrl, {
        method: 'PUT', headers, body: complete, redirect: 'error', ...uploadCache(completeUrl),
        signal: AbortSignal.any([sessionWrites.signal, AbortSignal.timeout(20000)]),
      });
      assertUploadSession();
      if (!result.ok) throw uiError(t(`GitHub 未确认附件上传（HTTP ${result.status}）。`, `GitHub did not confirm the upload (HTTP ${result.status}).`));
    }
    const label = file.name.replace(/[\[\]\\]/g, '\\$&');
    const image = file.type.startsWith('image/') || /\.(?:gif|jpe?g|png|svg|webp)$/i.test(file.name);
    return (image ? '!' : '') + '[' + label + '](' + href.href + ')';
  }

  function commentDraftStatus(status) {
    if (!status) return t('粘贴或拖入图片即可上传', 'Paste or drop images to upload');
    if (status.kind === 'uploading') return t('正在上传附件…', 'Uploading attachments…');
    const { added = 0, failed = 0, firstError = null } = status;
    if (!added && !failed) return t('粘贴或拖入图片即可上传', 'Paste or drop images to upload');
    const success = added ? t(`已添加 ${added} 个附件。`, `Added ${added} ${added === 1 ? 'attachment' : 'attachments'}. `) : '';
    if (!failed) return success;
    const failure = t(failed + ' 个附件上传失败。', failed + ' failed to upload. ');
    return () => textOf(success) + failure() + textOf(firstError || '');
  }

  async function attachCommentFiles(draft, settings, files, selectionStart, selectionEnd) {
    const original = draft.body;
    // As with comment submission, start fetch outside the form event's stack.
    await Promise.resolve();
    const links = [];
    const errors = [];
    for (const file of files) {
      if (reads.frozen || sessionWrites.signal.aborted) break;
      try { links.push(await uploadCommentAttachment(settings, file)); }
      catch (error) {
        if (reads.frozen || error.kind === 'identity') break;
        errors.push(errorMessage(error));
      }
    }
    if (reads.frozen) return;
    const changed = draft.body !== original;
    let caret;
    if (links.length) {
      const before = draft.body.slice(0, changed ? draft.body.length : selectionStart);
      const after = changed ? '' : draft.body.slice(selectionEnd);
      const lead = before && !before.endsWith('\n') ? '\n' : '';
      const added = lead + links.join('\n') + '\n';
      draft.body = before + added + after;
      caret = before.length + added.length;
    }
    draft.uploading = false;
    draft.status = links.length || errors.length
      ? { kind: 'done', added: links.length, failed: errors.length, firstError: errors[0] || null }
      : null;
    if (state.commentDraft === draft) draft.update?.(caret);
  }

  // Keep the POST independent of the mounted form. The draft can survive a
  // remount, but only the initiating detail may refresh, scroll or show a toast.
  async function postComment(draft) {
    const { path, viewerLogin } = state.detail;
    const { detailRequest } = state;
    const anchors = new Set(state.detail.comments.map(comment => comment.anchor).filter(Boolean));
    const { revision } = draft;
    state.actionPending = true;
    try {
      const request = nativeFormRequest(state.detail.actions.comment);
      request.body.set('comment[body]', draft.body);
      // Chromium retains the current event target in fetch's pending error stack.
      // Let the submit listener return before starting the network request.
      await Promise.resolve();
      const response = await postFormRequest(request);
      const { doc } = await requestPage(path);
      const comments = currentComments(doc);
      const expected = new URL(response.url).hash.match(/^#(gistcomment-\d+)$/)?.[1];
      const verified = confirmedPostedComment(comments, {
        expected, anchors, viewerLogin, submitted: draft.body,
      });
      if (!verified) {
        throw uiError(t('评论是否已发表尚未确认，草稿已保留。请先到 GitHub 原页面核实。',
          'Could not confirm the comment. The draft was kept. Check the original Gist first.'));
      }
      if (state.commentDraft !== draft || draft.revision !== revision || !matchesCommentDraft(draft, path, viewerLogin)) return;
      draft.body = '';
      draft.status = null;
      if (state.detailRequest !== detailRequest) {
        if (!draft.update && !state.detail?.viewerLogin) clearCommentDraft();
        return;
      }
      state.detail.comments = comments;
      rememberDetail(state.detail);
      if (state.view !== 'detail') return;
      detailHash = '';
      render();
      inform(t('评论已发表', 'Comment posted'));
      shadow.getElementById('gist-comments')?.scrollIntoView();
    } catch (error) {
      if (state.detailRequest === detailRequest && state.view === 'detail') inform(errorMessage(error));
    } finally {
      state.actionPending = false;
      draft.posting = false;
      if (state.commentDraft === draft) draft.update?.();
    }
  }

  function commentComposer(item) {
    if (!matchesCommentDraft(state.commentDraft, item.path, item.viewerLogin)) {
      state.commentDraft = createCommentDraft(item.path, item.viewerLogin);
    }
    const draft = state.commentDraft;
    const form = element('form', 'comment-form');
    const area = element('textarea');
    attr(area, 'placeholder', t('发表评论，支持 Markdown', 'Write a comment using Markdown'));
    attr(area, 'aria-label', t('评论内容', 'Comment body'));
    const controls = element('div', 'comment-controls');
    const send = element('button', 'btn primary');
    send.type = 'submit';
    const settings = commentUploadSettings(item.actions.comment);
    const status = element('span', 'hint');
    status.setAttribute('role', 'status');
    const picker = element('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.hidden = true;
    const choose = button(t('添加附件', 'Add attachment'), () => picker.click(), 'btn ghost');
    let renderedStatus = Symbol();
    let renderedPosting;

    function update(caret) {
      if (area.value !== draft.body) area.value = draft.body;
      if (renderedPosting !== draft.posting) {
        renderedPosting = draft.posting;
        if (!draft.posting) area.readOnly = false;
        setText(send, draft.posting ? t('正在发表…', 'Posting…') : t('发表评论', 'Post comment'));
      }
      send.disabled = !draft.body.trim() || draft.posting || draft.uploading;
      choose.disabled = area.readOnly || draft.uploading;
      if (renderedStatus !== draft.status) {
        renderedStatus = draft.status;
        setText(status, commentDraftStatus(draft.status));
      }
      if (caret !== undefined && area.isConnected && shadow.activeElement === area) area.setSelectionRange(caret, caret);
    }

    function startAttach(files) {
      if (!form.isConnected || !files.length || draft.uploading || area.readOnly) return;
      draft.revision++;
      draft.uploading = true;
      draft.status = { kind: 'uploading' };
      update();
      void attachCommentFiles(draft, settings, files, area.selectionStart, area.selectionEnd);
    }

    if (settings) {
      picker.accept = settings.accept;
      picker.addEventListener('change', () => {
        startAttach([...picker.files]);
        picker.value = '';
      });
      area.addEventListener('paste', event => {
        const files = [...(event.clipboardData?.files || [])];
        if (!files.length) return;
        event.preventDefault();
        startAttach(files);
      });
      form.addEventListener('dragover', event => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
      });
      form.addEventListener('drop', event => {
        const files = [...(event.dataTransfer?.files || [])];
        if (!files.length) return;
        event.preventDefault();
        startAttach(files);
      });
      controls.append(picker, choose, status);
    }
    controls.append(send);
    area.addEventListener('input', () => {
      if (!form.isConnected) return;
      draft.body = area.value;
      draft.revision++;
      update();
    });
    form.append(area, controls);
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!form.isConnected || state.commentDraft !== draft || state.actionPending) return;
      if (!draft.body.trim() || draft.posting || draft.uploading) return;
      draft.posting = true;
      // A remounted form may start a new revision while this submission settles.
      area.readOnly = true;
      update();
      void postComment(draft);
    });
    draft.update = update;
    update();
    return form;
  }

  function scrollToComment(hash, fallback = true) {
    const id = hash.slice(1);
    const article = id === 'comments' ? null : shadow.getElementById(id) || mountCommentAnchor?.(id);
    const target = article || (fallback && shadow.getElementById('gist-comments'));
    if (!target) return false;
    detailHash = article ? hash : '#comments';
    target.scrollIntoView();
    commentScrollTop = dialog.scrollTop;
    return true;
  }

  function followCommentHash() {
    if (!state.open || state.view !== 'detail' || !isSameNativePage(state.detail.path)) return;
    detailHash = /^#(?:comments|gistcomment-\d+)$/.test(location.hash) ? location.hash : '';
    commentScrollTop = undefined;
    if (detailHash && state.detail.displayReady) scrollToComment(detailHash);
  }

  function followCommentLink(event) {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
        state.view !== 'detail') return;
    const a = event.target.closest('.rendered-md a[href]');
    if (a?.origin === location.origin && normalizedPathname(a.pathname) === normalizedPathname(state.detail.path) &&
        /^#gistcomment-\d+$/.test(a.hash) && scrollToComment(a.hash, false)) event.preventDefault();
  }

  function commentArticle(path, comment) {
    const article = element('article', 'comment');
    if (/^gistcomment-\d+$/.test(comment.anchor)) article.id = comment.anchor;
    const user = element('div', 'inline');
    user.append(avatar(comment.avatar, comment.author || ''), element('strong', '', comment.author || t('GitHub 用户', 'GitHub user')));
    if (comment.date) user.append(element('time', 'heading-meta', () => formatDateTime(comment.date)));
    if (comment.anchor) user.append(link('↗', path + '#' + comment.anchor, 'btn ghost'));
    article.append(user, trustedMarkup(comment.body, true));
    return article;
  }

  function renderComments(item) {
    const canComment = item.viewerLogin && item.actions.comment;
    if (!canComment && !item.comments.length) return null;
    const section = element('section', 'surface-panel gist-comments');
    section.id = 'gist-comments';
    const heading = element('div', 'comment-heading');
    const title = element('h2', '', commentCount(item.comments.length));
    title.tabIndex = -1;
    heading.append(title, link(t('GitHub 评论 ↗', 'GitHub comments ↗'), item.path + '#comments', 'btn ghost'));
    section.append(heading);

    const { path, comments } = item;
    const generation = commentMountGeneration;
    const batchSize = 12;
    const budgetMs = 6;
    const firstDeadline = performance.now() + budgetMs;
    let cursor = 0;
    while (cursor < comments.length && cursor < batchSize) {
      section.append(commentArticle(path, comments[cursor++]));
      if (performance.now() >= firstDeadline) break;
    }
    const composer = canComment ? commentComposer(item) : null;
    if (composer) {
      composer.addEventListener('focusin', () => {
        detailHash = '';
        commentScrollTop = undefined;
      });
      section.append(composer);
    }
    if (cursor === comments.length) return section;

    // A deep link can jump over thousands of bodies. Only render the requested
    // article now, then fill the gaps in order without remounting that article.
    const ahead = [];
    mountCommentAnchor = id => {
      const index = comments.findIndex(comment => comment.anchor === id);
      if (index < cursor) return;
      const article = commentArticle(path, comments[index]);
      const next = ahead.findIndex(entry => entry.index > index);
      section.insertBefore(article, ahead[next]?.article || composer);
      ahead.splice(next < 0 ? ahead.length : next, 0, { index, article });
      return article;
    };
    function mountBatch() {
      if (generation !== commentMountGeneration || !section.isConnected || !state.open || reads.frozen ||
          state.view !== 'detail' || state.detail?.comments !== comments) return;
      commentMountFrame = undefined;
      // Only insertions above a jump target can displace it. Let the reader
      // scroll away at any time without being pulled back by later batches.
      const follow = ahead.length && commentScrollTop === dialog.scrollTop &&
        ahead.some(entry => '#' + entry.article.id === detailHash);
      const active = shadow.activeElement;
      const before = composer?.contains(active) ? active.getBoundingClientRect() : null;
      const editing = before && before.bottom > 0 && before.top < dialog.clientHeight;
      const until = performance.now() + budgetMs;
      const end = Math.min(cursor + batchSize, comments.length);
      do {
        if (ahead[0]?.index === cursor) ahead.shift();
        else section.insertBefore(commentArticle(path, comments[cursor]), ahead[0]?.article || composer);
        cursor++;
      } while (cursor < end && performance.now() < until);
      if (follow) scrollToComment(detailHash);
      else if (editing) {
        // Correct only the residual shift after the browser's own scroll anchoring.
        const shift = active.getBoundingClientRect().top - before.top;
        dialog.scrollTop += shift;
      }
      if (cursor < comments.length) commentMountFrame = requestAnimationFrame(mountBatch);
      else mountCommentAnchor = undefined;
    }
    commentMountFrame = requestAnimationFrame(mountBatch);
    return section;
  }

  function wrapTabs(tabs) {
    const strip = element('div', 'tab-strip');
    const prev = iconButton('left', t('向前查看文件', 'Show previous files'), () => scrollTabs(tabs, -1), 'btn ghost icon tab-scroll tab-scroll-prev');
    const next = iconButton('right', t('向后查看文件', 'Show next files'), () => scrollTabs(tabs, 1), 'btn ghost icon tab-scroll tab-scroll-next');
    const startFade = element('span', 'tab-fade tab-fade-start');
    const endFade = element('span', 'tab-fade tab-fade-end');
    startFade.setAttribute('aria-hidden', 'true');
    endFade.setAttribute('aria-hidden', 'true');
    prev.hidden = true;
    next.hidden = true;
    strip.append(prev, tabs, next, startFade, endFade);
    return strip;
  }

  function scrollTabs(tabs, direction) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    tabs.scrollBy({ left: direction * Math.max(160, Math.round(tabs.clientWidth * 0.72)), behavior: reduce ? 'auto' : 'smooth' });
  }

  function syncTabOverflow(tabs) {
    if (!tabs?.isConnected) return;
    const scrollWidth = tabs.scrollWidth;
    const clientWidth = tabs.clientWidth;
    const scrollLeft = tabs.scrollLeft;
    const overflow = scrollWidth - clientWidth;
    const compact = compactLayout.matches;
    const strip = tabs.parentElement?.classList.contains('tab-strip') ? tabs.parentElement : tabs;
    const prev = strip.querySelector?.('.tab-scroll-prev');
    const next = strip.querySelector?.('.tab-scroll-next');
    if (overflow <= 1) {
      if (tabs.hasAttribute('data-overflow')) tabs.removeAttribute('data-overflow');
      if (strip !== tabs && strip.hasAttribute('data-overflow')) strip.removeAttribute('data-overflow');
      if (prev && !prev.hidden) prev.hidden = true;
      if (next && !next.hidden) next.hidden = true;
      return;
    }
    const start = scrollLeft > 1;
    const end = scrollLeft < overflow - 1;
    const value = start && end ? 'both' : start ? 'start' : 'end';
    if (tabs.dataset.overflow !== value) tabs.dataset.overflow = value;
    if (strip !== tabs && strip.dataset.overflow !== value) strip.dataset.overflow = value;
    if (prev) {
      if (prev.hidden !== compact) prev.hidden = compact;
      if (prev.disabled !== !start) prev.disabled = !start;
    }
    if (next) {
      if (next.hidden !== compact) next.hidden = compact;
      if (next.disabled !== !end) next.disabled = !end;
    }
  }

  function revealSelectedTab(tabs) {
    if (!tabs?.isConnected) return;
    const selected = tabs.querySelector('[aria-pressed="true"]');
    if (selected) {
      const tab = selected.closest('.draft-tab') || selected;
      const tabsBox = tabs.getBoundingClientRect();
      const tabBox = tab.getBoundingClientRect();
      const currentLeft = tabs.scrollLeft;
      const inset = compactLayout.matches ? 20 : 28;
      let nextLeft = currentLeft;
      if (tabBox.left < tabsBox.left + inset) nextLeft -= tabsBox.left + inset - tabBox.left;
      else if (tabBox.right > tabsBox.right - inset) nextLeft += tabBox.right - (tabsBox.right - inset);
      if (nextLeft < 0) nextLeft = 0;
      if (nextLeft !== currentLeft) tabs.scrollLeft = nextLeft;
    }
    syncTabOverflow(tabs);
  }

  function watchTabOverflow(tabs) {
    if (!tabs) return;
    let watcher = tabOverflowWatchers.get(tabs);
    if (!watcher) {
      let frame;
      const cancelFrame = () => {
        if (frame !== undefined) {
          cancelAnimationFrame(frame);
          frame = undefined;
        }
      };
      const sync = () => {
        if (!tabs.isConnected) return;
        syncTabOverflow(tabs);
      };
      const scheduleReveal = () => {
        cancelFrame();
        if (tabs.isConnected) revealSelectedTab(tabs);
        frame = requestAnimationFrame(() => {
          frame = undefined;
          if (!tabs.isConnected) return;
          revealSelectedTab(tabs);
        });
      };
      const observer = new ResizeObserver(sync);
      tabs.addEventListener('scroll', sync, { passive: true });
      observer.observe(tabs);
      const dispose = () => {
        cancelFrame();
        tabs.removeEventListener('scroll', sync, { passive: true });
        observer.disconnect();
        tabOverflowWatchers.delete(tabs);
        activeTabOverflowDisposers.delete(dispose);
      };
      watcher = { scheduleReveal, dispose };
      tabOverflowWatchers.set(tabs, watcher);
      activeTabOverflowDisposers.add(dispose);
    }
    watcher.scheduleReveal();
  }

  function fileTabs(files, select) {
    const tabs = element('div', 'tabs');
    tabs.setAttribute('role', 'group');
    attr(tabs, 'aria-label', t('Gist 文件', 'Gist files'));
    for (const [index, file] of files.entries()) {
      const tab = button('', () => select(index), 'btn ghost tab');
      tab.append(element('span', 'tab-name'));
      const name = file.name || t('未命名文件', 'Untitled file');
      if (file.name) setFileTabName(tab, name);
      else setText(tab.querySelector('.tab-name'), name);
      attr(tab, 'title', name);
      tab.setAttribute('aria-pressed', String(index === state.selection));
      tabs.append(tab);
    }
    const strip = wrapTabs(tabs);
    watchTabOverflow(tabs);
    return strip;
  }

  async function copyContent(content) {
    try {
      await navigator.clipboard.writeText(content);
      inform(t('已复制文件内容', 'File contents copied'));
    } catch {
      inform(t('复制失败，可以选中文件内容手动复制。', 'Copy failed. Select the file contents and copy them manually.'));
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
    const canPreview = Boolean(file.markdown || (isMarkdown(file.name) && file.content !== undefined));
    const markdownFallback = Boolean(file.markdown && file.incomplete && !content);
    const showPreview = Boolean(canPreview && (state.markdownView || markdownFallback));
    if (canPreview) {
      const markdown = button(showPreview ? t('源码', 'Source') : t('预览', 'Preview'), () => {
        if (markdownFallback) return;
        state.markdownView = !state.markdownView;
        renderDetailFile(editor, item);
        bar.querySelector('.markdown-toggle').focus({ preventScroll: true });
      }, 'btn ghost markdown-toggle');
      markdown.setAttribute('aria-pressed', String(showPreview));
      if (markdownFallback) markdown.disabled = true;
      tools.append(markdown);
    }
    if (file.raw) tools.append(link('Raw', file.raw, 'btn ghost'));
    const copyable = !file.incomplete && file.content !== undefined ? file.content
      : (file.rawError && file.visibleCode ? file.visibleCode : null);
    if (copyable !== null) {
      tools.append(button(t('复制', 'Copy'), () => copyContent(copyable), 'btn ghost'));
    }
    tools.append(wordWrapButton(editor));
    syncWordWrap();
    bar.append(tools);

    editor.querySelector('.editor-body')?.remove();
    const body = element('div', 'editor-body');
    if (showPreview) body.append(file.markdown ? trustedMarkup(file.markdown) : markdownPreview(file.content));
    else body.append(sourceBlock(content, file.name, false, language));
    if (file.rawError) {
      const notice = element('p', 'editor-notice', t(...listing.rawFailed));
      notice.setAttribute('role', 'alert');
      body.append(notice, button(t(...listing.retry), () => retryDetailRaw(item, state.selection), 'btn retry-raw'));
    } else if (file.incomplete || file.content === undefined) {
      body.append(element('p', 'editor-notice', t('当前仅显示 GitHub 网页返回的内容。Raw 可查看原文件。', 'Only the content returned by GitHub is shown. Open Raw for the original file.')));
    }
    const footer = element('div', 'editor-footer');
    footer.append(element('span', '', language.name),
      element('span', '', t(`${state.selection + 1} / ${item.files.length} 个文件`,
        `${state.selection + 1} of ${item.files.length} ${item.files.length === 1 ? 'file' : 'files'}`)));
    body.append(footer);
    editor.append(body);
    watchTabOverflow(bar.querySelector('.tabs'));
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
    if (reads.frozen) return;
    if (state.view === 'library') state.libraryScroll = dialog.scrollTop;
    cancelDetail();
    if (fromNative || state.detail?.pending) {
      state.detail = null;
      clearCommentDraft();
    }
    const activeTag = !fromNative && state.tag && libraryItems().flatMap(item => item.tags).find(tag => tagKey(tag) === state.tag);
    beginDraft({
      path: '', title: '', tags: activeTag ? [activeTag] : [],
      tagInput: '', isPublic: true,
      files: [{ name: numberedFilename(1), content: '', oid: '', originalName: '' }],
    }, { fromNative, content });
  }

  let editGistPending = false;

  async function editGist({ fromNative = false } = {}) {
    let detail = state.detail;
    if (!detail?.path || editGistPending) return;
    const requestId = state.detailRequest;
    const stillOpen = () => !reads.frozen && state.open && state.view === 'detail' &&
      state.detailRequest === requestId && state.detail?.path === detail.path;
    editGistPending = true;
    try {
      const selectedName = detail.files?.[state.selection]?.name;
      if (!detail.original || detail.fromCache) {
        const native = await getNativeForm(detail.path, detailController?.signal);
        if (!stillOpen()) return;
        detail = state.detail;
        detail.original = fingerprint(native);
        detail.files = mergeNativeFiles(native, detail.files);
        const summary = readDescription(native.description);
        detail.title = summary.title;
        detail.tags = summary.tags;
        detail.fromCache = false;
        detail.editError = null;
      }
      if (!stillOpen() || !detail.files?.length) return;
      const named = selectedName ? detail.files.findIndex(file => file.name === selectedName) : -1;
      const selection = named >= 0 ? named : Math.min(state.selection, Math.max(0, detail.files.length - 1));
      beginDraft({
        path: detail.path, original: detail.original, title: detail.title,
        tags: [...(detail.tags || [])], tagInput: '', isPublic: detail.isPublic,
        files: detail.files.map(({ name, content, oid }) => ({ name, content, oid, originalName: name })),
      }, { selection, fromNative });
    } catch (error) {
      if (error?.name === 'AbortError' || !stillOpen()) return;
      inform(errorMessage(error));
    } finally {
      editGistPending = false;
    }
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
      clearDraft();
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
    attr(control, 'placeholder', placeholder);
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
    attr(tab, 'aria-label', name);
  }

  function numberedFilename(number) {
    return translate('代码 ', 'Snippet ') + number + '.txt';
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
      throw uiError(t('请输入有效的文件名，文件名不能包含斜杠。', 'Enter a valid filename without slashes.'));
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
      attr(edit, 'placeholder', placeholder);
      edit.spellcheck = false;
      edit.autocomplete = 'off';
      attr(edit, 'aria-label', label);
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
          bind(edit, 'validity', errorMessage(error), message => edit.setCustomValidity(message));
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
      edit.addEventListener('input', () => bind(edit, 'validity', '', message => edit.setCustomValidity(message)));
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
    attr(search, 'aria-label', t('编程语言', 'Languages'));
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-expanded', 'false');
    const magnifier = icon('search');
    magnifier.classList.add('format-icon');
    const popup = element('div', 'format-popup dropdown-panel');
    popup.hidden = true;
    const list = element('div', 'format-list dropdown-list');
    list.id = 'gist-file-formats';
    list.setAttribute('role', 'listbox');
    attr(list, 'aria-label', t('编程语言', 'Languages'));
    search.setAttribute('aria-controls', list.id);
    trigger.setAttribute('aria-controls', list.id);
    const empty = element('div', 'format-empty', t('没有匹配的语言', 'No matching languages'));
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
      attr(trigger, 'aria-label', t('编程语言：' + displayName, 'Language: ' + displayName));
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
      matches = fileFormats.filter(({ name, extensions, filename }) => matchesLanguage(name, query) ||
        extensions.some(extension => extension.startsWith(query)) ||
        filename?.toLowerCase().replace(/^\./, '').includes(query));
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
      attr(search, 'placeholder', displayName);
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
    const label = element('label', '', t('标签', 'Tags'));
    label.htmlFor = 'gist-tags';
    const entry = element('div', 'tag-entry');
    const control = element('input');
    control.id = label.htmlFor;
    control.type = 'text';
    control.value = draft.tagInput;
    attr(control, 'placeholder', t('添加标签', 'Add tags'));
    control.autocomplete = 'off';
    const help = t('回车或逗号添加。例 #Java、#DateTime', 'Press Enter or comma to add tags, e.g. #Java, #DateTime');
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
        attr(chip, 'aria-label', t('移除标签 #' + tag, 'Remove tag #' + tag));
        entry.insertBefore(chip, control);
      }
    }

    function commitTags() {
      try {
        draft.tags = uniqueTags([...draft.tags, ...readTags(control.value)]);
        draft.tagInput = control.value = '';
        note.removeAttribute('role');
        control.removeAttribute('aria-invalid');
        setText(note, help);
        renderTags();
      } catch (error) {
        note.setAttribute('role', 'alert');
        control.setAttribute('aria-invalid', 'true');
        setText(note, errorMessage(error));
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
    attr(titleButton, 'title', t('修改标题，移开鼠标或离开输入框确认', 'Edit the title. Move the pointer away or leave the field to confirm.'));
    titleButton.setAttribute('aria-keyshortcuts', 'F2');
    titleButton.append(titleText, icon('edit'));
    heading.append(titleButton);
    titleGroup.append(heading);
    header.append(titleGroup, element('span', 'pill', isNew ? t('新建草稿', 'New draft') : t('编辑草稿', 'Editing draft')));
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

    const descriptionPlaceholder = t('Gist 描述…', 'Gist description…');
    function updateTitle(value) {
      draft.title = value;
      const title = value.trim() || descriptionPlaceholder;
      setText(titleText, title);
      attr(heading, 'aria-label', title);
      attr(titleButton, 'aria-label', () => translate('修改标题：', 'Edit title: ') + textOf(title));
    }
    const titleInput = input('gist-title', draft.title, descriptionPlaceholder, updateTitle);
    updateTitle(draft.title);
    inlineRename(titleButton, {
      label: t('修改标题', 'Edit title'), value: () => draft.title, click: true,
      placeholder: descriptionPlaceholder,
      commit: value => {
        titleInput.value = value;
        updateTitle(value);
      },
    });
    const fields = element('div', 'form-grid');
    fields.append(field(t('标题', 'Title'), titleInput), tagEditor(draft));

    const editor = element('div', 'editor');
    const bar = element('div', 'editor-head draft-toolbar');
    const tabs = element('div', 'tabs');
    tabs.setAttribute('role', 'group');
    attr(tabs, 'aria-label', t('Gist 文件', 'Gist files'));
    const tools = element('div', 'draft-tools');
    editor.append(header, bar);
    bar.append(wrapTabs(tabs), tools);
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
        attr(tab, 'title', t(file.name + '\n双击修改文件名，移开鼠标或离开输入框确认',
          file.name + '\nDouble-click to rename. Move the pointer away or leave the field to confirm.'));
        const remove = wrapper.querySelector('.draft-tab-remove');
        if (remove) attr(remove, 'aria-label', t('删除文件 ' + file.name, 'Delete file ' + file.name));
      });
    }

    function rename(file, name, format) {
      checkFilename(name);
      if (draft.files.some(other => other !== file && other.name.toLowerCase() === name.toLowerCase())) {
        throw uiError(t('同一条 Gist 中的文件名不能重复。', 'Filenames must be unique within a Gist.'));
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
      watchTabOverflow(tabs);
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
          title: t('从草稿移除文件？', 'Remove file from draft?'),
          message: t(`将从当前草稿移除「${file.name}」。`, `Remove “${file.name}” from this draft?`),
          label: t('移除文件', 'Remove file'),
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
          label: t('修改文件名', 'Rename file'), value: () => file.name, stem: true,
          commit: name => {
            if (name === file.name) return;
            if (splitFilename(name).suffix || /^\.[^.]/.test(name) || namedFileFormat(name)) rename(file, name);
            else renameStem(file, name);
          },
        }));
        wrapper.append(tab);
        if (draft.files.length > 1) wrapper.append(iconButton('close', t('删除文件', 'Delete file'), () => removeFile(file), 'btn ghost icon draft-tab-remove'));
        return wrapper;
      });
      const add = iconButton('plus', t('新增文件', 'Add file'), addFile, 'btn icon draft-tab-add');
      tabs.replaceChildren(...labels, add);
      watchTabOverflow(tabs);
    }

    const controls = element('div', 'edit-controls');
    if (isNew) {
      const access = element('div', 'visibility-field');
      const label = element('span', 'share-label', t('可见范围', 'Visibility'));
      const note = element('p', 'hint');
      note.id = 'gist-visibility-note';
      const visibility = element('div', 'draft-visibility');
      const describe = () => {
        setText(note, draft.isPublic ? t('公开 Gist 可以被他人搜索和查看。', 'Anyone can find and view public Gists.') : t('Secret Gist 不会公开列出，但任何知道链接的人都可以访问。', 'Secret Gists are unlisted, but anyone with the link can view them.'));
      };
      visibility.setAttribute('role', 'radiogroup');
      attr(visibility, 'aria-label', t('可见范围', 'Visibility'));
      for (const [value, label] of [['public', t('公开', 'Public')], ['secret', 'Secret']]) {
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
    } else if (draft.isPublic !== undefined) {
      controls.append(visibilityPill(draft.isPublic));
    }

    const actions = element('div', 'actions');
    const save = element('button', 'btn primary', state.saving ? t('正在保存…', 'Saving…') : (isNew ? t('创建 Gist', 'Create Gist') : t('保存修改', 'Save changes')));
    save.type = 'submit';
    actions.append(button(t('取消', 'Cancel'), cancelEdit), save);
    controls.append(actions);
    const settings = element('details', 'surface-panel draft-settings');
    const summary = element('summary', 'disclosure', t('标题和标签', 'Title & tags'));
    summary.prepend(icon('right'));
    settings.open = state.draftSettingsOpen;
    settings.append(summary, fields);
    settings.addEventListener('toggle', () => { if (settings.isConnected) state.draftSettingsOpen = settings.open; });
    form.append(error, editor, settings, controls);
    main.append(form);
    renderTabs();
    selectFile(activeFile());
    watchTabOverflow(tabs);
    if (state.saving) form.querySelectorAll('input,textarea,select,button').forEach(control => { control.disabled = true; });
  }

  function renderEditFile(editor, tools, rename, startRename) {
    disposeEditor?.();
    const draft = state.draft;
    const file = draft.files[state.selection];
    const body = element('div', 'editor-body');
    const picker = fileFormatPicker(file, format => {
      try {
        rename(filenameForFormat(file, format, draft.files), format);
        return true;
      } catch (error) {
        inform(errorMessage(error));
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
    attr(area, 'placeholder', t('在这里输入代码、Markdown 或提示词…', 'Enter code, Markdown or a prompt here…'));
    attr(area, 'aria-label', t('文件内容', 'File contents'));
    const footer = element('div', 'editor-footer');
    const lines = element('span');
    footer.append(element('span', '', t('⌘ / Ctrl + Enter 保存', '⌘ / Ctrl + Enter to save')), lines);
    let composing = false;
    let gutterCount = 0;
    let lineCount = 0;
    let grammar = picker.syncSelection().grammar;
    let detectOnPaint = false;
    let frame;
    let highlightTimer;
    let needsUpdate = false;
    let deferHighlight = false;
    let previewOpen = false;
    const previewPane = element('div', 'edit-preview');
    previewPane.hidden = true;
    const previewButton = button(t('预览', 'Preview'), () => {
      previewOpen = !previewOpen;
      updatePreview();
      if (!previewOpen) {
        area.focus({ preventScroll: true });
        scheduleFrame();
      }
    }, 'btn ghost preview-file');
    function updatePreview() {
      const canPreview = isMarkdown(file.name);
      if (!canPreview) previewOpen = false;
      previewButton.hidden = !canPreview;
      setText(previewButton, previewOpen ? t('源码', 'Source') : t('预览', 'Preview'));
      previewButton.setAttribute('aria-pressed', String(previewOpen));
      previewPane.hidden = !previewOpen;
      surface.hidden = previewOpen;
      if (previewOpen) previewPane.replaceChildren(area.value.trim() ? markdownPreview(area.value) :
        element('p', 'rendered-md heading-meta', t('输入 Markdown 内容后，预览将显示在这里。', 'Enter Markdown to see a preview here.')));
    }
    function scheduleFrame() {
      if (frame === undefined && area.isConnected) frame = requestAnimationFrame(syncScroll);
    }
    function scheduleUpdate(defer = false) {
      clearTimeout(highlightTimer);
      needsUpdate = true;
      deferHighlight = defer;
      scheduleFrame();
    }
    function syncScroll() {
      frame = undefined;
      if (!area.isConnected) return;
      // Read once before changing line numbers, tokens or scrollbar insets.
      const { offsetHeight, clientHeight, offsetWidth, clientWidth, scrollTop, scrollLeft } = area;
      if (needsUpdate) {
        needsUpdate = false;
        updateEditor();
      }
      if (surface.hidden) return;
      const bottom = (offsetHeight - clientHeight) + 'px';
      const right = (offsetWidth - clientWidth) + 'px';
      if (gutter.style.bottom !== bottom) gutter.style.bottom = highlight.style.bottom = bottom;
      if (highlight.style.right !== right) highlight.style.right = right;
      gutter.scrollTop = scrollTop;
      highlight.scrollTop = scrollTop;
      highlight.scrollLeft = scrollLeft;
    }
    function paintOverlay(content, grammar, wrappedNumbers) {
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
    }
    function updateEditor() {
      const content = area.value;
      let count = 1;
      for (let offset = content.indexOf('\n'); offset !== -1; offset = content.indexOf('\n', offset + 1)) count++;
      if (lineCount !== count) {
        lineCount = count;
        setText(lines, t(count + ' 行', count + (count === 1 ? ' line' : ' lines')));
      }
      const numbered = count <= 2500;
      const wrappedNumbers = numbered && state.wordWrap;
      surface.classList.toggle('numbered', numbered);
      gutter.hidden = !numbered;
      const unwrappedCount = numbered && !state.wordWrap ? count : 0;
      if (unwrappedCount !== gutterCount) {
        gutterCount = unwrappedCount;
        gutter.textContent = Array.from({ length: gutterCount }, (_, index) => index + 1).join('\n');
      }
      if (detectOnPaint) {
        grammar = picker.syncSelection().grammar;
        detectOnPaint = false;
      }
      const canHighlight = !composing && count <= 2500 && content.length > 0 &&
        content.length <= editorTextLimit && hasGrammar(grammar);
      if (canHighlight && deferHighlight) {
        paintOverlay(content, null, wrappedNumbers);
        highlightTimer = setTimeout(scheduleUpdate, 70);
      } else {
        paintOverlay(content, canHighlight ? grammar : null, wrappedNumbers);
      }
    }
    area.addEventListener('input', () => {
      file.content = area.value;
      detectOnPaint = true;
      scheduleUpdate(true);
    });
    area.addEventListener('scroll', scheduleFrame);
    const observer = new ResizeObserver(scheduleFrame);
    observer.observe(area);
    disposeEditor = () => {
      observer.disconnect();
      clearTimeout(highlightTimer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      disposeEditor = undefined;
    };
    area.addEventListener('compositionstart', () => {
      composing = true;
      scheduleUpdate();
    });
    area.addEventListener('compositionend', () => {
      composing = false;
      scheduleUpdate();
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
    if (draft.path) tools.append(iconButton('edit', t('修改文件名', 'Rename file'), startRename, 'btn ghost icon rename-file'));
    tools.append(picker.field, wordWrapButton(editor, () => {
      area.wrap = state.wordWrap ? 'soft' : 'off';
      scheduleUpdate();
    }));
    const previous = editor.querySelector('.editor-body');
    if (previous) previous.replaceWith(body);
    else editor.append(body);
    syncWordWrap();
    updatePreview();
    return () => {
      grammar = picker.syncSelection().grammar;
      detectOnPaint = false;
      scheduleUpdate();
      updatePreview();
    };
  }

  function validatedFiles(files) {
    const result = files.map(file => ({ ...file, name: file.name.trim() }));
    const names = new Set();
    for (const file of result) {
      checkFilename(file.name);
      if (names.has(file.name.toLowerCase())) throw uiError(t('同一条 Gist 中的文件名不能重复。', 'Filenames must be unique within a Gist.'));
      names.add(file.name.toLowerCase());
      if (!file.originalName && !file.content?.length) throw uiError(t(`请填写 ${file.name} 的内容。`, `Enter content for ${file.name}.`));
    }
    return result;
  }

  function displaySaveError(message) {
    state.saveError = message;
    const box = shadow.getElementById('save-error');
    if (!box) return;
    setText(box, message);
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
      displaySaveError(errorMessage(error));
      return;
    }

    state.saveError = '';
    state.saving = true;
    render();
    let saved;
    try {
      saved = await saveGist(draft, description, files);
    } catch (error) {
      state.saving = false;
      render();
      displaySaveError(errorMessage(error));
      return;
    }
    const path = saved.path;
    state.saving = false;
    forgetDetail(path);
    const created = !draft.path;
    if (created) invalidateLibrary();
    else {
      const filesNow = nativePageFiles(saved.result.doc);
      const detailsDescription = saved.result.doc.querySelector('.gist-content [itemprop="about"], .gist-content .gist-description, .gist-description');
      updateListingSummaries(path, summaryFromSavedDetail(path, saved.result.doc, filesNow, detailsDescription?.textContent?.trim() || description));
      if (saveAffectsSort('mine') || saveAffectsSort('starred')) invalidateLibrary();
      else markLibraryDirty();
    }
    await openDetail(path, { isPublic: draft.isPublic }, { selection: state.selection, display: saved.result });
    inform(created ? t('已在 GitHub 创建 Gist', 'Gist created on GitHub') : t('已保存到 GitHub Gist', 'Saved to GitHub Gist'));
  }

  const currentUrl = new URL(location.href);
  const launchHash = /^#gist-workspace=(library|create(?::([a-f0-9]{32}))?)$/.exec(currentUrl.hash);
  const selectionToken = launchHash?.[2];
  const intent = currentUrl.searchParams.get(legacyOpenParam) ?? (selectionToken ? 'create' : launchHash?.[1]) ?? null;
  function openIntent(entry) {
    const destination = typeof entry === 'string' ? entry : entry?.destination;
    const content = typeof entry?.content === 'string' ? entry.content : '';
    if ((!state.open || content) && (destination === 'library' || destination === 'create')) openWorkspace(destination, content);
  }

  function start() {
    if (intent !== null) {
      currentUrl.searchParams.delete(legacyOpenParam);
      if (launchHash) currentUrl.hash = '';
      history.replaceState(history.state, '', currentUrl);
      if (intent === 'create' && selectionToken) {
        void Promise.resolve().then(() => platform.takeIntent(selectionToken)).catch(() => null).then(entry => {
          openIntent(entry || 'create');
          if (!entry && login) inform(t('选区已失效，请回到原网页重新创建。', 'The selection expired. Go back to the original page and create the Gist again.'));
        });
      } else if (intent === 'library' || intent === 'create') openWorkspace(intent);
      else if (intent === '1') openWorkspace();
      else rememberWorkspaceEntry(null);
    } else {
      const entry = rememberedWorkspaceEntry();
      if (entry) openWorkspace(entry);
      else void Promise.resolve(platform.takeIntent()).then(openIntent).catch(() => {});
    }
  }

  // A direct create intent needs the saved locale before choosing its first filename.
  void preferences.ready.then(start);
})();
