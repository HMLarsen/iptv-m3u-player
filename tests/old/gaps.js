// Runs in the page after each screen of the sweep: every visible flex container that asks for a `gap` must show
// it between its items. Chromium 76 ignores that gap; old.css puts margins in its place, which reach only element
// after element: a loose text beside an icon, a ::before, or a rule written another way is missed. A picture
// comparison does not notice either (a few pixels), so the distances are measured. Also: items squeezed by the oldest engine.
module.exports = function gaps() {
  const out = [], root = document.getElementById('app').parentNode, moved = Math.round(document.body.scrollTop + document.documentElement.scrollTop);
  if (moved) out.push('the page itself is scrolled by ' + moved + ' px');   // enlarged, scrollIntoView did it: the top of the screen gone, nothing drawn at the bottom
  root.querySelectorAll('*').forEach(el => {
    if (!el.getClientRects().length) return;
    const cs = getComputedStyle(el);
    if (!/^(inline-)?flex$/.test(cs.display) || cs.visibility === 'hidden') return;
    const row = cs.flexDirection.startsWith('row'), name = (el.id ? '#' + el.id : '') + (el.className && el.className.split ? '.' + el.className.trim().split(/\s+/).join('.') : '') || el.tagName;
    // before Chromium 72 a flex container inside a column may shrink below its own content (its automatic minimum was 0).
    // In a row that is wanted: there a long text is cut with "…"
    if (!row) [].forEach.call(el.children, n => {
      const s = getComputedStyle(n);
      if (!/^(inline-)?flex$/.test(s.display) || !(parseFloat(s.flexShrink) > 0) || s.minHeight !== 'auto' || s.overflow !== 'visible' || /^(absolute|fixed)$/.test(s.position)) return;
      const was = n.offsetHeight, own = n.style.minHeight;
      n.style.minHeight = 'min-content'; const right = n.offsetHeight; n.style.minHeight = own;
      if (right > was + 1) out.push(name + ' > ' + (n.id ? '#' + n.id : '.' + n.className) + ' is squeezed: ' + was + ' of ' + right + ' px');
    });
    const gap = parseFloat(row ? cs.columnGap : cs.rowGap);
    if (!(gap > 0)) return;
    const box = el.getBoundingClientRect(), k = el.offsetWidth ? box.width / el.offsetWidth : 1;   // the interface size scales the page
    const items = [];
    el.childNodes.forEach(n => {
      if (n.nodeType === 3 && n.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(n); items.push({ r: r.getBoundingClientRect(), a: 0, b: 0 }); return; }
      if (n.nodeType !== 1 || !n.getClientRects().length) return;
      const s = getComputedStyle(n);
      if (s.position === 'absolute' || s.position === 'fixed') return;
      // a negative margin pulls items together on purpose; one that is turning (a spinner) has no fixed box
      items.push({ r: s.transform === 'none' ? n.getBoundingClientRect() : null, a: Math.min(0, parseFloat(row ? s.marginLeft : s.marginTop) || 0), b: Math.min(0, parseFloat(row ? s.marginRight : s.marginBottom) || 0) });
    });
    const seen = (what, space, pull) => { if (space < gap + (pull || 0) - 1.5) out.push(name + ' ' + what + ': ' + Math.round(space) + ' of ' + gap + ' px'); };
    for (let i = 1; i < items.length; i++) {
      const a = items[i - 1].r, b = items[i].r;
      if (!a || !b) continue;
      if (row ? b.top >= a.bottom - 1 : b.left >= a.right - 1) continue;   // the next line of a wrapped row
      seen('between ' + i + ' and ' + (i + 1), (row ? b.left - a.right : b.top - a.bottom) / k, items[i - 1].b + items[i].a);
    }
    // the margin that stands in for the gap stays after the last item on screen when the ones after it are hidden: seen
    // when that item fills the row (it stops short of the edge) or the items are centred or at the end
    if (document.documentElement.classList.contains('no-fgap') && items.length) {
      const kids = [].slice.call(el.children).filter(n => n.getClientRects().length && !/^(absolute|fixed)$/.test(getComputedStyle(n).position)), last = kids[kids.length - 1];
      if (last && last !== el.lastElementChild) {
        const s = getComputedStyle(last), left = parseFloat(row ? s.marginRight : s.marginBottom) || 0;
        if (Math.abs(left - gap) < 1.5 && (parseFloat(s.flexGrow) > 0 || /center|end|right/.test(cs.justifyContent))) out.push(name + ' after the last item: ' + Math.round(left) + ' px too many');
      }
    }
    // that margin also reaches a box laid over the row (absolute, fixed), which has no gap to keep: seen when it moves or narrows it
    if (document.documentElement.classList.contains('no-fgap')) [].forEach.call(el.children, n => {
      const s = getComputedStyle(n), side = row ? 'marginRight' : 'marginBottom';
      if (!/^(absolute|fixed)$/.test(s.position) || !n.getClientRects().length || Math.abs(parseFloat(s[side]) - gap) > 1.5) return;
      const at = () => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round).join(); }, was = at(), own = n.style[side];
      n.style[side] = '0'; const free = at(); n.style[side] = own;
      if (free !== was) out.push(name + ' > ' + (n.id ? '#' + n.id : '.' + n.className) + ' lies over the row: ' + gap + ' px that are not its own');
    });
    const first = getComputedStyle(el, '::before');
    if (row && items.length && items[0].r && first.content !== 'none' && first.content !== 'normal' && first.position === 'static' && parseFloat(first.width) > 0) {
      const start = box.left + (parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth) + parseFloat(first.width)) * k;
      seen('after ::before', (items[0].r.left - start) / k);
    }
  });
  return [...new Set(out)];
};
