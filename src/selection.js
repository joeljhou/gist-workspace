(() => {
  'use strict';

  globalThis.gistWorkspaceSelection = function selectedText(target) {
    if (!target) {
      target = document.activeElement;
      while (target?.shadowRoot?.activeElement) target = target.shadowRoot.activeElement;
    }
    if (target instanceof HTMLInputElement && target.type === 'password') return null;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
      const { selectionStart, selectionEnd, value } = target;
      if (selectionStart !== null) return value.slice(selectionStart, selectionEnd);
    }
    const root = target?.getRootNode();
    const selection = root?.getSelection?.() ?? window.getSelection();
    const text = selection?.toString() ?? '';
    if (selection?.rangeCount === 1) {
      const range = selection.getRangeAt(0);
      const ancestor = range.commonAncestorContainer;
      const element = ancestor instanceof Element ? ancestor : ancestor.parentElement;
      if (element && ['pre', 'pre-wrap', 'break-spaces'].includes(getComputedStyle(element).whiteSpace)) {
        const source = range.toString();
        // Preserve boundary whitespace without dropping line breaks inserted by the HTML layout.
        if (source.trim() === text.trim()) return source;
      }
    }
    return text;
  };
})();
