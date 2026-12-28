'use strict';

const toggleMenu = 'gist-workspace-toggle';
const selectionMenu = 'gist-workspace-create-selection';
const visibilityMenu = 'gist-workspace-launcher';
const { resolve, menus } = globalThis.gistWorkspaceLocale;
const allowedRawHosts = new Set(['gist.github.com', 'gist.githubusercontent.com']);
const rawRequests = new Map();
let menuRevision = 0;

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

function sameRawTarget(left, right) {
  return Boolean(left && right &&
    left.owner === right.owner &&
    left.gistId === right.gistId &&
    left.filename === right.filename);
}

function validateRawRequestPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.startsWith('/') || rawPath.startsWith('//') || /[\\?#]/.test(rawPath)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(rawPath, 'https://gist.github.com');
  } catch {
    return null;
  }
  if (parsed.origin !== 'https://gist.github.com' || parsed.username || parsed.password || parsed.port) return null;
  if (parsed.search || parsed.hash) return null;
  const target = parseRawPath(parsed.pathname);
  if (!target) return null;
  return { url: 'https://gist.github.com' + parsed.pathname, target };
}

function validateRawResponseUrl(value, wanted) {
  let parsed;
  try {
    parsed = new URL(String(value || ''));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  if (!allowedRawHosts.has(parsed.hostname.toLowerCase())) return null;
  const actual = parseRawPath(parsed.pathname);
  if (!sameRawTarget(wanted, actual)) return null;
  return parsed.href;
}

function isAllowedRawSender(sender) {
  return Boolean(sender?.tab && sender.frameId === 0 && sender.origin === 'https://gist.github.com');
}

function cancelRawRequest(requestId, tabId) {
  if (typeof requestId !== 'string' || !requestId) return;
  const entry = rawRequests.get(requestId);
  if (!entry || entry.tabId !== tabId) return;
  entry.controller.abort(new DOMException('Aborted', 'AbortError'));
}

function cancelTabRawRequests(tabId) {
  for (const [id, entry] of rawRequests) {
    if (entry.tabId === tabId) {
      entry.controller.abort(new DOMException('Aborted', 'AbortError'));
      rawRequests.delete(id);
    }
  }
}

async function handleFetchRaw(message, tabId) {
  const validated = validateRawRequestPath(message?.path);
  if (!validated) return { error: 'invalid' };
  const key = typeof message?.requestId === 'string' && message.requestId && message.requestId.length <= 128
    ? message.requestId
    : 'raw-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  const ms = Number.isFinite(message?.timeout) && message.timeout > 0
    ? Math.min(message.timeout, 30000)
    : 18000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Timed out', 'TimeoutError')), ms);
  rawRequests.set(key, { controller, tabId, timer });
  try {
    const response = await fetch(validated.url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'follow',
      cache: 'no-store',
      signal: controller.signal,
    });
    const finalUrl = validateRawResponseUrl(response.url, validated.target);
    if (!finalUrl) {
      void response.body?.cancel?.().catch(() => {});
      return { error: 'unexpected' };
    }
    const contentType = response.headers.get('content-type') || '';
    const retryAfter = response.headers.get('retry-after') || '';
    if (!response.ok) {
      void response.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        status: response.status,
        url: finalUrl,
        contentType,
        text: '',
        ...(retryAfter ? { retryAfter } : {}),
      };
    }
    if (/text\/html/i.test(contentType)) {
      void response.body?.cancel?.().catch(() => {});
      return { error: 'unexpected' };
    }
    const text = await response.text();
    return {
      ok: true,
      status: response.status,
      url: finalUrl,
      contentType,
      text,
    };
  } catch (error) {
    const reason = controller.signal.aborted ? controller.signal.reason : error;
    if (reason?.name === 'TimeoutError') return { error: 'timeout' };
    if (controller.signal.aborted || reason?.name === 'AbortError') return { error: 'aborted' };
    return { error: 'network' };
  } finally {
    clearTimeout(timer);
    if (rawRequests.get(key)?.controller === controller) rawRequests.delete(key);
  }
}

async function createMenus() {
  const { locale } = await chrome.storage.local.get({ locale: null });
  const text = menus[resolve(locale)];
  await chrome.contextMenus.removeAll();
  const create = options => new Promise(resolve => chrome.contextMenus.create(options, resolve));
  await Promise.all([
    create({ id: toggleMenu, title: text.open, contexts: ['page'] }),
    create({
      id: selectionMenu, title: text.selection, contexts: ['selection'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    }),
    create({ id: visibilityMenu, title: text.hide, contexts: ['action'] }),
  ]);
  await refreshMenus();
}

chrome.runtime.onInstalled.addListener(() => { void createMenus(); });
chrome.runtime.onStartup.addListener(() => { void refreshMenus(); });

function intentKey(tabId) {
  return 'gist-workspace-entry:' + tabId;
}

async function openGist(intent = 'library', sourceTab) {
  const destination = typeof intent === 'string' ? intent : intent?.destination;
  const url = destination === 'create' ? 'https://gist.github.com/' : 'https://gist.github.com/discover';
  const tab = await chrome.tabs.create({ url: 'about:blank', windowId: sourceTab?.windowId, openerTabId: sourceTab?.id });
  try {
    await chrome.storage.session.set({ [intentKey(tab.id)]: intent });
    return await chrome.tabs.update(tab.id, { url });
  } catch (error) {
    await chrome.tabs.remove(tab.id).catch(() => {});
    throw error;
  }
}

async function takeIntent(tabId) {
  const key = intentKey(tabId);
  const { [key]: destination } = await chrome.storage.session.get(key);
  if (destination) await chrome.storage.session.remove(key);
  return destination || null;
}

async function askTab(tabId, type, frameId = 0) {
  if (tabId === undefined) return null;
  try { return await chrome.tabs.sendMessage(tabId, { type }, { frameId }); }
  catch { return null; }
}

async function refreshMenus() {
  const revision = ++menuRevision;
  const [[tab], { launcherVisible, locale }] = await Promise.all([
    chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    chrome.storage.local.get({ launcherVisible: true, locale: null }),
  ]);
  const text = menus[resolve(locale)];
  const workspace = await askTab(tab?.id, 'gist:workspace-state');
  if (revision !== menuRevision) return;
  await Promise.allSettled([
    chrome.contextMenus.update(selectionMenu, { title: text.selection }),
    chrome.contextMenus.update(toggleMenu, { title: workspace?.open ? text.close : text.open }),
    chrome.contextMenus.update(visibilityMenu, { title: launcherVisible ? text.hide : text.show }),
    chrome.action.setTitle({ title: launcherVisible ? text.name : text.show }),
  ]);
}

chrome.tabs.onActivated.addListener(() => { void refreshMenus(); });
chrome.windows.onFocusChanged.addListener(() => { void refreshMenus(); });
chrome.tabs.onRemoved.addListener(tabId => {
  cancelTabRawRequests(tabId);
  void chrome.storage.session.remove(intentKey(tabId));
});
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && change.status === 'complete') void refreshMenus();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.launcherVisible || changes.locale)) void refreshMenus();
});

async function toggleWorkspace(tabId) {
  const result = await askTab(tabId, 'gist:workspace-toggle');
  if (!result?.handled) await openGist();
  await refreshMenus();
}

async function handleMenuClick(info, tab) {
  if (info.menuItemId === toggleMenu) await toggleWorkspace(tab?.id);
  if (info.menuItemId === selectionMenu && typeof info.selectionText === 'string') {
    const selection = await askTab(tab?.id, 'gist:take-menu-selection', info.frameId);
    if (selection?.text === null) return;
    const raw = selection?.text;
    // Chrome can normalize whitespace in OnClickData. Prefer the source frame when it has the same selection.
    const comparable = value => value.trim().replace(/\s+/g, ' ');
    const content = typeof raw === 'string' && comparable(raw) === comparable(info.selectionText) ? raw : info.selectionText;
    if (content.trim()) await openGist({ destination: 'create', content }, tab);
  }
  if (info.menuItemId === visibilityMenu) {
    const { launcherVisible } = await chrome.storage.local.get({ launcherVisible: true });
    await chrome.storage.local.set({ launcherVisible: !launcherVisible });
  }
}
chrome.contextMenus.onClicked.addListener((info, tab) => { void handleMenuClick(info, tab); });

async function handleActionClick(tab) {
  const { launcherVisible } = await chrome.storage.local.get({ launcherVisible: true });
  if (launcherVisible) await toggleWorkspace(tab.id);
  else await chrome.storage.local.set({ launcherVisible: true });
}
chrome.action.onClicked.addListener(tab => { void handleActionClick(tab); });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender.tab || sender.frameId !== 0) return;
  if (message?.type === 'gist:fetch-raw') {
    if (!isAllowedRawSender(sender)) {
      sendResponse({ error: 'forbidden' });
      return;
    }
    void handleFetchRaw(message, sender.tab.id).then(sendResponse, () => sendResponse({ error: 'network' }));
    return true;
  }
  if (message?.type === 'gist:cancel-raw') {
    if (isAllowedRawSender(sender)) cancelRawRequest(message.requestId, sender.tab.id);
    return;
  }
  if (message?.type === 'gist:take-open-intent' && sender.origin === 'https://gist.github.com') {
    void takeIntent(sender.tab.id).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (message?.type === 'gist:workspace-state-changed') void refreshMenus();
  if (message?.type === 'gist:open-library') void openGist();
  if (message?.type === 'gist:open-create') void openGist('create');
});
