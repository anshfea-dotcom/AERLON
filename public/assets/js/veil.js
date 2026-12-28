(() => {
  const menu = document.getElementById('settingsModal');
  const trigger = document.getElementById('menuBtn');
  const select = document.getElementById('themeSelect');
  const modes = document.getElementById('veilModes');
  const collection = menu.querySelector('details');
  const scroller = menu.querySelector('.veil-scroll');
  function syncMode() {
    for (const button of modes.children) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === select.value));
    }
  }
  modes.addEventListener('click', event => {
    const mode = event.target.dataset.mode;
    if (!mode) return;
    select.value = mode;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  select.addEventListener('change', syncMode);
  syncMode();
  select.hidden = true;
  modes.hidden = false;
  trigger.setAttribute('aria-controls', menu.id);
  new MutationObserver(() => {
    const open = menu.classList.contains('show');
    trigger.setAttribute('aria-expanded', String(open));
    trigger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    trigger.title = trigger.getAttribute('aria-label');
    if (!open) {
      if (menu.contains(document.activeElement)) trigger.focus({preventScroll:true});
      return;
    }
    syncMode();
    collection.open = false;
    scroller.scrollTop = 0;
    const hash = location.hash || '#home';
    for (const link of menu.querySelectorAll('[data-menu-close]')) {
      if (link.hash === hash) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    if (collection.querySelector('[aria-current]')) collection.open = true;
    menu.querySelector('[data-close]').focus({preventScroll:true});
  }).observe(menu, {attributes:true, attributeFilter:['class']});
})();
