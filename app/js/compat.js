/*
 * Older TVs. The app is written for today's engine (Chromium 108 on 2024 TVs) and must work the same on
 * 2021 TVs (Tizen 6.0, Chromium 76). This runs in <head>, before anything is drawn: it marks <html> with each
 * feature the engine lacks and, only then, adds css/old.css, whose rules all start with those marks.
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
  if (!css('selector(:has(a))')) missing.push('no-has');          // Chromium 105
  if (missing.length) {
    root.className += (root.className ? ' ' : '') + missing.join(' ') + ' old-engine';
    document.write('<link rel="stylesheet" href="css/old.css">');   // parsed here, so it is in place before the first paint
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
