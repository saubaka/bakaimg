(() => {
  const ui = window.BakaUI = window.BakaUI || {};
  const root = document.documentElement;
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const records = new WeakMap();
  const mounted = new Set();
  const listeners = new AbortController();

  // 与 Baka Mail / Baka ID / Baka Colab 对齐的阅读顺序分层入场动效：
  // 卡片/大块（860ms，上浮 20px + 缩放 .985）、普通块（700ms）、内部标题文字控件（560ms，上浮 10px）、表格行（440ms）；
  // 按视觉几何分横排与行内从左到右扫描；滚动时进入视口入场、离开视口出场、回来重播；结束后不留变换（fill: 'backwards'）。
  const CARDS = [
    '.ba-panel', '.auth-card', '.setup-card', '.photo-window', '.upload-stage',
    '.share-stage', '.image-stage', '.policy-card', '.transition-choice', '.dialog-style-choice',
  ];
  const BLOCKS = [
    '.ba-panel', '.ba-empty', '.ba-tabs', '.ba-table tbody tr',
    '.tile', '.figure', '.photo-window',
    '.album-choice', '.album-order article', '.favorite-tile', '.auth-card', '.policy-card',
    '.token-reveal', '.token-list > *', '.share-stage', '.image-stage', '.share-side',
    '.upload-stage', '.page-head', '.section-head', '.site-footer',
    // 初始化页
    '.setup-brand', '.setup-steps', '.setup-card', '.setup-card__head', '.setup-group > legend',
    '.setup-bundle', '.human-check', '.setup-submit-wrap',
    // 后台：页顶、版块标题、各类设置块、表格表头、时间线与事件列表
    '.admin-topbar', '.section-heading', '.role-card', '.editor-card', '.transition-choice',
    '.dialog-style-choice', '.transition-duration-card', '.appearance-color-card',
    '.dialog-shape-card', '.dialog-preview-panel', '.gateway-connection-card',
    '.gateway-binding-card', '.setting-toggle', '.ba-table thead', '.event-list > *', '.timeline-list > *',
    '.admin-figures > *', '.role-fieldset', '.storage-users > *',
    '[data-reveal]',
  ];
  const TEXT = [
    'h1', 'h2', 'h3', '.page-head__desc', '.form-footnote', '.auth-secondary', '.auth-product', '.auth-switch', '.auth-secondary-nav',
    '.security-note', 'legend', '.policy-card p', '.policy-card li',
    '.tile__body', '.ba-empty p', '#main-content p',
    '.ba-table__who', '.ba-table td > strong', '.role-card p', '.editor-card p', '.muted',
  ];
  const CONTROLS = [
    '.ba-button', '.ba-field', '.check-field', '.copy-field', '.ba-badge', '.chip-row', '.search-form',
    '.ba-avatar', '.admin-thumb', '.quota-meter', '.ba-select', '.ba-input',
  ];
  // 固定界面（导航、菜单、弹窗、提示）与折叠惰性区不参与滚动动画。
  const FIXED = '.site-header, .mobile-bottom-nav, .mobile-drawer, .drawer-backdrop, .toast-region, '
    + '.ba-dialog, .app-system-dialog, .identity-menu, .upload-visibility__menu, .ba-rail, .admin-sidebar, '
    + '.media-frame__error, .admin-menu-button, .gateway-connection-editor:not(.is-open), [inert], [data-no-motion]';
  const CARD_MATCH = CARDS.join(',');
  const PART_MATCH = [...TEXT, ...CONTROLS].join(',');
  const NAMED_BLOCKS = BLOCKS.filter(item => item !== '[data-reveal]').join(',');
  const SELECTOR = [...BLOCKS, ...TEXT, ...CONTROLS].join(',');
  const selector = () => SELECTOR;

  const STAGGER = 70, MAX_DELAY = 700, CHILD_GAP = 45, SAME_ROW_GAP = 25, CHILD_LEAD = 110, CHILD_CAP = 420;
  const CARD_DURATION = 860, DURATION = 700, PART_DURATION = 560, ROW_DURATION = 440, EXIT_DURATION = 260;
  const CARD_DISTANCE = 20, DISTANCE = 18, PART_DISTANCE = 10, ROW_DISTANCE = 8, EXIT_DISTANCE = 10, FROM_SCALE = .985;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  let observer = null, mutations = null, suspended = false, pending = [], flushFrame = 0, firstFlush = true;
  let interacted = false;
  ['pointerdown', 'keydown', 'touchstart'].forEach(name => document.addEventListener(name, () => { interacted = true; }, { capture: true, passive: true, once: true }));

  const reduced = () => root.dataset.motion === 'reduce' || root.dataset.performance === 'low'
    || (root.dataset.motion !== 'full' && media.matches) || !Element.prototype.animate;
  const visible = element => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.top < innerHeight * .94 && rect.bottom > 0;
  };
  const isRow = element => element.matches('tr');
  const managedParent = element => element.parentElement?.closest('[data-motion-managed]') || null;
  const routeLead = () => {
    if (!root.classList.contains('is-page-entering')) return 0;
    return (Number.parseInt(getComputedStyle(root).getPropertyValue('--route-content-delay'), 10) || 115) + 80;
  };

  const specOf = element => {
    if (isRow(element)) return { duration: ROW_DURATION, distance: ROW_DISTANCE, scaled: false };
    if (element.matches(CARD_MATCH)) return { duration: CARD_DURATION, distance: CARD_DISTANCE, scaled: true };
    if (element.matches(PART_MATCH) && !element.matches(NAMED_BLOCKS)) {
      return { duration: PART_DURATION, distance: PART_DISTANCE, scaled: false };
    }
    return { duration: DURATION, distance: DISTANCE, scaled: true };
  };

  // 短暂锁住刚好能容纳内容的滚动容器，避免入场位移时闪出滚动条
  const holdCounts = new WeakMap();
  const holdScroll = (element, animation) => {
    const host = element.closest('.admin-main, #main-content');
    if (!host || host.scrollHeight > host.clientHeight + 2) return;
    const count = (holdCounts.get(host) || 0) + 1;
    holdCounts.set(host, count);
    if (count === 1) host.setAttribute('data-entrance-hold', '');
    const releaseHold = () => {
      const next = Math.max(0, (holdCounts.get(host) || 1) - 1);
      holdCounts.set(host, next);
      if (next === 0) host.removeAttribute('data-entrance-hold');
    };
    animation.finished.then(releaseHold, releaseHold);
  };

  const finish = (element, record) => {
    record.animation = null;
    element.classList.remove('is-motion-pending');
    element.classList.add('is-revealed');
    element.dataset.motionState = 'settled';
  };
  const settle = element => {
    const record = records.get(element);
    if (!record) return;
    record.animation?.cancel();
    record.shown = true;
    observer?.unobserve(element);
    finish(element, record);
  };

  // 入场：from 为 -1 表示从上方进入（向上滚动），1 表示从下方进入。
  const enter = (element, delay, from = 1) => {
    const record = records.get(element);
    if (!record || record.shown || suspended) return;
    record.shown = true;
    record.delay = delay;
    record.animation?.cancel();
    if (reduced() || (interacted && element.contains(document.activeElement))) { finish(element, record); return; }
    element.classList.remove('is-motion-pending');
    element.dataset.motionState = 'entering';
    const spec = specOf(element);
    const frames = spec.scaled
      ? [{ opacity: 0, transform: `translateY(${DISTANCE * from}px) scale(${FROM_SCALE})` }, { opacity: 1, transform: 'translateY(0) scale(1)' }]
      : [{ opacity: 0, transform: `translateY(${spec.distance * from}px)` }, { opacity: 1, transform: 'translateY(0)' }];
    try {
      record.animation = element.animate(frames, { duration: spec.duration, delay, easing: EASE, fill: 'backwards' });
      holdScroll(element, record.animation);
      record.animation.finished.then(() => finish(element, record)).catch(() => {});
    } catch (_) { finish(element, record); }
  };

  // 出场：离开视口时淡出并朝离开的方向挪一点；结束后回到“待入场”，再次进入会重播入场。
  const leave = (element, toward) => {
    const record = records.get(element);
    if (!record || !record.shown || suspended || reduced()) return;
    if (element.contains(document.activeElement)) return;
    record.shown = false;
    record.animation?.cancel();
    element.dataset.motionState = 'leaving';
    const park = () => {
      if (record.shown) return;
      record.animation = null;
      element.classList.remove('is-revealed');
      element.classList.add('is-motion-pending');
      element.dataset.motionState = 'idle';
    };
    try {
      record.animation = element.animate(
        [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: `translateY(${EXIT_DISTANCE * toward}px)` }],
        { duration: EXIT_DURATION, easing: 'ease-in', fill: 'backwards' },
      );
      element.classList.add('is-motion-pending');
      record.animation.finished.then(park).catch(() => {});
    } catch (_) { park(); }
  };

  // 按视觉位置（从上到下，同行从左到右）排定延迟，让同排卡片和卡片内零件连贯扫过
  const sweepByRect = (entries, rowStep, sameRowStep, cap) => {
    const ordered = [...entries].sort((a, b) => (Math.abs(a.rect.top - b.rect.top) > 10 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left));
    const rows = [];
    ordered.forEach(entry => {
      const center = (entry.rect.top + entry.rect.bottom) / 2;
      const row = rows.slice(-2).find(candidate => center >= candidate.top - 4 && center <= candidate.bottom + 4);
      if (row) row.items.push(entry);
      else rows.push({ top: entry.rect.top, bottom: Math.max(entry.rect.bottom, entry.rect.top + 1), items: [entry] });
    });
    const delays = new Map();
    let cursor = 0;
    rows.forEach((row, rowIndex) => {
      if (rowIndex > 0) cursor += rowIndex > 8 ? Math.round(rowStep * 0.55) : rowStep;
      row.items.sort((a, b) => a.rect.left - b.rect.left).forEach((entry, colIndex) => {
        delays.set(entry.element, Math.min(cursor + colIndex * sameRowStep, cap));
      });
    });
    return delays;
  };

  const flush = () => {
    flushFrame = 0;
    const batch = pending.filter(item => item.element.isConnected && records.has(item.element));
    pending = [];
    if (!batch.length) return;
    const lead = firstFlush ? routeLead() : 0;
    firstFlush = false;

    const measured = batch.map(item => ({ ...item, rect: item.element.getBoundingClientRect(), parent: managedParent(item.element) }));
    const topLevel = [];
    const byParent = new Map();
    measured.forEach(entry => {
      const parentRecord = entry.parent && records.get(entry.parent);
      if (parentRecord && !isRow(entry.element)) {
        const list = byParent.get(entry.parent) || [];
        list.push(entry);
        byParent.set(entry.parent, list);
      } else {
        topLevel.push(entry);
      }
    });

    const topDelays = sweepByRect(topLevel, STAGGER, STAGGER, MAX_DELAY);
    topLevel.forEach(entry => {
      const delay = lead + (topDelays.get(entry.element) || 0);
      enter(entry.element, delay, entry.from);
    });

    byParent.forEach((children, parent) => {
      const parentRecord = records.get(parent);
      const base = typeof parentRecord?.delay === 'number' ? parentRecord.delay + CHILD_LEAD : lead;
      const childDelays = sweepByRect(children, CHILD_GAP, SAME_ROW_GAP, CHILD_CAP);
      children.forEach(entry => {
        enter(entry.element, base + (childDelays.get(entry.element) || 0), entry.from);
      });
    });
  };
  const queue = (element, from = 1) => {
    const existing = pending.find(item => item.element === element);
    if (existing) existing.from = from;
    else pending.push({ element, from });
    if (!flushFrame) flushFrame = requestAnimationFrame(flush);
  };

  const register = element => {
    if (!element.isConnected || records.has(element)) return;
    if (element.closest(FIXED)) return;
    if (element.matches('[data-reveal]') && !element.matches(NAMED_BLOCKS) && element.querySelector(selector())) return;
    if (element.matches(TEXT.concat(CONTROLS).join(','))
      && element.closest('.page-head, .section-head, .section-heading, .admin-topbar')
      && !element.matches('.ba-button')) return;
    if (element.matches('.ba-input, .ba-select') && element.closest('.ba-field')) return;
    if (element.matches('.ba-avatar, .admin-thumb') && element.closest('tr')) return;
    const record = { animation: null, shown: false, delay: null };
    records.set(element, record);
    mounted.add(element);
    element.setAttribute('data-motion-managed', '');
    if (element.matches('.card, .ba-panel')) element.setAttribute('data-card-motion', '');
    if (reduced()) { settle(element); return; }
    element.classList.add('is-motion-pending');
    element.dataset.motionState = 'idle';
    if (observer) observer.observe(element);
    else if (visible(element)) queue(element);
  };
  const prepare = (scope = document) => {
    const candidates = [...scope.querySelectorAll(selector())];
    if (scope instanceof Element && scope.matches(selector())) candidates.unshift(scope);
    candidates.forEach(register);
  };
  const release = element => {
    const record = records.get(element);
    if (!record) return;
    record.animation?.cancel();
    observer?.unobserve(element);
    records.delete(element);
    mounted.delete(element);
    element.removeAttribute('data-motion-managed');
    delete element.dataset.motionState;
    element.classList.remove('is-motion-pending');
    element.classList.add('is-revealed');
  };
  const preferencesChanged = () => { if (reduced()) mounted.forEach(settle); };

  // 轻盈回弹按压反馈（对齐 Mail / Colab pressFeedback.ts）
  const pressFrames = [
    { transform: 'scale(1)' },
    { transform: 'scale(.965)', offset: .28 },
    { transform: 'scale(1.015)', offset: .7 },
    { transform: 'scale(1)' },
  ];
  const pressAnimations = new WeakMap();
  document.addEventListener('click', event => {
    if (reduced()) return;
    const button = event.target.closest?.('.ba-button');
    if (!button || button.disabled || !button.animate) return;
    pressAnimations.get(button)?.cancel();
    try {
      pressAnimations.set(button, button.animate(pressFrames, { duration: 340, easing: 'cubic-bezier(.2,.8,.25,1)' }));
    } catch (_) { /* ignore */ }
  }, { passive: true, signal: listeners.signal });

  const connect = () => {
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          const bounds = entry.rootBounds || { top: 0, bottom: innerHeight };
          const above = entry.boundingClientRect.bottom <= bounds.top + 1;
          const below = entry.boundingClientRect.top >= bounds.bottom - 1;
          if (entry.isIntersecting) queue(entry.target, entry.boundingClientRect.top < bounds.top ? -1 : 1);
          else if (above) leave(entry.target, -1);
          else if (below) leave(entry.target, 1);
        });
      }, { threshold: 0, rootMargin: '-4% 0px -5% 0px' });
    } else {
      window.addEventListener('scroll', () => mounted.forEach(element => {
        if (!records.get(element)?.shown && visible(element)) queue(element);
      }), { passive: true, signal: listeners.signal });
    }
    let rescue = 0;
    window.addEventListener('scroll', () => {
      if (rescue || suspended) return;
      rescue = requestAnimationFrame(() => {
        rescue = 0;
        if (innerHeight + scrollY < document.documentElement.scrollHeight - 4) return;
        mounted.forEach(element => { if (!records.get(element)?.shown && visible(element)) queue(element); });
      });
    }, { passive: true, signal: listeners.signal });
    mutations = new MutationObserver(entries => {
      for (const element of mounted) if (!element.isConnected) release(element);
      entries.forEach(entry => entry.addedNodes.forEach(node => { if (node instanceof Element) prepare(node); }));
    });
    mutations.observe(root, { childList: true, subtree: true });
    const preferences = new MutationObserver(preferencesChanged);
    preferences.observe(root, { attributes: true, attributeFilter: ['data-motion', 'data-performance'] });
    ui.motionPreferencesObserver = preferences;
    media.addEventListener('change', preferencesChanged, { signal: listeners.signal });
    document.addEventListener('focusin', event => {
      if (!interacted) return;
      for (const element of mounted) if (element.contains(event.target)) settle(element);
    }, { signal: listeners.signal });
    window.addEventListener('pagehide', () => {
      suspended = true;
      cancelAnimationFrame(flushFrame);
      flushFrame = 0;
      pending = [];
      mounted.forEach(settle);
    }, { signal: listeners.signal });
    window.addEventListener('pageshow', event => { if (event.persisted) suspended = false; }, { signal: listeners.signal });
  };
  connect();
  ui.motion = {
    prepare,
    release,
    reduced,
    beginSequence() { firstFlush = true; },
    destroy() {
      suspended = true;
      cancelAnimationFrame(flushFrame);
      flushFrame = 0;
      listeners.abort();
      observer?.disconnect();
      mutations?.disconnect();
      ui.motionPreferencesObserver?.disconnect();
      [...mounted].forEach(release);
    },
    inspect(element) {
      const record = records.get(element);
      return record ? { state: element.dataset.motionState, animating: Boolean(record.animation), done: record.shown } : null;
    },
    stats() { return { mounted: mounted.size, queued: pending.length, driver: observer ? 'intersection' : 'scroll', suspended }; },
  };
})();
