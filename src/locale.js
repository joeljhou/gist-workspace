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
  const listing = {
    changed: ['GitHub 账号已变更或已退出，请刷新页面。', 'Your GitHub account changed or signed out. Reload this page.'],
    unexpected: ['GitHub 返回了意外的页面。', 'GitHub returned an unexpected page.'],
    unverified: ['GitHub 返回的状态未更新，请到 GitHub 原页面确认。', 'GitHub did not reflect the change. Check the original Gist.'],
    limited: seconds => [`GitHub 请求受限（HTTP 429），${seconds} 秒后可重试。`, `GitHub rate limit (HTTP 429). Retry after ${seconds}s.`],
    denied: status => [`GitHub 拒绝了请求（HTTP ${status}），请检查登录状态和权限。`, `GitHub denied the request (HTTP ${status}). Check your sign-in and permissions.`],
    incomplete: ['语言未完整', 'Incomplete languages'],
    missingFiles: ['GitHub 未返回完整的文件列表。', 'GitHub did not return the full file list.'],
    repeatedPage: ['GitHub 返回了重复的分页链接，列表尚未读取完整。', 'GitHub returned a repeated page link. Some Gists may be missing.'],
    retry: ['重试', 'Retry'],
    retryAll: ['重试失败项', 'Retry failed'],
    load: count => [`补齐剩余 ${count} 条`, `Load ${count} remaining`],
    displayPending: ['正在读取操作和评论…', 'Loading actions and comments…'],
    displayFailed: ['操作和评论未能加载。', 'Actions and comments could not be loaded.'],
    editFailed: ['编辑源未能加载，当前仅显示网页预览。', 'The edit source could not be loaded. Showing the page preview only.'],
    rawFailed: ['这个文件的 Raw 未能加载。', 'Raw content for this file could not be loaded.'],
    loadFiles: count => [`加载其余 ${count} 个文件`, `Load ${count} remaining files`],
    resume: ['继续加载', 'Resume loading'],
    filterPage: (page, total) => [`正在筛选第 ${page}/${total} 页`, `Filtering page ${page} of ${total}`],
    cancelFilter: ['取消筛选', 'Cancel filtering'],
    progress(pending, failed) {
      return [
        '语言 · ' + [pending && `待补全 ${pending} 条`, failed && `失败 ${failed} 条`].filter(Boolean).join('，'),
        'Languages · ' + [pending && `${pending} pending`, failed && `${failed} failed`].filter(Boolean).join(', '),
      ];
    },
  };
  globalThis.gistWorkspaceLocale = { resolve, menus, listing };
})();
