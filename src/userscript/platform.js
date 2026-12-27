(() => {
  'use strict';

  const selectionPrefix = 'gist-workspace-selection:';
  const selectionLifetime = 120_000;

  function open(destination) {
    const path = destination === 'library' ? '/discover' : '/';
    return GM_openInTab('https://gist.github.com' + path + '#gist-workspace=' + destination, { active: true, insert: true });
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
      const { resolve, menus } = globalThis.gistWorkspaceLocale;
      let text;
      let createId;
      let toggleId;
      let launcherId;
      let launcherVisible;
      const toggle = workspace ? () => workspace.toggle() : () => open('library');
      function updateWorkspaceMenu() {
        if (toggleId !== undefined) GM_unregisterMenuCommand(toggleId);
        toggleId = GM_registerMenuCommand(workspace?.isOpen() ? text.close : text.open, toggle);
      }
      function updateLauncherMenu() {
        if (launcherVisible === undefined) return;
        if (launcherId !== undefined) GM_unregisterMenuCommand(launcherId);
        launcherId = GM_registerMenuCommand(launcherVisible ? text.hide : text.show,
          () => GM_setValue('launcherVisible', !GM_getValue('launcherVisible', true)));
      }
      function create() {
        const content = globalThis.gistWorkspaceSelection();
        if (content?.trim()) openSelection(content);
        else if (workspace) workspace.create();
        else open('create');
      }
      function updateMenus() {
        text = menus[resolve(GM_getValue('locale', null))];
        if (createId !== undefined) GM_unregisterMenuCommand(createId);
        createId = GM_registerMenuCommand(text.create, create);
        updateWorkspaceMenu();
        updateLauncherMenu();
      }
      GM_addValueChangeListener('locale', updateMenus);
      this.notifyWorkspaceState = updateWorkspaceMenu;
      updateMenus();
      this.preferences.watchLauncherVisible(visible => {
        launcherVisible = visible;
        updateLauncherMenu();
      });
    },
  };
})();
