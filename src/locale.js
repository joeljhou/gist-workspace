// Shared by the MV3 worker, content scripts and userscript.
(() => {
  'use strict';

  function resolve(value) {
    if (value === 'zh-CN' || value === 'en') return value;
    const language = globalThis.chrome?.i18n?.getUILanguage?.() || navigator.language || 'zh-CN';
    return /^zh\b/i.test(language) ? 'zh-CN' : 'en';
  }

  const menus = {
    'zh-CN': {
      name: 'Gist 工作台', open: '打开 Gist 工作台', close: '显示原网页',
      hide: '隐藏 Gist 悬浮球', show: '显示 Gist 悬浮球', selection: '从选区创建 Gist', create: '创建 Gist',
    },
    en: {
      name: 'Gist Workspace', open: 'Open Gist Workspace', close: 'Show original page',
      hide: 'Hide Gist floating orb', show: 'Show Gist floating orb', selection: 'Create Gist from selection', create: 'Create Gist',
    },
  };
  globalThis.gistWorkspaceLocale = { resolve, menus };
})();
