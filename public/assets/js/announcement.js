/* One plain-text message. Selection offsets use the same UTF-16 units as selectionStart. */
window.AerlonAnnouncement = (() => {
  function valid(text, range) {
    return !!range && Number.isInteger(range.start) && Number.isInteger(range.end) &&
      range.start >= 0 && range.start < range.end && range.end <= text.length;
  }

  // Keep separator positions so a repeated phrase only changes at the selected occurrence.
  function parts(text, range) {
    const result = [];
    for (const match of text.matchAll(/[^✦|·•]+/gu)) {
      const value = match[0].trim();
      if (!value) continue;
      const offset = match.index + match[0].indexOf(value);
      const start = valid(text, range) ? Math.max(0, range.start - offset) : 0;
      const end = valid(text, range) ? Math.min(value.length, range.end - offset) : 0;
      result.push({value, start, end});
      if (result.length === 8) break;
    }
    return result;
  }

  function render(container, {value, start, end}) {
    // The wrapper is a single flex item so the ticker's separator gap stays outside the text.
    const line = document.createElement('span');
    line.className = 'announcement-copy';
    if (start < end) {
      const red = document.createElement('span');
      red.className = 'announcement-red';
      red.textContent = value.slice(start, end);
      line.append(value.slice(0, start), red, value.slice(end));
    } else line.textContent = value;
    container.append(line);
  }

  function editor(form) {
    const input = form.elements.announcement;
    const preview = form.querySelector('#announcementPreview');
    const clear = form.querySelector('#announcementClear');
    const mark = form.querySelector('#announcementMark');
    const status = form.querySelector('#announcementStatus');
    let range = null, previous = '';
    function update(note = '') {
      const text = input.value;
      const items = parts(text, range);
      preview.replaceChildren();
      for (const item of items) render(preview, item);
      if (!items.length) preview.textContent = 'Your announcement will appear here';
      clear.disabled = !range;
      form.querySelector('#announcementCount').textContent = text.length + '/180';
      status.textContent = note || (!form.elements.showAnnouncement.checked ? 'The strip is hidden on the storefront.' :
        range ? 'Red text selected. Save storefront header to publish changes.' : 'Select words in the message, then choose Highlight red.');
    }
    input.addEventListener('input', () => {
      const next = input.value;
      let note = '';
      if (range && previous !== next) {
        // Keep a highlight through edits on either side. Never silently move it to another offer.
        const delta = next.length - previous.length;
        if (next.startsWith(previous.slice(0, range.end))) {
          // The selected prefix is unchanged.
        } else if (next.endsWith(previous.slice(range.start))) {
          range = {start:range.start + delta, end:range.end + delta};
        } else {
          range = null;
          note = 'Highlighted text changed. Select the new words to highlight them.';
        }
      }
      previous = next;
      update(note);
    });
    mark.addEventListener('mousedown', event => event.preventDefault());
    mark.addEventListener('click', () => {
      const text = input.value;
      let start = input.selectionStart, end = input.selectionEnd;
      while (start < end && /\s/.test(text[start])) start++;
      while (end > start && /\s/.test(text[end-1])) end--;
      if (start === end || !parts(text,{start,end}).some(item=>item.start<item.end)) {
        update('Select the words you want in red first.');
        return;
      }
      range = {start,end};
      update();
    });
    clear.addEventListener('click', () => { range = null; update(); });
    form.elements.showAnnouncement.addEventListener('change',()=>update());
    update();
    return {
      load(header) {
        previous = input.value;
        range = valid(previous,header.announcementHighlight) ? header.announcementHighlight : null;
        update();
      },
      selection() {
        if (!range) return null;
        const leading = input.value.length - input.value.trimStart().length;
        return {start:range.start-leading,end:range.end-leading};
      },
      saved() { update('Storefront header saved.'); }
    };
  }
  return {parts, render, editor};
})();
