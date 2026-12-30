// Runs in the page, after each picture of the sweep: the box of everything that is drawn on screen or takes the cursor, under a
// name that is the same in every engine (the nearest id above it and the way down from there). compare.js puts the engines side
// by side: something that collapsed, or that stands somewhere else, is found even when it is empty or only a thin line.
module.exports = () => {
  const out = {}, W = innerWidth, H = innerHeight;
  const seen = c => !!c && c !== 'transparent' && !/^rgba\(.*, 0\)$/.test(c);
  const text = el => [].some.call(el.childNodes, n => n.nodeType === 3 && n.data.trim());
  const draws = (el, st) => /^(IMG|svg|INPUT|BUTTON)$/.test(el.tagName) || el === document.activeElement || text(el)
    || seen(st.backgroundColor) || st.backgroundImage !== 'none' || st.boxShadow !== 'none'
    || ['Top', 'Right', 'Bottom', 'Left'].some(s => parseFloat(st['border' + s + 'Width']) > 0 && seen(st['border' + s + 'Color']));
  const walk = (el, name) => {
    for (let i = 0; i < el.children.length; i++) {
      const k = el.children[i], own = k.id ? '#' + k.id : name + '>' + i;
      if (/^(SCRIPT|STYLE|OBJECT)$/.test(k.tagName)) continue;
      const st = getComputedStyle(k);
      if (st.display === 'none') continue;
      const r = k.getBoundingClientRect();
      // (a wheel that turns has another box at every moment)
      if (st.visibility !== 'hidden' && st.animationIterationCount !== 'infinite' && r.right > 0 && r.bottom > 0 && r.left < W && r.top < H && draws(k, st)) {
        out[own] = [r.left, r.top, r.width, r.height].map(Math.round).concat(k === document.activeElement ? 1 : 0, text(k) ? 1 : 0);
      }
      if (k.tagName !== 'svg') walk(k, own);
    }
  };
  walk(document.body, 'body');
  return out;
};
