(() => {
  // 顶部居中灵动胶囊通知（对齐 Baka Mail / Baka ID / Baka Colab）：
  // 支持内容自适应宽度（绝不做宽度动画）、Popover 顶层显示在弹窗之上、多条 3D 堆叠与点击轮换、上划关闭、悬停/聚焦/后台暂停计时。
  const ui = window.BakaUI = window.BakaUI || {};
  const toastRegion = document.querySelector('[data-toast-region]');
  const records = new Map();
  const lifecycle = new AbortController();
  const CAPSULE_MIN_WIDTH = 220;
  const CAPSULE_MAX_WIDTH = 380;
  let stack = [];
  let destroyed = false;
  let portalObserver = null;

  const reduced = () => (ui.motion?.reduced
    ? ui.motion.reduced()
    : document.documentElement.dataset.motion === 'reduce'
      || document.documentElement.dataset.performance === 'low'
      || matchMedia('(prefers-reduced-motion: reduce)').matches);

  const ensureRegion = () => {
    if (!toastRegion) return null;
    const dialogs = [...document.querySelectorAll('dialog[open]')];
    const parent = dialogs.at(-1) || document.body;
    if (toastRegion.parentElement !== parent) {
      if ('showPopover' in toastRegion && toastRegion.matches(':popover-open')) {
        try { toastRegion.hidePopover(); } catch (_) { /* ignore */ }
      }
      parent.append(toastRegion);
    }
    if ('showPopover' in toastRegion && stack.length) {
      toastRegion.setAttribute('popover', 'manual');
      if (!toastRegion.matches(':popover-open')) {
        try { toastRegion.showPopover(); } catch (_) { /* ignore */ }
      }
    }
    return toastRegion;
  };

  const closePopoverIfEmpty = () => {
    if (!toastRegion || stack.length) return;
    if ('hidePopover' in toastRegion && toastRegion.matches(':popover-open')) {
      try { toastRegion.hidePopover(); } catch (_) { /* ignore */ }
    }
    toastRegion.hidden = !toastRegion.children.length;
  };

  const syncStack = () => {
    const active = stack.filter(item => !item.leaving && item.wrapper.isConnected);
    const maxWidth = active.length ? Math.max(...active.map(item => item.width)) : CAPSULE_MIN_WIDTH;
    active.forEach((item, index) => {
      item.wrapper.style.setProperty('--stack-depth', String(Math.min(index, 3)));
      item.wrapper.style.setProperty('--capsule-width', `${maxWidth}px`);
      item.wrapper.style.zIndex = String(100 - index);
      item.wrapper.classList.toggle('is-background', index > 0);
      item.wrapper.classList.toggle('is-deep', index > 3);
      item.wrapper.tabIndex = index > 3 ? -1 : 0;
      item.wrapper.setAttribute('aria-label', `${index === 0 ? '当前' : '背景'}通知 ${index + 1}/${active.length}`);
      if (index === 0 && toastRegion) {
        const frontHeight = Math.max(50, item.toast.offsetHeight || 50);
        toastRegion.style.setProperty('--stack-front-height', `${frontHeight}px`);
      }
      if (index > 0) item.toast.dataset.phase = 'settled';
      item.sync();
    });
  };

  const cycleStack = () => {
    const active = stack.filter(item => !item.leaving);
    if (active.length < 2) return;
    const first = active[0];
    stack = [...stack.filter(item => item !== first), first];
    syncStack();
  };

  const remove = toast => {
    const state = records.get(toast);
    if (!state) return;
    clearTimeout(state.timer);
    clearTimeout(state.exitTimer);
    clearTimeout(state.enterTimer);
    state.listeners.abort();
    ui.surfaces?.clear(toast);
    records.delete(toast);
    stack = stack.filter(item => item !== state);
    toast.remove();
    state.wrapper.remove();
    syncStack();
    closePopoverIfEmpty();
  };

  const dismiss = async toast => {
    const state = records.get(toast);
    if (!state || state.leaving) return;
    state.leaving = true;
    clearTimeout(state.timer);
    clearTimeout(state.enterTimer);
    const wasFront = stack.find(item => !item.leaving) === state;
    toast.classList.add('is-leaving');
    state.wrapper.classList.add('is-exiting');
    if (wasFront) state.wrapper.classList.remove('is-background', 'is-deep');
    state.wrapper.inert = true;
    stack = stack.filter(item => item !== state);
    syncStack();
    if (reduced()) {
      remove(toast);
      return;
    }
    const done = new Promise(resolve => {
      const finish = () => {
        clearTimeout(state.exitTimer);
        resolve(true);
      };
      toast.addEventListener('animationend', event => {
        if (event.target === toast && event.animationName === 'capsule-drop-out') finish();
      }, { once: true, signal: state.listeners.signal });
      state.exitTimer = setTimeout(finish, 340);
    });
    if (await done) remove(toast);
  };

  const measureWidth = toast => {
    toast.classList.add('is-measuring');
    const natural = toast.offsetWidth;
    toast.classList.remove('is-measuring');
    const clamped = Number.isFinite(natural) && natural > 0 ? natural + 4 : CAPSULE_MIN_WIDTH;
    return Math.min(CAPSULE_MAX_WIDTH, Math.max(CAPSULE_MIN_WIDTH, clamped));
  };

  const manage = toast => {
    if (destroyed || !toastRegion || records.has(toast)) return;
    const category = toast.dataset.toastCategory || (toast.matches('.ba-toast--error') ? 'error' : toast.matches('.ba-toast--warn') ? 'warning' : toast.matches('.ba-toast--ok') ? 'success' : 'info');
    const persistent = category === 'error' || category === 'warning' || toast.matches('.ba-toast--error');
    const messageText = toast.textContent.replace('×', '').trim();
    if (!messageText) { toast.remove(); return; }

    toast.classList.add('is-toast-managed');
    toast.dataset.toastCategory = category;
    toast.dataset.phase = reduced() ? 'settled' : 'enter';
    const dot = document.createElement('i');
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = messageText;
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', '关闭提示');
    toast.replaceChildren(dot, text, close);

    const wrapper = document.createElement('div');
    wrapper.className = 'toast-card';
    wrapper.setAttribute('role', 'group');
    wrapper.append(toast);

    const state = {
      toast,
      wrapper,
      text,
      width: CAPSULE_MIN_WIDTH,
      timer: 0,
      enterTimer: 0,
      exitTimer: 0,
      remaining: 4600,
      persistent,
      deadline: 0,
      leaving: false,
      hovered: false,
      focused: false,
      dragging: false,
      listeners: new AbortController(),
      sync: () => {},
    };
    records.set(toast, state);
    stack = [state, ...stack];

    toastRegion.hidden = false;
    ensureRegion();
    toastRegion.append(wrapper);

    state.width = measureWidth(toast);
    wrapper.style.setProperty('--capsule-width', `${state.width}px`);

    const sync = () => {
      if (state.leaving) return;
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = 0;
        state.remaining = Math.max(0, state.deadline - performance.now());
      }
      const isFront = stack.find(item => !item.leaving) === state;
      if (state.persistent || !isFront || document.hidden || state.hovered || state.focused || state.dragging) return;
      state.deadline = performance.now() + state.remaining;
      state.timer = setTimeout(() => dismiss(toast), state.remaining);
    };
    state.sync = sync;

    const { signal } = state.listeners;
    close.addEventListener('click', event => { event.stopPropagation(); dismiss(toast); }, { signal });
    wrapper.addEventListener('pointerenter', () => { state.hovered = true; sync(); }, { signal });
    wrapper.addEventListener('pointerleave', () => { state.hovered = false; sync(); }, { signal });
    wrapper.addEventListener('focusin', () => { state.focused = true; sync(); }, { signal });
    wrapper.addEventListener('focusout', event => {
      if (!wrapper.contains(event.relatedTarget)) { state.focused = false; sync(); }
    }, { signal });

    // 上划关闭（超过 28px 即关闭；向下拖动做阻尼回弹）
    let drag = null;
    let dragged = false;
    wrapper.addEventListener('pointerdown', event => {
      dragged = false;
      const isFront = stack.find(item => !item.leaving) === state;
      if (state.leaving || event.button !== 0 || !isFront || event.target.closest('button, a, input')) return;
      if (text.scrollHeight > text.clientHeight + 1 && text.contains(event.target)) return;
      drag = { id: event.pointerId, y: event.clientY, dy: 0, active: false };
    }, { signal });
    wrapper.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id || state.leaving) return;
      const dy = event.clientY - drag.y;
      if (!drag.active) {
        if (Math.abs(dy) < 6) return;
        drag.active = true;
        state.dragging = true;
        wrapper.classList.add('is-dragging');
        sync();
        try { wrapper.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
      }
      drag.dy = dy < 0 ? dy : Math.min(14, dy / 4);
      wrapper.style.setProperty('--drag-y', `${drag.dy}px`);
      wrapper.style.setProperty('--drag-fade', String(Math.min(.5, Math.max(0, -drag.dy) / 140)));
    }, { signal });
    const releaseDrag = event => {
      if (!drag || event.pointerId !== drag.id) return;
      const { active, dy } = drag;
      drag = null;
      if (!active) return;
      dragged = true;
      state.dragging = false;
      if (event.type === 'pointerup' && dy < -28) {
        dismiss(toast);
        return;
      }
      wrapper.classList.remove('is-dragging');
      wrapper.style.setProperty('--drag-y', '0px');
      wrapper.style.setProperty('--drag-fade', '0');
      sync();
    };
    wrapper.addEventListener('pointerup', releaseDrag, { signal });
    wrapper.addEventListener('pointercancel', releaseDrag, { signal });
    wrapper.addEventListener('click', event => {
      if (dragged) { dragged = false; return; }
      if (!event.target.closest('button, a, input')) cycleStack();
    }, { signal });
    wrapper.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(toast); }
      else if (event.target === wrapper && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); cycleStack(); }
    }, { signal });

    if (!reduced()) {
      toast.addEventListener('animationend', event => {
        if (event.target === toast && event.animationName === 'capsule-drop-in') {
          toast.dataset.phase = 'settled';
        }
      }, { once: true, signal });
      state.enterTimer = setTimeout(() => { toast.dataset.phase = 'settled'; }, 820);
    }

    syncStack();
  };

  const notify = (message, category = 'info') => {
    if (destroyed || !toastRegion || !message) return null;
    const text = String(message).trim();
    if (!text) return null;
    category = ['success', 'info', 'warning', 'error'].includes(category) ? category : 'info';
    const existing = [...records].find(([, state]) => !state.leaving && state.text.textContent === text && state.toast.dataset.toastCategory === category);
    if (existing) {
      const [node, state] = existing;
      if (stack[0] !== state) {
        stack = [state, ...stack.filter(item => item !== state)];
        syncStack();
      }
      return node;
    }
    const toast = document.createElement('div');
    const toneClass = category === 'success' ? ' ba-toast--ok' : category === 'warning' ? ' ba-toast--warn' : category === 'error' ? ' ba-toast--error' : '';
    toast.className = `ba-toast${toneClass}`;
    toast.dataset.toast = '';
    toast.dataset.toastCategory = category;
    toast.setAttribute('role', ['warning', 'error'].includes(category) ? 'alert' : 'status');
    toast.textContent = text;
    manage(toast);
    return toast;
  };

  // 将页面中服务端渲染的非空字段报错汇总到顶部胶囊通知，同时保持 DOM 里的无障碍文案完整且不挤动布局
  const collectFieldErrors = (scope = document) => {
    if (destroyed || !scope) return;
    const seen = new Set();
    scope.querySelectorAll('.ba-field__error').forEach(node => {
      if (node.hidden || node.closest('[hidden]')) return;
      const text = (node.textContent || '').trim();
      if (!text || seen.has(text)) return;
      seen.add(text);
      notify(text, 'error');
    });
  };

  const clear = () => [...records.keys()].forEach(remove);

  if (toastRegion) {
    [...toastRegion.querySelectorAll('[data-toast]')].forEach(manage);
    if (!stack.length) toastRegion.hidden = true;
    if (typeof MutationObserver !== 'undefined') {
      portalObserver = new MutationObserver(() => { if (stack.length) ensureRegion(); });
      portalObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    }
  }

  document.addEventListener('visibilitychange', () => {
    stack.forEach(item => item.sync());
  }, { signal: lifecycle.signal });
  window.addEventListener('baka:page-ready', () => collectFieldErrors(document.getElementById('main-content') || document), { signal: lifecycle.signal });
  window.addEventListener('pagehide', clear, { signal: lifecycle.signal });

  // 首屏服务端表单校验错误自动浮现为原生胶囊通知
  collectFieldErrors(document);

  ui.notifications = {
    notify,
    dismiss,
    collectFieldErrors,
    destroy() {
      destroyed = true;
      portalObserver?.disconnect();
      portalObserver = null;
      clear();
      lifecycle.abort();
    },
  };
})();
