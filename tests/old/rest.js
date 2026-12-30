// Does the app rest? How many times the page is drawn in less than half a second with nothing going on: none, or once for the
// clock. Something that never ends (3.19.3: a slide whose list went away as it began) keeps the engine drawing 60 times a
// second for nothing, hour after hour, and neither the pictures nor the memory show it. Works in the engine of each TV and in
// today's. More than a few is only fair while something that turns or runs for ever is on the screen (`moving`).
module.exports = async page => {
  const cdp = page.raw ? await page.raw.target().createCDPSession() : await page.context().newCDPSession(page);
  const count = async () => {
    let drawn = 0;
    const add = e => { const names = e.value.map(x => x.name), of = name => names.filter(n => n === name).length; drawn += Math.max(of('UpdateLayerTree'), of('Commit')); };
    cdp.on('Tracing.dataCollected', add);
    await cdp.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
    await new Promise(r => setTimeout(r, 400));
    await new Promise(done => { cdp.once('Tracing.tracingComplete', done); cdp.send('Tracing.end'); });
    cdp.removeListener('Tracing.dataCollected', add);
    return drawn;
  };
  await page.evaluate(() => { tick(); }); await new Promise(r => setTimeout(r, 400));   // the clock's next turn (every 20 s) is what makes the older engines forget such a slide
  let drawn = await count();
  for (let i = 0; i < 3 && drawn > 6; i++) { await new Promise(r => setTimeout(r, 900)); drawn = await count(); }   // something was still on its way
  const moving = await page.evaluate(() => Array.from(document.querySelectorAll('*')).filter(e => { const st = getComputedStyle(e); return st.animationName !== 'none' && st.animationIterationCount === 'infinite' && e.getClientRects().length; }).map(e => e.id || e.className).join(' '));
  await cdp.detach();
  return { drawn, moving, ok: drawn <= 6 || !!moving };
};
