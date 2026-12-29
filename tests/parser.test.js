'use strict';
const assert = require('assert');
const { parseM3U, parseEPG, parseXmltvTime, parseXtreamUrl, parseEpisodeName, parseQuality, parseVodName } = require('../app/js/parser.js');

const sample = [
  '#EXTM3U x-tvg-url="https://example.com/epg.xml.gz"',
  '#EXTINF:-1 tvg-id="globo.br" tvg-name="Globo" tvg-logo="https://example.com/globo.png" group-title="Abertos, Brasil",Globo HD',
  '#EXTVLCOPT:http-user-agent=MeuPlayer/1.0',
  'https://example.com/live/globo/index.m3u8',
  '#EXTINF:-1 group-title="Esportes",Canal de Esporte',
  'http://example.com:8080/live/user/pass/123.m3u8',
  '#EXTINF:-1,Canal Sem Grupo',
  '#EXTGRP:Filmes',
  'https://example.com/movie/1.m3u8',
  'https://example.com/orfao.m3u8'
].join('\n');

const result = parseM3U(sample);

assert.strictEqual(result.epgUrl, 'https://example.com/epg.xml.gz');
assert.strictEqual(result.channels.length, 4);

assert.strictEqual(result.channels[0].name, 'Globo HD');
assert.strictEqual(result.channels[0].group, 'Abertos, Brasil');
assert.strictEqual(result.channels[0].logo, 'https://example.com/globo.png');
assert.strictEqual(result.channels[0].tvgId, 'globo.br');
assert.strictEqual(result.channels[0].userAgent, 'MeuPlayer/1.0');
assert.strictEqual(result.channels[0].url, 'https://example.com/live/globo/index.m3u8');

assert.strictEqual(result.channels[1].group, 'Esportes');
assert.strictEqual(result.channels[2].group, 'Filmes');
assert.strictEqual(result.channels[3].name, 'Canal 4');

assert.deepStrictEqual(parseM3U(''), { channels: [], epgUrl: '' });
assert.strictEqual(parseM3U('#EXTM3U\n').channels.length, 0);

// ---- programme guide (XMLTV) ----
const now = new Date('2026-12-13T15:00:00-03:00');
const xmltv = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<tv>',
  '<programme start="20261213120000 -0300" stop="20261213140000 -0300" channel="globo.br"><title>Jornal do Almoço</title></programme>',
  '<programme start="20261213140000 -0300" stop="20261213160000 -0300" channel="globo.br"><title><![CDATA[Sessão da Tarde &amp; Cia]]></title></programme>',
  '<programme start="20261213160000 -0300" stop="20261213180000 -0300" channel="globo.br"><title>Vale a Pena</title></programme>',
  '<programme start="20261220160000 -0300" stop="20261220180000 -0300" channel="globo.br"><title>Semana que vem (fora da janela)</title></programme>',
  '<programme start="20261213143000 -0300" stop="20261213170000 -0300" channel="esporte.br"><title>Futebol ao vivo</title></programme>',
  '</tv>'
].join('\n');

const guide = parseEPG(xmltv, now);
assert.strictEqual(guide['globo.br'].now.title, 'Sessão da Tarde & Cia');
assert.strictEqual(guide['globo.br'].now.stop.getTime(), new Date('2026-12-13T16:00:00-03:00').getTime());
assert.strictEqual(guide['globo.br'].next.title, 'Vale a Pena');
assert.strictEqual(guide['esporte.br'].now.title, 'Futebol ao vivo');
assert.strictEqual(guide['esporte.br'].next, null);
assert.deepStrictEqual(Object.keys(parseEPG('', now)), []);
assert.strictEqual(parseEPG('', now).constructor, undefined);   // a channel may be called anything
assert.strictEqual(
  parseXmltvTime('20261213120000 +0000').getTime(),
  new Date('2026-12-13T09:00:00-03:00').getTime()
);

assert.strictEqual(guide['globo.br'].upcoming.length, 1);
assert.strictEqual(guide['globo.br'].upcoming[0].title, 'Vale a Pena');

// ---- Xtream Codes ----
const xt = parseXtreamUrl('http://tv.exemplo.net:8080/get.php?username=joao&password=s3nh%40&type=m3u_plus&output=m3u8');
assert.deepStrictEqual(xt, { base: 'http://tv.exemplo.net:8080', username: 'joao', password: 's3nh@', output: 'm3u8' });
assert.strictEqual(parseXtreamUrl('http://tv.exemplo.net/get.php?username=a&password=b&type=m3u_plus').output, 'ts');
assert.deepStrictEqual(parseXtreamUrl('xc://joao:abc123@tv.exemplo.net/streaming=ts'),
  { base: 'http://tv.exemplo.net', username: 'joao', password: 'abc123', output: 'ts' });
assert.strictEqual(parseXtreamUrl('https://example.com/lista.m3u8'), null);
assert.strictEqual(parseXtreamUrl('http://tv.exemplo.net/get.php?type=m3u_plus'), null);
assert.strictEqual(parseXtreamUrl(''), null);

assert.deepStrictEqual(parseEpisodeName('Dark S01 E02'), { series: 'Dark', season: 1, episode: 2, title: '' });
assert.deepStrictEqual(parseEpisodeName('La Casa de Papel S03E10 - Final'), { series: 'La Casa de Papel', season: 3, episode: 10, title: 'Final' });
assert.strictEqual(parseEpisodeName('Um Filme Qualquer (2020)'), null);

// ---- quality tags in channel names ----
assert.deepStrictEqual(parseQuality('Telecine Action 4K'), { base: 'Telecine Action', label: '4K', rank: 4, alt: false, audio: '' });
assert.deepStrictEqual(parseQuality('Telecine Action FHD H265'), { base: 'Telecine Action', label: 'FHD H265', rank: 3, alt: false, audio: '' });
assert.deepStrictEqual(parseQuality('TELECINE ACTION Full HD'), { base: 'TELECINE ACTION', label: 'FHD', rank: 3, alt: false, audio: '' });
assert.deepStrictEqual(parseQuality('Telecine Action [HD]'), { base: 'Telecine Action', label: 'HD', rank: 2, alt: false, audio: '' });
assert.deepStrictEqual(parseQuality('Telecine Action SD'), { base: 'Telecine Action', label: 'SD', rank: 0, alt: false, audio: '' });
assert.deepStrictEqual(parseQuality('Telecine Action'), { base: 'Telecine Action', label: '', rank: 1, alt: false, audio: '' });
assert.deepStrictEqual(parseQuality('Globo SP HD\u00b2'), { base: 'Globo SP', label: 'HD ALT 2', rank: 2, alt: true, audio: '' });
assert.deepStrictEqual(parseQuality('ESPN 2 - FHD (ALT)'), { base: 'ESPN 2', label: 'FHD ALT', rank: 3, alt: true, audio: '' });
assert.deepStrictEqual(parseQuality('Telecine Action FHD [LEG]'), { base: 'Telecine Action', label: 'FHD', rank: 3, alt: false, audio: 'leg' });
assert.deepStrictEqual(parseQuality('Space SD [LEG]'), { base: 'Space', label: 'SD', rank: 0, alt: false, audio: 'leg' });
assert.deepStrictEqual(parseQuality('HBO 2 Legendado'), { base: 'HBO 2', label: '', rank: 1, alt: false, audio: 'leg' });
assert.strictEqual(parseQuality('ESPN 2').base, 'ESPN 2');
assert.strictEqual(parseQuality('HD').base, 'HD');           // nome que é só a marca não vira vazio
assert.strictEqual(parseQuality('Discovery HD Showcase').label, '');

// ---- movie/series versions ----
assert.deepStrictEqual(parseVodName('O Assobiador [L]'), { base: 'O Assobiador', year: '', audio: 'leg', res: 1, cam: false, hdr: false, dv: false, ext: false });
assert.deepStrictEqual(parseVodName('O Assobiador'), { base: 'O Assobiador', year: '', audio: '', res: 1, cam: false, hdr: false, dv: false, ext: false });
assert.deepStrictEqual(parseVodName('Duna (2021) 4K DUAL'), { base: 'Duna', year: '2021', audio: 'dual', res: 4, cam: false, hdr: false, dv: false, ext: false });
assert.deepStrictEqual(parseVodName('Duna [4K] [L] (2021)'), { base: 'Duna', year: '2021', audio: 'leg', res: 4, cam: false, hdr: false, dv: false, ext: false });
assert.deepStrictEqual(parseVodName('Filme X - 2019 [CAM]'), { base: 'Filme X', year: '2019', audio: '', res: 1, cam: true, hdr: false, dv: false, ext: false });
assert.deepStrictEqual(parseVodName('Divertida Mente 2 (2024) LEG'), { base: 'Divertida Mente 2', year: '2024', audio: 'leg', res: 1, cam: false, hdr: false, dv: false, ext: false });
assert.deepStrictEqual(parseVodName('Todo Mundo em Pânico [Extended Edition] 4K'), { base: 'Todo Mundo em Pânico', year: '', audio: '', res: 4, cam: false, hdr: false, dv: false, ext: true });
assert.deepStrictEqual(parseVodName('Todo Mundo em Pânico 4K [DV][HDR]'), { base: 'Todo Mundo em Pânico', year: '', audio: '', res: 4, cam: false, hdr: true, dv: true, ext: false });
assert.deepStrictEqual(parseVodName('Homem-Aranha: Um Novo Dia [Cinema]'), { base: 'Homem-Aranha: Um Novo Dia', year: '', audio: '', res: 1, cam: true, hdr: false, dv: false, ext: false });
assert.strictEqual(parseVodName('2012 (2009)').base, '2012');
assert.strictEqual(parseVodName('Blade Runner 2049').base, 'Blade Runner 2049');   // ano no título não é "o ano"
assert.strictEqual(parseVodName('It: A Coisa').base, 'It: A Coisa');
assert.strictEqual(parseVodName('[L]').base, '[L]');

console.log('parser.test.js: OK (M3U · EPG now/next/time zones · Xtream URLs and episodes · quality tags · versions)');
