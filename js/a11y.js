// SaPper+ — modal accessibility manager.
// Keeps every `.overlay.show` behaving as a real dialog: background is inert,
// focus moves into the dialog and cycles inside it, Escape closes the top dialog,
// and focus returns to the element that opened it. No dependencies.
(function () {
  'use strict';
  const Sapper = window.Sapper = window.Sapper || {};

  const FOCUSABLE = [
    'a[href]', 'button:not([disabled])', 'input:not([disabled])',
    'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])'
  ].join(',');

  const stack = [];          // currently open overlays, last = topmost
  const escapeHooks = {};    // overlay id -> custom Escape handler
  const openers = new Map(); // overlay id -> element focused before it opened
  let lastFocus = null;
  let started = false;

  function overlayList() {
    return Array.prototype.slice.call(document.querySelectorAll('.overlay'));
  }
  function isOpen(el) { return !!(el && el.classList.contains('show')); }
  function visible(el) {
    return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  }
  function focusables(root) {
    return Array.prototype.slice.call(root.querySelectorAll(FOCUSABLE)).filter(el => !el.disabled && el.tabIndex !== -1 && visible(el));
  }
  function topOverlay() { return stack.length ? stack[stack.length - 1] : null; }

  function setBackgroundInert(on) {
    const app = document.querySelector('.app');
    if (!app) return;
    if (on) {
      app.setAttribute('inert', '');
      app.setAttribute('aria-hidden', 'true');
    } else {
      app.removeAttribute('inert');
      app.removeAttribute('aria-hidden');
    }
  }

  function focusDialog(el) {
    if (!el) return;
    const auto = el.querySelector('[data-autofocus]');
    const list = focusables(el);
    const target = auto || list[0] || el;
    try { target.focus({ preventScroll: true }); } catch (_) { try { target.focus(); } catch (_) {} }
  }

  function safeFocus(el) {
    if (el && document.contains(el) && typeof el.focus === 'function' && visible(el)) {
      try { el.focus({ preventScroll: true }); return true; } catch (_) {}
    }
    return false;
  }

  // Reconcile the open-dialog stack with the DOM.
  function sync() {
    const previousTop = topOverlay();
    const open = overlayList().filter(isOpen);
    for (let i = stack.length - 1; i >= 0; i--) {
      if (open.indexOf(stack[i]) < 0) stack.splice(i, 1);
    }
    open.forEach(el => { if (stack.indexOf(el) < 0) stack.push(el); });

    const openIds = new Set(open.map(el => el.id));
    const prevOpener = previousTop ? openers.get(previousTop.id) : null;
    openers.forEach((_, id) => { if (!openIds.has(id)) openers.delete(id); });

    const top = topOverlay();
    if (top) {
      if (!previousTop) lastFocus = document.activeElement;
      if (top !== previousTop) {
        const active = document.activeElement;
        if (!openers.has(top.id)) {
          openers.set(top.id, active && active !== document.body ? active : null);
        }
        // Nested dialog closed while another one stays open: put focus back
        // on the trigger inside the remaining dialog (e.g. a menu item).
        if (previousTop && prevOpener && top.contains(prevOpener) && safeFocus(prevOpener)) {
          // focus restored to the trigger
        } else {
          focusDialog(top);
        }
      } else if (!top.contains(document.activeElement)) {
        focusDialog(top);
      }
      setBackgroundInert(true);
    } else if (previousTop) {
      setBackgroundInert(false);
      const fallback = lastFocus;
      lastFocus = null;
      if (!safeFocus(prevOpener) && fallback !== prevOpener) safeFocus(fallback);
    }
  }

  function onKeydown(e) {
    const top = topOverlay();
    if (!top) return;
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      const hook = escapeHooks[top.id];
      if (typeof hook === 'function') hook(top);
      else top.classList.remove('show');
      return;
    }
    if (e.key === 'Tab') {
      const list = focusables(top);
      if (!list.length) { e.preventDefault(); focusDialog(top); return; }
      const first = list[0], last = list[list.length - 1];
      const active = document.activeElement;
      const inside = top.contains(active);
      if (e.shiftKey) {
        if (!inside || active === first || active === top) { e.preventDefault(); last.focus(); }
      } else if (!inside || active === last) {
        e.preventDefault(); first.focus();
      }
    }
  }

  function start() {
    if (started) return;
    started = true;
    const observer = new MutationObserver(mutations => {
      for (let i = 0; i < mutations.length; i++) {
        const target = mutations[i].target;
        if (mutations[i].type === 'attributes' && target.classList && target.classList.contains('overlay')) {
          sync();
          return;
        }
      }
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('keydown', onKeydown, true);
    sync();
  }

  // Optional per-dialog Escape behavior (e.g. the shop starts the next round).
  function onEscape(id, fn) {
    if (id && typeof fn === 'function') escapeHooks[id] = fn;
  }
  // Close the topmost dialog (same path as pressing Escape).
  function closeTop() {
    const top = topOverlay();
    if (!top) return false;
    const hook = escapeHooks[top.id];
    if (typeof hook === 'function') hook(top);
    else top.classList.remove('show');
    return true;
  }
  function refresh() { sync(); }

  Sapper.a11y = { onEscape, closeTop, refresh };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
