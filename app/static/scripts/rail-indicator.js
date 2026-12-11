(() => {
  // 后台侧栏：当前项浅蓝胶囊平滑追踪（含分组展开收起过程）；
  // 同时提供 Colab AppRail 风格的悬停跟随滑块，项与项之间轻柔滑过。
  const ui = window.BakaUI = window.BakaUI || {};
  const root = document.documentElement;
  const nav = document.querySelector('.admin-nav');
  if (!nav || !document.body.classList.contains('admin-body')) return;

  const lifecycle = new AbortController();
  const hoverPill = document.createElement('span');
  hoverPill.className = 'admin-nav__hover';
  hoverPill.setAttribute('aria-hidden', 'true');
  const indicator = document.createElement('span');
  indicator.className = 'admin-nav__indicator';
  indicator.setAttribute('aria-hidden', 'true');
  nav.prepend(hoverPill, indicator);
  nav.classList.add('has-indicator');

  const FOLLOW = 0.28, SETTLE = 0.4;
  let frame = 0, until = 0, ready = false, y = 0, h = 0;
  let hoveredItem = null;
  const reduced = () => (ui.motion?.reduced
    ? ui.motion.reduced()
    : root.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches);
  const current = () => [...nav.querySelectorAll('.is-current')].find(node => node.offsetHeight > 0);

  const step = () => {
    frame = 0;
    const link = current();
    if (!link) {
      if (indicator.classList.contains('is-shown')) indicator.classList.remove('is-shown');
    } else {
      const box = nav.getBoundingClientRect(), rect = link.getBoundingClientRect();
      const targetY = rect.top - box.top + nav.scrollTop, targetH = rect.height;
      const snap = !ready || reduced() || !indicator.classList.contains('is-shown');
      y = snap ? targetY : y + (targetY - y) * FOLLOW;
      h = snap ? targetH : h + (targetH - h) * FOLLOW;
      const settled = Math.abs(targetY - y) < SETTLE && Math.abs(targetH - h) < SETTLE;
      if (settled) { y = targetY; h = targetH; }
      indicator.style.left = `${rect.left - box.left}px`;
      indicator.style.width = `${rect.width}px`;
      indicator.style.height = `${h}px`;
      indicator.style.transform = `translateY(${y}px)`;
      if (!indicator.classList.contains('is-shown')) indicator.classList.add('is-shown');
      if (!settled) { frame = requestAnimationFrame(step); return; }
    }
    if (performance.now() < until) frame = requestAnimationFrame(step);
  };
  const follow = (ms = 900) => {
    until = Math.max(until, performance.now() + ms);
    if (!frame) frame = requestAnimationFrame(step);
  };

  // 悬停跟随滑块：只在非当前项上出现，移入瞬间就位、项间柔和滑行
  const placeHover = (item, jump) => {
    if (!item || item.classList.contains('is-current') || !item.offsetHeight) {
      hoverPill.classList.remove('is-on');
      hoveredItem = null;
      return;
    }
    const box = nav.getBoundingClientRect(), rect = item.getBoundingClientRect();
    const top = rect.top - box.top + nav.scrollTop;
    const left = rect.left - box.left;
    if (jump || reduced()) hoverPill.classList.add('is-jump');
    hoverPill.style.width = `${rect.width}px`;
    hoverPill.style.height = `${rect.height}px`;
    hoverPill.style.translate = `${left}px ${top}px`;
    if (jump || reduced()) {
      void hoverPill.offsetWidth;
      hoverPill.classList.remove('is-jump');
    }
    hoverPill.classList.add('is-on');
    hoveredItem = item;
  };
  nav.addEventListener('pointerover', event => {
    const item = event.target.closest?.('.ba-rail__link');
    if (!item || !nav.contains(item) || item === hoveredItem) return;
    placeHover(item, !hoverPill.classList.contains('is-on'));
  }, { passive: true, signal: lifecycle.signal });
  nav.addEventListener('pointerleave', () => {
    hoverPill.classList.remove('is-on');
    hoveredItem = null;
  }, { passive: true, signal: lifecycle.signal });

  new MutationObserver(records => {
    if (records.some(record => record.target !== indicator && record.target !== hoverPill)) follow();
  }).observe(nav, { attributes: true, subtree: true, attributeFilter: ['class', 'aria-expanded'] });
  window.addEventListener('resize', () => {
    follow(300);
    if (hoveredItem) placeHover(hoveredItem, true);
  }, { passive: true, signal: lifecycle.signal });
  document.fonts?.ready?.then(() => follow(300));
  step();
  requestAnimationFrame(() => requestAnimationFrame(() => { ready = true; }));

  ui.railIndicator = {
    follow,
    destroy() {
      cancelAnimationFrame(frame);
      lifecycle.abort();
      indicator.remove();
      hoverPill.remove();
      nav.classList.remove('has-indicator');
    },
  };
})();
