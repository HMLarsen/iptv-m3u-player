// Strict fake AVPlay: records an error whenever a method is called in the wrong state.
(() => {
  const log = [], errors = [];
  let state = 'NONE', listener = {}, timer = null, pos = 0, dur = 0, url = '';
  const need = (name, ok) => { if (!ok.includes(state)) { const m = name + ' em estado ' + state; errors.push(m); const e = new Error(m); e.name = 'InvalidStateError'; throw e; } };
  const rec = (name, args) => log.push({ name, args: args === undefined ? [] : args, state });
  const tick = () => { clearInterval(timer); timer = setInterval(() => { if (state === 'PLAYING') { pos += 500; listener.oncurrentplaytime && listener.oncurrentplaytime(pos); if (dur && pos >= dur) { clearInterval(timer); listener.onstreamcompleted && listener.onstreamcompleted(); } } }, 500); };
  window.__av = { log, errors, get state() { return state; }, get url() { return url; }, failNext: 0, setPos(p) { pos = p; }, end() { listener.onstreamcompleted && listener.onstreamcompleted(); }, drop(t) { listener.onerror && listener.onerror(t || 'PLAYER_ERROR_CONNECTION_FAILED'); }, stall() { listener.onbufferingstart && listener.onbufferingstart(); }, opens() { return log.filter(l => l.name === 'open').length; }, live() { return log.filter(l => l.name === 'open').length - log.filter(l => l.name === 'close' && l.state !== 'NONE').length; } };
  window.__launch = [];
  // In-memory stand-in for tizen.filesystem (kept in localStorage so it survives a reload). A USB stick is "plugged" with __fs.usb(true).
  const fsGet = () => { try { return JSON.parse(localStorage.getItem('__fs') || '{}'); } catch (e) { return {}; } };
  const fsSet = d => localStorage.setItem('__fs', JSON.stringify(d));
  const usbOn = () => localStorage.getItem('__usb') === '1';
  const fsCheck = path => { if (path.indexOf('removable_') === 0 && !usbOn()) { const e = new Error('no such storage'); e.name = 'NotFoundError'; throw e; } };
  window.__fs = { files: fsGet, put(path, text) { const d = fsGet(); d[path] = text; fsSet(d); }, usb(on) { localStorage.setItem('__usb', on ? '1' : '0'); }, writes: 0, cut: 0 };   // cut: how many writes to come are cut short; '__noread' in localStorage: reading fails
  const filesystem = {
    pathExists(path) { fsCheck(path); return Object.prototype.hasOwnProperty.call(fsGet(), path); },
    openFile(path, mode) {
      fsCheck(path);
      if (mode === 'r' && !filesystem.pathExists(path)) { const e = new Error('not found'); e.name = 'NotFoundError'; throw e; }
      return {
        writeStringNonBlocking(text, ok) { const cut = window.__fs.cut > 0; if (cut) window.__fs.cut--; window.__fs.put(path, cut ? text.slice(0, text.length >> 1) : text); window.__fs.writes++; setTimeout(() => ok && ok(text.length), 5); },
        readStringNonBlocking(ok, fail) { if (localStorage.getItem('__noread')) { setTimeout(() => fail(new Error('unreadable')), 5); return; } const text = fsGet()[path]; setTimeout(() => ok(text), 5); },
        close() {}
      };
    },
    listStorages(ok) { setTimeout(() => ok([{ label: 'internal0', type: 'INTERNAL', state: 'MOUNTED' }].concat(usbOn() ? [{ label: 'removable_sda1', type: 'EXTERNAL', state: 'MOUNTED' }] : [])), 5); }
  };
  // remote keys: this fake TV has every media key except MediaRecord, and refuses MediaStop (to prove one refusal does not lose the rest)
  const keyCodes = { MediaPlayPause: 10252, MediaPlay: 415, MediaPause: 19, MediaStop: 413, MediaFastForward: 417, MediaRewind: 412, MediaTrackNext: 10233, MediaTrackPrevious: 10232, ChannelUp: 427, ChannelDown: 428, VolumeUp: 447 };
  const tvinputdevice = { asked: [], getSupportedKeys: () => Object.keys(keyCodes).map(name => ({ name, code: keyCodes[name] })),
    registerKey: name => { tvinputdevice.asked.push(name); if (name === 'MediaStop') { const e = new Error('refused'); e.name = 'SecurityError'; throw e; } },
    registerKeyBatch: () => { const e = new Error('refused'); e.name = 'SecurityError'; throw e; } };
  window.tizen = { filesystem, tvinputdevice, ApplicationControl: function (op, uri, mime, cat, data) { this.operation = op; this.uri = uri || null; this.data = data || []; }, ApplicationControlData: function (key, value) { this.key = key; this.value = value; }, application: { launchAppControl: function (c, id, ok) { window.__launch.push({ op: c.operation, uri: c.uri, data: c.data.map(function (d) { return d.key + '=' + d.value.join(','); }), id: id }); ok && ok(); }, getCurrentApplication: function () { return { exit: function () {} }; } } };
  window.webapis = { productinfo: { isUdPanelSupported: () => true }, avinfo: { isHdrTvSupport: () => true }, avplay: {
    getState: () => state,
    open(u) { need('open', ['NONE', 'IDLE']); rec('open', [u]); url = u; state = 'IDLE'; pos = 0; dur = /\/(movie|series)\//.test(u) ? 6000000 : 0; },
    close() { rec('close'); clearInterval(timer); state = 'NONE'; },
    stop() { need('stop', ['IDLE', 'READY', 'PLAYING', 'PAUSED']); rec('stop'); clearInterval(timer); state = 'IDLE'; },
    setListener(l) { rec('setListener'); listener = l || {}; },
    getCurrentStreamInfo() { need('getCurrentStreamInfo', ['READY', 'PLAYING', 'PAUSED']); return [{ index: 0, type: 'VIDEO', extra_info: '{"fourCC":"HEVC","Width":"3840","Height":"2160","Bit_rate":"14500000"}' }, { index: 1, type: 'AUDIO', extra_info: '{"language":"por","channels":"6","sample_rate":"48000","bit_rate":"384000","fourCC":"AC3"}' }]; },
    setStreamingProperty(k, v) { need('setStreamingProperty', ['IDLE']); rec('setStreamingProperty', [k, v]); },
    setDisplayRect(x, y, w, h) { need('setDisplayRect', ['IDLE', 'READY', 'PLAYING', 'PAUSED']); rec('setDisplayRect', [x, y, w, h]); },
    setDisplayMethod(m) { need('setDisplayMethod', ['IDLE', 'READY', 'PLAYING', 'PAUSED']); rec('setDisplayMethod', [m]); },
    prepareAsync(ok, fail) { need('prepareAsync', ['IDLE']); rec('prepareAsync'); const mine = url;
      setTimeout(() => { if (url !== mine || state !== 'IDLE') return; if (window.__av.failNext > 0) { window.__av.failNext--; listener.onerror ? listener.onerror('PLAYER_ERROR_CONNECTION_FAILED') : fail && fail({ name: 'x' }); return; } state = 'READY'; ok && ok(); }, window.__av.prepDelay || 60); },
    play() { need('play', ['READY', 'PLAYING', 'PAUSED']); rec('play'); state = 'PLAYING'; tick(); },
    pause() { need('pause', ['PLAYING']); rec('pause'); state = 'PAUSED'; },
    getDuration() { need('getDuration', ['READY', 'PLAYING', 'PAUSED']); return dur; },
    seekTo(ms, ok) { need('seekTo', ['IDLE', 'READY', 'PLAYING', 'PAUSED']); rec('seekTo', [ms]); pos = ms; setTimeout(() => ok && ok(), 10); },
    getTotalTrackInfo() { need('getTotalTrackInfo', ['READY', 'PLAYING', 'PAUSED']); return [{ index: 0, type: 'VIDEO', extra_info: '{}' }, { index: 1, type: 'AUDIO', extra_info: '{"language":"por"}' }, { index: 2, type: 'AUDIO', extra_info: '{"language":"eng"}' }, { index: 3, type: 'TEXT', extra_info: '{"track_lang":"por"}' }]; },
    setSelectTrack(t, i) { need('setSelectTrack', ['PLAYING', 'PAUSED']); rec('setSelectTrack', [t, i]); },
    setSilentSubtitle(v) { rec('setSilentSubtitle', [v]); }
  } };
})();
// An internal error swallowed by the app (ui.lastError) is rethrown as a page error so the scripts can see it.
setInterval(function () { if (window.ui && ui.lastError && !window.__lastErrorSeen) { window.__lastErrorSeen = true; throw new Error('LASTERROR ' + ui.lastError); } }, 250);
