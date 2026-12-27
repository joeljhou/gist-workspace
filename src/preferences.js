(() => {
  'use strict';

  const platform = globalThis.gistWorkspacePlatform;
  const { resolve } = globalThis.gistWorkspaceLocale;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const listeners = new Set();
  const visibilityListeners = new Set();
  const values = { theme: 'system', locale: resolve(null) };

  function notify() {
    for (const listener of listeners) listener();
  }

  function apply(key, value) {
    if (key === 'launcherVisible') {
      const visible = value !== false;
      if (visible === values.launcherVisible) return;
      values.launcherVisible = visible;
      for (const listener of visibilityListeners) listener(visible);
      return;
    }
    const next = key === 'locale' ? resolve(value) : ['light', 'dark'].includes(value) ? value : 'system';
    if (next === values[key]) return;
    values[key] = next;
    notify();
  }

  async function load(key, fallback) {
    // A late initial read must never override a newer storage event.
    let changed = false;
    platform.watchSetting(key, value => {
      changed = true;
      apply(key, value);
    });
    const initial = await platform.readSetting(key, fallback);
    if (!changed) apply(key, initial);
  }

  system.addEventListener('change', () => {
    if (values.theme === 'system') notify();
  });

  platform.preferences = {
    ready: Promise.allSettled([load('theme', 'system'), load('locale', null), load('launcherVisible', true)]),
    get locale() { return values.locale; },
    get theme() { return values.theme; },
    get scheme() { return values.theme === 'system' ? (system.matches ? 'dark' : 'light') : values.theme; },
    watchLauncherVisible(listener) {
      visibilityListeners.add(listener);
      if (values.launcherVisible !== undefined) listener(values.launcherVisible);
    },
    subscribe(listener) {
      listeners.add(listener);
      listener();
    },
    async save(key, value) {
      await platform.writeSetting(key, value);
      apply(key, value);
    },
  };
})();
