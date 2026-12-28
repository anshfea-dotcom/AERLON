/* Keep focus above soft keyboards, including WebViews that resize only the visual viewport. */
(() => {
  'use strict';
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const mobile = matchMedia('(max-width:780px)');
  const editable = 'input:not([type=hidden],[type=checkbox],[type=radio],[type=range],[type=file]),textarea,select,[contenteditable=true]';
  let frame, notice;
  function reveal() {
    frame = 0;
    const target = notice || document.activeElement;
    notice = null;
    if (!mobile.matches || (viewport && Math.abs(viewport.scale - 1) > .02)) {
      root.style.removeProperty('--usable-height');
      root.style.removeProperty('--usable-top');
      return;
    }
    const height = Math.round(viewport?.height || innerHeight);
    const top = Math.max(0, Math.round(viewport?.offsetTop || 0));
    root.style.setProperty('--usable-height', height + 'px');
    root.style.setProperty('--usable-top', top + 'px');
    if (!target?.matches(editable + ',#authMessage,#tracking-message,#couponMessage') ||
        !target.getClientRects().length || target.closest('#storeHeader,#adminQuickSearchPanel')) return;
    const pane = target.closest('.checkout-layout,#modalHost .modal,.productbox');
    const bounds = pane?.getBoundingClientRect();
    const header = pane ? pane.querySelector('.modalhead') :
      document.querySelector('#storeHeader, [data-header-host], #app:not(.hidden) > .sidebar');
    const upper = Math.max(top, bounds?.top || 0, header?.getBoundingClientRect().bottom || 0) + 8;
    const lower = Math.min(top + height, bounds?.bottom ?? Infinity) - 8;
    const rect = target.getBoundingClientRect();
    // Include the next action when there's room. Never sacrifice the focused field.
    const submit = target.closest('form')?.querySelector('button[type=submit]:not([hidden])');
    const bottom = submit?.getBoundingClientRect().bottom;
    const end = bottom > rect.bottom && bottom - rect.top <= lower - upper ? bottom : rect.bottom;
    const delta = rect.top < upper ? rect.top - upper : Math.max(0, end - lower);
    if (Math.abs(delta) > 1) (pane || window).scrollBy({top:delta,behavior:'instant'});
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(reveal);
  }
  window.addEventListener('resize', schedule, {passive:true});
  viewport?.addEventListener('resize', schedule, {passive:true});
  document.addEventListener('focusin', schedule);
  // The checkout's action bar and error row can independently change pane height.
  const checkout = document.querySelector('.checkout-layout');
  if (checkout && window.ResizeObserver) new ResizeObserver(schedule).observe(checkout);
  for (const id of ['authMessage','tracking-message','couponMessage']) {
    const message = document.getElementById(id);
    if (!message) continue;
    new MutationObserver(() => {
      if (message.textContent.trim() && !message.hidden) {
        notice = message;
        schedule();
      }
    }).observe(message, {childList:true,subtree:true,characterData:true});
  }
  schedule();
})();
