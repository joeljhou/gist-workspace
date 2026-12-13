(() => {
  'use strict';

  globalThis.gistWorkspacePlatform = {
    recoveryHint: '点击 Chrome 工具栏里的 Gist 工作台图标恢复。',
    async readSetting(key, fallback) {
      const result = await chrome.storage.local.get({ [key]: fallback });
      return result[key];
    },
    writeSetting(key, value) { return chrome.storage.local.set({ [key]: value }); },
    watchSetting(key, callback) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[key]) callback(changes[key].newValue);
      });
    },
    open(destination) { return chrome.runtime.sendMessage({ type: 'gist:open-' + destination }); },
    takeIntent() { return chrome.runtime.sendMessage({ type: 'gist:take-open-intent' }); },
    notifyWorkspaceState() {
      void chrome.runtime.sendMessage({ type: 'gist:workspace-state-changed' }).catch(() => {});
    },
    connectWorkspace(workspace) {
      if (!workspace) return;
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message?.type === 'gist:workspace-toggle') {
          workspace.toggle();
          sendResponse({ handled: true, open: workspace.isOpen() });
        } else if (message?.type === 'gist:workspace-state') {
          sendResponse({ handled: true, open: workspace.isOpen() });
        }
      });
    },
  };
})();
