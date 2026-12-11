(() => {
  'use strict';

  // Administrator setup page: step tracking and password helpers.
  // Everything degrades to a plain, working form without it.
  const MIN_PASSWORD = 14;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
    || document.documentElement.dataset.motion === 'reduce'
    || document.documentElement.dataset.performance === 'low';

  const COMMON = new Set(['passwordpassword', 'administrator', '12345678901234']);
  // The same three rules as the server: length, no username inside, not a well-known password.
  const passwordState = (value, name) => {
    if (!value) return 'empty';
    if (value.length < MIN_PASSWORD) return 'short';
    const lowered = value.toLowerCase();
    if (name && lowered.includes(name.toLowerCase())) return 'name';
    if (COMMON.has(lowered)) return 'common';
    return 'ok';
  };

  const init = (scope, signal) => {
    const root = scope.querySelector('[data-setup]');
    const form = root?.querySelector('[data-setup-form]');
    if (!root || !form) return null;

    const field = (name) => form.querySelector(`[name="${name}"]`);
    const username = field('username');
    const displayName = field('display_name');
    const password = field('password');
    const confirm = field('password_confirm');
    const setupCode = field('setup_code');
    const answer = field('human_answer');
    const steps = [...root.querySelectorAll('[data-setup-steps] [data-step]')];
    const stepsList = root.querySelector('[data-setup-steps]');
    const meter = form.querySelector('[data-setup-meter]');
    const strengthText = form.querySelector('[data-setup-strength]');
    const match = form.querySelector('[data-setup-match]');
    const matchText = form.querySelector('[data-setup-match-text]');
    const confirmField = confirm?.closest('[data-setup-field]');
    const peek = form.querySelector('[data-setup-peek]');
    const submit = form.querySelector('[data-setup-submit]');
    const listen = (target, type, handler, options) => target?.addEventListener(type, handler, { ...options, signal });

    const done = {
      account: () => (username?.value.trim().length ?? 0) >= 3 && (displayName?.value.trim().length ?? 0) >= 1,
      password: () => passwordState(password?.value ?? '', username?.value.trim()) === 'ok' && password.value === confirm?.value,
      verify: () => (answer?.value.trim().length ?? 0) === 4 && (!setupCode || setupCode.value.trim().length > 0)
    };
    const order = ['account', 'password', 'verify'];
    let focusedGroup = '';

    const renderSteps = () => {
      const states = order.map((key) => done[key]());
      const firstOpen = states.indexOf(false);
      const current = focusedGroup && !states[order.indexOf(focusedGroup)] ? focusedGroup : (firstOpen < 0 ? '' : order[firstOpen]);
      steps.forEach((item) => {
        const complete = states[order.indexOf(item.dataset.step)];
        item.dataset.done = String(complete);
        if (item.dataset.step === current) item.setAttribute('aria-current', 'step');
        else item.removeAttribute('aria-current');
      });
      const finished = states.filter(Boolean).length;
      stepsList?.style.setProperty('--rail', String(Math.min(1, finished / (order.length - 1))));
      const ready = states.every(Boolean);
      // 三步都填好时，提交按钮轻轻弹一下，表示可以创建了。
      if (submit && submit.classList.contains('is-ready') !== ready) submit.classList.toggle('is-ready', ready);
    };

    // A short crossfade for a label whose meaning changed (not for every keystroke).
    const swapText = (node, text, animate) => {
      if (!node || node.textContent === text) return;
      node.textContent = text;
      if (animate && !reduced() && node.animate) {
        node.animate(
          [{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
          { duration: 260, easing: 'cubic-bezier(.2, .78, .22, 1)' }
        );
      }
    };

    let completeTimer = 0;
    let lastMeter = 'empty';
    const renderMeter = () => {
      if (!meter) return;
      const value = password?.value ?? '';
      const state = passwordState(value, username?.value.trim());
      const length = Math.min(value.length, MIN_PASSWORD);
      const stage = state === 'short' ? (value.length < 5 ? 'low' : (value.length < 10 ? 'mid' : 'high')) : state;
      const changed = state !== lastMeter;
      meter.dataset.state = state;
      meter.dataset.stage = stage;
      meter.style.setProperty('--progress', String(state === 'empty' ? 0 : (state === 'short' ? length / MIN_PASSWORD : 1)));
      meter.setAttribute('aria-valuenow', String(length));
      const label = {
        empty: '',
        short: `${value.length} / ${MIN_PASSWORD}`,
        name: '不能包含用户名',
        common: '太常见了',
        ok: '符合要求'
      }[state];
      swapText(strengthText, label, changed);
      if (state === 'ok' && changed) {
        meter.classList.add('is-complete');
        window.clearTimeout(completeTimer);
        completeTimer = window.setTimeout(() => meter.classList.remove('is-complete'), 1100);
      }
      lastMeter = state;
    };

    let lastMatch = 'idle';
    const renderMatch = () => {
      if (!match || !confirm) return;
      const first = password?.value ?? '';
      const second = confirm.value;
      let state = 'idle';
      if (second) state = second === first ? 'ok' : (first.startsWith(second) ? 'partial' : 'bad');
      match.dataset.state = state;
      if (confirmField) confirmField.dataset.match = state;
      confirm.setAttribute('aria-invalid', state === 'bad' ? 'true' : 'false');
      if (state !== 'idle') {
        swapText(matchText, { ok: '两次一致', partial: '还没输完', bad: '两次不一样' }[state], state !== lastMatch);
      }
      lastMatch = state;
    };

    const renderPassword = () => { renderMeter(); renderMatch(); };

    const refresh = () => { renderPassword(); renderSteps(); };
    listen(form, 'input', refresh);
    listen(form, 'focusin', (event) => {
      focusedGroup = event.target.closest('[data-setup-group]')?.dataset.setupGroup || '';
      renderSteps();
    });
    listen(form, 'focusout', () => { focusedGroup = ''; window.setTimeout(renderSteps, 0); });

    listen(peek, 'click', () => {
      const showing = peek.getAttribute('aria-pressed') !== 'true';
      peek.setAttribute('aria-pressed', String(showing));
      peek.setAttribute('aria-label', showing ? '隐藏密码' : '显示密码');
      peek.textContent = showing ? '隐藏' : '显示';
      [password, confirm].forEach((input) => {
        if (!input) return;
        input.type = showing ? 'text' : 'password';
        if (showing) input.dataset.peeked = ''; else delete input.dataset.peeked;
      });
    });

    // ---- checks (same rules and same words as the server) and the red hints ----
    const required = (value) => value.trim().length > 0;
    const rules = [
      { input: username, run: (v) => (!required(v) ? '请填写管理员用户名。' : (v.length < 3 || v.length > 50 ? '用户名需要 3 到 50 个字符。' : '')) },
      { input: displayName, run: (v) => (!required(v) ? '请填写显示名称。' : (v.length > 80 ? '显示名称最多 80 个字符。' : '')) },
      {
        input: password,
        run: (v) => {
          if (!required(v)) return '请设置管理员密码。';
          if (v.length < MIN_PASSWORD || v.length > 256) return `密码需要 ${MIN_PASSWORD} 到 256 个字符。`;
          const state = passwordState(v, username?.value.trim());
          if (state === 'name') return '密码不能包含用户名。';
          return state === 'common' ? '密码过于常见，请改用独立的长密码。' : '';
        }
      },
      { input: confirm, run: (v) => (!required(v) ? '请再输入一遍密码。' : (v !== password?.value ? '两次输入的密码不一致。' : '')) },
      { input: setupCode, run: (v) => (!required(v) ? '请填写一次性初始化口令。' : (v.length > 128 ? '口令太长了。' : '')) },
      { input: answer, run: (v) => (v.trim().length !== 4 ? '请输入图中的 4 个字符。' : '') }
    ].filter((rule) => rule.input);

    // 校验错误保留在无障碍 DOM 节点中，同时使用顶部原生胶囊通知提醒，绝不挤动文本框或错位密码显示按钮。
    const showHint = (input, message) => {
      const wrapper = input.closest('.setup-field, .human-check__field');
      if (!wrapper) return;
      input.setAttribute('aria-invalid', 'true');
      let note = wrapper.querySelector('.ba-field__error');
      if (!note) {
        note = document.createElement('small');
        note.className = 'ba-field__error';
        note.setAttribute('role', 'alert');
        wrapper.append(note);
      }
      note.textContent = message;
      wrapper.classList.add('has-error');
      const clear = () => {
        input.setAttribute('aria-invalid', 'false');
        note.remove();
        wrapper.classList.remove('has-error');
      };
      input.addEventListener('input', clear, { once: true, signal });
    };

    let busyTimer = 0;
    listen(form, 'submit', (event) => {
      // Other page scripts may submit the form a second time; never cancel that one.
      if (submit?.getAttribute('aria-busy') === 'true') return;
      const failed = rules.map((rule) => ({ rule, message: rule.run(rule.input.value) })).filter((item) => item.message);
      if (failed.length) {
        // Stop here: nothing is sent, so the captcha picture and everything typed stay as they are.
        event.preventDefault();
        failed.forEach(({ rule, message }) => showHint(rule.input, message));
        window.BakaUI?.notifications?.notify(failed[0].message, 'error');
        const first = failed[0].rule.input;
        first.focus({ preventScroll: true });
        first.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
        return;
      }
      // Mark busy after the browser has collected the form data (it reads the button value).
      busyTimer = window.setTimeout(() => {
        submit?.setAttribute('aria-busy', 'true');
        const label = submit?.querySelector('.setup-submit__label');
        if (label) { label.dataset.idleText = label.dataset.idleText || label.textContent; label.textContent = '正在创建…'; }
      }, 0);
    });
    // Coming back through the bfcache must not leave the button stuck.
    listen(window, 'pageshow', () => {
      submit?.removeAttribute('aria-busy');
      const label = submit?.querySelector('.setup-submit__label');
      if (label?.dataset.idleText) label.textContent = label.dataset.idleText;
    });

    refresh();
    // A server-side error on a later group points the steps at that group.
    const failing = form.querySelector('.has-error, .ba-field__error:not(:empty)');
    if (failing) focusedGroup = failing.closest('[data-setup-group]')?.dataset.setupGroup || '';
    renderSteps();
    focusedGroup = '';

    return () => { window.clearTimeout(busyTimer); window.clearTimeout(completeTimer); };
  };

  const start = () => init(document, new AbortController().signal);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
