(() => {
  const root = document.documentElement, lifecycle = new AbortController();
  const keys = ['pageTransition','transitionDuration','dialogStyle','dialogShadow'];
  let restore = () => {}, page = null;
  // 预览改动只在当前页有效：换页或离开时恢复已保存的样子；局部换页到主题页后重新记下“已保存”的状态。
  const setup = () => {
    page?.abort();
    page = new AbortController();
    const forms = [...document.querySelectorAll('[data-hint-settings],[data-transition-settings],[data-dialog-appearance-settings]')];
    const attributes = Object.fromEntries(keys.map(key => [key,root.dataset[key]]));
    const variables = [...root.style].filter(name => /^--(route-|dialog-|theme-preview)/.test(name));
    variables.push('--theme-preview-duration');
    const styles = new Map(variables.map(name => [name,root.style.getPropertyValue(name)]));
    const shell = document.querySelector('.admin-shell'), compact = shell?.classList.contains('admin-menu--compact');
    restore = () => {
      keys.forEach(key => { if (attributes[key] === undefined) delete root.dataset[key]; else root.dataset[key] = attributes[key]; });
      styles.forEach((value,name) => { if (value) root.style.setProperty(name,value); else root.style.removeProperty(name); });
      shell?.classList.toggle('admin-menu--compact', compact);
      forms.forEach(form => {
        form.reset();
        form.querySelectorAll('[data-color-value]').forEach(output => { output.textContent = output.parentElement.querySelector('input').value.toUpperCase(); });
        form.querySelectorAll('[data-dialog-value]').forEach(input => {
          const name=input.dataset.dialogValue; form.querySelector('[data-dialog-range="'+name+'"]').value=input.value;
          form.querySelector('[data-dialog-output="'+name+'"]').textContent=input.value+' px';
        });
        const duration=form.querySelector('[data-transition-duration-input]');
        if(duration){form.querySelector('[data-transition-duration-range]').value=duration.value;form.querySelector('[data-transition-duration-output]').textContent=duration.value+' ms';}
        form.querySelectorAll('.is-preview-playing,.is-preview-updating,.is-choice-switching').forEach(node=>node.classList.remove('is-preview-playing','is-preview-updating','is-choice-switching'));
      });
    };
    forms.forEach(form => form.querySelector('[data-appearance-cancel]')?.addEventListener('click', () => {
      restore(); window.BakaUI.notifications.notify('已恢复保存的设置。');
    }, { signal:page.signal }));
  };
  setup();
  window.addEventListener('pagehide', () => restore(), { signal:lifecycle.signal });
  window.addEventListener('baka:page-leave', () => restore(), { signal:lifecycle.signal });
  window.addEventListener('baka:page-ready', setup, { signal:lifecycle.signal });
  window.BakaUI.appearance = { restore: () => restore(), destroy(){restore();page?.abort();lifecycle.abort();} };
})();
