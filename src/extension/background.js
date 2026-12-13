'use strict';

const toggleMenu = 'gist-workspace-toggle';
const visibilityMenu = 'gist-workspace-launcher';
const contexts = ['page', 'frame', 'selection', 'link', 'image', 'video', 'audio', 'editable'];
const text = {
  open: '打开 Gist 工作台',
  close: '显示原网页',
  hide: '隐藏 Gist 悬浮球',
  show: '显示 Gist 悬浮球',
};
let menuRevision = 0;

async function createMenus() {
  await chrome.contextMenus.removeAll();
  const create = options => new Promise(resolve => chrome.contextMenus.create(options, resolve));
  await Promise.all([
    create({ id: toggleMenu, title: text.open, contexts }),
    create({ id: visibilityMenu, title: text.hide, contexts: ['action'] }),
  ]);
  await refreshMenus();
}

chrome.runtime.onInstalled.addListener(() => { void createMenus(); });
chrome.runtime.onStartup.addListener(() => { void refreshMenus(); });

function intentKey(tabId) {
  return 'gist-workspace-entry:' + tabId;
}

async function openGist(destination = 'library') {
  const tab = await chrome.tabs.create({ url: 'about:blank' });
  await chrome.storage.session.set({ [intentKey(tab.id)]: destination });
  return chrome.tabs.update(tab.id, { url: 'https://gist.github.com/' });
}

async function takeIntent(tabId) {
  const key = intentKey(tabId);
  const { [key]: destination } = await chrome.storage.session.get(key);
  if (destination) await chrome.storage.session.remove(key);
  return destination || null;
}

async function askTab(tabId, type) {
  if (tabId === undefined) return null;
  try { return await chrome.tabs.sendMessage(tabId, { type }, { frameId: 0 }); }
  catch { return null; }
}

async function refreshMenus() {
  const revision = ++menuRevision;
  const [[tab], { launcherVisible }] = await Promise.all([
    chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    chrome.storage.local.get({ launcherVisible: true }),
  ]);
  const workspace = await askTab(tab?.id, 'gist:workspace-state');
  if (revision !== menuRevision) return;
  await Promise.allSettled([
    chrome.contextMenus.update(toggleMenu, { title: workspace?.open ? text.close : text.open }),
    chrome.contextMenus.update(visibilityMenu, { title: launcherVisible ? text.hide : text.show }),
    chrome.action.setTitle({ title: launcherVisible ? 'Gist 工作台' : text.show }),
  ]);
}

chrome.tabs.onActivated.addListener(() => { void refreshMenus(); });
chrome.windows.onFocusChanged.addListener(() => { void refreshMenus(); });
chrome.tabs.onRemoved.addListener(tabId => { void chrome.storage.session.remove(intentKey(tabId)); });
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (tab.active && change.status === 'complete') void refreshMenus();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.launcherVisible) void refreshMenus();
});

async function toggleWorkspace(tabId) {
  const result = await askTab(tabId, 'gist:workspace-toggle');
  if (!result?.handled) await openGist();
  await refreshMenus();
}

async function handleMenuClick(info, tab) {
  if (info.menuItemId === toggleMenu) await toggleWorkspace(tab?.id);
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
  if (message?.type === 'gist:take-open-intent' && sender.origin === 'https://gist.github.com') {
    void takeIntent(sender.tab.id).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (message?.type === 'gist:workspace-state-changed') void refreshMenus();
  if (message?.type === 'gist:open-library') void openGist();
  if (message?.type === 'gist:open-create') void openGist('create');
});
