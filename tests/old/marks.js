// Runs in the page, after each picture of the sweep: where the small things drawn over the lists are (the arrows that say
// there is more, the faded ends of a row, notices, reminder cards). compare.js then looks at those places in the
// pictures of both engines: an old one can have a thing in the page and leave it out of the picture (seen in the 2021 and
// 2020 engines at the enlarged size, over a list with a layer of its own), and it is far too small to move the percentage.
module.exports = () => {
  const out = [], put = (kind, x, y, w, h) => out.push({ kind, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  // what the screen has on top at a point; `el` takes part even if it lets the pointer through
  const onTop = (el, x, y) => { const was = el.style.pointerEvents; el.style.pointerEvents = 'auto'; const top = document.elementFromPoint(x, y); el.style.pointerEvents = was; return !!top && (top === el || el.contains(top)); };
  [].forEach.call(document.querySelectorAll('.more-rows, #toast, .rem-card'), el => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || getComputedStyle(el).visibility === 'hidden' || !onTop(el, r.left + r.width / 2, r.top + r.height / 2)) return;
    put(el.id === 'toast' ? 'notice' : el.classList.contains('more-rows') ? 'arrow ' + el.id : 'reminder card', r.left + 3, r.top + 3, r.width - 6, r.height - 6);
  });
  [].forEach.call(document.querySelectorAll('.more-l, .more-r'), row => {
    const r = row.getBoundingClientRect(), k = r.width / (row.offsetWidth || 1), y = r.top + r.height * 0.45, h = r.height * 0.3;
    if (r.width < 4 || y + h > innerHeight) return;
    const right = Math.min(r.right, innerWidth) - 14 * k, left = Math.max(r.left, 0) + 2 * k;
    if (row.classList.contains('more-r') && onTop(row, right, y)) put('faded right end', right, y, 12 * k, h);
    if (row.classList.contains('more-l') && onTop(row, left, y)) put('faded left end', left, y, 12 * k, h);
  });
  return out;
};
