(() => {
  'use strict';

  function open(destination) {
    GM_openInTab('https://gist.github.com/#gist-workspace=' + destination, { active: true, insert: true });
  }

  globalThis.gistWorkspacePlatform = {
    recoveryHint: '在 Tampermonkey 菜单中点击「显示 Gist 悬浮球」恢复。',
    readSetting(key, fallback) { return GM_getValue(key, fallback); },
    writeSetting(key, value) { GM_setValue(key, value); },
    watchSetting(key, callback) {
      GM_addValueChangeListener(key, (_name, _previous, value) => callback(value));
    },
    open,
    takeIntent() { return null; },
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
      GM_registerMenuCommand('创建 Gist', () => workspace ? workspace.create() : open('create'));
      GM_addValueChangeListener('launcherVisible', updateLauncherMenu);
      this.notifyWorkspaceState = updateWorkspaceMenu;
      updateWorkspaceMenu();
      updateLauncherMenu();
    },
  };
})();
