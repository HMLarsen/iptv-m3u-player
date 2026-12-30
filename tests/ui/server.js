// Test server: serves the app files plus a fake Xtream Codes API.
const http = require('http'), fs = require('fs'), path = require('path'), url = require('url');
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..', 'app'));
const PORT = +process.env.PORT || 8765;
// the sweep photographs every engine at the same moment of the same day: its page and this server share that clock
const shift = +process.env.CLOCK_SHIFT || 0, realNow = Date.now;
if (shift) Date.now = () => realNow() + shift;
// (CLOCK of run.js: the clock of the page too, before any script of the app)
const pageClock = shift && process.env.CLOCK_PAGE ? '(function () { var Real = Date, real = Real.now, now = function () { return real() + (' + shift + '); }; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } }; }());\n' : '';
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const liveCats = [{category_id:'9',category_name:'Canais | Adultos +18'},{category_id:'1',category_name:'Abertos'},{category_id:'2',category_name:'Esportes'},{category_id:'3',category_name:'Filmes e Séries'},{category_id:'4',category_name:'Notícias'}];
const names = ['Globo','SBT','Record','Band','RedeTV','Cultura','ESPN','SporTV','Premiere','Combate','HBO','Telecine','Megapix','TNT','Space','CNN Brasil','GloboNews','BandNews','Jovem Pan','Record News'];
const live = [];
for (let i = 0; i < 320; i++) {
  const base = names[i % names.length];
  live.push({num:i+1,name: (i<20? base : base+' '+(Math.floor(i/20)+1))+(i%3===0?' HD':''),stream_type:'live',stream_id:1000+i,stream_icon: i%4===0?'':'/img/'+encodeURIComponent(base)+'.svg',epg_channel_id:'c'+i,category_id:String(1+(i%4))});
}
[['Telecine Action 4K','3'],['Telecine Action FHD','3'],['Telecine Action FHD H265','3'],['Telecine Action HD','3'],['Telecine Action SD','3'],['Telecine Premium FHD','3'],['Telecine Premium HD\u00b2','3'],['Telecine Premium HD','1'],['AXN [FHD]','3']].forEach(([n,c],i)=>live.push({num:900+i,name:n,stream_type:'live',stream_id:3000+i,stream_icon:'/img/Tele.svg',epg_channel_id:'t'+i,category_id:c}));
[['Telecine Cult FHD','3'],['Telecine Cult HD','3'],['Globo NSC Blumenau FHD','1'],['Globo NSC Blumenau HD','1'],['Globo NSC Florianópolis HD','1'],['TNT Sports HD','2'],['Cinemax FHD','3']].forEach(([n,c],i)=>live.push({num:950+i,name:n,stream_type:'live',stream_id:3500+i,stream_icon:'/img/X.svg',epg_channel_id:'',category_id:c}));
[['Telecine Action FHD [LEG]','3'],['Telecine Action HD [LEG]','3'],['Telecine Action SD [LEG]','3'],['Telecine Premium FHD [LEG]','3']].forEach(([n,c],i)=>live.push({num:970+i,name:n,stream_type:'live',stream_id:3700+i,stream_icon:'/img/X.svg',epg_channel_id:'',category_id:c}));
live.push({num:990,name:'Canal Vermelho',stream_type:'live',stream_id:4000,stream_icon:'',epg_channel_id:'',category_id:'9'});live.push({num:991,name:'Discreto TV',stream_type:'live',stream_id:4001,stream_icon:'',epg_channel_id:'',category_id:'1',is_adult:'1'});
live.reverse(); // deliberately not in alphabetical order
const vodCats = [{category_id:'19',category_name:'XXX'},{category_id:'18',category_name:'Lançamentos 2026'},{category_id:'10',category_name:'Ação'},{category_id:'11',category_name:'Comédia'},{category_id:'12',category_name:'Drama'}];
const movies = [];
for (let i = 0; i < 150; i++) movies.push({num:i+1,name:['Zona de Risco','Amor em Jogo','O Último Trem','Bravura','Céu Aberto'][i%5]+' '+(i+1)+' ('+(1990+i%35)+')',stream_type:'movie',stream_id:5000+i,stream_icon:'/img/poster'+(i%7)+'.svg',rating:String(5+(i%5)),category_id: i<4 ? '19' : (i<10 ? '18' : String(10+(i%3))),added:String(1700000000+ (i*7919)%100000),container_extension:'mp4'});
[['O Assobiador','11',111],['O Assobiador [L]','11',111],['Duna (2021) 4K','10',0],['Duna (2021)','10',0],['Duna (2021) [L]','12',0],['Duna (1984)','10',0],['Titulo Diferente A','10',1],['Titulo Diferente B','10',1],['Titulo Diferente C','10',1],['Titulo Diferente D','10',1],['Nome Antigo','10',222],['Nome Novo - 2020','10',222]].forEach(([n,c,t],i)=>movies.push({num:800+i,name:n,stream_type:'movie',stream_id:6000+i,stream_icon:'/img/poster'+(i%7)+'.svg',rating:'7',category_id:c,added:String(1700200000+i),tmdb:t?String(t):'',container_extension:'mkv'}));
[['Wicked','11','https://image.tmdb.org/t/p/w600_and_h900_bestv2/abcDEF123456789xyz.jpg','2024'],['Wicked [L]','10','https://image.tmdb.org/t/p/w600_and_h900_bestv2/abcDEF123456789xyz.jpg','2024'],['Gladiador II','10','https://image.tmdb.org/t/p/w600_and_h900_bestv2/posterDUB00000001.jpg','2024'],['Gladiador II [L]','10','https://image.tmdb.org/t/p/w600_and_h900_bestv2/posterLEG00000002.jpg','2024'],['Rei Leão','10','https://image.tmdb.org/t/p/w600/leao1994aaaaaaaa.jpg','1994'],['Rei Leão','10','https://image.tmdb.org/t/p/w600/leao2019bbbbbbbb.jpg','2019']].forEach(([n,c,icon,y],i)=>movies.push({num:850+i,name:n,title:n,year:y,stream_type:'movie',stream_id:6500+i,stream_icon:icon,rating:7.1,category_id:c,category_ids:[+c,12],added:String(1700400000+i),container_extension:'mp4'}));
const serCats = [{category_id:'20',category_name:'Séries Drama'},{category_id:'21',category_name:'Séries Comédia'}];
const series = [];
for (let i = 0; i < 24; i++) series.push({num:i+1,name:'Série '+String.fromCharCode(65+i)+' — O Mistério',series_id:7000+i,cover:'/img/poster'+(i%7)+'.svg',plot:'Uma história sobre '+i+' pessoas tentando resolver um mistério numa cidade pequena.',cast:'Fulano, Beltrana',genre:'Drama',releaseDate:'2021-03-0'+(1+i%9),rating:'8',last_modified:String(1700000000+i*1000),category_id:String(20+(i%2))});
// Four of them are special (see seriesInfo): many seasons, a very long season, nothing but names, no answer.
Object.assign(series[21], {cover:'',plot:'',cast:'',genre:'',releaseDate:'',rating:''});
series.push({num:90,name:'Dark',youtube_trailer:'ScKdFRBJhyY',series_id:7500,cover:'/img/poster1.svg',plot:'p',genre:'Drama',releaseDate:'2017-01-01',rating:'9',tmdb:'70523',last_modified:'1700300000',category_id:'20'});series.push({num:91,name:'Dark [L]',series_id:7501,cover:'/img/poster1.svg',plot:'p',genre:'Drama',releaseDate:'2017-01-01',rating:'9',tmdb:'70523',last_modified:'1700300001',category_id:'21'});
series.push({num:95,name:'Our Last Crusade',year:'2020',series_id:7600,cover:'https://image.tmdb.org/t/p/w600/samePosterAAAAAAAA.jpg',plot:'p',rating:'7',last_modified:'1',category_id:'20'});series.push({num:96,name:'The Gorilla God',year:'2025',series_id:7601,cover:'https://image.tmdb.org/t/p/w600/samePosterAAAAAAAA.jpg',plot:'p',rating:'7',last_modified:'1',category_id:'20'});series.push({num:97,name:'A Couple of Cuckoos',year:'2022',series_id:7602,cover:'https://image.tmdb.org/t/p/w600/cuckooPosterBBBB.jpg',plot:'p',rating:'7',last_modified:'1',category_id:'20'});series.push({num:98,name:'Kakkou no Iinazuke',year:'2022',series_id:7603,cover:'https://image.tmdb.org/t/p/w600/cuckooPosterBBBB.jpg',plot:'p',rating:'7',last_modified:'1',category_id:'20'});
// Optional bulk catalogue for load and memory tests: BULK=1 adds a provider-sized library.
if (process.env.BULK) {
  const W = ['Noite','Sombra','Caminho','Rio','Fogo','Vento','Segredo','Último','Grande','Pequeno','Casa','Mar','Estrada','Guerra','Amor','Tempo','Sonho','Cidade','Lua','Sol','Ponte','Jardim','Império','Código','Missão','Resgate','Fuga','Retorno','Herança','Silêncio'];
  const title = i => W[i % 30] + ' ' + (i % 7 ? 'de ' : 'sem ') + W[(i * 7 + 3) % 30] + ' ' + W[(i * 13 + 11) % 30] + (i % 11 === 0 ? ': Parte ' + (1 + i % 3) : '') + ' ' + i.toString(36).toUpperCase();
  for (let c = 0; c < 40; c++) { vodCats.push({category_id:String(100+c),category_name:'Filmes | Categoria '+c}); serCats.push({category_id:String(200+c),category_name:'Séries | Categoria '+c}); }
  for (let c = 0; c < 30; c++) liveCats.push({category_id:String(300+c),category_name:'Canais | Grupo '+c});
  for (let i = 0; i < 20000; i++) movies.push({num:10000+i,name:title(i)+(i%9===0?' [L]':'')+(i%17===0?' 4K':'')+' ('+(1960+i%66)+')',stream_type:'movie',stream_id:100000+i,stream_icon:'https://image.tmdb.org/t/p/w600_and_h900_bestv2/bulk'+i+'.jpg',rating:String((i%90)/10+1),rating_5based:(i%50)/10,category_id:String(100+(i%40)),added:String(1600000000+(i*7919)%90000000),container_extension:i%4?'mp4':'mkv',custom_sid:'',direct_source:''});
  for (let i = 0; i < 6000; i++) series.push({num:20000+i,name:title(i*3+1)+(i%8===0?' [L]':''),series_id:200000+i,cover:'https://image.tmdb.org/t/p/w600_and_h900_bestv2/sbulk'+i+'.jpg',plot:'Uma longa sinopse sobre '+title(i)+' em que várias pessoas tentam resolver um mistério numa cidade pequena, enquanto segredos antigos voltam à tona e mudam a vida de todos para sempre. '.repeat(2),cast:'Fulano de Tal, Beltrana Silva, Sicrano Souza, Maria Rocha',director:'Diretor '+(i%50),genre:['Drama','Comédia','Ação','Crime','Animação'][i%5]+', '+['Mistério','Família','Suspense'][i%3],releaseDate:(1990+i%36)+'-03-0'+(1+i%9),last_modified:String(1600000000+(i*104729)%90000000),rating:String((i%90)/10+1),rating_5based:(i%50)/10,backdrop_path:['https://image.tmdb.org/t/p/original/back'+i+'.jpg'],youtube_trailer:'',episode_run_time:'45',category_id:String(200+(i%40))});
  for (let i = 0; i < 1500; i++) live.push({num:5000+i,name:'Canal '+W[i%30]+' '+(1+Math.floor(i/30))+[' FHD',' HD',' SD',' 4K',' FHD [LEG]'][i%5],stream_type:'live',stream_id:50000+i,stream_icon:'https://i.imgur.com/logo'+(i%200)+'.png',epg_channel_id:'b'+i,category_id:String(300+(i%30)),tv_archive:0});
}
// Username "hostil": every text field of every answer carries markup, to prove the app never renders provider data as HTML.
const PAYLOAD = '"><img src=x onerror="window.__xss=1"><b class="xss">\'&lt;';
const TEXT_KEYS = new Set(['name','category_name','title','plot','cast','director','genre','description','country','age','mpaa_rating','status','releaseDate','releasedate','rating','year','duration','codec_name','youtube_trailer','epg_channel_id','overview','air_date','release_date','added']);
const URL_KEYS = new Set(['stream_icon','cover','movie_image','cover_big']);
function hostile(value, key) {
  if (Array.isArray(value)) return value.map(v => hostile(v, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) {
      const v = value[k];
      if (k === 'title' && key === 'epg_listings') out[k] = b64(Buffer.from(v, 'base64').toString('utf8') + PAYLOAD);
      else out[key === 'episodes' && k === '3' ? '3' + PAYLOAD : k] = hostile(v, k === 'epg_listings' ? 'epg_listings' : k);
    }
    return out;
  }
  if (typeof value === 'string') {
    if (URL_KEYS.has(key) || key === 'backdrop_path') return value + '" onerror="window.__xss=1" data-x="';
    if (TEXT_KEYS.has(key)) return value + PAYLOAD;
  }
  return value;
}
function svg(label, w, h, hue) {
  label = String(label).replace(/[^\w .-]/g, '');   // the label comes from the request: letters and digits only
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${hue},55%,35%)"/><text x="50%" y="52%" font-family="Arial" font-size="${Math.round(w/7)}" fill="#fff" text-anchor="middle">${label}</text></svg>`;
}
// 'Série T': twelve seasons with their own covers, and specials; 'U': one season of 40 episodes; 'V': only what a
// poor list has (raw file names, no picture, date or synopsis); 'W': the provider answers with an error.
const LONG = 'A venda do porto é anunciada e os irmãos voltam à cidade depois de anos afastados, sem saber que um documento antigo guardado no barco do pai muda a divisão da herança e põe todo mundo contra todo mundo.';
function seriesInfo(n) {
  const ep = (s, e, more) => Object.assign({ id: String(5000000 + n * 100000 + s * 1000 + e), episode_num: e, title: 'Capítulo ' + e, container_extension: 'mp4', added: String(Math.floor(Date.now() / 1000) - 90 * 86400), info: { duration: '00:4' + (e % 10) + ':00', plot: e % 3 ? LONG : 'Uma tempestade fecha a barra.', movie_image: '/img/backdrop.svg', release_date: (2009 + s) + '-0' + (1 + e % 9) + '-1' + (e % 9) } }, more);
  const list = (s, count, more) => Array.from({ length: count }, (x, i) => ep(s, i + 1, more && more(i + 1)));
  const info = { name: 'x', plot: LONG + ' ' + LONG, cast: 'Ana Silva, João Souza, Carla Dias, Pedro Lima, Marta Rocha, Luís Prado, Bia Nunes, Caio Reis', genre: 'Drama, Crime', director: 'M. Diretor', releaseDate: '2010-03-01', rating: '8.1', backdrop_path: ['/img/backdrop.svg'] };
  if (n === 19) {
    const episodes = {}, seasons = [];
    for (let s = 0; s <= 12; s++) { episodes[s] = list(s, s ? 10 : 2); if (s) seasons.push({ season_number: s, air_date: (2009 + s) + '-05-02', cover: '/img/poster' + (s % 7) + '.svg', overview: s % 2 ? '' : 'Na temporada ' + s + ', o novo dono do porto assume o cais e a família precisa escolher entre vender o barco ou enfrentar a dívida que ninguém sabia que existia até agora.' }); }
    return { seasons, info, episodes };
  }
  if (n === 20) return { seasons: [], info, episodes: { 1: list(1, 40) } };
  if (n === 21) return { seasons: [], info: {}, episodes: { 1: list(1, 5, e => ({ title: 'Série V - S01E0' + e + (e === 2 ? ' - O Farol' : ''), info: {} })) } };
  return n === 22 ? 'fail' : null;
}
function handle(req, res) {
  const u = url.parse(req.url, true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  // Never serve the real config.js (it holds the credentialed list URL); tests use ?url= with the mock provider.
  if (u.pathname === '/js/config.js') { res.setHeader('Content-Type', 'application/javascript'); res.end("window.MUGAR_CONFIG = { playlistUrl: '' };"); return; }
  if (u.pathname === '/player_api.php') {
    const q = u.query; let out;
    const hostileUser = q.username === 'hostil';
    if ((q.username !== 'teste' && !hostileUser) || q.password !== 'segredo') out = {user_info:{auth:0}};
    else switch (q.action) {
      case undefined: case '': out = {user_info:{auth:1,status:'Active',exp_date:String(Math.floor(Date.now()/1000)+86400*40),max_connections:'2'},server_info:{}}; break;
      case 'get_live_categories': out = liveCats; break;
      case 'get_live_streams': out = live; break;
      case 'get_vod_categories': out = vodCats; break;
      case 'get_vod_streams': out = movies; break;
      case 'get_series_categories': out = serCats; break;
      case 'get_series': out = series; break;
      case 'get_vod_info': out = {info:{plot:'Um agente aposentado é chamado para uma última missão que muda tudo o que ele sabia sobre o passado.',genre:'Ação, Suspense',cast:'Ana Silva, João Souza, Carla Dias, Pedro Lima, Marta Rocha, Luís Prado',director:'M. Diretor',youtube_trailer:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',releasedate:'2019-05-02',duration:'01:52:10',rating:'7.4',country:'Brasil',age:'14',bitrate:4210,video:{width:1920,height:1080,codec_name:'h264'},audio:{codec_name:'aac',channels:6},backdrop_path:['/img/backdrop.svg']},movie_data:{stream_id:+q.vod_id}}; break;
      case 'get_series_info': {
        const special = seriesInfo(+q.series_id - 7000);
        if (special === 'fail') { res.statusCode = 500; res.end('no'); return; }
        if (special) { out = special; break; }
        const eps = {};
        for (let s = 1; s <= 3; s++) { eps[s] = []; for (let e = 1; e <= 8; e++) eps[s].push({id:String(900000+ (+q.series_id)*100 + s*10+e),episode_num:e,title:'Capítulo '+e,container_extension:'mp4',added:String(Math.floor(Date.now()/1000) - (s === 3 && e >= 7 ? 86400 : 90 * 86400)),subtitles:[],info:{duration:'00:4'+e+':00',duration_secs:2400+e*60,plot:e % 2 ? 'Sinopse do episódio ' + e + ' da temporada ' + s + '.' : '',movie_image:e % 2 ? '/img/backdrop.svg' : '',release_date:e % 2 ? '2017-12-0' + e : '',rating:e === 1 ? '8.4' : ''}}); }
        // seasons 1 and 2 are described by the provider (the second with its own cover); the third is not
        const seasons = [{season_number:1,air_date:'2017-12-01',episode_count:8,name:'Temporada 1',overview:'',cover:'',cover_big:'',vote_average:0},{season_number:2,air_date:'2019-06-21',episode_count:8,name:'Temporada 2',overview:'A segunda temporada, contada pelo provedor.',cover:'/img/poster3.svg',cover_big:'/img/poster3.svg',vote_average:0}];
        out = {seasons,info:{name:'x',plot:'Sinopse completa da série, vinda da API.',cast:'Fulano, Beltrana',genre:'Drama',releaseDate:'2021-03-01',rating:'8.1',backdrop_path:['/img/backdrop.svg']},episodes:eps}; break; }
      case 'get_short_epg': {
        const now = Math.floor(Date.now()/1000), start = now - 1500, id = +q.stream_id;
        if (id % 5 === 0) { out = {epg_listings:[]}; break; }
        const t = ['Jornal da Manhã','Sessão de Cinema: Ação Total','Futebol ao Vivo','Novela das Oito','Programa de Auditório','Documentário Selvagem'];
        out = {epg_listings: t.map((title,i)=>({title:b64(title+' ['+id+']'),description:b64('Descrição do programa '+title+', com convidados especiais e muita informação para você.'),start_timestamp:String(start+i*3600),stop_timestamp:String(start+(i+1)*3600)}))}; break; }
      default: out = [];
    }
    if (hostileUser) out = hostile(out);
    res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(out)); return;
  }
  if (u.pathname.startsWith('/img/')) {
    const n = decodeURIComponent(u.pathname.slice(5)).replace('.svg','');
    const isPoster = n.startsWith('poster'), isBack = n === 'backdrop';
    res.setHeader('Content-Type','image/svg+xml');
    res.end(isBack ? svg('', 1280, 720, 280) : isPoster ? svg(n, 300, 450, (parseInt(n.slice(6))||0)*50) : svg(n.slice(0,6), 300, 200, n.length*37)); return;
  }
  if (u.pathname.startsWith('/live/') || u.pathname.startsWith('/movie/') || u.pathname.startsWith('/series/')) { res.statusCode = 404; res.end('no video in test'); return; }
  let file = path.resolve(ROOT, '.' + path.posix.normalize('/' + (u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname))));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.statusCode = 403; res.end('outside the app'); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.statusCode = 404; res.end('nf'); return; }
    const ext = path.extname(file);
    res.setHeader('Content-Type', {'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png'}[ext] || 'application/octet-stream');
    // ?url= names the list a test opens: handed to the page before app.js runs (only the characters a URL needs)
    const list = typeof u.query.url === 'string' ? u.query.url.replace(/[^\w:/.?=&%+-]/g, '') : '';
    if (ext === '.html' && list) { res.end(buf.toString().replace('<script src="js/app.js">', '<script>window.MUGAR_TEST_LIST = "' + list + '";</script>\n  <script src="js/app.js">')); return; }
    res.end(pageClock && path.basename(file) === 'compat.js' ? pageClock + buf : buf);
  });
}
// Both loopback addresses, never the network: "localhost" is ::1 on some machines (GitHub's runners) and
// 127.0.0.1 on others, and the tests use the two names as two different list servers.
http.createServer(handle).listen(PORT, '127.0.0.1', () => console.log('mock provider at http://localhost:' + PORT));
http.createServer(handle).on('error', () => { /* no IPv6 here: 127.0.0.1 is enough */ }).listen(PORT, '::1');
