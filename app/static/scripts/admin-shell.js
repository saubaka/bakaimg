(() => {
  // 后台常驻侧栏：点侧栏菜单（以及内容里指向后台其他页面的链接）时，只替换顶栏标题和右侧内容，
  // 侧栏不重新加载，当前项和展开的分组沿用原来的动画；要去前台、菜单结构不一致或取页面失败时仍然整页打开。
  const ui = window.BakaUI = window.BakaUI || {};
  const root = document.documentElement;
  const shell = document.querySelector('.admin-shell');
  const sidebar = document.getElementById('admin-sidebar');
  const brand = sidebar?.querySelector('.admin-brand');
  const heading = document.querySelector('.admin-topbar__title');
  const main = document.getElementById('main-content');
  if (!document.body.classList.contains('admin-body') || !shell || !sidebar || !brand || !heading || !main
    || !window.fetch || !window.DOMParser || !window.history?.pushState) return;

  const lifecycle = new AbortController();
  // 后台路径可以在后台里改：以侧栏自己的首页链接为准，只有这个路径下的页面才局部换页。
  const prefix = `/${new URL(brand.href, location.href).pathname.split('/')[1]}/`;
  const COVER = { stretch: 0.58, fade: 0.27, 'zoom-blur': 0.42, none: 0 };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const reduced = () => (ui.motion ? ui.motion.reduced() : matchMedia('(prefers-reduced-motion: reduce)').matches);
  const transitionDuration = () => Math.max(300, Math.min(2400, Number.parseInt(root.dataset.transitionDuration, 10) || 720));
  const coverDelay = () => {
    if (reduced() || root.dataset.performance === 'low') return 0;
    return Math.round(transitionDuration() * (COVER[root.dataset.pageTransition] ?? COVER.stretch));
  };
  const keyOf = location_ => `${location_.pathname}${location_.search}`;
  const pathOf = raw => (raw || '').split('#')[0].split('?')[0];

  let controller = null, version = 0, currentKey = keyOf(location), enteringTimer = 0, remembered = 0;
  // 页面取得慢（超过 LOADER_GATE）才出现线稿加载动画，出现后至少停留 LOADER_HOLD，避免一闪而过。
  const LOADER_GATE = 420, LOADER_HOLD = 480;
  const loading = document.querySelector('[data-admin-loading]');
  let gate = 0, loaderShownAt = 0, loaderHide = 0;
  const showLoader = () => {
    if (!loading) return;
    window.clearTimeout(loaderHide);
    loading.hidden = false;
    loaderShownAt = performance.now();
    requestAnimationFrame(() => loading.classList.add('is-visible'));
  };
  const hideLoader = () => {
    window.clearTimeout(gate);
    gate = 0;
    if (!loading || loading.hidden) return;
    loaderShownAt = 0;
    loading.classList.remove('is-visible');
    loaderHide = window.setTimeout(() => { if (!loading.classList.contains('is-visible')) loading.hidden = true; }, 220);
  };
  const prefetched = new Map();

  // ---- 能不能局部换页 ----
  const eligible = (link, event) => {
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
    if ((link.target && link.target !== '_self') || link.hasAttribute('download') || link.hasAttribute('data-shell-skip') || link.dataset.noTransition !== undefined) return null;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(prefix)) return null;
    return url;
  };
  // 菜单项一致（同样的分组、同样的链接）才可以只换内容；权限变了就整页重新载入。
  const signature = scope => [...scope.querySelectorAll('.admin-nav [data-admin-menu-group]')].map(group => (
    `${group.dataset.menuKey}:${[...group.querySelectorAll('a[href]')].map(node => pathOf(node.getAttribute('href'))).join(',')}`
  )).join('|');
  const compatible = doc => Boolean(
    doc.body.classList.contains('admin-body') && doc.querySelector('.admin-shell') && doc.querySelector('.admin-topbar__title')
    && doc.getElementById('main-content') && signature(doc) === signature(document),
  );

  // ---- 侧栏状态 ----
  const railLinks = scope => [...scope.querySelectorAll('.admin-nav a[href]')];
  const syncSidebar = doc => {
    const theirs = railLinks(doc);
    railLinks(document).forEach((node, index) => {
      const next = theirs[index];
      if (!next) return;
      node.classList.toggle('is-current', next.classList.contains('is-current'));
      const state = next.getAttribute('aria-current');
      if (state === null) node.removeAttribute('aria-current'); else node.setAttribute('aria-current', state);
    });
    shell.classList.toggle('admin-menu--compact', doc.querySelector('.admin-shell').classList.contains('admin-menu--compact'));
    ui.navigation?.syncAdminMenu?.();
  };
  // 点下去的那一刻，当前项就换过去、分组就开始展开，不等页面回来。
  const highlight = link => {
    railLinks(document).forEach(node => {
      const on = node === link;
      node.classList.toggle('is-current', on);
      if (node.hasAttribute('aria-current')) node.setAttribute('aria-current', on ? 'page' : 'false');
    });
    ui.navigation?.syncAdminMenu?.();
  };

  // ---- 取页面 ----
  const fetchPage = (url, signal) => fetch(url, {
    signal, credentials: 'same-origin', headers: { 'X-Requested-With': 'bakashell', Accept: 'text/html' },
  }).then(async response => {
    const type = response.headers.get('content-type') || '';
    const finalUrl = new URL(response.url);
    if (!response.ok || !type.includes('text/html') || !finalUrl.pathname.startsWith(prefix)) throw new Error('full-navigation');
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    if (!compatible(doc)) throw new Error('full-navigation');
    return { doc, finalUrl };
  });
  const prefetch = link => {
    const url = eligible(link, { button: 0 });
    if (!url || keyOf(url) === currentKey) return;
    const cached = prefetched.get(url.href);
    if (cached && performance.now() - cached.at < 8000) return;
    prefetched.set(url.href, { at: performance.now(), promise: fetchPage(url.href).catch(() => null) });
  };

  const hardNavigate = href => { hideLoader(); root.classList.remove('is-admin-leaving'); window.location.assign(href); };
  const adopt = node => [...node.childNodes].map(child => document.importNode(child, true));

  const swap = ({ doc, finalUrl }, push, y) => {
    if (push) {
      try {
        history.replaceState({ ...(history.state || {}), y: Math.round(scrollY) }, '');
        history.pushState({ adminShell: true, y: 0 }, '', finalUrl.href);
      } catch (_) { hardNavigate(finalUrl.href); return; }
    }
    const hadFocus = main.contains(document.activeElement);
    window.dispatchEvent(new Event('baka:page-leave'));
    ui.motion?.beginSequence?.();
    document.title = doc.title;
    heading.replaceChildren(...adopt(doc.querySelector('.admin-topbar__title')));
    main.replaceChildren(...adopt(doc.getElementById('main-content')));
    syncSidebar(doc);
    currentKey = keyOf(finalUrl);
    window.scrollTo(0, y || 0);
    if (hadFocus) main.focus({ preventScroll: true });
    hideLoader();
    root.classList.remove('is-admin-leaving');
    if (!reduced() && root.dataset.pageTransition !== 'none') {
      root.classList.add('is-admin-entering');
      window.clearTimeout(enteringTimer);
      enteringTimer = window.setTimeout(() => root.classList.remove('is-admin-entering'), Math.max(1100, Math.round(transitionDuration() * 1.6)));
    }
    // 服务端放在这一页里的提示（保存成功之类），换页后照常弹出。
    doc.querySelectorAll('[data-toast-region] [data-toast]').forEach(toast => {
      const text = toast.textContent.replace('×', '').trim();
      if (text) ui.notifications?.notify(text, toast.dataset.toastCategory || 'info');
    });
    window.dispatchEvent(new Event('baka:page-ready'));
    ui.loadLine?.finish({ scope: main });
  };

  const go = async (url, { push = true, trigger = null, y = 0 } = {}) => {
    controller?.abort();
    controller = new AbortController();
    const mine = ++version;
    ui.loadLine?.start();
    if (trigger) highlight(trigger);
    if (sidebar.classList.contains('is-open')) ui.navigation?.closeAdminDrawer?.();
    const cover = coverDelay();
    if (cover) root.classList.add('is-admin-leaving');
    const started = performance.now();
    window.clearTimeout(gate);
    gate = window.setTimeout(showLoader, LOADER_GATE);
    let result;
    try {
      const cached = prefetched.get(url.href);
      const cachedResult = cached && performance.now() - cached.at < 8000 ? await cached.promise : null;
      result = cachedResult || await fetchPage(url.href, controller.signal);
    } catch (error) {
      if (error?.name === 'AbortError' || mine !== version) return;
      hardNavigate(url.href);
      return;
    }
    if (mine !== version) return;
    const remaining = cover - (performance.now() - started);
    if (remaining > 0) await sleep(remaining);
    if (mine !== version) return;
    if (loaderShownAt) {
      const held = LOADER_HOLD - (performance.now() - loaderShownAt);
      if (held > 0) await sleep(held);
      if (mine !== version) return;
    }
    swap(result, push, y);
  };

  const visit = (href, options = {}) => {
    const url = new URL(href, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith(prefix) || keyOf(url) === currentKey) return false;
    go(url, options);
    return true;
  };

  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    const url = eligible(link, event);
    if (!url) return;
    // 点当前菜单项：什么都不做；同一页、只有锚点不同：交给浏览器。
    if (keyOf(url) === currentKey) {
      if (!url.hash && link.closest('#admin-sidebar')) event.preventDefault();
      return;
    }
    event.preventDefault();
    go(url, { trigger: link.closest('.admin-nav') ? link : null });
  }, { capture: true, signal: lifecycle.signal });

  ['pointerenter', 'touchstart', 'focusin'].forEach(name => {
    document.addEventListener(name, event => {
      const link = event.target.closest?.('#admin-sidebar a[href]');
      if (link) prefetch(link);
    }, { capture: true, passive: true, signal: lifecycle.signal });
  });

  window.addEventListener('popstate', event => {
    if (keyOf(location) === currentKey) return;
    go(new URL(location.href), { push: false, y: event.state?.y || 0 });
  }, { signal: lifecycle.signal });

  // 记住当前滚动位置，后退时回到原处；整页打开后又“后退”回来时也一样。
  window.addEventListener('scroll', () => {
    window.clearTimeout(remembered);
    remembered = window.setTimeout(() => {
      try { history.replaceState({ ...(history.state || {}), y: Math.round(scrollY) }, ''); } catch (_) { /* 记不住也没关系 */ }
    }, 120);
  }, { passive: true, signal: lifecycle.signal });
  try {
    history.scrollRestoration = 'manual';
    const entry = performance.getEntriesByType('navigation')[0];
    if (entry?.type === 'back_forward' && history.state?.y) window.scrollTo(0, history.state.y);
  } catch (_) { /* 不支持就用浏览器默认 */ }

  window.addEventListener('pageshow', event => { if (event.persisted) { controller?.abort(); root.classList.remove('is-admin-leaving'); } }, { signal: lifecycle.signal });
  ui.adminShell = {
    visit,
    status: () => ({ key: currentKey, prefix, prefetched: prefetched.size }),
    destroy() { controller?.abort(); lifecycle.abort(); },
  };
})();
