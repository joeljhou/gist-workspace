(() => {
  'use strict';

  const platform = globalThis.gistWorkspacePlatform;
  const hoverDelayMs = 500;
  const hoverExitGraceMs = 160;
  const touchExitGraceMs = 3000;
  const dragThreshold = 6;
  const orbSize = 36;
  const launcherStyles = `
.gw-launcher{all:initial;position:fixed;z-index:2147483647;right:0;top:clamp(54px,var(--gw-top,335px),calc(100dvh - 90px));width:41px;height:${orbSize}px;direction:ltr;color:#333;color-scheme:light;font:13px/1.45 system-ui,-apple-system,"PingFang SC",sans-serif;pointer-events:none;--gw-brand:#e6ff50;--gw-brand-ink:#171b0c;--gw-accent:#607b2d;--gw-tint:#f1f5e8;--gw-orb-size:${orbSize}px;--gw-orb-shadow:0 0 0 1px #171b0c0a,0 2px 8px #171b0c12}
.gw-launcher *, .gw-launcher *::before, .gw-launcher *::after{box-sizing:border-box}
.gw-launcher[hidden],.gw-launcher [hidden]{display:none!important}
.gw-launcher::before{content:"";position:absolute;inset:-46px 0;pointer-events:none}
.gw-launcher[data-hover-open]:not([data-orbs-hidden])::before{pointer-events:auto}
.gw-launcher[data-orbs-hidden] .gw-orb{display:none!important}
.gw-launcher button{appearance:none;font:inherit;cursor:pointer;color:inherit}
.gw-launcher button:focus-visible{outline:2px solid var(--gw-accent);outline-offset:-2px}
.gw-launcher .gw-orb{position:absolute;display:grid;place-items:center;width:var(--gw-orb-size);height:var(--gw-orb-size);padding:0;border:0;border-radius:50%;background:#fff;color:var(--gw-accent);box-shadow:var(--gw-orb-shadow)}
.gw-launcher .gw-main{top:0;right:0;width:100%;padding-right:3px;border-radius:36px 0 0 36px;opacity:.7;transition:opacity 250ms ease-out;pointer-events:auto;touch-action:none;user-select:none;--gw-tooltip-delay:800ms}
.gw-launcher:is([data-hover-open],[data-panel-open],[data-pressing]) .gw-main,.gw-main:focus-visible{opacity:1}
@media(hover:hover){.gw-main:hover{opacity:1}}
.gw-main img,.gw-icon-fallback{grid-area:1/1;pointer-events:none}
.gw-main img{width:28px;height:28px;display:block}
.gw-icon-fallback{font-size:16px;font-weight:750}
.gw-active-mark{
  display:none;
  position:absolute;
  right:7px;
  bottom:4px;
  width:11px;
  height:11px;
  border-radius:50%;
  background:#68cd52;
  pointer-events:none;
}
.gw-main[aria-pressed="true"] .gw-active-mark{display:block}
.gw-active-mark::before{
  content:"";
  position:absolute;
  inset:0;
  background:#fff;
  clip-path:polygon(13% 53%,21% 47%,38% 60%,81% 23%,86% 29%,43% 83%);
}
.gw-launcher[data-dragging]{right:auto;left:0;top:0;width:var(--gw-orb-size);transform:translate3d(var(--gw-drag-x),var(--gw-drag-y),0)}
.gw-launcher[data-dragging] .gw-main{padding:0;border-radius:50%;cursor:grabbing;opacity:1;transition:none}
.gw-launcher[data-dragging] .gw-active-mark{right:2px;bottom:2px}
.gw-launcher[data-dragging] .gw-shortcut{visibility:hidden;transition:none}
.gw-launcher .gw-shortcut{right:4px;visibility:hidden;opacity:0;pointer-events:none;transform:translateX(-5px);transition:opacity 110ms cubic-bezier(.4,0,1,1),transform 110ms ease-in,visibility 0s linear 110ms;--gw-tooltip-delay:300ms}
.gw-launcher:is([data-hover-open],[data-panel-open],:has(.gw-orb:focus-visible)):not([data-dragging]) .gw-shortcut{visibility:visible;opacity:1;pointer-events:auto;transform:none;transition:opacity 280ms cubic-bezier(.16,1,.3,1),transform 250ms ease-out}
.gw-launcher .gw-create{top:-46px}
.gw-launcher .gw-settings{top:46px}
.gw-shortcut::before{content:"";position:absolute;inset:2px;border-radius:50%;transition:background-color 150ms ease;pointer-events:none}
.gw-shortcut:hover::before{background:var(--gw-tint)}
.gw-shortcut-icon{
  position:relative;
  display:grid;
  place-items:center;
  width:20px;
  height:20px;
  border-radius:50%;
  background:var(--gw-brand);
  color:var(--gw-brand-ink);
  pointer-events:none;
}
.gw-plus-icon::before,.gw-plus-icon::after{content:"";grid-area:1/1;width:10px;height:2px;border-radius:1px;background:currentColor}
.gw-plus-icon::after{transform:rotate(90deg)}
.gw-slider-icon{align-content:center;gap:4px}
.gw-slider-icon > span{position:relative;width:12px;height:2px;border-radius:1px;background:currentColor}
.gw-slider-icon > span::before{
  content:"";
  position:absolute;
  top:50%;
  left:var(--gw-slider-thumb);
  width:5px;
  height:5px;
  transform:translateY(-50%);
  border:1.5px solid currentColor;
  border-radius:50%;
  background:var(--gw-brand);
}
.gw-slider-icon > span:first-child{--gw-slider-thumb:1px}
.gw-slider-icon > span:last-child{--gw-slider-thumb:6px}
.gw-orb::after{content:attr(aria-label);position:absolute;right:calc(100% + 8px);top:50%;transform:translateY(-50%);width:max-content;max-width:max(0px,calc(100vw - 58px));padding:4px min(9px,4vw);border-radius:6px;background:#292b25;color:#fff;font:12px/1.5 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere;pointer-events:none;visibility:hidden;opacity:0}
.gw-launcher:not([data-panel-open],[data-pressing]) .gw-orb:focus-visible::after{visibility:visible;opacity:1}
@media(hover:hover){.gw-launcher:not([data-panel-open],[data-pressing]) .gw-orb:hover::after{visibility:visible;opacity:1;transition:visibility 0s var(--gw-tooltip-delay),opacity 0s var(--gw-tooltip-delay)}}
.gw-panel{position:absolute;right:65px;top:var(--gw-panel-top,0px);width:min(256px,calc(100vw - 73px));max-height:calc(100dvh - 16px);overflow:auto;display:grid;gap:10px;padding:14px;border-radius:20px;background:#fff;box-shadow:2px 10px 24px #0e121614;pointer-events:auto}
.gw-panel-header{display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:650;font-size:14px}
.gw-panel .gw-dismiss{width:27px;height:27px;border:0;border-radius:50%;background:transparent;color:#666;padding:0;font-size:20px;line-height:1}
.gw-panel .gw-dismiss:hover{background:#f3f5f6}
.gw-panel .gw-visibility{display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;width:100%;min-height:39px;padding:7px 9px;border:0;border-radius:8px;background:#f6f8f9}
.gw-panel .gw-visibility:hover{background:#edf1f2}
.gw-toggle-track{width:31px;height:18px;flex:none;padding:2px;border-radius:12px;background:var(--gw-accent);display:flex;justify-content:flex-end}
.gw-toggle-track::before{content:"";width:14px;height:14px;border-radius:50%;background:#fff}
.gw-visibility[aria-checked="false"] .gw-toggle-track{justify-content:flex-start;background:#8c8c8c}
.gw-panel p{margin:0;color:#666;font-size:12px}
@media(max-height:160px){.gw-launcher:not([data-dragging]){top:clamp(0px,var(--gw-top,50dvh),calc(100dvh - 36px))}.gw-launcher .gw-create{top:0;right:51px}.gw-launcher .gw-settings{top:0;right:97px}.gw-launcher::before{inset:0 0 0 -92px}}
@media(max-width:550px){
  .gw-launcher{
    --gw-orb-size:44px;
    right:env(safe-area-inset-right);width:var(--gw-orb-size);height:var(--gw-orb-size);
    -webkit-text-size-adjust:100%;text-size-adjust:100%;
  }
  .gw-launcher .gw-orb{isolation:isolate;background:transparent;box-shadow:none}
  .gw-launcher .gw-orb::before{
    content:"";position:absolute;inset:8px;z-index:-1;border-radius:50%;
    background:#fff;box-shadow:var(--gw-orb-shadow);pointer-events:none;
  }
  .gw-launcher:not([data-dragging],[data-inline]) .gw-main{padding:0 0 0 10px}
  .gw-launcher:not([data-dragging],[data-inline]) .gw-main::before{inset-inline:14px 0;border-radius:24px 0 0 24px}
  .gw-launcher .gw-main img{width:20px;height:20px}
  .gw-launcher .gw-icon-fallback{font-size:13px}
  .gw-launcher .gw-active-mark{width:8px;height:8px;right:8px;bottom:8px}
  .gw-launcher:not([data-dragging],[data-inline]) .gw-active-mark{right:2px}
  .gw-launcher .gw-shortcut{right:0}
  .gw-launcher .gw-shortcut:hover::before{background:var(--gw-tint)}
  .gw-shortcut-icon{width:17px;height:17px}
  .gw-panel{width:min(244px,calc(100vw - 66px));right:52px;gap:6px;padding:8px;border-radius:12px}
  .gw-panel .gw-dismiss{width:44px;height:44px}
  .gw-panel .gw-visibility{min-height:44px}
  .gw-launcher[data-inline]{
    position:relative;flex:none;inset:auto;transform:none;
  }
  .gw-launcher[data-inline][data-orbs-hidden]{width:0}
  .gw-launcher[data-inline]::before{inset:0 0 -44px -44px}
  .gw-launcher[data-inline] .gw-main{padding:0;border-radius:50%;touch-action:manipulation}
  .gw-launcher[data-inline] .gw-create{top:100%;right:0}
  .gw-launcher[data-inline] .gw-settings{top:100%;right:100%}
  .gw-launcher[data-inline] .gw-panel{
    right:0;top:calc(200% + 2px);
    max-height:calc(100dvh - 108px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
  }
}
@media(max-width:550px) and (max-height:160px){
  .gw-launcher:not([data-dragging],[data-inline]){top:clamp(0px,var(--gw-top,50dvh),calc(100dvh - 44px))}
  .gw-launcher:not([data-inline]) .gw-create{right:51px}
  .gw-launcher:not([data-inline]) .gw-settings{right:97px}
}
@media(prefers-reduced-motion:reduce){.gw-launcher .gw-main,.gw-launcher .gw-shortcut,.gw-shortcut::before{transition:none!important}}
`;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function control(className, label, handler, text) {
    const button = node('button', className, text);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.addEventListener('click', event => {
      if (event.isTrusted) handler(event);
    });
    return button;
  }

  function mount(root, { open, create }) {
    const style = new CSSStyleSheet();
    style.replaceSync(launcherStyles);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, style];
    const element = node('div', 'gw-launcher');
    element.hidden = true;
    element.addEventListener('click', event => event.stopPropagation());

    let press;
    let suppressClick = false;
    let position;
    let visible = false;
    let hoverTimer;
    let collapseTimer;
    let longPressTimer;

    function resetHover() {
      clearTimeout(hoverTimer);
      clearTimeout(collapseTimer);
      element.removeAttribute('data-hover-open');
    }
    function collapseAfter(delay) {
      clearTimeout(collapseTimer);
      collapseTimer = setTimeout(resetHover, delay);
    }
    const launcher = control('gw-orb gw-main', '打开 Gist 工作台', event => {
      if (suppressClick && event.detail !== 0) return;
      resetHover();
      open();
    });
    const icon = node('img');
    icon.alt = '';
    icon.draggable = false;
    const fallback = node('span', 'gw-icon-fallback', '‹/›');
    fallback.hidden = true;
    icon.addEventListener('error', () => { icon.hidden = true; fallback.hidden = false; });
    icon.src = '__GIST_ICON__';
    const activeMark = node('span', 'gw-active-mark');
    activeMark.setAttribute('aria-hidden', 'true');
    launcher.append(icon, fallback, activeMark);

    const createButton = control('gw-orb gw-shortcut gw-create', '创建 Gist', () => {
      resetHover();
      create();
    });
    createButton.append(node('span', 'gw-shortcut-icon gw-plus-icon'));
    const panel = node('section', 'gw-panel');
    panel.id = 'gw-control-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '控制面板');
    const settings = control('gw-orb gw-shortcut gw-settings', '控制面板', () => showPanel(panel.hidden));
    settings.setAttribute('aria-expanded', 'false');
    settings.setAttribute('aria-controls', panel.id);
    const settingsIcon = node('span', 'gw-shortcut-icon gw-slider-icon');
    settingsIcon.append(node('span'), node('span'));
    settings.append(settingsIcon);
    const panelHeader = node('div', 'gw-panel-header');
    panelHeader.append(node('span', '', '控制面板'), control('gw-dismiss', '关闭控制面板', () => showPanel(false, { focus: true }), '×'));
    const visibility = control('gw-visibility', '显示悬浮球', async () => {
      await platform.writeSetting('launcherVisible', !visible);
    });
    visibility.setAttribute('role', 'switch');
    visibility.setAttribute('aria-checked', 'true');
    visibility.append(node('span', '', '显示悬浮球'), node('span', 'gw-toggle-track'));
    panel.append(panelHeader, visibility, node('p', '', '隐藏后，可在浏览器工具栏的扩展菜单中选择「显示 Gist 悬浮球」。'));
    element.append(launcher, createButton, settings, panel);
    root.append(element);

    launcher.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch' || !visible || press || element.hasAttribute('data-hover-open')) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (visible && !press && launcher.matches(':hover')) element.setAttribute('data-hover-open', '');
      }, hoverDelayMs);
    });
    element.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch' || press) return;
      clearTimeout(collapseTimer);
      // Preserve the shortcut hit area when keyboard focus gives way to a pointer click.
      if (element.querySelector('.gw-orb:focus-visible')) {
        clearTimeout(hoverTimer);
        element.setAttribute('data-hover-open', '');
      }
    }, { capture: true });
    element.addEventListener('pointerleave', event => {
      if (event.pointerType === 'touch') return;
      clearTimeout(hoverTimer);
      if (element.hasAttribute('data-hover-open')) collapseAfter(hoverExitGraceMs);
    });

    function placePanel() {
      if (element.hasAttribute('data-inline')) return;
      const top = element.getBoundingClientRect().top;
      const max = window.innerHeight - top - panel.offsetHeight - 8;
      panel.style.setProperty('--gw-panel-top', Math.max(8 - top, Math.min(0, max)) + 'px');
    }

    function showPanel(show, { focus = false } = {}) {
      panel.hidden = !show;
      settings.setAttribute('aria-expanded', String(show));
      element.toggleAttribute('data-panel-open', show);
      element.hidden = !visible && !show;
      if (show) {
        placePanel();
        visibility.focus({ preventScroll: true });
      }
      else if (focus && visible) settings.focus({ preventScroll: true });
    }

    element.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || panel.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      showPanel(false, { focus: true });
    });
    window.addEventListener('pointerdown', event => {
      if (event.composedPath().includes(element)) return;
      if (!panel.hidden) showPanel(false);
      if (event.pointerType === 'touch') resetHover();
    }, true);
    window.addEventListener('resize', () => { if (!panel.hidden) placePanel(); });

    function place(next) {
      if (Number.isFinite(next)) element.style.setProperty('--gw-top', Math.max(0, Math.min(1, next)) * 100 + 'dvh');
      else element.style.removeProperty('--gw-top');
    }

    launcher.addEventListener('pointerdown', event => {
      if (!event.isTrusted || !event.isPrimary || event.button !== 0 || press) return;
      clearTimeout(hoverTimer);
      clearTimeout(collapseTimer);
      press = { id: event.pointerId, startX: event.clientX, startY: event.clientY };
      suppressClick = false;
      element.setAttribute('data-pressing', '');
      launcher.setPointerCapture(event.pointerId);
      if (event.pointerType === 'touch') {
        longPressTimer = setTimeout(() => {
          press.longPressed = true;
          suppressClick = true;
          element.setAttribute('data-hover-open', '');
        }, hoverDelayMs);
      }
    });
    launcher.addEventListener('contextmenu', event => {
      if (event.pointerType === 'touch') event.preventDefault();
    });
    launcher.addEventListener('pointermove', event => {
      if (press?.id !== event.pointerId || press.longPressed || element.hasAttribute('data-inline')) return;
      if (press.position === undefined) {
        if (Math.abs(event.clientX - press.startX) <= dragThreshold && Math.abs(event.clientY - press.startY) <= dragThreshold) return;
        clearTimeout(longPressTimer);
        resetHover();
        if (!panel.hidden) showPanel(false);
        suppressClick = true;
        element.setAttribute('data-dragging', '');
      }
      const size = element.offsetHeight;
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      const x = Math.max(0, Math.min(width - size, event.clientX - size / 2));
      const y = Math.max(0, Math.min(height - size, event.clientY - size / 2));
      press.position = y / Math.max(1, height);
      element.style.setProperty('--gw-drag-x', x + 'px');
      element.style.setProperty('--gw-drag-y', y + 'px');
    });

    function finishPress(commit) {
      const { position: next, longPressed } = press;
      press = undefined;
      clearTimeout(longPressTimer);
      element.removeAttribute('data-pressing');
      element.removeAttribute('data-dragging');
      element.style.removeProperty('--gw-drag-x');
      element.style.removeProperty('--gw-drag-y');
      if (commit && next !== undefined) {
        position = next;
        void platform.writeSetting('launcherPosition', next);
      }
      place(position);
      if (commit && longPressed) collapseAfter(touchExitGraceMs);
      if (!commit) resetHover();
    }

    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      launcher.addEventListener(type, event => {
        if (press?.id === event.pointerId) finishPress(type === 'pointerup');
      });
    }

    function setVisible(next) {
      visible = next !== false;
      if (!visible) {
        if (press) finishPress(false);
        else resetHover();
      }
      element.toggleAttribute('data-orbs-hidden', !visible);
      visibility.setAttribute('aria-checked', String(visible));
      element.hidden = !visible && panel.hidden;
    }

    function watchSetting(key, fallback, apply) {
      let changed = false;
      platform.watchSetting(key, value => {
        changed = true;
        apply(value === undefined ? fallback : value);
      });
      Promise.resolve(platform.readSetting(key, fallback)).then(value => {
        if (!changed) apply(value);
      });
    }

    watchSetting('launcherVisible', true, setVisible);
    watchSetting('launcherPosition', null, value => {
      position = value;
      if (!press) place(position);
    });

    return {
      element,
      focus() { if (visible && !element.hidden) launcher.focus({ preventScroll: true }); },
      setOpen(active) {
        resetHover();
        showPanel(false);
        launcher.setAttribute('aria-label', active ? '关闭 Gist 工作台' : '打开 Gist 工作台');
        launcher.setAttribute('aria-pressed', String(active));
      },
    };
  }

  globalThis.gistWorkspaceLauncher = { mount };
  const usableGist = location.origin === 'https://gist.github.com' && !/\/(?:raw|archive)(?:\/|$)/.test(location.pathname);
  if (usableGist || document.contentType !== 'text/html') return;
  const host = node('div');
  host.id = 'gist-workspace-launcher';
  const root = host.attachShadow({ mode: 'open' });
  document.documentElement.append(host);
  mount(root, {
    open: () => platform.open('library'),
    create: () => platform.open('create'),
  }).setOpen(false);
  platform.connectWorkspace(null);
})();
