(() => {
  'use strict';

  const platform = globalThis.gistWorkspacePlatform;
  const { preferences } = platform;
  const { menus } = globalThis.gistWorkspaceLocale;
  const hoverDelayMs = 500;
  const hoverExitGraceMs = 160;
  const touchExitGraceMs = 3000;
  const dragThreshold = 6;
  const orbSize = 36;
  const compactLayout = matchMedia('(max-width:550px)');
  const launcherStyles = `
:host([data-theme="light"]){color-scheme:light}
:host([data-theme="dark"]){color-scheme:dark}
.gw-viewport{
  all:initial;color-scheme:inherit;position:fixed;inset:0;z-index:2147483647;pointer-events:none;
  padding:max(4px,env(safe-area-inset-top)) max(4px,env(safe-area-inset-right))
    max(4px,env(safe-area-inset-bottom)) max(4px,env(safe-area-inset-left));
}
.gw-launcher{
  all:initial;position:absolute;right:4px;left:var(--gw-x,auto);top:var(--gw-y,50%);
  width:var(--gw-orb-size);height:var(--gw-orb-size);direction:ltr;pointer-events:none;
  color:var(--gw-ink);color-scheme:inherit;font:13px/1.45 system-ui,-apple-system,"PingFang SC",sans-serif;
  --gw-orb-size:${orbSize}px;--gw-shortcut-gap:10px;--gw-step:calc(var(--gw-orb-size) + var(--gw-shortcut-gap));
  --gw-orb-shadow:0 0 0 1px #171b0c0a,0 2px 8px #171b0c12;
  --gw-create-y:calc(-1 * var(--gw-step));--gw-settings-y:var(--gw-step);
  --gw-bridge-top:calc(-1 * var(--gw-step));--gw-bridge-bottom:calc(-1 * var(--gw-step));
  --gw-inward:-1;
}
.gw-launcher,.gw-panel,.gw-preferences{
  --gw-brand:#e6ff50;--gw-brand-ink:#171b0c;--gw-accent:#486015;--gw-tint:#eaf3d1;
  --gw-paper:#fff;--gw-ink:#181c14;--gw-muted:#57604f;--gw-line:#d8ddd0;--gw-bar:#eef1e8;
  --gw-shadow:0 10px 36px #1b31161c,0 2px 6px #1b31160a;--gw-tip:#292b25;--gw-tip-ink:white;
}
:host([data-theme="dark"]) :is(.gw-launcher,.gw-panel,.gw-preferences){
  --gw-accent:#e4ff56;--gw-tint:#2b341b;--gw-paper:#181a18;--gw-ink:#eff1eb;
  --gw-muted:#aeb4a8;--gw-line:#343831;--gw-bar:#20221f;--gw-shadow:0 14px 36px #0008;
  --gw-orb-shadow:0 0 0 1px #454b40,0 2px 8px #0006;--gw-tip:#eff1eb;--gw-tip-ink:#181a18;
}
.gw-launcher[data-edge="left"]{--gw-inward:1}
.gw-launcher[data-shortcuts="below"]{
  --gw-create-y:var(--gw-step);--gw-settings-y:calc(2 * var(--gw-step));
  --gw-bridge-top:0px;--gw-bridge-bottom:calc(-2 * var(--gw-step));
}
.gw-launcher[data-shortcuts="above"]{
  --gw-create-y:calc(-2 * var(--gw-step));--gw-settings-y:calc(-1 * var(--gw-step));
  --gw-bridge-top:calc(-2 * var(--gw-step));--gw-bridge-bottom:0px;
}
.gw-launcher[data-shortcuts="inward"]{
  --gw-create-y:0px;--gw-settings-y:0px;
  --gw-create-x:calc(var(--gw-step) * var(--gw-inward));--gw-settings-x:calc(2 * var(--gw-step) * var(--gw-inward));
  --gw-bridge-top:0px;--gw-bridge-bottom:0px;
}
.gw-launcher[data-shortcuts="inward"][data-edge="left"]{--gw-bridge-right:calc(-2 * var(--gw-step))}
.gw-launcher[data-shortcuts="inward"][data-edge="right"]{--gw-bridge-left:calc(-2 * var(--gw-step))}
.gw-panel,:is(.gw-launcher,.gw-panel) *,:is(.gw-launcher,.gw-panel) *::before,:is(.gw-launcher,.gw-panel) *::after{box-sizing:border-box}
.gw-launcher[hidden],.gw-launcher [hidden],.gw-panel[hidden],.gw-panel [hidden]{display:none!important}
.gw-launcher::before{content:"";position:absolute;inset:var(--gw-bridge-top) var(--gw-bridge-right,0px) var(--gw-bridge-bottom) var(--gw-bridge-left,0px);pointer-events:none}
.gw-launcher[data-hover-open]:not([data-orbs-hidden])::before{pointer-events:auto}
.gw-launcher[data-orbs-hidden] .gw-orb{display:none!important}
:is(.gw-launcher,.gw-panel) button{appearance:none;font:inherit;cursor:pointer;color:inherit}
:is(.gw-launcher,.gw-panel) button:focus-visible{outline:2px solid var(--gw-accent);outline-offset:-2px}
.gw-launcher .gw-orb{position:absolute;display:grid;place-items:center;width:var(--gw-orb-size);height:var(--gw-orb-size);padding:0;border:0;border-radius:50%;background:var(--gw-paper);color:var(--gw-accent);box-shadow:var(--gw-orb-shadow)}
.gw-launcher .gw-main{top:0;left:0;opacity:.86;transition:opacity 250ms ease-out;pointer-events:auto;touch-action:none;user-select:none;--gw-tooltip-delay:800ms}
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
.gw-launcher[data-dragging] .gw-main{cursor:grabbing;opacity:1;transition:none}
.gw-launcher[data-dragging] .gw-active-mark{right:2px;bottom:2px}
.gw-launcher[data-dragging] .gw-shortcut{visibility:hidden;transition:none}
.gw-launcher .gw-shortcut{visibility:hidden;opacity:0;pointer-events:none;transform:translateX(-5px);transition:opacity 110ms cubic-bezier(.4,0,1,1),transform 110ms ease-in,visibility 0s linear 110ms;--gw-tooltip-delay:300ms}
.gw-launcher:is([data-hover-open],[data-panel-open],:has(.gw-orb:focus-visible):not([data-focus-collapsed])):not([data-dragging]) .gw-shortcut{visibility:visible;opacity:1;pointer-events:auto;transform:none;transition:opacity 280ms cubic-bezier(.16,1,.3,1),transform 250ms ease-out}
.gw-launcher .gw-create{top:var(--gw-create-y);left:var(--gw-create-x,0px)}
.gw-launcher .gw-settings{top:var(--gw-settings-y);left:var(--gw-settings-x,0px)}
.gw-launcher .gw-collapse{display:none}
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
.gw-orb::after{content:attr(aria-label);position:absolute;right:calc(100% + 8px);top:50%;transform:translateY(-50%);width:max-content;max-width:max(0px,calc(100vw - 58px));padding:4px min(9px,4vw);border-radius:6px;background:var(--gw-tip);color:var(--gw-tip-ink);font:12px/1.5 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere;pointer-events:none;visibility:hidden;opacity:0}
.gw-launcher[data-edge="left"] .gw-orb::after{right:auto;left:calc(100% + 8px)}
.gw-launcher:not([data-panel-open],[data-pressing]) .gw-orb:focus-visible::after{visibility:visible;opacity:1}
@media(hover:hover){.gw-launcher:not([data-panel-open],[data-pressing]) .gw-orb:hover::after{visibility:visible;opacity:1;transition:visibility 0s var(--gw-tooltip-delay),opacity 0s var(--gw-tooltip-delay)}}
.gw-panel{position:absolute;left:var(--gw-panel-x,0px);top:var(--gw-panel-y,0px);width:min(var(--gw-panel-size,288px),var(--gw-panel-width,100vw));max-height:var(--gw-panel-height,100dvh);overflow:auto;display:grid;gap:10px;padding:14px;border:1px solid var(--gw-line);border-radius:16px;background:var(--gw-paper);box-shadow:var(--gw-shadow);pointer-events:auto;direction:ltr;color:var(--gw-ink);color-scheme:inherit;font:13px/1.45 system-ui,-apple-system,"PingFang SC",sans-serif}
.gw-panel-header{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:32px;font-weight:650;font-size:14px}
.gw-panel .gw-dismiss{width:32px;height:32px;border:0;border-radius:50%;background:transparent;color:var(--gw-muted);padding:0;font-size:20px;line-height:1}
.gw-panel .gw-dismiss:hover{background:var(--gw-bar)}
.gw-panel .gw-visibility{display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left;width:100%;min-height:39px;padding:7px 9px;border:0;border-radius:8px;background:var(--gw-bar)}
.gw-panel .gw-visibility:hover{background:var(--gw-tint)}
.gw-toggle-track{width:31px;height:18px;flex:none;padding:2px;border-radius:12px;background:var(--gw-accent);display:flex;justify-content:flex-end}
.gw-toggle-track::before{content:"";width:14px;height:14px;border-radius:50%;background:#fff}
.gw-visibility[aria-checked="false"] .gw-toggle-track{justify-content:flex-start;background:#8c8c8c}
.gw-visibility[aria-checked="true"] .gw-toggle-track::before{background:var(--gw-paper)}
.gw-preferences{display:grid;gap:10px;color:var(--gw-ink)}
.gw-preferences .gw-options{display:flex;gap:3px;background:var(--gw-bar);padding:3px;border-radius:10px}
.gw-preferences .gw-choice{flex:1;min-width:0;cursor:pointer;background:transparent;color:var(--gw-muted);font:600 13px/1.3 system-ui,sans-serif;padding:6px 4px;min-height:32px;border:1px solid transparent;border-radius:7px}
.gw-preferences .gw-choice:hover{color:var(--gw-accent);background:var(--gw-tint)}
.gw-preferences .gw-choice[aria-pressed="true"]{background:var(--gw-paper);border-color:var(--gw-line);color:var(--gw-accent);box-shadow:0 1px 3px #0001}
.gw-preferences .gw-choice:focus-visible{outline:2px solid var(--gw-accent);outline-offset:-2px}
.gw-preferences .gw-caption{display:block;font-size:12px;color:var(--gw-muted);font-weight:600;margin:0 2px 4px}
.gw-panel p{margin:0;color:var(--gw-muted);font-size:12px}
@media(max-width:550px){
  .gw-viewport[data-workspace-open]{padding-top:calc(var(--nav-height) + 4px + env(safe-area-inset-top))}
  .gw-launcher{
    --gw-orb-size:44px;--gw-shortcut-gap:3px;
    --gw-disc:#fff;--gw-disc-edge:#e9ede5;--gw-disc-accent:#52672c;--gw-disc-hover:#f1f5e8;
    --gw-disc-shadow:0 2px 9px #1925131c;--gw-close-bg:#e7eae4;--gw-close-ink:#4b5245;
    -webkit-text-size-adjust:100%;text-size-adjust:100%;
  }
  :host([data-theme="dark"]) .gw-launcher{
    --gw-disc:#242921;--gw-disc-edge:#424a3c;--gw-disc-accent:#d3ea86;--gw-disc-hover:#354229;
    --gw-disc-shadow:0 2px 9px #0006;--gw-close-bg:#41483d;--gw-close-ink:#f1f4eb;
  }
  .gw-launcher[data-shortcuts="below"]{
    --gw-collapse-y:calc(3 * var(--gw-step));--gw-bridge-bottom:calc(-3 * var(--gw-step));
  }
  .gw-launcher[data-shortcuts="above"]{
    --gw-create-y:calc(-1 * var(--gw-step));--gw-settings-y:calc(-2 * var(--gw-step));
    --gw-collapse-y:calc(-3 * var(--gw-step));--gw-bridge-top:calc(-3 * var(--gw-step));
  }
  .gw-launcher[data-shortcuts="split"]{
    --gw-collapse-y:calc(2 * var(--gw-step));--gw-bridge-bottom:calc(-2 * var(--gw-step));
  }
  .gw-launcher[data-shortcuts="split-up"]{
    --gw-create-y:calc(-1 * var(--gw-step));--gw-settings-y:calc(-2 * var(--gw-step));
    --gw-collapse-y:var(--gw-step);--gw-bridge-top:calc(-2 * var(--gw-step));
  }
  .gw-launcher[data-shortcuts="inward"]{--gw-collapse-x:calc(3 * var(--gw-step) * var(--gw-inward))}
  .gw-launcher[data-shortcuts="inward"][data-edge="left"]{--gw-bridge-right:calc(-3 * var(--gw-step))}
  .gw-launcher[data-shortcuts="inward"][data-edge="right"]{--gw-bridge-left:calc(-3 * var(--gw-step))}
  .gw-launcher .gw-orb{isolation:isolate;background:transparent;box-shadow:none}
  .gw-launcher .gw-orb::before{
    content:"";position:absolute;inset:5px;z-index:-1;border:1px solid var(--gw-disc-edge);
    border-radius:50%;background:var(--gw-disc);box-shadow:var(--gw-disc-shadow);pointer-events:none;
  }
  .gw-launcher .gw-main{opacity:1}
  .gw-launcher .gw-main::before{inset:3px}
  .gw-launcher .gw-main img{width:26px;height:26px}
  .gw-launcher .gw-icon-fallback{font-size:13px}
  .gw-launcher .gw-active-mark{
    width:9px;height:9px;right:6px;bottom:6px;box-shadow:0 0 0 2px var(--gw-disc);
  }
  .gw-launcher .gw-shortcut :is(.gw-plus-icon,.gw-slider-icon){
    width:18px;height:18px;background:none;color:var(--gw-disc-accent);
  }
  .gw-slider-icon > span::before{background:var(--gw-disc)}
  .gw-launcher .gw-shortcut:hover::before,.gw-launcher .gw-shortcut[aria-expanded="true"]::before{background:var(--gw-disc-hover)}
  .gw-launcher .gw-collapse{display:grid;top:var(--gw-collapse-y,0px);left:var(--gw-collapse-x,0px)}
  .gw-launcher .gw-collapse::before,.gw-launcher .gw-collapse:hover::before{background:var(--gw-close-bg)}
  .gw-close-icon{display:grid;place-items:center;width:16px;height:16px;color:var(--gw-close-ink)}
  .gw-close-icon::before,.gw-close-icon::after{
    content:"";grid-area:1/1;width:14px;height:1.6px;border-radius:1px;background:currentColor;transform:rotate(45deg);
  }
  .gw-close-icon::after{transform:rotate(-45deg)}
  .gw-panel{--gw-panel-size:244px;gap:6px;padding:8px;border-radius:14px}
  .gw-panel .gw-dismiss{width:44px;height:44px}
  .gw-panel .gw-visibility,.gw-preferences .gw-choice{min-height:44px}
}
@media(max-width:550px) and (hover:none){
  .gw-launcher[data-hover-open]:not([data-orbs-hidden])::before{pointer-events:none}
}
@media(prefers-reduced-motion:no-preference){
  .gw-panel{animation:gw-appear 140ms ease-out}
  .gw-preferences .gw-choice,.gw-panel .gw-visibility{transition:background-color 120ms,color 120ms}
}
@keyframes gw-appear{from{opacity:0;transform:translateY(3px)}}
@media(prefers-reduced-motion:reduce){.gw-launcher *,.gw-launcher *::before,.gw-launcher *::after,.gw-panel,.gw-panel *,.gw-panel *::before,.gw-panel *::after{transition:none!important;animation:none!important}}
`;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function control(className, handler, text) {
    const button = node('button', className, text);
    button.type = 'button';
    button.addEventListener('click', event => {
      if (event.isTrusted) handler(event);
    });
    return button;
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

  function preferenceControls() {
    const container = node('div', 'gw-preferences');
    const error = node('p');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    function group(key, zh, en, options) {
      const row = node('div');
      row.setAttribute('role', 'group');
      const caption = node('span', 'gw-caption');
      const choices = node('div', 'gw-options');
      for (const [value] of options) {
        const choice = control('gw-choice', async () => {
          error.hidden = true;
          try { await preferences.save(key, value); }
          catch { error.hidden = false; }
        });
        choice.dataset.setting = key;
        choice.value = value;
        choices.append(choice);
      }
      row.append(caption, choices);
      container.append(row);
      preferences.subscribe(() => {
        const chinese = preferences.locale === 'zh-CN';
        caption.textContent = chinese ? zh : en;
        row.setAttribute('aria-label', caption.textContent);
        options.forEach(([value, zhLabel, enLabel], index) => {
          const choice = choices.children[index];
          choice.textContent = chinese ? zhLabel : enLabel;
          choice.setAttribute('aria-label', choice.textContent);
          choice.setAttribute('aria-pressed', String(preferences[key] === value));
        });
        error.textContent = chinese ? '无法保存设置，请重试。' : 'Could not save settings. Try again.';
      });
    }
    group('locale', '语言', 'Language', [['zh-CN', '中文', '中文'], ['en', 'English', 'English']]);
    group('theme', '主题', 'Theme', [['system', '跟随系统', 'System'], ['light', '浅色', 'Light'], ['dark', '深色', 'Dark']]);
    container.append(error);
    return container;
  }

  function controlPanel({ onDismiss, extra } = {}) {
    const panel = node('section', 'gw-panel');
    const panelHeader = node('div', 'gw-panel-header');
    const title = node('span');
    const dismiss = control('gw-dismiss', () => onDismiss?.(), '×');
    panelHeader.append(title, dismiss);
    let visible = true;
    const visibility = control('gw-visibility', async () => {
      await platform.writeSetting('launcherVisible', !visible);
    });
    visibility.setAttribute('role', 'switch');
    visibility.setAttribute('aria-checked', 'true');
    const visibilityLabel = node('span');
    visibility.append(visibilityLabel, node('span', 'gw-toggle-track'));
    panel.append(panelHeader, preferenceControls(), visibility);
    if (extra) panel.append(...(Array.isArray(extra) ? extra : [extra]));
    preferences.subscribe(() => {
      const zh = preferences.locale === 'zh-CN';
      panel.dataset.theme = preferences.scheme;
      title.textContent = zh ? '控制面板' : 'Control panel';
      panel.setAttribute('aria-label', title.textContent);
      dismiss.setAttribute('aria-label', zh ? '关闭控制面板' : 'Close control panel');
      visibilityLabel.textContent = zh ? '显示悬浮球' : 'Show floating orb';
      visibility.setAttribute('aria-label', visibilityLabel.textContent);
    });
    preferences.watchLauncherVisible(next => {
      visible = next !== false;
      visibility.setAttribute('aria-checked', String(visible));
    });
    return panel;
  }

  function mount(root, { open, create }) {
    const style = new CSSStyleSheet();
    style.replaceSync(launcherStyles);
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, style];
    const viewport = node('div', 'gw-viewport');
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
    const launcher = control('gw-orb gw-main', event => {
      if (suppressClick && (event.detail !== 0 || event.pointerType)) return;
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

    const createButton = control('gw-orb gw-shortcut gw-create', () => {
      resetHover();
      create();
    });
    createButton.append(node('span', 'gw-shortcut-icon gw-plus-icon'));
    const panel = controlPanel({ onDismiss: () => showPanel(false, { focus: true }) });
    panel.id = 'gw-control-panel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    const settings = control('gw-orb gw-shortcut gw-settings', () => showPanel(panel.hidden));
    settings.setAttribute('aria-expanded', 'false');
    settings.setAttribute('aria-controls', panel.id);
    const settingsIcon = node('span', 'gw-shortcut-icon gw-slider-icon');
    settingsIcon.append(node('span'), node('span'));
    settings.append(settingsIcon);
    const collapse = control('gw-orb gw-shortcut gw-collapse', collapseShortcuts);
    collapse.append(node('span', 'gw-close-icon'));
    const visibility = panel.querySelector('.gw-visibility');
    element.append(launcher, createButton, settings, collapse, panel);
    viewport.append(element);
    root.append(viewport);

    launcher.addEventListener('pointerenter', event => {
      if (event.pointerType === 'touch' || !visible || press || element.hasAttribute('data-hover-open')) return;
      element.removeAttribute('data-focus-collapsed');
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

    const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

    function bounds() {
      const frame = viewport.getBoundingClientRect();
      const visual = window.visualViewport;
      const inset = getComputedStyle(viewport);
      const left = Math.max(frame.left, visual?.offsetLeft ?? frame.left) + parseFloat(inset.paddingLeft);
      const top = Math.max(frame.top, visual?.offsetTop ?? frame.top) + parseFloat(inset.paddingTop);
      const right = Math.min(frame.right, visual ? visual.offsetLeft + visual.width : frame.right) - parseFloat(inset.paddingRight);
      const bottom = Math.min(frame.bottom, visual ? visual.offsetTop + visual.height : frame.bottom) - parseFloat(inset.paddingBottom);
      return { frame, left, top, right, bottom, size: element.offsetWidth };
    }

    function placePanel(area = bounds()) {
      panel.style.setProperty('--gw-panel-width', Math.max(0, area.right - area.left) + 'px');
      panel.style.setProperty('--gw-panel-height', Math.max(0, area.bottom - area.top) + 'px');
      const orb = element.getBoundingClientRect();
      const width = panel.offsetWidth;
      const preferred = element.dataset.edge === 'left' ? orb.right + 12 : orb.left - width - 12;
      const left = clamp(preferred, area.left, area.right - width);
      const top = clamp(orb.top, area.top, area.bottom - panel.offsetHeight);
      panel.style.setProperty('--gw-panel-x', left - orb.left + 'px');
      panel.style.setProperty('--gw-panel-y', top - orb.top + 'px');
    }

    function place() {
      if (element.hidden) return;
      const area = bounds();
      const { frame, left, top, right, bottom, size } = area;
      const edge = position?.edge === 'left' ? 'left' : 'right';
      const maxY = Math.max(top, bottom - size);
      // Older installs stored the dock's height as a fraction of the entire window.
      const dockY = Number.isFinite(position) ? frame.top + position * frame.height :
        Number.isFinite(position?.ratio) ? top + position.ratio * (maxY - top) : frame.top + 335;
      const x = clamp(press?.drag ? press.drag.x : edge === 'left' ? left : right - size, left, right - size);
      const y = clamp(press?.drag?.y ?? dockY, top, maxY);
      element.dataset.edge = edge;
      element.style.setProperty('--gw-x', x - frame.left + 'px');
      element.style.setProperty('--gw-y', y - frame.top + 'px');
      const step = size + parseFloat(getComputedStyle(element).getPropertyValue('--gw-shortcut-gap'));
      const above = y - top;
      const below = maxY - y;
      if (compactLayout.matches) {
        element.dataset.shortcuts = below >= 3 * step ? 'below' : above >= 3 * step ? 'above' :
          above >= step && below >= 2 * step ? 'split' : above >= 2 * step && below >= step ? 'split-up' : 'inward';
      } else {
        element.dataset.shortcuts = above >= step && below >= step ? 'split' :
          below >= 2 * step ? 'below' : above >= 2 * step ? 'above' : 'inward';
      }
      if (!panel.hidden) placePanel(area);
    }

    function showPanel(show, { focus = false } = {}) {
      panel.hidden = !show;
      settings.setAttribute('aria-expanded', String(show));
      element.toggleAttribute('data-panel-open', show);
      element.hidden = !visible && !show;
      if (show) {
        place();
        visibility.focus({ preventScroll: true });
      }
      else if (focus && visible) settings.focus({ preventScroll: true });
    }

    function collapseShortcuts() {
      resetHover();
      showPanel(false);
      element.setAttribute('data-focus-collapsed', '');
      if (visible && root.activeElement !== launcher) launcher.focus({ preventScroll: true });
    }

    element.addEventListener('focusout', event => {
      if (!element.contains(event.relatedTarget)) element.removeAttribute('data-focus-collapsed');
    });
    element.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (panel.hidden && (!compactLayout.matches || getComputedStyle(collapse).visibility !== 'visible')) return;
      event.preventDefault();
      event.stopPropagation();
      if (panel.hidden) collapseShortcuts();
      else showPanel(false, { focus: true });
    });
    window.addEventListener('pointerdown', event => {
      if (event.composedPath().includes(element)) return;
      if (!panel.hidden) showPanel(false);
      if (event.pointerType === 'touch') resetHover();
    }, true);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    compactLayout.addEventListener('change', place);

    launcher.addEventListener('pointerdown', event => {
      if (!event.isTrusted || !event.isPrimary || event.button !== 0 || press) return;
      clearTimeout(hoverTimer);
      clearTimeout(collapseTimer);
      const rect = element.getBoundingClientRect();
      press = {
        id: event.pointerId, startX: event.clientX, startY: event.clientY,
        offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
      };
      suppressClick = false;
      element.setAttribute('data-pressing', '');
      launcher.setPointerCapture(event.pointerId);
      if (event.pointerType === 'touch') {
        longPressTimer = setTimeout(() => {
          press.longPressed = true;
          suppressClick = true;
          element.removeAttribute('data-focus-collapsed');
          element.setAttribute('data-hover-open', '');
        }, hoverDelayMs);
      }
    });
    launcher.addEventListener('contextmenu', event => {
      if (event.pointerType === 'touch') event.preventDefault();
    });
    // WebKit can target a move outside the shadow root even after pointer capture.
    window.addEventListener('pointermove', event => {
      if (press?.id !== event.pointerId) return;
      if (!press.drag) {
        if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) <= dragThreshold) return;
        clearTimeout(longPressTimer);
        press.longPressed = false;
        resetHover();
        if (!panel.hidden) showPanel(false);
        suppressClick = true;
        element.setAttribute('data-dragging', '');
      }
      press.drag = { x: event.clientX - press.offsetX, y: event.clientY - press.offsetY };
      place();
    }, true);

    function finishPress(commit) {
      const { drag, longPressed } = press;
      if (commit && drag) {
        const { left, right, top, bottom, size } = bounds();
        const { x, y } = element.getBoundingClientRect();
        const travel = Math.max(1, bottom - size - top);
        position = {
          edge: x + size / 2 < (left + right) / 2 ? 'left' : 'right',
          ratio: clamp((y - top) / travel, 0, 1),
        };
        void platform.writeSetting('launcherPosition', position);
      }
      press = undefined;
      clearTimeout(longPressTimer);
      element.removeAttribute('data-pressing');
      element.removeAttribute('data-dragging');
      place();
      if (commit && longPressed && !compactLayout.matches) collapseAfter(touchExitGraceMs);
      if (!commit) resetHover();
    }

    for (const type of ['pointerup', 'pointercancel']) {
      window.addEventListener(type, event => {
        if (press?.id === event.pointerId) finishPress(type === 'pointerup');
      }, true);
    }
    launcher.addEventListener('lostpointercapture', event => {
      if (press?.id === event.pointerId) finishPress(false);
    });

    function setVisible(next) {
      visible = next !== false;
      if (!visible) {
        if (press) finishPress(false);
        else resetHover();
      }
      element.toggleAttribute('data-orbs-hidden', !visible);
      element.hidden = !visible && panel.hidden;
      place();
    }

    function updateLabel() {
      const active = launcher.getAttribute('aria-pressed') === 'true';
      launcher.setAttribute('aria-label', active ? (preferences.locale === 'zh-CN' ? '关闭 Gist 工作台' : 'Close Gist Workspace') : menus[preferences.locale].open);
    }

    preferences.subscribe(() => {
      const zh = preferences.locale === 'zh-CN';
      root.host.dataset.theme = element.dataset.theme = preferences.scheme;
      root.host.lang = preferences.locale;
      updateLabel();
      createButton.setAttribute('aria-label', menus[preferences.locale].create);
      collapse.setAttribute('aria-label', zh ? '收起快捷操作' : 'Collapse shortcuts');
      settings.setAttribute('aria-label', zh ? '控制面板' : 'Control panel');
      if (!panel.hidden) place();
    });
    preferences.watchLauncherVisible(setVisible);
    watchSetting('launcherPosition', null, value => {
      position = value;
      if (!press) place();
    });

    return {
      element: viewport,
      place,
      focus() { if (visible && !element.hidden) launcher.focus({ preventScroll: true }); },
      setOpen(active) {
        resetHover();
        showPanel(false);
        element.removeAttribute('data-focus-collapsed');
        launcher.setAttribute('aria-pressed', String(active));
        updateLabel();
        viewport.toggleAttribute('data-workspace-open', active);
      },
    };
  }

  globalThis.gistWorkspaceLauncher = { mount, preferenceControls, controlPanel };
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
