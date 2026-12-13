(() => {
  'use strict';

  const platform = globalThis.gistWorkspacePlatform;
  const hoverDelayMs = 500;
  const hoverExitGraceMs = 140;
  const launcherStyles = `
.gw-launcher{all:initial;position:fixed;z-index:2147483647;right:8px;top:clamp(49px,var(--gw-top,61vh),calc(100dvh - 97px));width:40px;height:40px;direction:ltr;color:#212620;color-scheme:light;font:13px/1.45 system-ui,-apple-system,"PingFang SC",sans-serif;pointer-events:none;--gw-edge:#e4e8df;--gw-ink:#35431d;--gw-hover:#f5f8ed;--gw-shadow:0 3px 14px #17261114,0 1px 3px #1726110d}
.gw-launcher *, .gw-launcher *::before, .gw-launcher *::after{box-sizing:border-box}
.gw-launcher[hidden],.gw-launcher [hidden]{display:none!important}
.gw-launcher::before{content:"";position:absolute;inset:-44px -3px;pointer-events:none}
.gw-launcher[data-hover-open]:not([data-dragging],[data-orbs-hidden])::before{pointer-events:auto}
.gw-launcher[data-orbs-hidden] .gw-orb{display:none!important}
.gw-launcher button{appearance:none;font:inherit;cursor:pointer;color:inherit}
.gw-launcher button:focus-visible{outline:2px solid #607c29;outline-offset:3px}
.gw-launcher .gw-orb{position:absolute;display:grid;place-items:center;padding:0;right:2px;width:36px;height:36px;border:1px solid var(--gw-edge);border-radius:50%;background:#fff;color:var(--gw-ink);box-shadow:var(--gw-shadow);pointer-events:auto}
.gw-launcher .gw-orb:hover{background:var(--gw-hover);border-color:#d5dfc4}
.gw-launcher .gw-main{top:0;right:0;width:40px;height:40px;touch-action:none}
.gw-main img,.gw-icon-fallback{grid-area:1/1;pointer-events:none}
.gw-main img{width:32px;height:32px;display:block}
.gw-icon-fallback{color:var(--gw-ink);font-size:16px;font-weight:750}
.gw-main[aria-pressed="true"]::before{content:"✓";position:absolute;display:grid;place-items:center;right:-1px;bottom:-1px;width:14px;height:14px;border:1px solid #fff;border-radius:50%;background:#4b8830;color:#fff;font-size:9px;font-weight:750}
.gw-launcher[data-dragging] .gw-main{cursor:grabbing}
.gw-launcher .gw-shortcut{visibility:hidden;opacity:0;pointer-events:none;transform:translateY(var(--gw-rest-offset));transition:opacity 130ms ease,transform 130ms ease,visibility 0s linear 130ms}
.gw-launcher:is([data-hover-open],[data-panel-open],:has(.gw-orb:focus-visible)):not([data-dragging]) .gw-shortcut{visibility:visible;opacity:1;pointer-events:auto;transform:none;transition-delay:0s}
.gw-launcher .gw-create{top:-44px;--gw-rest-offset:4px;font:23px/1 system-ui,sans-serif}
.gw-launcher .gw-settings{top:48px;--gw-rest-offset:-4px}
.gw-slider-icon{position:relative;width:17px;height:14px;border:1px solid currentColor;border-radius:3px;background:linear-gradient(currentColor,currentColor) center 4px/11px 1px no-repeat,linear-gradient(currentColor,currentColor) center 8px/11px 1px no-repeat}
.gw-slider-icon::before,.gw-slider-icon::after{content:"";position:absolute;width:4px;height:4px;border:1px solid currentColor;border-radius:50%;background:#fff}
.gw-slider-icon::before{top:2px;left:4px}.gw-slider-icon::after{top:6px;right:4px}
.gw-orb::after{content:attr(aria-label);position:absolute;right:calc(100% + 9px);top:50%;transform:translateY(-50%);width:max-content;max-width:calc(100vw - 68px);padding:5px 9px;border:1px solid var(--gw-edge);border-radius:7px;background:#fff;color:#212620;box-shadow:var(--gw-shadow);font:12px/1.5 system-ui,-apple-system,sans-serif;pointer-events:none;visibility:hidden;opacity:0;transition:opacity 100ms ease}
.gw-launcher:not([data-panel-open],[data-dragging]) .gw-orb:focus-visible::after,.gw-launcher[data-hover-open]:not([data-panel-open],[data-dragging]) .gw-orb:hover::after{visibility:visible;opacity:1}
.gw-panel{position:absolute;right:calc(100% + 10px);top:var(--gw-panel-top,4px);width:min(256px,calc(100vw - 68px));display:grid;gap:10px;padding:13px;border:1px solid var(--gw-edge);border-radius:13px;background:#fff;box-shadow:0 10px 32px #17261120;pointer-events:auto}
.gw-panel-header{display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:650;font-size:14px}
.gw-panel .gw-dismiss{width:27px;height:27px;border:0;border-radius:6px;background:transparent;color:#525d4a;padding:0;font-size:20px;line-height:1}
.gw-panel .gw-dismiss:hover{background:#eef2e8}
.gw-panel .gw-visibility{display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;width:100%;min-height:39px;padding:7px 9px;border:1px solid var(--gw-edge);border-radius:8px;background:#f6f8f2}
.gw-panel .gw-visibility:hover{background:#eef2e8}
.gw-toggle-track{width:31px;height:18px;flex:none;padding:2px;border-radius:12px;background:#607b2d;display:flex;justify-content:flex-end}
.gw-toggle-track::before{content:"";width:14px;height:14px;border-radius:50%;background:#fff}
.gw-visibility[aria-checked="false"] .gw-toggle-track{justify-content:flex-start;background:#8b9384}
.gw-panel p{margin:0;color:#50594b;font-size:12px}
@media(max-height:230px){.gw-launcher{top:clamp(5px,var(--gw-top,52vh),calc(100dvh - 87px))}.gw-launcher .gw-create{top:2px;right:47px;--gw-rest-offset:0px}.gw-launcher::before{inset:-3px -3px -48px -50px}}
@media(prefers-reduced-motion:reduce){.gw-launcher *,.gw-launcher *::after{transition:none!important}}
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

    let drag;
    let suppressClick = false;
    let position;
    let visible = false;
    let hoverTimer;
    let collapseTimer;

    function resetHover() {
      clearTimeout(hoverTimer);
      clearTimeout(collapseTimer);
      element.removeAttribute('data-hover-open');
    }
    const launcher = control('gw-orb gw-main', '打开 Gist 工作台', event => {
      if (!suppressClick || event.detail === 0) open();
    });
    const icon = node('img');
    icon.alt = '';
    icon.draggable = false;
    const fallback = node('span', 'gw-icon-fallback', '‹/›');
    fallback.hidden = true;
    icon.addEventListener('error', () => { icon.hidden = true; fallback.hidden = false; });
    icon.src = '__GIST_ICON__';
    launcher.append(icon, fallback);

    const createButton = control('gw-orb gw-shortcut gw-create', '创建 Gist', create, '+');
    const panel = node('section', 'gw-panel');
    panel.id = 'gw-control-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '控制面板');
    const settings = control('gw-orb gw-shortcut gw-settings', '控制面板', () => showPanel(panel.hidden));
    settings.setAttribute('aria-expanded', 'false');
    settings.setAttribute('aria-controls', panel.id);
    settings.append(node('span', 'gw-slider-icon'));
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
      if (event.pointerType === 'touch' || !visible || drag || element.hasAttribute('data-hover-open')) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (visible && !drag && launcher.matches(':hover')) element.setAttribute('data-hover-open', '');
      }, hoverDelayMs);
    });
    element.addEventListener('pointerenter', event => {
      clearTimeout(collapseTimer);
      // Preserve the shortcut hit area when keyboard focus gives way to a pointer click.
      if (event.pointerType !== 'touch' && element.querySelector('.gw-orb:focus-visible')) {
        clearTimeout(hoverTimer);
        element.setAttribute('data-hover-open', '');
      }
    }, { capture: true });
    element.addEventListener('pointerleave', () => {
      clearTimeout(hoverTimer);
      clearTimeout(collapseTimer);
      if (element.hasAttribute('data-hover-open')) collapseTimer = setTimeout(resetHover, hoverExitGraceMs);
    });

    function placePanel() {
      const top = element.getBoundingClientRect().top;
      const max = window.innerHeight - top - panel.offsetHeight - 8;
      panel.style.setProperty('--gw-panel-top', Math.max(8 - top, Math.min(4, max)) + 'px');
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
      if (!panel.hidden && !event.composedPath().includes(element)) showPanel(false);
    }, true);
    window.addEventListener('resize', () => { if (!panel.hidden) placePanel(); });

    function place(next) {
      if (Number.isFinite(next)) element.style.setProperty('--gw-top', Math.max(0, Math.min(1, next)) * 100 + 'dvh');
      else element.style.removeProperty('--gw-top');
    }

    launcher.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || drag) return;
      resetHover();
      drag = { id: event.pointerId, startY: event.clientY, top: element.getBoundingClientRect().top };
      suppressClick = false;
      launcher.setPointerCapture(event.pointerId);
    });
    launcher.addEventListener('pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const offset = event.clientY - drag.startY;
      if (!suppressClick && Math.abs(offset) < 5) return;
      suppressClick = true;
      element.setAttribute('data-dragging', '');
      let next = (drag.top + offset) / Math.max(1, window.innerHeight);
      next = Math.max(0, Math.min(1, next));
      drag.position = next;
      place(next);
    });

    function finishDrag(event) {
      if (drag?.id !== event.pointerId) return;
      const next = drag.position;
      drag = undefined;
      element.removeAttribute('data-dragging');
      if (event.type === 'pointerup' && next !== undefined) {
        position = next;
        void platform.writeSetting('launcherPosition', next);
      }
      place(position);
    }

    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) launcher.addEventListener(event, finishDrag);

    function setVisible(next) {
      visible = next !== false;
      if (!visible) resetHover();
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
      if (!drag) place(position);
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
