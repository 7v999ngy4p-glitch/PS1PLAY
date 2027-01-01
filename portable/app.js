(function(){
'use strict';
var VER = '4', $ = function(id){ return document.getElementById(id); }, CDN = 'https://cdn.emulatorjs.org/stable/data/';
function el(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function btn(text, fn, cls){ var b = el('button', cls, text); b.onclick = fn; return b; }
function toast(t){ var e = $('toast'); e.textContent = t; e.className = 'on'; clearTimeout(toast.t); toast.t = setTimeout(function(){ e.className = ''; }, 2400); }
function when(t){ var d = new Date(t), z = function(n){ return ('0' + n).slice(-2); }; return (d.getMonth()+1) + '/' + d.getDate() + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); }
function mb(n){ return (n / 1048576).toFixed(0) + ' MB'; }
function errText(e){ return e && e.name === 'QuotaExceededError' ? '端末の空き容量が足りません。' : (e && e.message || String(e)); }

// ---------- 保存領域(ゲーム本体とセーブはPS1プレイヤーと共通) ----------
function openDB(name, make){
  return new Promise(function(res, rej){
    var q = indexedDB.open(name);
    q.onupgradeneeded = function(){ make(q.result); };
    q.onsuccess = function(){ res(q.result); }; q.onerror = function(){ rej(q.error); };
  });
}
var DBS = {
  games: ['ps1player-games', function(d){ d.createObjectStore('info', {keyPath:'id'}); d.createObjectStore('data'); }],
  states: ['ps1player-states', function(d){ d.createObjectStore('slots'); }],
  meta: ['ps1portable', function(d){ d.createObjectStore('meta'); }],
  old: ['ps1player', function(d){ d.createObjectStore('files'); }]
};
async function tx(which, stores, mode, fn){
  var db = await openDB.apply(null, DBS[which]);
  try {
    return await new Promise(function(res, rej){
      var t = db.transaction(stores, mode), q = fn(t);
      t.oncomplete = function(){ res(q && q.result); };
      t.onabort = t.onerror = function(){ rej(t.error || new Error('保存領域のエラー')); };
    });
  } finally { db.close(); }
}
function metaGet(id){ return tx('meta', 'meta', 'readonly', function(t){ return t.objectStore('meta').get(id); }).then(function(m){ return m || {}; }); }
function metaPatch(id, patch){
  return tx('meta', 'meta', 'readwrite', function(t){
    var o = t.objectStore('meta'), q = o.get(id);
    q.onsuccess = function(){ var m = q.result || {}; for (var k in patch) { if (patch[k] === undefined) delete m[k]; else m[k] = patch[k]; } o.put(m, id); };
  });
}
function rng(g){ return IDBKeyRange.bound(g + '|', g + '|\uffff'); }
function stGet(g, slot){ return tx('states', 'slots', 'readonly', function(t){ return t.objectStore('slots').get(g + '|' + slot); }); }
// 一覧用。本体は大きいので1件ずつ読み、絵と時刻だけ残す
async function stList(g){
  var out = [];
  await tx('states', 'slots', 'readonly', function(t){
    t.objectStore('slots').openCursor(rng(g)).onsuccess = function(e){ var c = e.target.result; if (c) { out.push({slot:c.value.slot, time:c.value.time, img:c.value.img, disc:c.value.disc}); c.continue(); } };
  });
  return out.sort(function(a, b){ return b.time - a.time; });
}

// ---------- 自分のBIOS ----------
// 普段はOpenBIOS。ゲームごとに m.bios = 'own' / 'open' で切り替える。このアプリで選んだものは biosOwn に置き、PS1プレイヤー側(bios)には影響させない
async function ownBios(){
  try {
    var r = await tx('old', 'files', 'readonly', function(t){ return t.objectStore('files').get('biosOwn'); }); if (r) return {data:r.data, name:r.name, mine:true};
    r = await tx('old', 'files', 'readonly', function(t){ return t.objectStore('files').get('bios'); }); return r ? {data:r, name:r.name || '', mine:false} : null;
  } catch(e) { return null; }
}
// PS1プレイヤーで前から設定していた人は、今までどおりそのBIOSが既定になる
function useOwn(m, own){ return !!own && (m.bios ? m.bios === 'own' : !own.mine); }
async function readBios(f){
  var b = await f.slice(0, 524288).arrayBuffer(), t = new TextDecoder('latin1').decode(b);
  if (f.size === 4194304) { if (t.indexOf('PS compatible mode') < 0) throw new Error('PS2のBIOSの中に、PS1用の部分が見つかりませんでした'); return b; }   // PS2のBIOSは先頭の512KBがPS1用
  if (f.size !== 524288 || t.substr(16, 6) === 'RESET\0') throw new Error('このファイルは使えません。PS1の512KB、またはPS2の4MB(.BIN / .ROM0)のBIOSを選んでください');
  return b;
}

// ---------- 設定 ----------
var ONOFF = {on:'enabled', off:'disabled'}, P = 'pcsx_rearmed_';
var DEF = [
  {tab:'画面', items:[
    {k:'shader', n:'画面フィルター', d:'粗いドットの見え方を変えます。重いときは「なし」に', def:'disabled', opt:[['disabled','なし(くっきり)'],['bicubic','なめらか'],['2xScaleHQ.glslp','輪郭をなめらかに'],['4xScaleHQ.glslp','輪郭をなめらかに(強)'],['sabr','輪郭をなめらかに(曲線)'],['crt-zfast','ブラウン管(軽い)'],['crt-easymode.glslp','ブラウン管'],['crt-geom.glslp','ブラウン管(曲面)'],['mix-frames','残像を混ぜる']]},
    {k:'aspect', n:'画面の形', def:'fit', opt:[['fit','元の比率(4:3)'],['stretch','画面いっぱいに伸ばす'],['int','ドットを整数倍で表示']]},
    {k:'zoom', n:'画面の大きさ', def:100, min:50, max:100, step:5, unit:'%'},
    {k:'top', n:'縦持ちでは上に寄せる', d:'下にボタンの場所を空けます', def:true},
    {k:P+'dithering', n:'ディザリング', d:'色のざらつき。切ると、なめらかになる代わりに色の段差が出ます', def:'enabled', bool:ONOFF},
    {k:P+'show_overscan', n:'画面の端まで表示', d:'隠れていた端のごみが見えることがあります', def:'disabled', bool:{on:'auto', off:'disabled'}}
  ]},
  {tab:'速度', items:[
    {k:'ff', n:'早送りの速さ', def:'3.0', opt:[['2.0','2倍'],['3.0','3倍'],['5.0','5倍'],['unlimited','出せるだけ速く']]},
    {k:P+'display_fps_v2', n:'コマ数を表示', def:'disabled', bool:ONOFF},
    {k:P+'frameskip_type', n:'コマ飛ばし', d:'遅いときだけ描く回数を減らします', def:'disabled', opt:[['disabled','しない'],['auto','自動'],['fixed_interval','いつも飛ばす']]},
    {k:P+'psxclock', n:'本体の処理速度', d:'上げると処理落ちが減りますが、端末は重くなります', def:'auto', opt:[['auto','標準'],['45','45%(軽い)'],['57','57%'],['70','70%'],['85','85%'],['100','100%(重い)']]},
    {k:P+'cd_turbo', n:'ディスクの読み込みを速くする', d:'動画や音がおかしくなるゲームがあります。起動し直すと反映されます', def:'disabled', bool:ONOFF}
  ]},
  {tab:'音', items:[
    {k:'volume', n:'音量', def:70, min:0, max:100, step:5, unit:'%'},
    {k:P+'spu_reverb', n:'残響(リバーブ)', def:'enabled', bool:ONOFF},
    {k:P+'spu_interpolation', n:'音の補間', def:'simple', opt:[['off','しない'],['simple','標準'],['gaussian','本体に近い'],['cubic','なめらか(重い)']]}
  ]},
  {tab:'操作', items:[
    {act:'layout', n:'ボタンの配置と大きさ', d:'縦持ちと横持ちで別々に覚えます', b:'変更する'},
    {k:'padShow', n:'画面のボタン', def:'auto', opt:[['auto','コントローラー接続中は隠す'],['on','いつも表示'],['off','表示しない']]},
    {k:'padAlpha', n:'ボタンの濃さ', def:60, min:10, max:100, step:5, unit:'%'},
    {k:'padScale', n:'ボタン全体の大きさ', def:100, min:60, max:160, step:5, unit:'%'},
    {k:'dir', n:'方向キーの形', def:'dpad', opt:[['dpad','十字キー'],['stick','スティック型']]}
  ]},
  {tab:'データ', global:true, items:[
    {act:'bkMake', n:'セーブのバックアップ', d:'セーブ、ジャケット、ゲームごとの設定を1つのファイルに書き出します', b:'書き出す'},
    {act:'bkLoad', n:'バックアップから戻す', d:'同じ名前のセーブは上書きされます', b:'選ぶ'},
    {act:'space', n:'使っている容量', d:'計算中…', b:'更新'},
    {act:'bios', n:'BIOS', d:'', b:'選ぶ'},
    {act:'test', n:'動作テスト', d:'緑と、点滅する四角が出れば、この端末で正常に動いています', b:'始める'},
    {act:'about', n:'このアプリについて', d:'版 ' + VER + '。エミュレーターはEmulatorJS / PCSX ReARMed、BIOSはOpenBIOSを使っています。自分で吸い出したディスク専用です。'}
  ]}
];
var BY = {}; DEF.forEach(function(t){ t.items.forEach(function(i){ if (i.k) BY[i.k] = i; }); });
var globalSet = {}; try { globalSet = JSON.parse(localStorage.getItem('ps1portable-settings') || '{}'); } catch(e) {}
var cur = null, curMeta = {};   // 遊んでいる(または設定中の)ゲーム
function perGame(){ return cur && curMeta.settings; }
function get(k){ var p = perGame(); if (p && p[k] !== undefined) return p[k]; return globalSet[k] !== undefined ? globalSet[k] : BY[k].def; }
function put(k, v){
  if (perGame()) { curMeta.settings[k] = v; metaPatch(cur.id, {settings:curMeta.settings}).catch(function(e){ toast('設定を保存できませんでした: ' + errText(e)); }); }
  else { globalSet[k] = v; try { localStorage.setItem('ps1portable-settings', JSON.stringify(globalSet)); } catch(e) {} }
  apply(k);
}
function EM(){ return started && window.EJS_emulator && window.EJS_emulator.gameManager ? window.EJS_emulator : null; }
function apply(k){
  var E = EM(), v = get(k);
  if (k === 'aspect' || k === 'zoom' || k === 'top') layoutStage();
  if (/^pad|^dir$/.test(k)) drawPad();
  if (!E) return;
  if (k === 'shader') E.changeSettingOption('shader', v);
  else if (k === 'volume') { E.volume = v / 100; E.setVolume(v / 100); }
  else if (k === 'ff') E.changeSettingOption('ff-ratio', v);
  else if (k.indexOf(P) === 0) E.changeSettingOption(k, String(v));
}
function applyAll(){ Object.keys(BY).forEach(apply); }

// ---------- 音の許可と時計 ----------
var NativeAC = window.AudioContext || window.webkitAudioContext, audio = null, lastKick = 0;
function audioDead(){ return !!audio && (audio.state !== 'running' || !!(audio.isStuck && audio.isStuck())); }
function unlockAudio(){
  if (!NativeAC) return;
  try {
    if (!audio || audio.state === 'closed') {
      audio = new NativeAC();
      var n = audio.createBufferSource(); n.buffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate); n.loop = true; n.connect(audio.destination); n.start();
      PS1Shared.steadyClock(audio);
      var S = function(o){ if (audio && audio.state !== 'closed' && !(o && o.sampleRate && o.sampleRate !== audio.sampleRate)) return audio; return (audio = PS1Shared.steadyClock(new NativeAC(o))); };
      S.prototype = NativeAC.prototype; window.AudioContext = window.webkitAudioContext = S;
    }
    if (audio.state !== 'running') audio.resume().catch(function(){});
    else if (started && audioDead() && Date.now() - lastKick > 2000) { lastKick = Date.now(); audio.suspend().catch(function(){}); audio.resume().catch(function(){}); }
  } catch(e) { addLog('ERROR audio ' + e.message); }
}
['click','touchend','pointerup','keydown'].forEach(function(ev){ window.addEventListener(ev, function(){ if (audioDead()) unlockAudio(); }, true); });
setInterval(function(){ $('wake').hidden = !(started && !paused && audioDead() && !document.hidden); }, 500);

// ---------- 記録 ----------
var log = [];
function addLog(m){ m = String(m).trim(); if (!m) return; var l = log[log.length-1]; if (l && l.t === m.slice(0, 300)) { l.n++; return; } log.push({t:m.slice(0, 300), n:1}); if (log.length > 500) log.splice(150, 1); }
window.PSLog = addLog;
['log','warn','error'].forEach(function(k){ var o = console[k]; console[k] = function(){ if (window.EJS_player) addLog([].map.call(arguments, function(x){ return x && x.message ? x.message : x; }).join(' ')); return o.apply(console, arguments); }; });
window.addEventListener('error', function(e){ addLog('ERROR ' + (e.message || '')); });
window.addEventListener('unhandledrejection', function(e){ addLog('ERROR ' + (e.reason && e.reason.message || e.reason)); });
function showLog(){
  var key = log.filter(function(l){ return /bios|exe |cd-?rom|track|label|ERROR|abort|fail/i.test(l.t) && !/invalid core option|emulator\.min/.test(l.t); }), f = function(l){ return l.t + (l.n > 1 ? ' (x' + l.n + ')' : ''); };
  $('logText').textContent = ['PS1ポータブル 版' + VER + ' の記録', 'ゲーム: ' + (cur ? cur.name + ' / ' + mb(cur.size) : '-'), 'BIOS: ' + usedBios, 'コマ: ' + (EM() ? EM().gameManager.getFrameNum() : '-'), '音: ' + (audio ? audio.state + (audioDead() ? '(止まっている)' : '') : 'なし'), '端末: ' + navigator.userAgent, '画面: ' + innerWidth + 'x' + innerHeight, ''].concat(key.slice(0, 40).map(f), ['', '--- 最後 ---'], log.slice(-20).map(f)).join('\n');
  $('logbox').hidden = false;
}
$('logClose').onclick = function(){ $('logbox').hidden = true; };
$('logCopy').onclick = function(){ navigator.clipboard.writeText($('logText').textContent).then(function(){ toast('コピーしました'); }, function(){ toast('文字を長押しして選んでください'); }); };

// ---------- 起動を速くする準備 ----------
// zipの展開は時間がかかるので、最初に1回だけ済ませて、展開済みのデータに置き換えておく。
var prep = {}, prepChain = Promise.resolve();   // id -> {p:進み具合, done:Promise}
function prepare(g){
  if (prep[g.id]) return prep[g.id].done;
  var o = prep[g.id] = {p:0};
  o.done = prepChain = prepChain.then(async function(){
    var m = await metaGet(g.id); if (m.fast) return true;
    if (m.fastTry >= 2) return false;   // 途中で落ちたことが続く端末では、無理をしない
    var q = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {}; if (q.quota && q.quota - q.usage < g.size * 3) return false;
    await metaPatch(g.id, {fastTry:(m.fastTry || 0) + 1});
    if (!await GameStore.unpack(g.id, function(p){ o.p = p; showPrep(g.id); })) return false;
    await metaPatch(g.id, {fast:1, fastTry:undefined}); return true;
  }).catch(function(e){ addLog('ERROR prepare ' + errText(e)); return false; }).then(function(ok){ o.end = true; showPrep(g.id); return ok; });
  return o.done;
}
function showPrep(id){
  var o = prep[id], t = Math.floor(o.p * 100) + '%';
  document.querySelectorAll('.cd').forEach(function(c){ if (c.dataset.id !== id) return; var b = c.querySelector('.prep'); if (o.end) { if (b) b.remove(); return; } if (!b) c.querySelector('.case').append(b = el('span', 'prep')); b.textContent = '準備中 ' + t; });
  if (cur && cur.id === id && !started && !o.end) $('loadText').textContent = titleOf(cur, curMeta) + '\n次から速く起動できるように準備中… ' + t;
}

// ---------- ホーム ----------
var urls = [], SIZES = ['112px','148px','210px'], sizeI = +(localStorage.getItem('ps1portable-size') || 1), sort = localStorage.getItem('ps1portable-sort') || 'last', busy = false;
function pic(blob){ var u = URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob])); urls.push(u); return u; }
function titleOf(g, m){ return m.title || g.name.replace(/\.[^.]+$/, ''); }
async function games(){
  var a = (await tx('games', 'info', 'readonly', function(t){ return t.objectStore('info').getAll(); })) || [];
  return Promise.all(a.map(async function(g){ return {g:g, m:await metaGet(g.id)}; }));
}
async function drawHome(){
  var a; try { a = await games(); } catch(e) { $('homeMsg').textContent = '一覧を読めませんでした。' + errText(e); return; }
  var ids = {}; a.forEach(function(x){ ids[x.g.id] = 1; }); var all = a;
  a = a.filter(function(x){ return !(x.m.parent && ids[x.m.parent]); });   // 2枚目以降は1枚目の中に入れて見せる
  a.sort(sort === 'name' ? function(x, y){ return titleOf(x.g, x.m).localeCompare(titleOf(y.g, y.m), 'ja'); } : function(x, y){ return (y.g.last || y.g.added) - (x.g.last || x.g.added); });
  urls.forEach(URL.revokeObjectURL); urls = [];
  document.documentElement.style.setProperty('--case', SIZES[sizeI] || SIZES[1]);
  document.querySelectorAll('.tabs button').forEach(function(b){ b.setAttribute('aria-selected', b.dataset.sort === sort); });
  $('empty').hidden = !!a.length; $('grid').textContent = '';
  a.forEach(function(x){
    var c = el('div', 'cd'); c.dataset.id = x.g.id; var o = el('button', 'open'), k = el('span', 'case'), t = titleOf(x.g, x.m), art = x.m.cover || x.m.auto;
    if (art) { var i = el('img'); i.src = pic(art); i.alt = ''; k.append(i); } else k.append(el('span', 'blank', t));
    if (x.m.discs) k.append(el('span', 'num', x.m.discs.length + '枚組'));
    o.append(k, el('span', 't', t)); o.onclick = function(){ tapGame(x.g); };
    var more = btn('⋯', function(){ sheetGame(x.g); }, 'more'); more.setAttribute('aria-label', t + ' のメニュー');
    c.append(o, more); $('grid').append(c);
  });
  Object.keys(prep).forEach(showPrep);
  await fillAuto(a);
  all.forEach(function(x){ if (!x.m.fast) prepare(x.g); });
}
// 前のアプリで作ったセーブがあれば、その場面を仮のジャケットにする
async function fillAuto(a){
  var changed = false;
  for (var i = 0; i < a.length; i++) {
    var x = a[i]; if (x.m.scanned) continue;
    try {
      var gid = x.m.gid || await findGid(x.g), s = gid ? (await stList(gid)).filter(function(r){ return r.img; })[0] : null;
      await metaPatch(x.g.id, {gid:gid || undefined, scanned:1, auto:s ? await thumb(new Blob([s.img])) : x.m.auto}); changed = changed || !!s;
    } catch(e) {}
  }
  if (changed) drawHome();
}
// セーブの名札。エミュレーターはzipの中のcueの名前を使う
async function findGid(g){
  var f = await GameStore.get(g.id), n = f && await DiscCheck.names(f);
  if (n === null) return /\.7z$/i.test(g.name) ? '' : g.name.replace(/\.[^.]+$/, '');
  var c = (n || []).filter(function(s){ return /\.cue$/i.test(s); })[0]; return c ? c.split('/').pop().replace(/\.[^.]+$/, '') : '';
}
async function thumb(blob, square){
  var u = URL.createObjectURL(blob), im = new Image();
  try {
    await new Promise(function(r, j){ im.onload = r; im.onerror = function(){ j(new Error('画像を読めませんでした')); }; im.src = u; });
    var w = im.naturalWidth, h = im.naturalHeight, s = square ? Math.min(w, h) : 0, c = document.createElement('canvas');
    c.width = square ? 480 : 480; c.height = square ? 480 : 360;
    c.getContext('2d').drawImage(im, square ? (w-s)/2 : 0, square ? (h-s)/2 : 0, square ? s : w, square ? s : h, 0, 0, c.width, c.height);
    return await new Promise(function(r){ c.toBlob(r, 'image/jpeg', .88); });
  } finally { URL.revokeObjectURL(u); }
}
document.querySelectorAll('.tabs button').forEach(function(b){ b.onclick = function(){ sort = b.dataset.sort; localStorage.setItem('ps1portable-sort', sort); drawHome(); }; });
$('btnSize').onclick = function(){ sizeI = (sizeI + 1) % 3; localStorage.setItem('ps1portable-size', sizeI); drawHome(); };
$('btnSettings').onclick = function(){ cur = null; curMeta = {}; openSettings(); };
$('btnAdd').onclick = function(){ $('addFile').click(); };
$('addFile').onchange = async function(e){
  var fs = [].slice.call(e.target.files); e.target.value = ''; if (!fs.length || busy) return;
  busy = true; $('btnAdd').disabled = true; var done = 0, bad = [], added = [];
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch(x) {}
  for (var i = 0; i < fs.length; i++) {
    var f = fs[i], id = f.name + '|' + f.size;
    $('homeMsg').textContent = '追加しています… ' + f.name + '(' + (i+1) + '/' + fs.length + ')\n終わるまで、この画面を開いたままにしてください。';
    try {
      if (!/\.(zip|7z|chd|pbp|iso|img|bin)$/i.test(f.name)) throw new Error(/\.cue$/i.test(f.name) ? 'cueだけでは動きません。binと一緒にzipにしてください。' : '対応していない種類のファイルです。');
      var q = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {};
      if (q.quota && q.quota - q.usage < f.size * 1.05) throw new Error('端末の空き容量が足りません。');
      delete prep[id]; await metaPatch(id, {fast:undefined, fastTry:undefined, scanned:undefined}); await GameStore.clearParts(id);
      await tx('games', ['info','data'], 'readwrite', function(t){ t.objectStore('data').put(f, id); t.objectStore('info').put({id:id, name:f.name, size:f.size, added:Date.now()}); });
      var back = await tx('games', 'data', 'readonly', function(t){ return t.objectStore('data').get(id); });
      var a = new Uint8Array(await f.slice(-65536).arrayBuffer()), b = back && back.size === f.size ? new Uint8Array(await back.slice(-65536).arrayBuffer()) : [];
      if (a.length !== b.length || !a.every(function(v, n){ return v === b[n]; })) { await removeGame(id); throw new Error('保存した内容を確認できませんでした。もう一度試してください。'); }
      done++; added.push(id);
    } catch(x) { bad.push(f.name + ': ' + errText(x)); }
  }
  busy = false; $('btnAdd').disabled = false; $('homeMsg').textContent = bad.length ? '追加できなかったファイルがあります。\n' + bad.join('\n') : '';
  var made = done ? await autoGroup(added).catch(function(e){ addLog('ERROR group ' + errText(e)); return []; }) : [];
  if (done) toast(made.length ? '「' + made[0] + '」を複数枚組としてまとめました' : done + '本追加しました'); drawHome();
};
function removeGame(id){ delete prep[id]; return metaPatch(id, {fast:undefined, fastTry:undefined}).then(function(){ return GameStore.remove(id); }); }

// ---------- 複数枚組 ----------
// 1枚目の情報に discs:[id…]、2枚目以降に parent:1枚目のid を持たせる
function discName(name){   // 「題名 (Disc 2).zip」などから題名と番号を取り出す
  var n = name.replace(/\.[^.]+$/, '').normalize('NFKC'), m = /(^|[^a-z])(?:disc|disk|cd|ディスク)[\s._#-]*([1-9])(?!\d)(?:\s*(?:of|\/)\s*\d)?/i.exec(n) || /()([1-9])\s*枚目/.exec(n);
  if (!m) return null;
  var t = (n.slice(0, m.index) + m[1] + n.slice(m.index + m[0].length)).replace(/[(\[【]\s*[)\]】]/g, '').replace(/[\s_\-(\[【]+$/, '').replace(/\s+/g, ' ').trim();
  return t ? {title:t, no:+m[2]} : null;
}
async function setGroup(ids, title){
  var m = await metaGet(ids[0]);
  await metaPatch(ids[0], {discs:ids, parent:undefined, title:m.title || title});
  for (var i = 1; i < ids.length; i++) await metaPatch(ids[i], {parent:ids[0], discs:undefined});
}
async function ungroup(ids){ for (var i = 0; i < ids.length; i++) await metaPatch(ids[i], {discs:undefined, parent:undefined}); }
async function autoGroup(fresh){   // 今追加したディスクが関わる組だけをまとめる(自分で外したものを勝手に戻さない)
  var by = {}, made = [];
  (await games()).forEach(function(x){ var d = discName(x.g.name); if (d && !x.m.parent) (by[d.title.toLowerCase()] = by[d.title.toLowerCase()] || []).push({id:x.g.id, no:d.no, title:d.title, discs:x.m.discs}); });
  for (var k in by) {
    var a = by[k].sort(function(p, q){ return p.no - q.no; }), lead = a[0], ok = a.length > 1 && a.some(function(x){ return fresh.indexOf(x.id) >= 0; }) && lead.no === 1 && a.every(function(x, i){ return !i || x.no !== a[i-1].no; }) && !a.slice(1).some(function(x){ return x.discs; });
    if (!ok) continue;
    if (lead.discs) { var have = lead.discs, add = a.slice(1).filter(function(x){ return have.indexOf(x.id) < 0; }); if (!add.length) continue; await setGroup(have.concat(add.map(function(x){ return x.id; })), lead.title); }
    else await setGroup(a.map(function(x){ return x.id; }), lead.title);
    made.push(lead.title);
  }
  return made;
}
async function sheetGroup(g, m){
  var a = await games(), name = {}; a.forEach(function(x){ name[x.g.id] = titleOf(x.g, x.m) === x.g.name.replace(/\.[^.]+$/, '') ? titleOf(x.g, x.m) : x.g.name; });
  if (m.discs) return sheet([el('h2', '', 'ディスクの組み合わせ')].concat(m.discs.map(function(id, i){ return el('p', '', 'ディスク' + (i+1) + ': ' + (name[id] || '(見つかりません)')); }), [
    btn('まとめるのをやめる', async function(){ await ungroup(m.discs); closeSheet(); drawHome(); }), btn('閉じる', closeSheet)]));
  var pick = [g.id], rest = a.filter(function(x){ return x.g.id !== g.id && !x.m.parent && !x.m.discs; });
  if (!rest.length) return sheet([el('h2', '', 'ディスクをまとめる'), el('p', '', 'まとめる相手がありません。2枚目以降のディスクも「ゲームを追加」で入れてください。'), btn('閉じる', closeSheet)]);
  var go = btn('この順番でまとめる', async function(){ await setGroup(pick, titleOf(g, m)); closeSheet(); toast(pick.length + '枚組にしました'); drawHome(); }, 'pri');
  var bs = rest.map(function(x){ var b = btn(name[x.g.id], function(){ var i = pick.indexOf(x.g.id); if (i < 0) pick.push(x.g.id); else pick.splice(i, 1); show(); }); b.dataset.id = x.g.id; return b; });
  function show(){ bs.forEach(function(b){ var i = pick.indexOf(b.dataset.id); b.textContent = (i < 0 ? '' : 'ディスク' + (i+1) + ': ') + name[b.dataset.id]; b.classList.toggle('picked', i >= 0); }); go.disabled = pick.length < 2; }
  show(); sheet([el('h2', '', 'ディスクをまとめる'), el('p', '', 'ディスク1: ' + name[g.id] + '\n続きのディスクを、2枚目から順番にタップしてください。')].concat(bs, [go, btn('閉じる', closeSheet)]));
}
// 1枚分の中身を読む。メモリを節約するため、呼ばれたときに1枚だけ読む
async function discBlobs(d){
  var f = await GameStore.get(d.id); if (!f) throw new Error('ディスクのデータが見つかりません。もう一度追加してください。');
  if (!d.zip) return [{name:'disc.' + d.ext, blob:f}];
  var a = await DiscCheck.discs(f);
  if (!a) {   // 展開の準備ができていない端末では、その場で展開する
    var ps = []; await DiscCheck.toStored(f, function(p){ $('loadText').textContent = 'ディスクを展開中… ' + Math.floor(p * 100) + '%'; }, async function(b){ ps.push(b); });
    a = await DiscCheck.discs(new Blob(ps));
  }
  if (!a || !a[d.sub]) throw new Error('ディスクのデータを読めませんでした。'); return a[d.sub].files;
}
async function discList(g, m){
  var ids = m.discs || [g.id], out = [];
  for (var i = 0; i < ids.length; i++) {
    var f = await GameStore.get(ids[i]), nm = ids[i].replace(/\|\d+$/, ''), n; if (!f) throw new Error('ディスク' + (i+1) + 'のデータが見つかりません。もう一度追加してください。');
    if (/\.7z$/i.test(nm) && ids.length > 1) throw new Error('7zは複数枚組に使えません。zipで追加し直してください。');
    n = await DiscCheck.names(f);
    if (!n) { out.push({id:ids[i], zip:false, ext:nm.split('.').pop().toLowerCase()}); continue; }
    var c = n.filter(function(x){ return /\.cue$/i.test(x); }).length; if (!c && ids.length > 1) throw new Error('ディスク' + (i+1) + 'のzipにcueが入っていません。');
    for (var k = 0; k < c; k++) out.push({id:ids[i], zip:true, ext:'cue', sub:k});
  }
  return out;
}
var discSet = null, curDisc = 0;   // discSet: 今のゲームの全ディスク
function discPath(i, n){ return '/d' + (i+1) + '/' + n; }
async function readDisc(i){ return Promise.all((await discBlobs(discSet[i])).map(async function(f){ return {name:f.name, data:await readBig(f.blob)}; })); }
function putDisc(F, i, fs){ fs.forEach(function(f){ F.writeFile(discPath(i, f.name), f.data, {canOwn:true}); }); }
function dropDisc(F, i){ F.readdir('/d' + (i+1)).forEach(function(n){ if (n !== '.' && n !== '..') F.truncate(discPath(i, n), 0); }); }
var swapping = false;
async function swapDisc(i, settle){
  var E = EM(), F = E.gameManager.FS, old = curDisc; if (i === old || swapping) return; swapping = true;
  var was = E.paused; if (!was) E.pause(); $('loading').hidden = false; $('loadText').textContent = 'ディスク' + (i+1) + 'を読み込み中…';
  try {
    // 2枚を同時にメモリへ載せない。止めている間に前のディスクを降ろしてから、次を読む
    dropDisc(F, old);
    try { putDisc(F, i, await readDisc(i)); }
    catch(e) { putDisc(F, old, await readDisc(old)); throw e; }
    E.gameManager.setCurrentDisk(i); curDisc = i;
    if (settle) { E.play(); await new Promise(function(r){ setTimeout(r, 3000); }); }   // ふたの開け閉めが終わるのを待つ
  } finally { swapping = false; $('loading').hidden = true; if (was && !settle && !E.paused) E.pause(); if (!was && E.paused) E.play(); }
}
function sheetSwap(){
  sheet([el('h2', '', 'どのディスクを入れる?')].concat(discSet.map(function(d, i){
    var b = btn('ディスク' + (i+1) + (i === curDisc ? '(今入っています)' : ''), async function(){ closeSheet(); try { await swapDisc(i); closeMenu(); toast('ディスク' + (i+1) + 'に入れ替えました'); } catch(e) { toast('入れ替えられませんでした: ' + errText(e)); } });
    b.disabled = i === curDisc; return b;
  }), [btn('やめる', closeSheet)]));
}

// ---------- ゲームごとのシート ----------
function closeSheet(){ $('sheet').hidden = true; }
$('sheet').onclick = function(e){ if (e.target === $('sheet')) closeSheet(); };
function sheet(nodes){ nodes = nodes.filter(Boolean); var c = $('sheet').firstElementChild; c.textContent = ''; c.append.apply(c, nodes); $('sheet').hidden = false; c.scrollTop = 0; }
async function tapGame(g){
  if (busy) return; unlockAudio();
  var m = await metaGet(g.id), s = m.gid ? await stList(m.gid).catch(function(){ return []; }) : [];
  if (!s.length) return launch(g, m, null);
  sheet([el('h2', '', titleOf(g, m)), btn('続きから(' + when(s[0].time) + ')', function(){ launch(g, m, s[0].slot); }, 'pri'), btn('最初から起動', function(){ launch(g, m, null); }), btn('閉じる', closeSheet)]);
}
function sheetBios(g, m, own){
  var now = useOwn(m, own) ? 'own' : 'open', pick = function(v, n, d){ var b = btn(n + (now === v ? '(今はこちら)' : ''), async function(){ try { await metaPatch(g.id, {bios:v}); } catch(e) { toast(errText(e)); } sheetGame(g); }, now === v ? 'pri' : ''); return [b, el('p', '', d)]; };
  sheet([el('h2', '', 'このゲームで使うBIOS')].concat(pick('open', 'OpenBIOS', '起動が速い。ふだんはこちらで大丈夫です'), pick('own', '自分のBIOS', '動かない、途中で止まるゲームはこちらを試してください。起動が数秒遅くなります'),
    [el('p', '', '切り替えは「最初から起動」で反映されます。「続きから」は、セーブしたときのBIOSのまま動きます。'), btn('戻る', function(){ sheetGame(g); })]));
}
async function sheetGame(g){
  var own = await ownBios(), m = await metaGet(g.id), size = m.discs ? m.discs.reduce(function(n, id){ return n + +id.split('|').pop(); }, 0) : g.size, again = function(){ sheetGame(g); drawHome(); };
  var ns = [el('h2', '', titleOf(g, m)), el('p', '', (m.discs ? m.discs.length + '枚組' : g.name) + ' / ' + mb(size)),
    btn('このゲームの設定', function(){ closeSheet(); cur = g; curMeta = m; openSettings(); }),
    own ? btn('BIOS: ' + (useOwn(m, own) ? '自分のBIOS' : 'OpenBIOS') + '(切り替える)', function(){ sheetBios(g, m, own); }) : '',
    btn('ジャケット画像を選ぶ', function(){ $('coverFile').onchange = async function(e){ var f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await metaPatch(g.id, {cover:await thumb(f, true)}); again(); } catch(x) { toast(errText(x)); } }; $('coverFile').click(); })];
  if (m.cover) ns.push(btn('画像を外す(ゲームの場面に戻す)', async function(){ await metaPatch(g.id, {cover:undefined}); again(); }));
  ns.push(btn('名前を変える', function(){
      var i = el('input'); i.type = 'text'; i.value = titleOf(g, m); i.setAttribute('aria-label', '名前');
      sheet([el('h2', '', '名前を変える'), i, btn('決定', async function(){ await metaPatch(g.id, {title:i.value.trim() || undefined}); closeSheet(); drawHome(); }, 'pri'), btn('やめる', closeSheet)]); i.focus();
    }), btn(m.discs ? 'ディスクの組み合わせ' : 'ほかのディスクとまとめる(複数枚組)', function(){ sheetGroup(g, m); }), m.discs ? btn('起動するディスクを選ぶ', function(){
      sheet([el('h2', '', 'どのディスクから起動する?')].concat(m.discs.map(function(id, i){ return btn('ディスク' + (i+1), function(){ launch(g, m, null, null, i); }); }), [btn('閉じる', closeSheet)]));
    }) : '', btn('データを診断する', function(){ diagnose(g, m); }),
    btn('ゲームを削除', async function(){
      if (!confirm('「' + titleOf(g, m) + '」を削除しますか?\n(' + (m.discs ? m.discs.length + '枚とも消えます。' : '') + 'PS1プレイヤーの一覧からも消えます。セーブは消えません)')) return;
      try { var ids = m.discs || [g.id]; if (m.discs) await ungroup(ids); for (var i = 0; i < ids.length; i++) await removeGame(ids[i]); closeSheet(); drawHome(); } catch(e) { toast('削除できませんでした。' + errText(e)); }
    }, 'warn'), btn('閉じる', closeSheet));
  sheet(ns);
}
async function diagnose(g, m){
  var run = diagnose.n = (diagnose.n || 0) + 1, ids = m && m.discs || [g.id], box = el('div', 'results'); sheet([el('h2', '', 'データの診断'), box, btn('閉じる', closeSheet)]);
  for (var i = 0; i < ids.length; i++) {
    var p = el('p', '', '診断中…'), hd = ids.length > 1 ? 'ディスク' + (i+1) + ': ' : '', r; box.append(p);
    try { var f = await GameStore.get(ids[i]); r = await DiscCheck.check(new File([f], ids[i].replace(/\|\d+$/, '')), function(x){ p.textContent = hd + '診断中… ' + Math.floor(x * 100) + '%'; }); }
    catch(e) { r = {level:'bad', title:'診断できませんでした', lines:[errText(e)], next:''}; }
    if (run !== diagnose.n || $('sheet').hidden) return;
    var d = el('div', 'res ' + r.level), ul = el('ul'); r.lines.forEach(function(t){ ul.append(el('li', '', t)); }); d.append(el('b', '', hd + r.title), ul); if (r.next) d.append(el('div', '', r.next)); p.replaceWith(d);
  }
}

// ---------- 起動 ----------
var usedBios = '-', started = false, paused = false, fast = false, startedAt = 0, rotated = false, leaving = false, testRun = false, CDNfail = 'エミュレーターを読み込めませんでした。\nネット接続を確認して、もう一度開いてください。';
function fail(t){ $('loading').hidden = false; $('loadText').textContent = t; document.querySelector('.disc').hidden = true; if (!fail.b) { fail.b = btn('一覧に戻る', function(){ leaving = true; location.reload(); }); $('loading').append(fail.b); } }
async function launch(g, m, slot, blob, boot){
  if (busy) return; busy = true; unlockAudio(); closeSheet();
  cur = g; curMeta = m; testRun = !!blob; $('home').hidden = true; $('play').hidden = false; $('loadText').textContent = titleOf(g, m) + '\n読み込み中…';
  layoutStage(); drawPad();
  try {
    if (!blob && m.discs) for (var pi = 0; pi < m.discs.length; pi++) { if (!(await metaGet(m.discs[pi])).fast) { $('loadText').textContent = titleOf(g, m) + '\n準備中…'; await prepare({id:m.discs[pi], size:+m.discs[pi].split('|').pop()}); } }
    else if (!blob && !m.fast) { await prepare(g); $('loadText').textContent = titleOf(g, m) + '\n読み込み中…'; }
    var f = blob || await GameStore.get(g.id);
    if (!f) throw new Error('ゲームのデータが見つかりません。もう一度追加してください。');
    await f.slice(0, 16).arrayBuffer();
    var rec = slot ? await stGet(m.gid, slot) : null, own = blob ? null : await ownBios(), bios;
    usedBios = useOwn(m, own) ? '自分のBIOS' : 'OpenBIOS'; if (useOwn(m, own)) bios = new Blob([own.data]); else { var r = await fetch('../openbios.bin'); if (!r.ok) throw new Error('BIOSを読み込めませんでした。'); bios = await r.blob(); }
    var bb = new Uint8Array(await bios.arrayBuffer());
    if (!blob) { g.last = Date.now(); tx('games', 'info', 'readwrite', function(t){ t.objectStore('info').put(g); }).catch(function(){}); }

    // 展開済みなら、大きいデータはエミュレーターの展開を通さず、そのまま渡す(待っている間に先に読み始める)
    var sp = await DiscCheck.split(f).catch(function(){ return null; }), big = null;
    discSet = blob ? null : await discList(g, m); if (discSet && discSet.length < 2) discSet = null;
    if (discSet) {   // 複数枚組: 全ディスクの一覧(m3u)を渡し、中身は今回使う1枚だけ読み込む。
      // セーブの中に「何番目のディスクか」が記録されるので、一覧の並びは決して変えないこと
      curDisc = rec ? rec.disc || 0 : boot || 0; if (curDisc >= discSet.length) curDisc = 0;
      var name = m.gid || await findGid(g) || g.name.replace(/\.[^.]+$/, '');   // 1枚目だけで遊んでいたときのセーブを引き継ぐ名前
      big = readDisc(curDisc); big.catch(function(){}); f = DiscCheck.smallZip([{name:name + '.m3u', text:discSet.map(function(d, i){ return 'd' + (i+1) + '/disc.' + d.ext; }).join('\n') + '\n'}]);
    } else if (sp) { big = Promise.all(sp.big.map(async function(b){ return {name:b.name, data:await readBig(b.blob)}; })); big.catch(function(){}); f = sp.small; }

    var opts = {}; Object.keys(BY).forEach(function(k){ if (k.indexOf(P) === 0) opts[k] = String(get(k)); }); opts['save-save-interval'] = '0'; opts['ff-ratio'] = get('ff');
    window.EJS_player = '#game'; window.EJS_core = 'psx'; window.EJS_pathtodata = CDN; window.EJS_gameUrl = new File([f], g.name); window.EJS_gameName = g.name.replace(/\.[^.]+$/, '');
    window.EJS_startOnLoaded = true; window.EJS_threads = false; window.EJS_disableLocalStorage = true; window.EJS_volume = get('volume') / 100; window.EJS_defaultOptions = opts;
    window.EJS_Buttons = {exitEmulation:false}; window.EJS_backgroundColor = '#000'; window.EJS_externalFiles = {'/scph5501.bin': bios};
    window.EJS_ready = function(){
      var E = window.EJS_emulator; if (!E || typeof E.startGame !== 'function') return; E.debug = true;
      var go = E.startGame;
      E.setupDisksMenu = function(){};   // 付属のディスクメニューは起動を失敗させるので使わない(自前のメニューがある)
      E.startGame = async function(){
        // 終了処理が保存領域を外して、空の状態を端末に書き込むのを防ぐ
        try { var F = E.gameManager.FS, un = F.unmount; F.unmount = function(p){ if (p !== '/data/saves') return un.apply(F, arguments); }; } catch(e) { addLog('ERROR unmount ' + e.message); }
        try { var d = String(E.fileName).replace(/[^\/]*$/, ''); if (d) E.gameManager.FS.writeFile('/' + d + 'scph5501.bin', bb); } catch(e) {}
        if (big) try {
          var got = await big, FS = E.gameManager.FS; big = null;
          if (discSet) {
            discSet.forEach(function(d, i){ FS.mkdir('/d' + (i+1)); if (i !== curDisc) FS.writeFile(discPath(i, 'disc.' + d.ext), ''); });
            putDisc(FS, curDisc, got); dropLast(FS, '/data/saves');
            if (curDisc) startWith(FS, String(E.fileName).replace(/\.[^.]+$/, ''), curDisc);
          } else got.forEach(function(b){ FS.writeFile('/' + b.name, b.data, {canOwn:true}); });
          got = null;
        } catch(e) { fail('ゲームのデータを読めませんでした。\n' + errText(e)); return; }
        return go.apply(E, arguments);
      };
    };
    window.EJS_onGameStart = function(){
      started = true; startedAt = Date.now(); busy = false; if (discSet) dropLast(EM().gameManager.FS, '/data/saves'); applyAll(); drawPad(); layoutStage();
      if (!testRun) { curMeta.gid = gid(); metaPatch(g.id, {gid:curMeta.gid}).catch(function(){}); }
      (async function(){
        for (var i = 0; i < 40 && EM().gameManager.getFrameNum() < 6; i++) await new Promise(function(r){ setTimeout(r, 50); });
        if (rec) try { await loadRec(rec); } catch(e) { toast('続きから再開できませんでした: ' + errText(e)); }
        $('loading').hidden = true;
      })();
    };
    var s = document.createElement('script'); s.src = CDN + 'loader.js'; s.onerror = function(){ fail(CDNfail); }; document.body.append(s);
  } catch(e) { fail(errText(e)); }
}
// 2枚目以降から始めるときは、エミュレーターの「最後に入れていたディスク」の記録(.ldci)を使って指定する
function startWith(F, name, i){
  var t = JSON.stringify({version:'1.0', image_index:i, image_path:discPath(i, 'disc.' + discSet[i].ext)});
  ['/data/saves', '/data/saves/PCSX-ReARMed'].forEach(function(d){ if (!F.analyzePath(d).exists) F.mkdir(d); F.writeFile(d + '/' + name + '.ldci', t); });
}
// 残っていると次に勝手に使われるので、起動の前後に消す
function dropLast(F, dir){ F.readdir(dir).forEach(function(n){ if (n === '.' || n === '..') return; var p = dir + '/' + n; if (F.isDir(F.stat(p).mode)) dropLast(F, p); else if (/\.ldci$/.test(n)) F.unlink(p); }); }
async function readBig(blob){
  var u = new Uint8Array(blob.size), STEP = 16777216, pos = 0;
  async function lane(){ while (pos < blob.size) { var o = pos; pos += STEP; u.set(new Uint8Array(await blob.slice(o, o + STEP).arrayBuffer()), o); } }
  await Promise.all([lane(), lane(), lane()]); return u;
}
function gid(){ return String(EM().fileName).split('/').pop().replace(/\.[^.]+$/, ''); }

// ---------- 画面の大きさ ----------
function safe(){ var c = getComputedStyle(document.documentElement), p = el('div'); p.style.cssText = 'position:fixed;visibility:hidden;padding:var(--st) var(--sr) var(--sb) var(--sl)'; document.body.append(p); c = getComputedStyle(p); var r = {t:parseFloat(c.paddingTop), r:parseFloat(c.paddingRight), b:parseFloat(c.paddingBottom), l:parseFloat(c.paddingLeft)}; p.remove(); return r; }
function layoutStage(){
  if ($('play').hidden) return;
  var W = innerWidth, H = innerHeight, s = safe(), port = H > W, top = port && get('top'), aw = W - (port ? 0 : s.l + s.r), ah = H - (port ? s.t : 0), a = get('aspect'), z = get('zoom') / 100, w, h, st = $('stage').style, gm = $('game').style;
  w = Math.min(aw, ah * 4 / 3); h = w * 3 / 4;
  gm.transform = '';
  if (a === 'stretch') { var fh = port ? Math.min(ah, H * .5) : ah; gm.transformOrigin = '0 0'; gm.transform = 'scale(' + aw / w + ',' + fh / h + ')'; gm.width = w + 'px'; gm.height = h + 'px'; w = aw; h = fh; }
  else { gm.width = gm.height = '100%'; if (a === 'int') { var d = window.devicePixelRatio || 1, n = Math.max(1, Math.floor(h * d / 240)); h = n * 240 / d; w = h * 4 / 3; } }
  st.width = w + 'px'; st.height = h + 'px';
  st.left = (W - w) / 2 + 'px'; st.top = (top ? s.t + (h * z - h) / 2 : (port ? s.t : 0) + (ah - h) / 2) + 'px'; st.transform = z < 1 ? 'scale(' + z + ')' : '';
}
var rz; function onResize(){ clearTimeout(rz); rz = setTimeout(function(){ layoutStage(); drawPad(); }, 120); }
window.addEventListener('resize', onResize); window.addEventListener('orientationchange', onResize);

// ---------- 画面のボタン ----------
// RetroPadの番号: ×=0 □=1 SELECT=2 START=3 上下左右=4-7 ○=8 △=9 L1=10 R1=11 L2=12 R2=13
var SHAPES = {cross:'M5 5L19 19M19 5L5 19', square:'M5 5H19V19H5Z', circle:'M12 4A8 8 0 1 1 11.99 4Z', tri:'M12 4L21 19H3Z'};
var BT = {
  dir:{n:'方向キー', s:2.7, x:function(W, u){ return u * 1.65; }, y:'b', dy:1.75},
  tri:{n:'△', id:9, g:'tri', s:1, face:[0,-1]}, circle:{n:'○', id:8, g:'circle', s:1, face:[1,0]}, cross:{n:'×', id:0, g:'cross', s:1, face:[0,1]}, square:{n:'□', id:1, g:'square', s:1, face:[-1,0]},
  l1:{n:'L1', id:10, w:1.35, s:.72, t:'L1', side:-1, row:1}, l2:{n:'L2', id:12, w:1.35, s:.72, t:'L2', side:-1, row:2},
  r1:{n:'R1', id:11, w:1.35, s:.72, t:'R1', side:1, row:1}, r2:{n:'R2', id:13, w:1.35, s:.72, t:'R2', side:1, row:2},
  select:{n:'SELECT', id:2, w:1.35, s:.56, t:'SELECT', mid:-1}, start:{n:'START', id:3, w:1.35, s:.56, t:'START', mid:1},
  ff:{n:'早送り', act:'ff', s:.68, t:'▶▶', hide:true}, menu:{n:'メニュー', act:'menu', s:.68, t:'≡'}
};
var lay = {}, nodes = {}, editing = false, sel = '', touches = new Map(), held = {};
try { lay = JSON.parse(localStorage.getItem('ps1portable-layout') || '{}'); } catch(e) {}
function ori(){ return innerHeight > innerWidth ? 'p' : 'l'; }
function unit(){ return Math.max(44, Math.min(76, Math.min(innerWidth, innerHeight) * .145)); }
function place(k){   // 中心の位置と大きさ
  var W = innerWidth, H = innerHeight, u = unit(), s = safe(), b = BT[k], o = (lay[ori()] || {})[k] || {}, port = H > W, base = H - s.b - (port ? u * 1.2 : u * .1), x, y;
  if (k === 'dir') { x = s.l + u * 1.65; y = base - u * 1.65; }
  else if (b.face) { x = W - s.r - u * 1.7 + b.face[0] * u * 1.02; y = base - u * 1.65 + b.face[1] * u * 1.02; }
  else if (b.side) { x = b.side < 0 ? s.l + u * .95 : W - s.r - u * .95; y = Math.max(s.t + u * (1.5 + (2 - b.row) * .92), base - u * 3.75 - (b.row - 1) * u * .92); }
  else if (b.mid) { x = W / 2 + b.mid * u * .85; y = H - s.b - u * .55; }
  else if (k === 'menu') { x = s.l + u * .55; y = port && get('top') ? base - u * 5.75 : s.t + u * .55; if (port) y = Math.max(y, s.t + u * .55); }
  else { x = W - s.r - u * .55; y = port && get('top') ? base - u * 5.75 : s.t + u * .55; }
  if (o.x != null) { x = o.x * W; y = o.y * H; }
  var z = (o.s || 1) * get('padScale') / 100, h = u * b.s * z, w = u * (b.w || b.s) * z;
  return {x:Math.max(w/2, Math.min(W - w/2, x)), y:Math.max(h/2, Math.min(H - h/2, y)), w:w, h:h, off:o.off != null ? o.off : !!b.hide};
}
function padVisible(){ var v = get('padShow'); if (editing || v === 'on') return true; if (v === 'off') return false; return ![].some.call(navigator.getGamepads ? navigator.getGamepads() : [], function(g){ return g && g.connected; }); }
function drawPad(){
  if ($('play').hidden) return;
  releaseAll(); var root = $('pad'), vis = padVisible(); root.textContent = ''; nodes = {}; root.className = editing ? 'editing' : '';
  Object.keys(BT).forEach(function(k){
    var b = BT[k], p = place(k); if (!editing && (p.off || (!vis && k !== 'menu'))) return;
    var e = el('div', 'pb' + (b.w ? ' pill' : '') + (editing && p.off ? ' off' : '')); e.dataset.k = k;
    e.style.cssText = 'left:' + p.x + 'px;top:' + p.y + 'px;width:' + p.w + 'px;height:' + p.h + 'px;opacity:' + get('padAlpha') / 100 + ';font-size:' + Math.max(10, p.h * (b.w && b.t.length > 3 ? .32 : .42)) + 'px';
    if (k === 'dir') {
      if (get('dir') === 'stick') { e.classList.add('stick'); e.append(el('i')); }
      else { e.classList.add('dpad'); e.innerHTML = '<svg viewBox="0 0 90 90"><path data-d="4" d="M31 3H59V31L45 45L31 31Z"/><path data-d="7" d="M87 31V59H59L45 45L59 31Z"/><path data-d="5" d="M59 87H31V59L45 45L59 59Z"/><path data-d="6" d="M3 59V31H31L45 45L31 59Z"/></svg>'; }
    } else if (b.g) e.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + SHAPES[b.g] + '"/></svg>';
    else e.textContent = b.t;
    if (editing && k === sel) e.classList.add('sel');
    nodes[k] = {e:e, p:p}; root.append(e);
  });
}
function hit(x, y){   // 指の位置から、押しているボタンの集まりを返す。少し外れても反応させる
  var out = [], best = null, bd = 1e9;
  for (var k in nodes) {
    var p = nodes[k].p, dx = x - p.x, dy = y - p.y;
    if (k === 'dir') continue;
    var ex = Math.max(0, Math.abs(dx) - p.w / 2), ey = Math.max(0, Math.abs(dy) - p.h / 2), d = Math.hypot(ex, ey);
    if (d < 14 && Math.hypot(dx, dy) < bd) { bd = Math.hypot(dx, dy); best = k; }
  }
  if (best) out.push(best); return out;
}
function dirs(x, y){
  var p = nodes.dir.p, dx = x - p.x, dy = y - p.y, r = Math.hypot(dx, dy); if (r < p.w * .11) return [];
  var a = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8; return [[7],[7,5],[5],[5,6],[6],[6,4],[4],[4,7]][a];
}
function update(){
  var now = {}, act = {}, dt = null;
  touches.forEach(function(t){ if (t.dir) { dt = t; dirs(t.x, t.y).forEach(function(d){ now[d] = 1; }); } else t.keys.forEach(function(k){ if (BT[k].id != null) now[BT[k].id] = 1; act[k] = 1; }); });
  var g = EM() && EM().gameManager;
  for (var i in held) if (!now[i] && g) g.simulateInput(0, +i, 0);
  for (var j in now) if (!held[j] && g) g.simulateInput(0, +j, 1);
  held = now;
  for (var k in nodes) {
    if (k !== 'dir') { nodes[k].e.classList.toggle('on', !!act[k] || (k === 'ff' && fast)); continue; }
    nodes[k].e.querySelectorAll('path').forEach(function(q){ q.classList.toggle('on', !!now[q.dataset.d]); });
    var st = nodes[k].e.querySelector('i'); if (st) { var p = nodes[k].p, vx = dt ? dt.x - p.x : 0, vy = dt ? dt.y - p.y : 0, m = Math.max(1, Math.hypot(vx, vy) / (p.w * .27)); st.style.transform = 'translate(' + vx / m + 'px,' + vy / m + 'px)'; }
  }
}
function releaseAll(){ touches.clear(); update(); }
var pad = $('pad');
pad.addEventListener('pointerdown', function(e){
  e.preventDefault(); if (editing) return editDown(e); if (paused || !started) return;
  try { pad.setPointerCapture(e.pointerId); } catch(x) {}
  var t = {x:e.clientX, y:e.clientY, keys:[], dir:false}, d = nodes.dir && nodes.dir.p;
  t.keys = hit(t.x, t.y); if (!t.keys.length && d && Math.hypot(t.x - d.x, t.y - d.y) < d.w * .68) t.dir = true;
  touches.set(e.pointerId, t); update();
});
pad.addEventListener('pointermove', function(e){ if (editing) return editMove(e); var t = touches.get(e.pointerId); if (!t) return; t.x = e.clientX; t.y = e.clientY; if (!t.dir) t.keys = hit(t.x, t.y).filter(function(k){ return !BT[k].act || t.keys.indexOf(k) >= 0; }); update(); });
function up(e){
  if (editing) { drag = null; return; } var t = touches.get(e.pointerId); if (!t) return; touches.delete(e.pointerId); update();
  if (e.type === 'pointerup') { if (t.keys.indexOf('menu') >= 0) openMenu(); if (t.keys.indexOf('ff') >= 0) setFast(!fast); }
}
pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
['touchstart','touchmove','touchend'].forEach(function(n){ pad.addEventListener(n, function(e){ e.preventDefault(); }, {passive:false}); });
document.addEventListener('gesturestart', function(e){ e.preventDefault(); });
document.addEventListener('contextmenu', function(e){ if (!$('play').hidden) e.preventDefault(); });
window.addEventListener('gamepadconnected', drawPad); window.addEventListener('gamepaddisconnected', drawPad);

// ---------- ボタン配置の変更 ----------
var drag = null, editFrom = '';
function slot1(k){ var o = lay[ori()] = lay[ori()] || {}; return (o[k] = o[k] || {}); }
function saveLay(){ try { localStorage.setItem('ps1portable-layout', JSON.stringify(lay)); } catch(e) {} }
function editDown(e){
  var n = e.target.closest('.pb'); if (!n) { sel = ''; editUI(); drawPad(); return; }
  sel = n.dataset.k; var p = nodes[sel].p; drag = {id:e.pointerId, dx:p.x - e.clientX, dy:p.y - e.clientY, sx:e.clientX, sy:e.clientY, on:false};
  drawPad(); editUI(); try { pad.setPointerCapture(e.pointerId); } catch(x) {}
}
function editMove(e){
  if (!drag || drag.id !== e.pointerId) return;
  if (!drag.on && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return; drag.on = true;
  var o = slot1(sel); o.x = Math.round((e.clientX + drag.dx) / innerWidth * 1e4) / 1e4; o.y = Math.round((e.clientY + drag.dy) / innerHeight * 1e4) / 1e4; saveLay();
  var p = nodes[sel].p = place(sel); nodes[sel].e.style.left = p.x + 'px'; nodes[sel].e.style.top = p.y + 'px';
}
function editUI(){
  $('edName').textContent = sel ? BT[sel].n : 'ボタンをドラッグで移動、タップで選択'; $('edSizeWrap').hidden = !sel; $('edHide').hidden = !sel || sel === 'menu';
  if (sel) { $('edSize').value = Math.round(((lay[ori()] || {})[sel] || {}).s * 100) || 100; $('edHide').textContent = place(sel).off ? '表示する' : '隠す'; }
}
$('edSize').oninput = function(){ if (!sel) return; slot1(sel).s = this.value / 100; saveLay(); drawPad(); };
$('edHide').onclick = function(){ var o = slot1(sel); o.off = !place(sel).off; saveLay(); drawPad(); editUI(); };
$('edReset').onclick = function(){ if (!confirm((ori() === 'p' ? '縦' : '横') + '持ちの配置を最初に戻しますか?')) return; delete lay[ori()]; sel = ''; saveLay(); drawPad(); editUI(); };
$('edDone').onclick = function(){
  editing = false; sel = ''; $('editor').hidden = true; $('play').classList.remove('editing');
  if (started) { $('menu').hidden = false; drawPad(); } else { $('play').hidden = true; $('loading').hidden = false; $('home').hidden = false; openSettings(3); }
};
function openEditor(){
  $('settings').hidden = $('menu').hidden = true; editing = true; sel = ''; $('home').hidden = true; $('play').hidden = false; if (!started) $('loading').hidden = true;
  $('play').classList.add('editing'); $('editor').hidden = false; layoutStage(); drawPad(); editUI();
}

// ---------- セーブ ----------
var snap = null;
async function pipe(u, T){ return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(T)).arrayBuffer()); }
async function takeSnap(withPic){
  var m = EM().gameManager, s = {state:new Uint8Array(m.getState()), time:Date.now(), img:null};
  if (withPic) try { var u = await Promise.race([m.screenshot(), new Promise(function(r){ setTimeout(r, 1500); })]); if (u && u.length) s.img = new Uint8Array(u); } catch(e) {}
  return s;
}
async function stPut(slot, s, quick){
  var g = gid(), d = s.state, z = 0;
  if (!quick && typeof CompressionStream !== 'undefined') { d = await pipe(d, new CompressionStream('gzip')); z = 1; }
  var rec = {slot:slot, time:s.time, img:s.img, z:z, state:d}; if (discSet) rec.disc = curDisc;
  await tx('states', 'slots', 'readwrite', function(t){
    var o = t.objectStore('slots');
    if (slot === 'auto' && !rotated) { var q = o.get(g + '|auto'); q.onsuccess = function(){ if (q.result) { q.result.slot = 'prev'; o.put(q.result, g + '|prev'); } o.put(rec, g + '|auto'); }; }
    else o.put(rec, g + '|' + slot);
  });
  if (slot === 'auto') rotated = true;
  if (s.img) try { await metaPatch(cur.id, {auto:await thumb(new Blob([s.img]))}); } catch(e) {}
}
async function loadRec(rec){
  var d = rec.z ? await pipe(rec.state, new DecompressionStream('gzip')) : new Uint8Array(rec.state), E = EM();
  if (discSet && (rec.disc || 0) !== curDisc && (rec.disc || 0) < discSet.length) await swapDisc(rec.disc || 0, true);
  if (E.paused) E.play(); paused = false; E.gameManager.loadState(d);
}
async function autoSave(withPic){
  if (!EM() || testRun || Date.now() - startedAt < 20000) return true;
  try { await stPut('auto', snap || await takeSnap(withPic), !withPic); return true; } catch(e) { addLog('ERROR auto ' + errText(e)); return false; }
}
function flush(){
  return new Promise(function(res){
    try { var g = EM() && EM().gameManager; if (!g) return res(false); g.saveSaveFiles(); g.FS.syncfs(false, function(e){ res(!e); }); } catch(e) { addLog('ERROR save ' + e.message); res(false); }
  });
}
setInterval(function(){ if (started && !paused && !document.hidden) flush(); }, 15000);
document.addEventListener('visibilitychange', function(){ if (document.hidden && !leaving) { flush(); autoSave(false); } if (document.hidden) releaseAll(); });
window.addEventListener('pagehide', flush);
window.addEventListener('beforeunload', function(e){ if (started) { flush(); e.stopImmediatePropagation(); } });

// ---------- ゲーム中のメニュー ----------
async function openMenu(){
  if (!EM() || paused || openMenu.busy) return; openMenu.busy = true; releaseAll();
  try { snap = await takeSnap(true); } catch(e) { snap = null; }
  EM().pause(); paused = true; openMenu.busy = false;
  $('mFast').textContent = '早送り: ' + (fast ? '入' : '切'); $('mDisc').hidden = !discSet; if (discSet) $('mDisc').textContent = 'ディスクを入れ替える(今: ' + (curDisc+1) + '/' + discSet.length + ')';
  $('menu').hidden = false; $('menu').scrollTop = 0; drawSlots();
}
function closeMenu(){ $('menu').hidden = true; snap = null; if (EM() && EM().paused) EM().play(); paused = false; drawPad(); }
async function drawSlots(){
  var box = $('slots'), by = {}; try { (await stList(gid())).forEach(function(r){ by[r.slot] = r; }); } catch(e) {}
  box.textContent = '';
  [['auto','自動保存'],['prev','1つ前の自動保存']].filter(function(x){ return by[x[0]]; }).concat([1,2,3,4,5,6].map(function(n){ return [String(n), 'セーブ ' + n]; })).forEach(function(x){
    var r = by[x[0]], row = el('div', 'slot'), i = el(r && r.img ? 'img' : 'div', 'pic'), t = el('div'), d = el('div', 'do'), auto = x[0] === 'auto' || x[0] === 'prev'; row.dataset.slot = x[0];
    if (r && r.img) { i.src = pic(r.img); i.alt = ''; } t.append(el('b', '', x[1]), el('small', '', r ? when(r.time) + (discSet ? ' / ディスク' + ((r.disc || 0) + 1) : '') : '空き'));
    if (!auto) d.append(btn('セーブ', async function(){
      if (!snap) return toast('今はセーブできません。ゲームに戻ってからもう一度開いてください'); if (r && !confirm(x[1] + '(' + when(r.time) + ')に上書きしますか?')) return;
      this.disabled = true; try { await stPut(x[0], snap); toast(x[1] + ' に保存しました'); } catch(e) { toast('保存できませんでした: ' + errText(e)); } drawSlots();
    }));
    if (r) d.append(btn('ロード', async function(){ try { await loadRec(await stGet(gid(), x[0])); closeMenu(); toast('ロードしました'); } catch(e) { toast('ロードできませんでした: ' + errText(e)); } }));
    row.append(i, t, d); box.append(row);
  });
}
function setFast(v){ fast = v; if (EM()) EM().changeSettingOption('fastForward', v ? 'enabled' : 'disabled'); update(); $('mFast').textContent = '早送り: ' + (v ? '入' : '切'); }
$('mDisc').onclick = sheetSwap; $('mResume').onclick = closeMenu; $('mFast').onclick = function(){ setFast(!fast); closeMenu(); };
$('mSettings').onclick = function(){ openSettings(); }; $('mLayout').onclick = openEditor; $('mLog').onclick = showLog;
$('mReset').onclick = function(){ if (!confirm('ゲームを最初から起動し直しますか?\n(保存していない進行は失われます)')) return; closeMenu(); EM().gameManager.restart(); };
$('mExit').onclick = async function(){
  var b = this; b.disabled = true; b.textContent = '保存中…'; var lim = function(p, ms){ return Promise.race([p, new Promise(function(r){ setTimeout(function(){ r(false); }, ms); })]); };
  var ok = await lim(autoSave(true), 10000); await lim(flush(), 5000);
  if (ok === false && !confirm('自動保存ができませんでした。このまま終了しますか?')) { b.disabled = false; b.textContent = '保存して終了'; return; }
  leaving = true; location.reload();
};
document.addEventListener('keydown', function(e){ if (e.key !== 'Escape' || !started || editing) return; e.preventDefault(); e.stopPropagation(); if (!$('logbox').hidden) $('logbox').hidden = true; else if (!$('settings').hidden) $('setClose').click(); else if (paused) closeMenu(); else openMenu(); }, true);

// ---------- 設定画面 ----------
var tabI = 0;
function openSettings(t){
  if (typeof t === 'number') tabI = t; $('settings').hidden = false; $('settings').scrollTop = 0;
  $('setTitle').textContent = cur && !testRun ? '設定: ' + titleOf(cur, curMeta) : '設定'; $('scopeRow').hidden = !cur || testRun; $('scope').checked = !!perGame(); drawSettings();
}
$('setClose').onclick = function(){ $('settings').hidden = true; if (!started) { cur = null; curMeta = {}; drawHome(); } };
$('scope').onchange = async function(){
  if (this.checked) { var s = {}; Object.keys(BY).forEach(function(k){ s[k] = get(k); }); curMeta.settings = s; } else delete curMeta.settings;
  try { await metaPatch(cur.id, {settings:curMeta.settings}); } catch(e) { toast('設定を保存できませんでした: ' + errText(e)); } applyAll(); drawSettings();
};
function drawSettings(){
  var tabs = DEF.filter(function(t){ return !(t.global && cur); }); if (tabI >= tabs.length) tabI = 0;
  $('setTabs').textContent = ''; $('setPane').textContent = '';
  tabs.forEach(function(t, i){ var b = btn(t.tab, function(){ tabI = i; drawSettings(); }); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', i === tabI); $('setTabs').append(b); });
  tabs[tabI].items.forEach(function(it){
    var row = el(it.k ? 'label' : 'div', 'row'), s = el('span', '', it.n), c; if (it.d != null) s.append(el('small', '', it.d)); row.append(s);
    if (it.act) { if (it.b) row.append(btn(it.b, function(){ ACT[it.act](s.querySelector('small')); })); if (INIT[it.act]) INIT[it.act](s.querySelector('small'), row); }
    else if (it.opt) { c = el('select'); it.opt.forEach(function(o){ var x = el('option', '', o[1]); x.value = o[0]; c.append(x); }); c.value = get(it.k); c.onchange = function(){ put(it.k, c.value); }; row.append(c); }
    else if (it.min != null) { var w = el('span', 'rng'), o = el('output', '', get(it.k) + it.unit); c = el('input'); c.type = 'range'; c.min = it.min; c.max = it.max; c.step = it.step; c.value = get(it.k); c.oninput = function(){ o.textContent = c.value + it.unit; }; c.onchange = function(){ put(it.k, +c.value); }; w.append(c, o); row.append(w); }
    else { c = el('input', 'sw'); c.type = 'checkbox'; c.checked = it.bool ? get(it.k) === it.bool.on : !!get(it.k); c.onchange = function(){ put(it.k, it.bool ? (c.checked ? it.bool.on : it.bool.off) : c.checked); }; row.append(c); }
    $('setPane').append(row);
  });
  if (tabs[tabI].tab !== 'データ') $('setPane').append(btn('この画面の設定を最初に戻す', function(){ tabs[tabI].items.forEach(function(i){ if (i.k) put(i.k, i.def); }); drawSettings(); }));
}
var INIT = {
  space: async function(sm){ try { var q = await navigator.storage.estimate(); sm.textContent = 'このサイト全体で ' + mb(q.usage) + ' / 使える上限 ' + mb(q.quota); } catch(e) { sm.textContent = '確認できません'; } },
  bios: async function(sm, row){
    var o = await ownBios();
    sm.textContent = !o ? '同梱のOpenBIOSを使っています。そのままで大丈夫です。PS1(512KB)かPS2(4MB)の自分のBIOSも追加できます' : o.mine ? '自分のBIOSを追加済み。使うゲームは、一覧の「⋯」→「BIOS」で選びます' : 'PS1プレイヤーで設定したBIOSを使っています。ゲームごとに「⋯」→「BIOS」で変えられます';
    if (o && o.mine) row.append(btn('外す', async function(){ await tx('old', 'files', 'readwrite', function(t){ t.objectStore('files').delete('biosOwn'); }); drawSettings(); }));
  }
};
var ACT = {
  layout: function(){ openEditor(); },
  space: function(sm){ INIT.space(sm); },
  bios: function(){ $('biosFile').click(); },
  bkLoad: function(){ $('bkFile').click(); },
  test: async function(){ unlockAudio(); try { var r = await fetch('../selftest.zip'); if (!r.ok) throw 0; $('settings').hidden = true; launch({id:'test', name:'selftest.zip', size:1}, {title:'動作テスト'}, null, await r.blob()); } catch(e) { toast('テスト用のディスクを読み込めませんでした'); } },
  bkMake: async function(sm){
    sm.textContent = '作っています…';
    try {
      var o = await PS1Shared.makeBackup(), c = PS1Shared.countBackup(o), z = function(n){ return ('0' + n).slice(-2); }, d = new Date();
      var f = new File([JSON.stringify(o)], 'ps1-save-backup-' + d.getFullYear() + z(d.getMonth()+1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()) + '.json', {type:'application/json'});
      sm.textContent = 'セーブの書き出しができました(' + mb(f.size) + ')';
      sheet([el('h2', '', 'バックアップができました'), el('p', '', 'メモリーカード ' + c.saves + '件 / 場面のセーブ ' + c.states + '件\n「ファイル」アプリなどに保存してください。'), btn('保存する', function(){
        if (navigator.canShare && navigator.canShare({files:[f]})) navigator.share({files:[f]}).catch(function(){});
        else { var a = el('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); }
      }, 'pri'), btn('閉じる', closeSheet)]);
    } catch(e) { sm.textContent = '作れませんでした: ' + errText(e); }
  }
};
$('biosFile').onchange = async function(e){
  var f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { var b = await readBios(f); await tx('old', 'files', 'readwrite', function(t){ t.objectStore('files').put({data:b, name:f.name}, 'biosOwn'); }); toast('追加しました'); } catch(x) { toast('追加できませんでした: ' + errText(x)); }
  drawSettings();
};
$('bkFile').onchange = async function(e){
  var f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { var o = JSON.parse(await f.text()); if (o.app !== 'ps1player') throw new Error('このアプリのバックアップではありません'); var c = PS1Shared.countBackup(o);
    if (!confirm('メモリーカード ' + c.saves + '件 / 場面のセーブ ' + c.states + '件を戻します。\n同じ名前のセーブは上書きされます。よろしいですか?')) return;
    await PS1Shared.restoreBackup(o); toast('戻しました'); } catch(x) { toast('戻せませんでした: ' + errText(x)); }
};

if ('serviceWorker' in navigator) window.addEventListener('load', function(){ navigator.serviceWorker.register('sw.js').catch(function(){}); });
drawHome();
})();
