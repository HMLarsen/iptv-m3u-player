/*
 * M3U/M3U8, XMLTV and name parsers for Mugar IPTV.
 * Runs in the browser/TV (global M3UParser) and in Node (module.exports),
 * so it can be tested without a TV.
 */
(global => {
  'use strict';

  function parseAttributes(text) {
    const attrs = {};
    const re = /([A-Za-z0-9_-]+)="([^"]*)"/g;
    let match;
    while ((match = re.exec(text)) !== null) {
      attrs[match[1].toLowerCase()] = match[2];
    }
    return attrs;
  }

  // Finds the comma that separates attributes from the channel name, ignoring commas inside quoted values.
  function splitExtinf(line) {
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line.charAt(i);
      if (ch === '"') inQuotes = !inQuotes;
      if (ch === ',' && !inQuotes) {
        return { head: line.slice(0, i), name: line.slice(i + 1).trim() };
      }
    }
    return { head: line, name: '' };
  }

  function parseM3U(text) {
    const channels = [];
    let epgUrl = '';
    let pending = null;

    if (!text) return { channels, epgUrl };

    const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      if (line.indexOf('#EXTM3U') === 0) {
        const headerAttrs = parseAttributes(line);
        epgUrl = headerAttrs['x-tvg-url'] || headerAttrs['url-tvg'] || headerAttrs['tvg-url'] || '';
        continue;
      }

      if (line.indexOf('#EXTINF') === 0) {
        const parts = splitExtinf(line);
        const attrs = parseAttributes(parts.head);
        pending = {
          name: parts.name || attrs['tvg-name'] || 'Sem nome',
          logo: attrs['tvg-logo'] || '',
          group: attrs['group-title'] || 'Sem categoria',
          tvgId: attrs['tvg-id'] || '',
          tvgName: attrs['tvg-name'] || '',
          userAgent: '',
          referrer: ''
        };
        continue;
      }

      if (line.indexOf('#EXTGRP:') === 0) {
        if (pending && (!pending.group || pending.group === 'Sem categoria')) {
          pending.group = line.slice('#EXTGRP:'.length).trim() || pending.group;
        }
        continue;
      }

      if (line.indexOf('#EXTVLCOPT:') === 0) {
        if (pending) {
          const opt = line.slice('#EXTVLCOPT:'.length);
          const eq = opt.indexOf('=');
          if (eq > 0) {
            const key = opt.slice(0, eq).trim().toLowerCase();
            const value = opt.slice(eq + 1).trim();
            if (key === 'http-user-agent') pending.userAgent = value;
            if (key === 'http-referrer' || key === 'http-referer') pending.referrer = value;
          }
        }
        continue;
      }

      if (line.charAt(0) === '#') continue;

      const channel = pending || {
        name: 'Canal ' + (channels.length + 1),
        logo: '',
        group: 'Sem categoria',
        tvgId: '',
        tvgName: '',
        userAgent: '',
        referrer: ''
      };
      channel.url = line;
      channel.index = channels.length;
      channels.push(channel);
      pending = null;
    }

    return { channels, epgUrl };
  }

  // XMLTV time: 20261213143000 -0300. Without an offset the time is taken as local.
  function parseXmltvTime(value) {
    if (!value) return null;
    // eslint-disable-next-line security/detect-unsafe-regex -- anchored, fixed-width groups
    const m = String(value).trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{2}:?\d{2})?/);
    if (!m) return null;
    const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    if (m[7]) {
      const sign = m[7].charAt(0) === '-' ? -1 : 1;
      const digits = m[7].slice(1).replace(':', '');
      const offsetMinutes = sign * ((+digits.slice(0, 2)) * 60 + (+digits.slice(2, 4)));
      return new Date(base - offsetMinutes * 60000);
    }

    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  }

  function decodeXmlText(text) {
    return String(text || '')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
  }

  /*
   * Extracts, per tvg-id, the current programme and the next ones (up to 8).
   * XMLTV guides can be tens of MB and span days; anything not on air or starting
   * within 24 h is dropped while reading.
   */
  function parseEPG(text, now) {
    const guide = Object.create(null);   // named by the list: a plain {} already has a "constructor"
    if (!text) return guide;
    now = now || new Date();
    const horizon = now.getTime() + 24 * 60 * 60 * 1000;
    const re = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
    let match;
    while ((match = re.exec(text)) !== null) {
      const attrs = parseAttributes(match[1]);
      const channelId = attrs.channel;
      if (!channelId) continue;
      const start = parseXmltvTime(attrs.start);
      const stop = parseXmltvTime(attrs.stop);
      if (!start || !stop) continue;
      if (stop.getTime() <= now.getTime() || start.getTime() > horizon) continue;

      const titleMatch = match[2].match(/<title[^>]*>([\s\S]*?)<\/title>/);
      const programme = {
        title: titleMatch ? decodeXmlText(titleMatch[1]) : 'Sem título',
        start,
        stop
      };

      const descMatch = match[2].match(/<desc[^>]*>([\s\S]*?)<\/desc>/);
      programme.desc = descMatch ? decodeXmlText(descMatch[1]) : '';

      const entry = guide[channelId] || (guide[channelId] = { now: null, next: null, upcoming: [] });
      if (start.getTime() <= now.getTime()) {
        if (!entry.now || start.getTime() > entry.now.start.getTime()) entry.now = programme;
      } else {
        if (!entry.next || start.getTime() < entry.next.start.getTime()) entry.next = programme;
        entry.upcoming.push(programme);
      }
    }

    Object.keys(guide).forEach(id => {
      guide[id].upcoming.sort((a, b) => a.start.getTime() - b.start.getTime());
      if (guide[id].upcoming.length > 8) guide[id].upcoming.length = 8;
    });
    return guide;
  }

  /*
   * Recognises Xtream Codes sources:
   *   http://host:port/get.php?username=U&password=P&type=m3u_plus&output=m3u8
   *   xc://U:P@host:port/streaming=ts
   * Returns null for anything else (a plain M3U list).
   */
  function parseXtreamUrl(url) {
    url = String(url || '').trim();
    let m = url.match(/^xc:\/\/([^:@/]+):([^@/]+)@([^/?#]+)(.*)$/i);
    if (m) {
      return {
        base: 'http://' + m[3],
        username: decodeURIComponent(m[1]),
        password: decodeURIComponent(m[2]),
        output: /streaming=(m3u8|hls)/i.test(m[4]) ? 'm3u8' : 'ts'
      };
    }
    m = url.match(/^(https?:\/\/[^/?#]+)\/(?:get|player_api|panel_api|xmltv)\.php\?([^#]*)$/i);
    if (!m) return null;
    const params = new Map();   // names come from the address, so they are never used as property names
    m[2].split('&').forEach(pair => {
      const eq = pair.indexOf('=');
      if (eq < 1) return;
      let value = pair.slice(eq + 1);
      try { value = decodeURIComponent(value.replace(/\+/g, ' ')); } catch (e) {}
      params.set(pair.slice(0, eq).toLowerCase(), value);
    });
    const username = params.get('username'), password = params.get('password');
    if (!username || !password) return null;
    return {
      base: m[1],
      username,
      password,
      output: /^(m3u8|hls)$/i.test(params.get('output') || '') ? 'm3u8' : 'ts'
    };
  }

  // "Show Name S01 E02" / "S01E02" / "1x02" -> show, season, episode.
  function parseEpisodeName(name) {
    name = String(name || '');
    const m = name.match(/^(.*?)[\s._-]*\bS(\d{1,2})[\s._-]*E(\d{1,3})\b(.*)$/i) ||
            name.match(/^(.*?)[\s._-]+(\d{1,2})x(\d{1,3})\b(.*)$/i);
    if (!m) return null;
    const series = m[1].replace(/[\s._-]+$/, '').trim();
    if (!series) return null;
    return {
      series,
      season: parseInt(m[2], 10),
      episode: parseInt(m[3], 10),
      title: m[4].replace(/^[\s._-]+/, '').trim()
    };
  }

  const QUALITY_RE = /^(.*?)[\s\-_|:.]*[[(]?\s*(4K|UHD|2160p?|FHD|FULL\s?HD|1080[pi]?|HD|720[pi]?|SD|480[pi]?|H\.?26[45]|HEVC|LEG(?:ENDADO)?|DUB(?:LADO)?|ALT(?:ERNATIVO)?|BACKUP|[\u00b9\u00b2\u00b3\u2074\u2075])\s*[\])]?$/i;
  /*
   * Splits a channel name into its base name and trailing quality tags:
   *   "Telecine Action FHD H265" -> base "Telecine Action", label "FHD H265"
   * rank: 4 = 4K/UHD, 3 = Full HD, 2 = HD, 1 = untagged, 0 = SD.
   * alt: true for "ALT", "BACKUP", superscripts. audio: "leg" (subtitled), "dub" or "".
   * Audio tags are kept out of the label: they become a separate choice.
   */
  function parseQuality(name) {
    let rest = String(name || '').trim();
    const tokens = [];
    let rank = 1, alt = false, sawRes = false, audio = '';
    for (let guard = 0; guard < 6; guard++) {
      const m = rest.match(QUALITY_RE);
      if (!m || !m[1].trim()) break;
      let token = m[2].toUpperCase().replace(/\s+/g, ' ');
      let isRes = true;

      if (/^LEG/.test(token)) { audio = 'leg'; rest = m[1].trim(); continue; }
      if (/^DUB/.test(token)) { if (!audio) audio = 'dub'; rest = m[1].trim(); continue; }
      if (/^(4K|UHD|2160P?)$/.test(token)) { token = '4K'; if (!sawRes) rank = 4; }
      else if (/^(FHD|FULL ?HD|1080[PI]?)$/.test(token)) { token = 'FHD'; if (!sawRes) rank = 3; }
      else if (/^(HD|720[PI]?)$/.test(token)) { token = 'HD'; if (!sawRes) rank = 2; }
      else if (/^(SD|480[PI]?)$/.test(token)) { token = 'SD'; if (!sawRes) rank = 0; }
      else {
        isRes = false;
        if (/^H\.?26|^HEVC/.test(token)) token = token.replace('.', '');
        else { alt = true; if (/^ALT|^BACKUP/.test(token)) token = 'ALT'; else token = 'ALT ' + ('\u00b9\u00b2\u00b3\u2074\u2075'.indexOf(token) + 1); }
      }
      if (isRes) sawRes = true;
      tokens.unshift(token);
      rest = m[1].trim();
    }

    return { base: rest.replace(/[\s\-_|:.]+$/, ''), label: tokens.join(' '), rank, alt, audio };
  }

  const VOD_TAG = '(4K|UHD|2160P?|FHD|FULL\\s?HD|1080P?|HD|720P?|SD|480P?|HDR(?:10\\+?)?|DV|DOLBY\\s?VISION|EXTENDED(?:\\s?EDITION)?|VERS[AÃ]O\\s?ESTENDIDA|ESTENDIDA|SEM\\s?CORTES|H\\.?26[45]|HEVC|HDCAM|CAM|HDTS|TS|CINEMA|L|LEG|LEGENDADO|D|DUB|DUBLADO|DUAL|DUAL\\s?[AÁ]UDIO|NACIONAL)';
  const VOD_BRACKET_RE = new RegExp('[\\[(]\\s*' + VOD_TAG + '\\s*[\\])]', 'ig');
  // The lazy prefix can backtrack on a long run of separators; names reach here capped at 200 characters (cleanName).
  // eslint-disable-next-line security/detect-unsafe-regex
  const VOD_TRAIL_RE = new RegExp('^(.*?)[\\s\\-_|:.]+(4K|UHD|2160P?|FHD|FULL\\s?HD|1080P?|HD|720P?|SD|HDR(?:10\\+?)?|DV|H\\.?26[45]|HEVC|HDCAM|CAM|HDTS|LEG|LEGENDADO|DUB|DUBLADO|DUAL|DUAL\\s?[AÁ]UDIO)$', 'i');
  /*
   * Movie/series name -> base title, year and version tags:
   *   "O Assobiador [L]"     -> base "O Assobiador", audio "leg"
   *   "Duna (2021) 4K DUAL"  -> base "Duna", year "2021", res 4, audio "dual"
   * audio: "", "dub", "leg" or "dual". res: 4 = 4K, 3 = FHD, 2 = HD, 1 = untagged, 0 = SD.
   */
  function parseVodName(name) {
    const out = { base: '', year: '', audio: '', res: 1, cam: false, hdr: false, dv: false, ext: false };
    let rest = String(name || '').trim();
    function take(token) {
      token = token.toUpperCase().replace(/\s+/g, ' ');
      if (/^(L|LEG|LEGENDADO)$/.test(token)) out.audio = 'leg';
      else if (/^(D|DUB|DUBLADO|NACIONAL)$/.test(token)) { if (!out.audio) out.audio = 'dub'; }
      else if (/^DUAL/.test(token)) out.audio = 'dual';
      else if (/^(4K|UHD|2160P?)$/.test(token)) out.res = 4;
      else if (/^(FHD|FULL ?HD|1080P?)$/.test(token)) out.res = Math.max(out.res, 3);
      else if (/^(HD|720P?)$/.test(token)) out.res = Math.max(out.res, 2);
      else if (/^(SD|480P?)$/.test(token)) { if (out.res === 1) out.res = 0; }
      else if (/^(HDCAM|CAM|HDTS|TS|CINEMA)$/.test(token)) out.cam = true;
      else if (/^HDR/.test(token)) out.hdr = true;
      else if (/^(DV|DOLBY ?VISION)$/.test(token)) out.dv = true;
      else if (/^(EXTENDED|VERS.O ?ESTENDIDA|ESTENDIDA|SEM ?CORTES)/.test(token)) out.ext = true;
    }
    rest = rest.replace(VOD_BRACKET_RE, (_, token) => { take(token); return ' '; }).replace(/\s+/g, ' ').trim();
    for (let guard = 0; guard < 6; guard++) {
      const m = rest.match(VOD_TRAIL_RE);
      if (m && m[1].trim()) { take(m[2]); rest = m[1].trim(); continue; }

      const y = rest.match(/^(.*?)[\s\-_|:.]*[[(]\s*((?:19|20)\d{2})\s*[\])]$/) || rest.match(/^(.*?)\s+[-|]\s*((?:19|20)\d{2})$/);
      if (y && y[1].trim() && !out.year) { out.year = y[2]; rest = y[1].trim(); continue; }
      break;
    }
    out.base = rest.replace(/[\s\-_|:.]+$/, '') || String(name || '').trim();
    return out;
  }

  const api = {
    parseVodName,
    parseQuality,
    parseM3U, parseEPG, parseXmltvTime,
    parseXtreamUrl, parseEpisodeName
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  global.M3UParser = api;
})(typeof window !== 'undefined' ? window : this);
