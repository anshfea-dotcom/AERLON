/* One plain-text message. Selection offsets use the same UTF-16 units as selectionStart. */
window.AerlonAnnouncement = (() => {
  function valid(text, range) {
    return !!range && Number.isInteger(range.start) && Number.isInteger(range.end) &&
      range.start >= 0 && range.start < range.end && range.end <= text.length &&
      !/[\uDC00-\uDFFF]/.test(text.charAt(range.start)) &&
      !/[\uDC00-\uDFFF]/.test(text.charAt(range.end));
  }

  function normalize(text, selection) {
    const ranges = (Array.isArray(selection) ? selection : [selection])
      .filter(range => valid(text, range) && text.slice(range.start, range.end).trim())
      .map(({start, end}) => ({start, end})).sort((a,b) => a.start - b.start);
    return ranges.reduce((out, range) => {
      const last = out[out.length - 1];
      if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
      else out.push(range);
      return out;
    }, []);
  }

  // Keep absolute positions so repeated phrases are only marked where selected.
  function parts(text, selection) {
    const ranges = normalize(text, selection);
    const result = [];
    for (const match of text.matchAll(/[^✦|·•]+/gu)) {
      const value = match[0].trim();
      if (!value) continue;
      const offset = match.index + match[0].indexOf(value);
      const highlights = ranges.map(({start, end}) => ({
        start: Math.max(0, start - offset), end: Math.min(value.length, end - offset)
      })).filter(range => range.start < range.end);
      result.push({value, highlights});
      if (result.length === 8) break;
    }
    return result;
  }

  function render(container, {value, highlights}) {
    // Keep each ticker message in a single wrapper so its spacing stays unchanged.
    const line = document.createElement('span');
    line.className = 'announcement-copy';
    let cursor = 0;
    for (const {start, end} of highlights) {
      const red = document.createElement('span');
      red.className = 'announcement-red';
      red.textContent = value.slice(start, end);
      line.append(value.slice(cursor, start), red);
      cursor = end;
    }
    line.append(value.slice(cursor));
    container.append(line);
  }

  function editor(form) {
    if (!form) return null;
    const input = form.elements.announcement;
    const preview = form.querySelector('#announcementPreview');
    const clear = form.querySelector('#announcementClear');
    const mark = form.querySelector('#announcementMark');
    const remove = form.querySelector('#announcementRemove');
    const status = form.querySelector('#announcementStatus');
    let ranges = [], previous = '';
    function update(note = '') {
      const text = input.value;
      const items = parts(text, ranges);
      preview.replaceChildren();
      for (const item of items) render(preview, item);
      if (!items.length) preview.textContent = 'Your announcement will appear here';
      clear.disabled = remove.disabled = !ranges.length;
      form.querySelector('#announcementCount').textContent = text.length + '/180';
      status.textContent = note || (!form.elements.showAnnouncement.checked ? 'The strip is hidden on the storefront.' :
        ranges.length ? 'Select more words to add another highlight. Save storefront header to publish.' :
          'Select words in the message, then choose Highlight red.');
    }
    input.addEventListener('input', () => {
      const next = input.value;
      let note = '';
      if (ranges.length && previous !== next) {
        let prefix = 0, suffix = 0;
        const shared = Math.min(previous.length, next.length);
        while (prefix < shared && previous[prefix] === next[prefix]) prefix++;
        while (suffix < shared - prefix &&
          previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]) suffix++;
        const delta = next.length - previous.length;
        const kept = ranges.flatMap(range => range.end <= prefix ? [range] :
          range.start >= previous.length - suffix ? [{start:range.start + delta, end:range.end + delta}] : []);
        if (kept.length !== ranges.length) note = 'A highlight was removed because its text changed. Select it again if needed.';
        ranges = normalize(next, kept);
      }
      previous = next;
      update(note);
    });
    function selected() {
      const text = input.value;
      let start = input.selectionStart, end = input.selectionEnd;
      while (start < end && /\s/.test(text[start])) start++;
      while (end > start && /\s/.test(text[end-1])) end--;
      return valid(text, {start,end}) ? {start,end} : null;
    }
    for (const button of [mark, remove]) button.addEventListener('mousedown', event => event.preventDefault());
    mark.addEventListener('click', () => {
      const text = input.value;
      const range = selected();
      if (!range || !parts(text, range).some(item => item.highlights.length)) {
        return update('Select the words you want in red first.');
      }
      ranges = normalize(text, [...ranges, range]);
      update();
    });
    remove.addEventListener('click', () => {
      const range = selected();
      if (!range || !ranges.some(r => r.start < range.end && r.end > range.start)) {
        return update('Select some red text to remove its highlight.');
      }
      ranges = normalize(input.value, ranges.flatMap(r => r.end <= range.start || r.start >= range.end ? [r] : [
        {start:r.start, end:Math.min(r.end, range.start)},
        {start:Math.max(r.start, range.end), end:r.end}
      ]));
      update();
    });
    clear.addEventListener('click', () => { ranges = []; update(); });
    form.elements.showAnnouncement.addEventListener('change',()=>update());
    update();
    return {
      load(header) {
        previous = input.value;
        ranges = normalize(previous, header.announcementHighlights ?? header.announcementHighlight);
        update();
      },
      selection() {
        const leading = input.value.length - input.value.trimStart().length;
        return normalize(input.value.trim(), ranges.map(({start, end}) => ({
          start:Math.max(0, start - leading), end:Math.min(input.value.trim().length, end - leading)
        })));
      },
      saved() { update('Storefront header saved.'); }
    };
  }
  return {parts, render, editor};
})();
