(() => {
  'use strict';

  let rawRequestCounter = 0;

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

  function extractRawPath(url) {
    let parsed;
    try {
      parsed = new URL(String(url || ''), 'https://gist.github.com');
    } catch {
      return null;
    }
    if (parsed.origin !== 'https://gist.github.com' || parsed.username || parsed.password || parsed.port) return null;
    if (parsed.search || parsed.hash) return null;
    if (!parseRawPath(parsed.pathname)) return null;
    return parsed.pathname;
  }

  function fetchRaw(url, { signal, timeout = 18000 } = {}) {
    const rawPath = extractRawPath(url);
    if (!rawPath) return Promise.reject(new Error('Invalid Gist raw URL'));
    if (signal?.aborted) {
      return Promise.reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    }
    const requestId = typeof crypto?.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'raw-' + Date.now() + '-' + (++rawRequestCounter);
    const ms = Number.isFinite(timeout) && timeout > 0 ? timeout : 18000;
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => { signal?.removeEventListener('abort', onAbort); };
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      };
      const onAbort = () => {
        void chrome.runtime.sendMessage({ type: 'gist:cancel-raw', requestId }).catch(() => {});
        finish(reject, signal?.reason || new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      chrome.runtime.sendMessage({
        type: 'gist:fetch-raw',
        requestId,
        path: rawPath,
        timeout: ms,
      }).then(response => {
        if (signal?.aborted) {
          finish(reject, signal.reason || new DOMException('Aborted', 'AbortError'));
          return;
        }
        if (!response || typeof response !== 'object') {
          finish(reject, new TypeError('Failed to fetch raw file (network error)'));
          return;
        }
        if (response.error === 'timeout') {
          finish(reject, new DOMException('Timed out', 'TimeoutError'));
          return;
        }
        if (response.error === 'aborted') {
          finish(reject, signal?.reason || new DOMException('Aborted', 'AbortError'));
          return;
        }
        if (response.error === 'network') {
          finish(reject, new TypeError('Failed to fetch raw file (network error)'));
          return;
        }
        if (response.error) {
          finish(reject, new Error('Unexpected Gist raw response'));
          return;
        }
        const headers = new Headers();
        if (response.contentType) headers.set('Content-Type', String(response.contentType));
        if (response.retryAfter) headers.set('Retry-After', String(response.retryAfter));
        finish(resolve, {
          ok: Boolean(response.ok),
          status: Number(response.status) || 0,
          url: String(response.url || ''),
          headers,
          text: String(response.text ?? ''),
        });
      }, () => {
        if (signal?.aborted) {
          finish(reject, signal.reason || new DOMException('Aborted', 'AbortError'));
          return;
        }
        finish(reject, new TypeError('Failed to fetch raw file (network error)'));
      });
    });
  }

  globalThis.gistWorkspacePlatform = {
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
    fetchRaw,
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
