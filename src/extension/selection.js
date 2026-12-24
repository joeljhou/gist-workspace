(() => {
  'use strict';

  let atMenu;
  window.addEventListener('contextmenu', event => {
    if (event.isTrusted) atMenu = globalThis.gistWorkspaceSelection(event.composedPath()[0]);
  }, true);

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'gist:take-menu-selection') return;
    respond({ text: atMenu === undefined ? globalThis.gistWorkspaceSelection() : atMenu });
    atMenu = undefined;
  });
})();
