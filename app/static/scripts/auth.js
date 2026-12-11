(() => {
  const lifecycle = new AbortController();
  let page = null;
  let capsNotified = false;

  const fieldLabel = input => input.closest('.ba-field')?.querySelector('[data-field-label]')?.textContent?.trim() || '这一项';

  const markInvalid = (input, message) => {
    input.setAttribute('aria-invalid', 'true');
    const errorNode = document.getElementById(input.getAttribute('aria-describedby') || '');
    if (errorNode) errorNode.textContent = message;
  };

  const validateAuthForm = form => {
    const errors = [];
    const fields = [...form.querySelectorAll('.ba-field input:not([type="hidden"]):not([type="checkbox"])')];
    const password = form.querySelector('input[name="password"]');
    const confirmPassword = form.querySelector('input[name="confirm_password"]');

    fields.forEach(input => {
      const value = input.value.trim();
      const label = fieldLabel(input);
      let message = '';
      if (!value) {
        message = `请填写${label}。`;
      } else if (input.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        message = '请输入有效的邮箱地址。';
      } else if (input.name === 'username' && (value.length < 3 || value.length > 50)) {
        message = '用户名需要3～50个字符。';
      } else if (input.name === 'password' && confirmPassword && (input.value.length < 12 || input.value.length > 256)) {
        message = '密码需要12～256个字符。';
      } else if (input.name === 'confirm_password' && password && input.value !== password.value) {
        message = '两次输入的密码不一致。';
      }
      if (message) {
        markInvalid(input, message);
        errors.push({ input, message });
      }
    });
    return errors;
  };

  // 页面里的内容可以被局部换页替换：换页后对新的表单重新绑定。
  const bind = () => {
    page?.abort();
    page = new AbortController();
    const { signal } = page;
    capsNotified = false;

    document.querySelectorAll('[data-password-toggle]').forEach(button => {
      const input = document.getElementById(button.getAttribute('aria-controls'));
      if (!input) return;
      button.hidden = false;
      button.addEventListener('click', () => {
        const visible = input.type === 'password';
        input.type = visible ? 'text' : 'password';
        button.setAttribute('aria-pressed', String(visible));
        button.textContent = visible ? '隐藏' : '显示';
        button.setAttribute('aria-label', (visible ? '隐藏' : '显示') + fieldLabel(input));
      }, { signal });
      input.addEventListener('keydown', event => {
        if (event.getModifierState?.('CapsLock')) {
          if (!capsNotified) {
            capsNotified = true;
            window.BakaUI?.notifications?.notify('已开启大写锁定。', 'warning');
          }
        } else {
          capsNotified = false;
        }
      }, { signal });
    });

    document.querySelectorAll('[data-auth-form] .ba-field input').forEach(input => input.addEventListener('input', () => {
      if (input.getAttribute('aria-invalid') !== 'true') return;
      input.setAttribute('aria-invalid', 'false');
      const message = document.getElementById(input.getAttribute('aria-describedby') || '');
      if (message) message.textContent = '';
    }, { signal }));

    document.querySelectorAll('[data-auth-form]').forEach(form => form.addEventListener('submit', event => {
      if (form.dataset.submitting === 'true') { event.preventDefault(); return; }
      const errors = validateAuthForm(form);
      if (errors.length) {
        event.preventDefault();
        errors[0].input.focus({ preventScroll: true });
        window.BakaUI?.notifications?.notify(errors[0].message, 'error');
        return;
      }
      form.dataset.submitting = 'true';
      const button = form.querySelector('[type="submit"]');
      if (button) {
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        if (button.dataset.busyLabel) {
          button.dataset.idleLabel = button.textContent;
          button.textContent = button.dataset.busyLabel;
        }
      }
    }, { signal }));
  };

  const unlock = () => document.querySelectorAll('[data-auth-form]').forEach(form => {
    delete form.dataset.submitting;
    const button = form.querySelector('[type="submit"]');
    if (!button) return;
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (button.dataset.idleLabel) { button.textContent = button.dataset.idleLabel; delete button.dataset.idleLabel; }
  });

  bind();
  window.addEventListener('baka:page-ready', bind, { signal: lifecycle.signal });
  window.addEventListener('pagehide', () => {
    unlock();
    document.querySelectorAll('[data-password-toggle]').forEach(button => {
      const input = document.getElementById(button.getAttribute('aria-controls'));
      if (input) input.type = 'password';
      button.textContent = '显示';
      button.setAttribute('aria-pressed', 'false');
      if (input) button.setAttribute('aria-label', '显示' + fieldLabel(input));
    });
  }, { signal: lifecycle.signal });
  window.addEventListener('pageshow', unlock, { signal: lifecycle.signal });
  window.BakaUI.auth = { destroy() { unlock(); page?.abort(); lifecycle.abort(); } };
})();
