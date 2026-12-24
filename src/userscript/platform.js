(() => {
  'use strict';

  const selectionPrefix = 'gist-workspace-selection:';
  const selectionLifetime = 120_000;

  function open(destination) {
    return GM_openInTab('https://gist.github.com/#gist-workspace=' + destination, { active: true, insert: true });
  }

  function openSelection(content) {
    const now = Date.now();
    for (const key of GM_listValues()) {
      if (key.startsWith(selectionPrefix) && !(GM_getValue(key)?.expiresAt > now)) GM_deleteValue(key);
    }
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    const key = selectionPrefix + token;
    const discard = () => GM_deleteValue(key);
    GM_setValue(key, { content, expiresAt: now + selectionLifetime });
    try {
      const tab = open('create:' + token);
      if (tab) tab.onclose = discard;
      setTimeout(discard, selectionLifetime);
    } catch (error) {
      discard();
      throw error;
    }
  }

  function takeIntent(token) {
    if (!token || location.origin !== 'https://gist.github.com') return null;
    const key = selectionPrefix + token;
    const draft = GM_getValue(key);
    if (!draft) return null;
    GM_deleteValue(key);
    if (draft.expiresAt <= Date.now() || typeof draft.content !== 'string' || !draft.content.trim()) return null;
    return { destination: 'create', content: draft.content };
  }

  globalThis.gistWorkspacePlatform = {
    readSetting(key, fallback) { return GM_getValue(key, fallback); },
    writeSetting(key, value) { GM_setValue(key, value); },
    watchSetting(key, callback) {
      GM_addValueChangeListener(key, (_name, _previous, value) => callback(value));
    },
    open,
    takeIntent,
    notifyWorkspaceState() {},
    connectWorkspace(workspace) {
      let toggleId;
      let launcherId;
      const toggle = workspace ? () => workspace.toggle() : () => open('library');
      function updateWorkspaceMenu() {
        if (toggleId !== undefined) GM_unregisterMenuCommand(toggleId);
        toggleId = GM_registerMenuCommand(workspace?.isOpen() ? '显示原网页' : '打开 Gist 工作台', toggle);
      }
      function updateLauncherMenu() {
        if (launcherId !== undefined) GM_unregisterMenuCommand(launcherId);
        const visible = GM_getValue('launcherVisible', true);
        launcherId = GM_registerMenuCommand((visible ? '隐藏' : '显示') + ' Gist 悬浮球',
          () => GM_setValue('launcherVisible', !GM_getValue('launcherVisible', true)));
      }
      GM_registerMenuCommand('创建 Gist', () => {
        const content = globalThis.gistWorkspaceSelection();
        if (content?.trim()) openSelection(content);
        else if (workspace) workspace.create();
        else open('create');
      });
      GM_addValueChangeListener('launcherVisible', updateLauncherMenu);
      this.notifyWorkspaceState = updateWorkspaceMenu;
      updateWorkspaceMenu();
      updateLauncherMenu();
    },
  };
})();
