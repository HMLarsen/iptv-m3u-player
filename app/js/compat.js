/*
 * Older TVs. The app is written for today's engine (Chromium 108 on 2024 TVs) and must work the same on
 * 2021 TVs (Tizen 6.0, Chromium 76) and 2020 TVs (Tizen 5.5, Chromium 69). This runs in <head>, before anything is
 * drawn: it marks <html> with each feature the engine lacks and, only then, adds css/old.css, whose rules all start
 * with those marks.
 * A current TV does one small check and loads nothing more.
 */
(function () {
  'use strict';
  var root = document.documentElement, missing = [];
  var css = window.CSS && CSS.supports ? function (rule) { return CSS.supports(rule); } : function () { return false; };
  // gap in a flex container (Chromium 84): two empty children 1px apart, measured once
  var box = document.createElement('div');
  box.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden';
  box.appendChild(document.createElement('div')); box.appendChild(document.createElement('div'));
  root.appendChild(box);
  if (box.scrollHeight !== 1) missing.push('no-fgap');
  root.removeChild(box);
  if (!css('inset: 0')) missing.push('no-inset');                 // Chromium 87
  if (!css('aspect-ratio: 1')) missing.push('no-ar');             // Chromium 88
  if (!css('overflow: clip')) missing.push('no-clip');            // Chromium 90
  if (!css('selector(:has(a))')) missing.push('no-has');          // Chromium 105. No rule needs it today: it keeps TVs up to 2023 among the older ones (FILL_SMALL)
  if (missing.length) {
    root.className += (root.className ? ' ' : '') + missing.join(' ') + ' old-engine';
    document.write('<link rel="stylesheet" href="css/old.css">');   // parsed here, so it is in place before the first paint
  }
  // Until Chromium 70 sort() may change the order of items that compare as equal, once there are more than ten: a list
  // sorted again after one title enters or leaves would shuffle others (and lists on screen never move what stays).
  // There, and only there, each item goes in with its place, which decides between equals.
  var many = [], i;
  for (i = 0; i < 64; i++) many.push({ at: i });
  many.sort(function () { return 0; });
  for (i = 0; i < 64 && many[i].at === i; i++) { /* still in their places */ }
  if (i < 64) {
    var plain = Array.prototype.sort;
    Object.defineProperty(Array.prototype, 'sort', { configurable: true, writable: true, value: function (compare) {
      var list = this, n = list.length, k, tagged;
      if (typeof compare !== 'function' || n < 11) return plain.call(list, compare);
      tagged = new Array(n);
      for (k = 0; k < n; k++) tagged[k] = { v: list[k], at: k };
      plain.call(tagged, function (a, b) { return compare(a.v, b.v) || a.at - b.at; });
      for (k = 0; k < n; k++) list[k] = tagged[k].v;
      return list;
    } });
  }
  // Without `overflow: clip` these boxes are only `hidden`, which focus() and scrollIntoView() can still scroll
  // if anything in them is a pixel too tall: they go straight back.
  if (missing.indexOf('no-clip') >= 0) {
    document.addEventListener('scroll', function (event) {
      var box = event.target, id = box && box.id;
      if ((id === 'app' || id === 'live-info' || id === 'info-epg') && (box.scrollTop || box.scrollLeft)) { box.scrollTop = 0; box.scrollLeft = 0; }
    }, true);
  }
  // The settings card's little screens are 16:9 boxes with centred content, which no CSS of Chromium 76 can
  // draw: their height is set from their width when the card changes (only there, only on such engines).
  if (missing.indexOf('no-ar') >= 0 && window.MutationObserver) {
    document.addEventListener('DOMContentLoaded', function () {
      var card = document.getElementById('set-card'), queued = false;
      if (!card) return;
      var size = function () {
        queued = false;
        var boxes = card.querySelectorAll('.d-screen');
        for (var i = 0; i < boxes.length; i++) boxes[i].style.height = Math.round(boxes[i].offsetWidth * 9 / 16) + 'px';
      };
      new MutationObserver(function () { if (!queued) { queued = true; requestAnimationFrame(size); } }).observe(card, { childList: true, subtree: true });
    });
  }
}());
