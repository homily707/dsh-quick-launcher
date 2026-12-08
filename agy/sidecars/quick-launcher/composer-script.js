function scriptDigest(source) {
  let hash = 2166136261
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

/**
 * Self-contained browser script injected into Antigravity's main page via CDP.
 * Mounts a compact `⌘` quick-launcher pill next to the composer model selector,
 * supporting Prompt snippets and Skills insertion without auto-sending.
 */
export function buildComposerInjectionScript() {
  const body = `(function () {
  var SCRIPT_VERSION = '__QL_SCRIPT_VERSION__';
  if (window.__quickLauncherComposerVersion === SCRIPT_VERSION && window.__quickLauncherComposerMounted) {
    if (typeof window.__quickLauncherRefresh === 'function') window.__quickLauncherRefresh();
    return;
  }
  if (typeof window.__quickLauncherCleanup === 'function') {
    try { window.__quickLauncherCleanup(); } catch (_) {}
  } else if (window.__quickLauncherComposerMounted) {
    try {
      document.querySelectorAll('[data-ql-composer-mount="1"], .ql-cp-panel').forEach(function (n) {
        if (n.parentNode) n.parentNode.removeChild(n);
      });
    } catch (_) {}
  }
  window.__quickLauncherComposerVersion = SCRIPT_VERSION;
  window.__quickLauncherComposerMounted = true;

  var TRIGGER_SELECTOR = '[data-testid="model-selector-trigger"], button[aria-label^="Select model"]';
  var seq = 0;
  var pendingCalls = new Map();
  var cachedState = {
    config: { enabled: true, entryLabel: '', panelTitle: '', promptDir: '', prompts: [], skills: [] },
    availablePrompts: [],
  };
  var openPanel = null;
  var openAnchor = null;
  var openButton = null;
  var hoverOpenTimer = null;
  var hoverCloseTimer = null;
  var disposed = false;
  var busy = false;
  var statusState = null;
  var missingPrompts = new Set();

  function visibleEl(el) {
    return Boolean(
      el &&
      el.isConnected &&
      !el.closest('[hidden],[inert]') &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== 'hidden'
    );
  }

  function normalizeName(value) {
    return typeof value === 'string' ? value.trim().replace(/^\\//, '') : '';
  }

  function escapeRegExp(value) {
    return value.replace(/[.*+?^$()|[\\]\\\\]/g, '\\\\$&');
  }

  function hasSkillToken(draft, name) {
    if (typeof draft !== 'string' || !draft || !name) return false;
    return new RegExp('(^|\\\\s)/' + escapeRegExp(name) + '(?=\\\\s|$)').test(draft);
  }

  function callBridge(action, payload) {
    return new Promise(function (resolve, reject) {
      if (typeof window.__quickLauncherBridge !== 'function') {
        reject(new Error('Quick Launcher bridge unavailable'));
        return;
      }
      var id = ++seq;
      var timer = setTimeout(function () {
        pendingCalls.delete(id);
        reject(new Error('Quick Launcher bridge timeout'));
      }, 6000);
      pendingCalls.set(id, { resolve: resolve, reject: reject, timer: timer });
      try {
        window.__quickLauncherBridge(JSON.stringify({ id: id, action: action, payload: payload || {} }));
      } catch (err) {
        clearTimeout(timer);
        pendingCalls.delete(id);
        reject(err);
      }
    });
  }

  window.__quickLauncherResolve = function (id, ok, result) {
    var entry = pendingCalls.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingCalls.delete(id);
    if (ok) entry.resolve(result);
    else entry.reject(new Error((result && result.error) || 'Quick Launcher bridge error'));
  };

  async function refreshState() {
    try {
      var next = await callBridge('getState', {});
      if (next && next.config) {
        cachedState = next;
        missingPrompts.clear();
        mountPills();
        if (openPanel && openAnchor) renderPanelContents();
      }
    } catch (_) {}
  }

  window.__quickLauncherRefresh = function () {
    void refreshState();
  };
  window.__quickLauncherNotify = function () {
    void refreshState();
  };

  function ensureStyles() {
    if (document.getElementById('ql-composer-styles')) return;
    var style = document.createElement('style');
    style.id = 'ql-composer-styles';
    style.textContent = [
      '.ql-cp-wrap{display:inline-flex;align-items:center;flex-shrink:0}',
      '.ql-cp-pill{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border-radius:999px;border:1px solid color-mix(in srgb,currentColor 18%,transparent);background:color-mix(in srgb,currentColor 5%,transparent);color:inherit;font:inherit;font-size:13px;line-height:1;font-weight:500;cursor:pointer;opacity:.85;transition:background-color .12s,border-color .12s,opacity .12s}',
      '.ql-cp-pill:hover,.ql-cp-pill[aria-expanded="true"]{opacity:1;background:color-mix(in srgb,currentColor 11%,transparent);border-color:color-mix(in srgb,currentColor 28%,transparent)}',
      '.ql-cp-panel{position:fixed;z-index:2147483000;box-sizing:border-box;width:min(340px,calc(100vw - 16px));max-height:min(58vh,480px);overflow-y:auto;padding:6px;border-radius:12px;border:1px solid color-mix(in srgb,var(--foreground,#e6e6e6) 16%,transparent);background:var(--popover,var(--background,#1e1e1e));color:var(--popover-foreground,var(--foreground,#f0f0f0));box-shadow:0 12px 32px rgba(0,0,0,.35);font-size:12px;line-height:1.35}',
      '.ql-cp-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 6px 8px 10px;background:var(--popover,var(--background,#1e1e1e));border-bottom:1px solid color-mix(in srgb,var(--foreground,#e6e6e6) 10%,transparent);font-weight:600}',
      '.ql-cp-close{flex:none;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:inherit;opacity:.65;font-size:16px;line-height:24px;cursor:pointer}',
      '.ql-cp-close:hover{opacity:1;background:color-mix(in srgb,currentColor 10%,transparent)}',
      '.ql-cp-section{padding-top:4px}',
      '.ql-cp-section + .ql-cp-section{margin-top:4px;border-top:1px solid color-mix(in srgb,var(--foreground,#e6e6e6) 10%,transparent)}',
      '.ql-cp-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:10px;width:100%;min-width:0;padding:7px 8px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
      '.ql-cp-row:hover{background:color-mix(in srgb,currentColor 8%,transparent)}',
      '.ql-cp-row:disabled{opacity:.5;cursor:default}',
      '.ql-cp-row--selected{box-shadow:inset 0 0 0 1px var(--primary,#557ee8);background:color-mix(in srgb,var(--primary,#557ee8) 14%,transparent)}',
      '.ql-cp-row-title{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:500}',
      '.ql-cp-row-detail{display:block;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;justify-self:end;opacity:.6;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}',
      '.ql-cp-empty{padding:10px 8px;opacity:.65;font-size:12px}',
      '.ql-cp-status{padding:6px 8px 4px;font-size:11px;line-height:1.4;opacity:.75;word-break:break-word}',
      '.ql-cp-status--error{color:#e56b6f;opacity:1}',
      '.ql-cp-status--ok{color:var(--primary,#557ee8);opacity:1}',
    ].join('');
    document.head.appendChild(style);
  }

  function clearTimers() {
    if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
  }

  function closePanel() {
    clearTimers();
    if (openPanel && openPanel.parentNode) openPanel.parentNode.removeChild(openPanel);
    if (openButton) openButton.setAttribute('aria-expanded', 'false');
    openPanel = null;
    openAnchor = null;
    openButton = null;
    statusState = null;
  }

  function findComposerInput(anchor) {
    var root = anchor && anchor.closest('form, [data-cascade-id], main, section') || document.body;
    var candidates = root.querySelectorAll('[contenteditable="true"], [contenteditable=""], [role="textbox"][contenteditable], textarea');
    var best = null;
    for (var i = 0; i < candidates.length; i += 1) {
      var el = candidates[i];
      if (!visibleEl(el)) continue;
      if (el.closest('.ql-cp-panel, [data-ql-composer-mount="1"]')) continue;
      best = el;
    }
    return best;
  }

  function readComposerText(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') return el.value || '';
    return (el.innerText || el.textContent || '').replace(/\\u200b/g, '');
  }

  function textBeforeCaret(el) {
    if (!el) return '';
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      var pos = typeof el.selectionStart === 'number' ? el.selectionStart : (el.value || '').length;
      return (el.value || '').slice(0, pos);
    }
    try {
      var sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        var r = sel.getRangeAt(0).cloneRange();
        r.selectNodeContents(el);
        r.setEnd(sel.anchorNode, sel.anchorOffset);
        return r.toString().replace(/\\u200b/g, '');
      }
    } catch (_) {}
    return readComposerText(el);
  }

  function placeCaretAtEnd(el) {
    try {
      el.focus();
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        var len = (el.value || '').length;
        el.setSelectionRange(len, len);
        return;
      }
      var range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      var sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (_) {}
  }

  async function insertTextIntoComposer(el, text) {
    if (!el || !text) return false;
    var sel = window.getSelection();
    var hasFocusInside = document.activeElement === el || (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode));
    if (!hasFocusInside) {
      placeCaretAtEnd(el);
    } else {
      el.focus();
    }
    var before = textBeforeCaret(el);
    var lead = before !== '' && !/\\s$/.test(before) ? ' ' : '';
    var fullText = lead + text;
    var initialText = readComposerText(el);

    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      var start = typeof el.selectionStart === 'number' ? el.selectionStart : initialText.length;
      var end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
      var nextValue = initialText.slice(0, start) + fullText + initialText.slice(end);
      var proto = Object.getPrototypeOf(el);
      var desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && typeof desc.set === 'function') desc.set.call(el, nextValue);
      else el.value = nextValue;
      var caret = start + fullText.length;
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(caret, caret);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: fullText }));
      return true;
    }

    var insertedByDom = false;
    try {
      if (typeof document.execCommand === 'function') {
        insertedByDom = document.execCommand('insertText', false, fullText);
      }
    } catch (_) {}
    if (!insertedByDom && readComposerText(el) === initialText) {
      await callBridge('insertText', { text: fullText });
    }
    return true;
  }

  function positionPanel(panel, button) {
    var rect = button.getBoundingClientRect();
    var width = Math.min(340, window.innerWidth - 16);
    var left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    panel.style.left = left + 'px';
    panel.style.width = width + 'px';
    if (rect.top > 260) {
      panel.style.bottom = (window.innerHeight - rect.top + 6) + 'px';
      panel.style.top = 'auto';
    } else {
      panel.style.top = (rect.bottom + 6) + 'px';
      panel.style.bottom = 'auto';
    }
  }

  async function handlePromptClick(item) {
    if (busy) return;
    busy = true;
    statusState = null;
    renderPanelContents();
    try {
      var res = await callBridge('readPrompt', { name: item.name });
      if (res && res.missing) {
        missingPrompts.add(item.name);
        statusState = { kind: 'info', text: '文件已不存在，已隐藏：' + item.name };
        renderPanelContents();
        return;
      }
      var text = typeof res?.text === 'string' ? res.text : '';
      if (!text.trim()) {
        statusState = { kind: 'error', text: 'Prompt 内容为空' };
        renderPanelContents();
        return;
      }
      var input = findComposerInput(openAnchor);
      if (!input) {
        statusState = { kind: 'error', text: '未找到输入框' };
        renderPanelContents();
        return;
      }
      await insertTextIntoComposer(input, text);
      var label = item.label || item.name.replace(/\\.md$/i, '');
      statusState = { kind: 'ok', text: '已插入 prompt：' + label };
      renderPanelContents();
    } catch (err) {
      statusState = { kind: 'error', text: '插入失败：' + (err && err.message ? err.message : String(err)) };
      renderPanelContents();
    } finally {
      busy = false;
    }
  }

  async function handleSkillClick(item) {
    if (busy) return;
    var name = normalizeName(item.name);
    if (!name) return;
    var input = findComposerInput(openAnchor);
    if (!input) {
      statusState = { kind: 'error', text: '未找到输入框' };
      renderPanelContents();
      return;
    }
    var draft = readComposerText(input);
    if (hasSkillToken(draft, name)) {
      statusState = { kind: 'info', text: '/' + name + ' 已在当前输入中' };
      renderPanelContents();
      return;
    }
    busy = true;
    try {
      await insertTextIntoComposer(input, '/' + name + ' ');
      statusState = { kind: 'ok', text: '已插入 /' + name };
      renderPanelContents();
    } catch (err) {
      statusState = { kind: 'error', text: '插入失败：' + (err && err.message ? err.message : String(err)) };
      renderPanelContents();
    } finally {
      busy = false;
    }
  }

  function renderPanelContents() {
    if (!openPanel) return;
    openPanel.innerHTML = '';

    var cfg = cachedState.config || {};
    var available = new Set(Array.isArray(cachedState.availablePrompts) ? cachedState.availablePrompts : []);
    var visiblePrompts = (Array.isArray(cfg.prompts) ? cfg.prompts : []).filter(function (item) {
      return item && item.name && available.has(item.name) && !missingPrompts.has(item.name);
    });
    var skills = Array.isArray(cfg.skills) ? cfg.skills : [];

    var head = document.createElement('div');
    head.className = 'ql-cp-head';
    var title = document.createElement('span');
    title.textContent = (cfg.panelTitle && cfg.panelTitle.trim()) || 'Quick Launcher';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ql-cp-close';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var btn = openButton;
      closePanel();
      if (btn) btn.focus();
    });
    head.appendChild(title);
    head.appendChild(closeBtn);
    openPanel.appendChild(head);

    if (visiblePrompts.length > 0) {
      var pSec = document.createElement('div');
      pSec.className = 'ql-cp-section';
      visiblePrompts.forEach(function (item) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'ql-cp-row';
        row.disabled = busy;
        var tSpan = document.createElement('span');
        tSpan.className = 'ql-cp-row-title';
        tSpan.textContent = (item.label && item.label.trim()) || item.name.replace(/\\.md$/i, '');
        var dSpan = document.createElement('span');
        dSpan.className = 'ql-cp-row-detail';
        dSpan.textContent = item.name;
        row.appendChild(tSpan);
        row.appendChild(dSpan);
        row.addEventListener('click', function (e) {
          e.stopPropagation();
          void handlePromptClick(item);
        });
        pSec.appendChild(row);
      });
      openPanel.appendChild(pSec);
    }

    if (skills.length > 0) {
      var input = findComposerInput(openAnchor);
      var draft = readComposerText(input);
      var sSec = document.createElement('div');
      sSec.className = 'ql-cp-section';
      skills.forEach(function (item) {
        var name = normalizeName(item.name);
        if (!name) return;
        var selected = hasSkillToken(draft, name);
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'ql-cp-row' + (selected ? ' ql-cp-row--selected' : '');
        row.disabled = busy;
        var tSpan = document.createElement('span');
        tSpan.className = 'ql-cp-row-title';
        tSpan.textContent = (item.label && item.label.trim()) || ('/' + name);
        var dSpan = document.createElement('span');
        dSpan.className = 'ql-cp-row-detail';
        dSpan.textContent = '/' + name;
        row.appendChild(tSpan);
        row.appendChild(dSpan);
        row.addEventListener('click', function (e) {
          e.stopPropagation();
          void handleSkillClick(item);
        });
        sSec.appendChild(row);
      });
      openPanel.appendChild(sSec);
    }

    if (visiblePrompts.length === 0 && skills.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'ql-cp-empty';
      empty.textContent = '还没有配置 Prompt 或技能（可在右侧 Quick Launcher 面板配置）';
      openPanel.appendChild(empty);
    }

    if (statusState && statusState.text) {
      var st = document.createElement('div');
      st.className = 'ql-cp-status' + (statusState.kind === 'error' ? ' ql-cp-status--error' : statusState.kind === 'ok' ? ' ql-cp-status--ok' : '');
      st.textContent = statusState.text;
      openPanel.appendChild(st);
    }
  }

  function openLauncher(anchor, button) {
    clearTimers();
    if (openPanel && openButton === button) return;
    closePanel();
    ensureStyles();

    var panel = document.createElement('div');
    panel.className = 'ql-cp-panel';
    panel.setAttribute('role', 'dialog');
    panel.addEventListener('click', function (e) { e.stopPropagation(); });
    panel.addEventListener('pointerenter', function () {
      if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
    });
    panel.addEventListener('pointerleave', function () {
      hoverCloseTimer = setTimeout(closePanel, 240);
    });

    document.body.appendChild(panel);
    openPanel = panel;
    openAnchor = anchor;
    openButton = button;
    button.setAttribute('aria-expanded', 'true');
    positionPanel(panel, button);
    renderPanelContents();
    void refreshState();
  }

  function mountPills() {
    if (disposed) return;
    ensureStyles();
    var enabled = cachedState.config ? cachedState.config.enabled !== false : true;
    if (!enabled) {
      document.querySelectorAll('[data-ql-composer-mount="1"]').forEach(function (n) {
        if (n.parentNode) n.parentNode.removeChild(n);
      });
      closePanel();
      return;
    }

    var triggers = document.querySelectorAll(TRIGGER_SELECTOR);
    triggers.forEach(function (model) {
      if (!visibleEl(model) || (model.closest && model.closest('.ql-cp-panel'))) return;
      var card = model.closest('[data-testid="agent-input-box"], .surface-composer-card');
      var anchor = model;
      while (
        anchor.parentElement &&
        anchor.parentElement !== card &&
        anchor.parentElement !== document.body
      ) {
        var cs = getComputedStyle(anchor.parentElement);
        if ((cs.display === 'flex' || cs.display === 'inline-flex') && cs.flexDirection !== 'column') {
          break;
        }
        anchor = anchor.parentElement;
      }
      var parent = anchor.parentElement;
      if (!parent || parent === document.body) return;
      var existing = parent.querySelector('[data-ql-composer-mount="1"]');
      if (existing) return;

      var wrap = document.createElement('span');
      wrap.className = 'ql-cp-wrap';
      wrap.setAttribute('data-ql-composer-mount', '1');

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ql-cp-pill';
      btn.title = 'Quick Launcher';
      btn.setAttribute('aria-label', (cachedState.config && cachedState.config.entryLabel) || 'Quick Launcher');
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-expanded', 'false');
      btn.textContent = '⌘';

      btn.addEventListener('pointerenter', function () {
        if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
        hoverOpenTimer = setTimeout(function () {
          openLauncher(model, btn);
        }, 120);
      });
      btn.addEventListener('pointerleave', function () {
        if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
        hoverCloseTimer = setTimeout(closePanel, 240);
      });
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (openPanel && openButton === btn) closePanel();
        else openLauncher(model, btn);
      });

      wrap.appendChild(btn);
      parent.insertBefore(wrap, anchor);
    });
  }

  var onDocClick = function () { closePanel(); };
  var onDocKeyDown = function (e) {
    if (e.key === 'Escape' && openPanel) {
      var btn = openButton;
      closePanel();
      if (btn) btn.focus();
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKeyDown);

  var mountTimer = null;
  function scheduleMountPills(delay) {
    if (disposed || mountTimer) return;
    mountTimer = setTimeout(function () {
      mountTimer = null;
      mountPills();
    }, delay);
  }
  function onVisibilityChange() {
    if (document.visibilityState === 'visible') scheduleMountPills(100);
  }
  document.addEventListener('visibilitychange', onVisibilityChange);

  var observer = new MutationObserver(function () { scheduleMountPills(300); });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true });

  window.__quickLauncherCleanup = function () {
    disposed = true;
    if (mountTimer) { clearTimeout(mountTimer); mountTimer = null; }
    clearTimers();
    observer.disconnect();
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onDocKeyDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    closePanel();
    pendingCalls.forEach(function (entry) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Quick Launcher bridge cleaned up'));
    });
    pendingCalls.clear();
    document.querySelectorAll('[data-ql-composer-mount="1"], .ql-cp-panel, #ql-composer-styles').forEach(function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    window.__quickLauncherComposerMounted = false;
  };

  mountPills();
  void refreshState();
})();`
  return body.replace('__QL_SCRIPT_VERSION__', scriptDigest(body))
}
