(() => {
  'use strict';

  const selectionPrefix = 'gist-workspace-selection:';
  const selectionLifetime = 120_000;
  const allowedRawHosts = new Set(['gist.github.com', 'gist.githubusercontent.com']);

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

  function validateRawUrl(value, { allowQuery = false } = {}) {
    let parsed;
    try {
      parsed = new URL(String(value || ''));
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
    if (!allowQuery && (parsed.search || parsed.hash)) return null;
    if (!allowedRawHosts.has(parsed.hostname.toLowerCase())) return null;
    const target = parseRawPath(parsed.pathname);
    if (!target) return null;
    return { url: parsed, target };
  }

  function sameRawTarget(left, right) {
    return Boolean(left && right &&
      left.owner === right.owner &&
      left.gistId === right.gistId &&
      left.filename === right.filename);
  }

  function parseResponseHeaders(rawHeaders) {
    const headers = new Headers();
    for (const line of String(rawHeaders || '').split(/\r?\n/)) {
      const colon = line.indexOf(':');
      if (colon <= 0) continue;
      const name = line.slice(0, colon).trim();
      const value = line.slice(colon + 1).trim();
      if (!name) continue;
      try { headers.append(name, value); } catch {}
    }
    return headers;
  }

  function fetchRaw(url, { signal, timeout = 18000 } = {}) {
    const requested = validateRawUrl(url);
    if (!requested) return Promise.reject(new Error('Invalid Gist raw URL'));
    if (signal?.aborted) {
      return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    }
    const ms = Number.isFinite(timeout) && timeout > 0 ? timeout : 18000;
    return new Promise((resolve, reject) => {
      let settled = false;
      let request = null;
      const cleanup = () => { signal?.removeEventListener('abort', onAbort); };
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      };
      const onAbort = () => {
        try { request?.abort?.(); } catch {}
        finish(reject, signal?.reason || new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        request = GM_xmlhttpRequest({
          method: 'GET',
          url: requested.url.href,
          anonymous: true,
          nocache: true,
          timeout: ms,
          onload(response) {
            if (signal?.aborted) {
              finish(reject, signal.reason || new DOMException('Aborted', 'AbortError'));
              return;
            }
            const finalUrl = response.finalUrl || requested.url.href;
            const validated = validateRawUrl(finalUrl, { allowQuery: true });
            if (!validated || !sameRawTarget(requested.target, validated.target)) {
              finish(reject, new Error('Unexpected Gist raw redirect'));
              return;
            }
            const status = Number(response.status) || 0;
            const ok = status >= 200 && status < 300;
            const headers = parseResponseHeaders(response.responseHeaders);
            if (ok && /text\/html/i.test(headers.get('content-type') || '')) {
              finish(reject, new Error('Unexpected HTML raw response'));
              return;
            }
            finish(resolve, {
              ok,
              status,
              url: validated.url.href,
              headers,
              text: ok ? String(response.responseText ?? '') : '',
            });
          },
          onerror() {
            if (signal?.aborted) {
              finish(reject, signal.reason || new DOMException('Aborted', 'AbortError'));
              return;
            }
            finish(reject, new TypeError('Failed to fetch raw file (network error)'));
          },
          ontimeout() {
            finish(reject, new DOMException('Timed out', 'TimeoutError'));
          },
          onabort() {
            finish(reject, signal?.reason || new DOMException('Aborted', 'AbortError'));
          },
        });
      } catch {
        finish(reject, new TypeError('Failed to fetch raw file (network error)'));
      }
    });
  }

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
    fetchRaw,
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
