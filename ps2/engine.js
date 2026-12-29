// PS2ポータブルのエミュレーター部分(起動・音・セーブの出し入れ・記録)。画面は app.js
(function(){
'use strict';
var $ = function(i){ return document.getElementById(i); }, VER = '3', stage = '', shown = 0, lost = false, failed = false, file = null, M = null, playing = false, testing = false, t0 = 0, log = [], hist = [], audio = null, gain = null, on = {};
function add(m){ m = String(m).trim(); if (!m) return; var l = log[log.length-1]; if (l && l.t === m) { l.n++; return; } log.push({t:m.slice(0, 300), n:1}); if (log.length > 400) log.splice(120, 1); }
window.PSLog = add;
window.addEventListener('error', function(e){ var m = e.message || '読み込みに失敗'; if (stage) fail(m); else add('ERROR ' + m); });
window.addEventListener('unhandledrejection', function(e){ var m = String(e.reason && e.reason.message || e.reason); if (stage) fail(m); else add('ERROR ' + m); });

// ---------- 使える状態にする ----------
// 新しい版が届いたら、一覧を開いているときだけ切り替える
function update(r){
  var go = function(w){ if (!w || !navigator.serviceWorker.controller || !window.crossOriginIsolated || playing || !(window.PS2 && PS2.idle && PS2.idle())) return; navigator.serviceWorker.addEventListener('controllerchange', function(){ if (!playing) location.reload(); }, {once:true}); w.postMessage('go'); };
  var see = function(w){ if (w) w.addEventListener('statechange', function(){ if (w.state === 'installed') go(w); }); };
  if (r.waiting) go(r.waiting); see(r.installing); r.addEventListener('updatefound', function(){ see(r.installing); });
}
var ready = (async function(){
  if (!('serviceWorker' in navigator)) throw new Error('このブラウザでは動きません。Safariで開いてください。');
  var reg = navigator.serviceWorker.register('sw.js'); reg.then(update, function(){});   // 更新の確認は待たない(ネットがなくても始められる)
  if (window.crossOriginIsolated) { try { sessionStorage.removeItem('ps2r'); } catch(e) {} return; }
  try { await reg; } catch(e) { throw new Error('準備のファイルを読み込めませんでした。初めて開くときだけ、ネットにつないでください。'); }
  // 初回は設定がまだ効いていないので、準備ができたら1回だけ読み直す
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await Promise.race([new Promise(function(r){ navigator.serviceWorker.addEventListener('controllerchange', r); }), new Promise(function(r){ setTimeout(r, 4000); })]);
  var n = 0; try { n = +sessionStorage.getItem('ps2r') || 0; sessionStorage.setItem('ps2r', n + 1); } catch(e) {}
  if (n < 2) { location.reload(); return new Promise(function(){}); }
  throw new Error('この端末では、必要な機能(マルチスレッド)を使えませんでした。');
})();

// ---------- 音(iPadで音の時計が止まっても、ゲームを止めない) ----------
var AC = window.AudioContext || window.webkitAudioContext;
function dead(){ return !!audio && (audio.state !== 'running' || !!(audio.isStuck && audio.isStuck())); }
function unlock(){
  if (!AC) return;
  if (!audio) {
    audio = new AC(); var n = audio.createBufferSource(); n.buffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate); n.loop = true; n.connect(audio.destination); n.start(); PS1Shared.steadyClock(audio);
    var S = function(){ return audio; }; S.prototype = AC.prototype; window.AudioContext = window.webkitAudioContext = S;
  }
  if (audio.state !== 'running') audio.resume().catch(function(){});
}
['click','touchend','pointerup','keydown'].forEach(function(e){ window.addEventListener(e, function(){ if (dead()) unlock(); }, true); });

var vol = 1, speed = 1;
function setGain(){ if (gain) gain.gain.value = speed === 1 ? vol : 0; }   // 早送り中は音を止める

// ---------- 起動 ----------
function say(t){ if (on.stage) on.stage(t); }
function step(m){ stage = m; add('段階: ' + m); say(m + '…'); }
function fail(e){ var m = String(e && e.message || e); add('ERROR ' + m); if (failed) return; failed = true; if (on.fail) on.fail('起動できませんでした。\n止まった場所: ' + stage + '\n' + m.slice(0, 200)); }
// 描画専用スレッドで絵を作れるか(だめなら従来の方法で描く)
function workerGL(){
  return new Promise(function(done){
    if (/[?&]old/.test(location.search) || typeof OffscreenCanvas === 'undefined') return done(false);
    var w, end = function(v, why){ clearTimeout(t); if (w) w.terminate(); if (!v) add('描画専用スレッドは使えない: ' + why); done(v); }, t = setTimeout(function(){ end(false, '返事なし'); }, 5000);
    try {
      w = new Worker('gltest.js'); w.onerror = function(e){ end(false, e.message || 'エラー'); };
      w.onmessage = function(e){ if (e.data.err) return end(false, e.data.err); try { var c = document.createElement('canvas'), x = c.getContext('bitmaprenderer'); x.transferFromImageBitmap(e.data.b); end(true); } catch(x) { end(false, x.message); } };
    } catch(e) { end(false, e.message); }
  });
}
// 音をページの処理と切り離して鳴らす(だめなら従来の方法)
async function soundRing(){
  if (!audio || !audio.audioWorklet || typeof AudioWorkletNode === 'undefined' || /[?&]oldsound/.test(location.search)) return false;
  try {
    await Promise.race([audio.audioWorklet.addModule('audio.js'), new Promise(function(r, ng){ setTimeout(function(){ ng(new Error('返事なし')); }, 4000); })]);
    var n = new AudioWorkletNode(audio, 'ring', {numberOfInputs:0, outputChannelCount:[2], processorOptions:{buffer:M.wasmMemory.buffer, ptr:M._soundRing(), frames:0x8000, rate:44100}});
    n.onprocessorerror = function(){ add('ERROR 音の処理が止まった'); }; gain = audio.createGain(); n.connect(gain); gain.connect(audio.destination); setGain(); soundRing.on = true; return true;
  } catch(e) { add('音の専用スレッドは使えない: ' + e.message); return false; }
}
function soundInfo(){ if (!soundRing.on) return ''; var a = new Uint32Array(M.wasmMemory.buffer, M._soundRing(), 4); return ' / 途切れ ' + a[2] + '回 / 貯め ' + Math.round(a[3] / 44.1) + 'ms'; }
function gone(){ if (lost) return; lost = true; add('ERROR 画面の描画が切れた'); if (on.fail) on.fail('画面の描画が切れました。\n一覧に戻って、もう一度始めてください。'); }
$('outputCanvas').addEventListener('webglcontextlost', gone);
var kindOf = 'iso';
// o: {test, eco, volume, stage(文), fail(文), started(), tick(速さ), card()}
async function start(f, kind, o){
  if (playing) return; unlock(); playing = true; testing = !!o.test; file = f; kindOf = kind; on = o; vol = o.volume; step('エミュレーターの読み込み');
  try {
    await ready;
    var base = location.origin + location.pathname.replace(/[^\/]*$/, '');
    M = await Play({ locateFile:function(p){ return base + p; }, mainScriptUrlOrBlob: base + 'Play.js', print:add, printErr:add, onAbort:function(w){ fail('停止: ' + w); },
      psFrame:function(b){ shown++; $('outputCanvas').getContext('bitmaprenderer').transferFromImageBitmap(b); requestAnimationFrame(function(){ M._frameShown(); }); },
      psLost:gone });
    window.PS2.M = M;
    step('画面と音の準備');
    M.FS.mkdir('/work');
    M.discImageDevice = { f:null, d:false, reads:0, bytes:0,
      // flag: 1=読み込み中 2=完了 3=失敗。書き終えたら、待っているエミュレーターを起こす
      read:function(ptr, off, n, flag){ var s = this; s.reads++; s.bytes += n; var end = function(v){ var h = new Int32Array(M.wasmMemory.buffer); Atomics.store(h, flag >> 2, v); Atomics.notify(h, flag >> 2); };
        var go = function(left){ s.f.slice(off, off + n).arrayBuffer().then(function(b){ new Uint8Array(M.wasmMemory.buffer).set(new Uint8Array(b), ptr); end(2); }, function(e){ if (left) return setTimeout(function(){ go(left - 1); }, 300); add('ERROR ディスク読み込み ' + e.message); if (on.fail) on.fail('ゲームのデータを読めなくなりました。\nファイルのある場所(SDカードなど)を確認してください。'); end(3); }); }; go(3); },
      getFileSize:function(){ return this.f.size; }, isDone:function(){ return this.d; }, setFile:function(x){ this.f = x; } };
    var own = await workerGL(); add('描画: ' + (own ? '専用スレッド' : '従来')); M.ccall('initVm', '', ['number'], [own ? 1 : 0]);
    for (var w = 0; !M._gsReady(); w++) { if (w > 600) throw new Error('描画の準備が終わりませんでした'); await new Promise(function(r){ setTimeout(r, 50); }); }
    var ring = await soundRing(); add('音: ' + (ring ? '専用スレッド' : '従来')); M._initVm2(ring ? 1 : 0); setEco(o.eco);
    step(testing ? 'テスト用プログラムの起動' : 'ゲームの起動');
    if (!testing) { await cardLoad(); M.discImageDevice.setFile(f); }
    await boot(); t0 = Date.now(); setInterval(tick, 1000);
  } catch(e) { fail(e); }
}
async function boot(){ if (testing) { M.FS.writeFile('/test.elf', new Uint8Array(await file.arrayBuffer())); M.bootElf('/test.elf'); } else M.bootDiscImage('game.' + kindOf); }
function setEco(v){ M._setPowerSave(v ? 1 : 0); add('省エネ: ' + (v ? 'オン' : 'オフ')); }

var last = 0, paused = false, away = 0, awayAt = 0;
function played(){ return Date.now() - t0 - away - (awayAt ? Date.now() - awayAt : 0); }   // 止めていた時間を除く
function pause(v){
  if (!M || !t0 || paused === v) return; paused = v; last = 0;
  if (v) { awayAt = Date.now(); M.pauseVm(); } else { away += Date.now() - awayAt; awayAt = 0; M.clearStats(); M.resumeVm(); }
}
function tick(){
  if (paused || document.hidden || failed || lost) { last = 0; M.clearStats(); return; }
  var now = performance.now(), dt = last ? (now - last) / 1000 : 1, f = M.getFrames(), d = M.getDrawCalls(); last = now; M.clearStats();
  var fps = f / dt; hist.push({f:fps, d:f ? d / f : 0}); if (hist.length > 1800) hist.shift();
  if (f && stage) { stage = ''; if (on.started) on.started(); }
  if (stage && Date.now() - t0 > 15000) say(stage + '…\n時間がかかっています。1分たっても変わらなければ、一覧に戻ってやり直してください。');
  if (on.tick) on.tick(fps);
  if (!testing && f) { codeWatch(); cardWatch(); }
}

// ---------- ゲーム内のセーブ(メモリーカード)を端末に残す ----------
var CARD = '/home/web_user/.local/share/Play Data Files/vfs/', cardSig = '', cardLast = '';
function cardFiles(){
  var o = []; (function w(d, r){ M.FS.readdir(d).forEach(function(n){ if (n === '.' || n === '..') return; var p = d + '/' + n, s = M.FS.stat(p); if (M.FS.isDir(s.mode)) { o.push({p:r + n, dir:1}); w(p, r + n + '/'); } else o.push({p:r + n, size:s.size, t:+s.mtime}); }); })(CARD + 'mc0', '');
  return o;
}
async function cardLoad(){
  // 読めないまま始めると、空のカードで上書きしてしまうので、そのときは起動しない
  var c; try { c = await PS2Store.get('card'); } catch(e) { throw new Error('ゲーム内のセーブを読めませんでした。' + e.message); }
  M.FS.mkdirTree(CARD + 'mc0'); if (c) c.forEach(function(f){ if (f.dir) M.FS.mkdirTree(CARD + 'mc0/' + f.p); else M.FS.writeFile(CARD + 'mc0/' + f.p, f.data); });
  cardSig = cardLast = JSON.stringify(cardFiles());
}
// now=true: 書き終わりを待たずに残す(終了の直前)
async function cardWatch(now){
  if (!M || testing || !t0) return;
  try {
    var l = cardFiles(), g = JSON.stringify(l); if (g === cardSig) return; if (g !== cardLast && !now) { cardLast = g; return; } cardSig = cardLast = g;
    l.forEach(function(f){ if (!f.dir) f.data = M.FS.readFile(CARD + 'mc0/' + f.p); }); await PS2Store.put('card', l); add('ゲーム内のセーブを端末に保存した'); if (on.card) on.card();
  } catch(e) { cardSig = ''; add('ERROR メモリーカード ' + e.message); throw e; }
}
// 遊んだときに通った処理の場所を覚えておき、次はひまな時間に先に用意する(初めて通るときのカクつきを減らす)
var codeSet = null, codeSaved = 0, codeTick = 0;
// 確認済みのゲームは、場所の一覧(番地の数字だけ。ゲームの中身は入っていない)を最初から持っておく
async function codeKnown(id, old){ try { var l = (await (await fetch('codes.json')).json())[id]; if (l) { var x = 0; old = Array.from(new Set(old.concat(l.map(function(d){ return x += d * 4; })))); } } catch(e) {} return old; }
async function codeWatch(){
  if (!M._codeUsed || codeTick < 0) return;
  try {
    if (!codeSet) { codeTick = -1; var id = gameId(), old = await PS2Store.get('code:' + id).catch(function(){}) || []; codeSaved = old.length; old = await codeKnown(id, old); codeSet = new Set(old); new Uint32Array(M.wasmMemory.buffer).set(old.slice(0, 16384), M._codeSeeds() >> 2); M._codeSeedsReady(Math.min(16384, old.length)); if (old.length) add('前に通った処理を先に用意: ' + old.length); codeTick = 0; return; }
    if (++codeTick % 15) return;
    var p = M._codeUsed() >> 2, n = M._codeUsedCount(), a = new Uint32Array(M.wasmMemory.buffer).slice(p, p + n); a.forEach(function(x){ if (codeSet.size < 16384) codeSet.add(x); });
    if (codeSet.size === codeSaved) return; codeSaved = codeSet.size; await PS2Store.put('code:' + gameId(), Array.from(codeSet));
  } catch(e) { codeTick = -1; add('ERROR 先回り ' + e.message); }
}

// ---------- 場面のセーブ ----------
var busy = null;
function one(fn){ var p = (busy || Promise.resolve()).then(fn, fn); busy = p.catch(function(){}); return p; }   // 同時に2つ動かさない
async function runState(load){ M._stateRun(load); while (M._stateStatus() === 1) await new Promise(function(r){ setTimeout(r, 30); }); if (M._stateStatus() !== 2) throw new Error(load ? '読み込めませんでした' : '保存できませんでした'); }
function shot(w){ return new Promise(function(r){ var c = document.createElement('canvas'), o = $('outputCanvas'); c.width = w || o.width; c.height = c.width * 3 / 4; c.getContext('2d').drawImage(o, 0, 0, c.width, c.height); c.toBlob(r, w ? 'image/jpeg' : 'image/png', .85); }); }
function gameId(){ return (M && M.getDiscId() || '').replace(/;.*/, '') || 'game'; }
function takeState(){ return one(async function(){ await runState(0); var d = M.FS.readFile('/work/state.zip'); M.FS.unlink('/work/state.zip'); return d.buffer.byteLength === d.length ? d.buffer : d.slice().buffer; }); }
function putState(data){ return one(async function(){ M.FS.writeFile('/work/state.zip', new Uint8Array(data)); try { await runState(1); } finally { try { M.FS.unlink('/work/state.zip'); } catch(e) {} } }); }

// ---------- カクつきの内訳 ----------
// 重いコマで、ゲームのどの番地にいたか(4ミリ秒ごとに見ておく)
var wt = new Float64Array(8192), wa = new Uint32Array(8192), wn = 0;
if (/[?&]diag/.test(location.search)) setInterval(function(){ if (!M || !M._perfData || !t0 || document.hidden) return; var i = wn++ & 8191; wt[i] = performance.now(); wa[i] = new Uint32Array(M.wasmMemory.buffer, M._perfData() + (12 + 32 * 13 + 2) * 8, 1)[0]; }, 4);
function where(end, len){ var c = {}; end -= performance.timeOrigin; for (var i = 0; i < Math.min(wn, 8192); i++) if (wt[i] > end - len && wt[i] <= end) c[wa[i]] = (c[wa[i]] || 0) + 1; return Object.keys(c).sort(function(a, b){ return c[b] - c[a]; }).slice(0, 3).map(function(a){ return (+a).toString(16) + 'x' + c[a]; }).join(' '); }
function perf(){
  if (!M || !M._perfData) return []; var h = new Float64Array(M.wasmMemory.buffer), p = M._perfData() >> 3, N = ['ゲーム計算', '周辺計算', '音', '描画待ち', '余り', 'ディスク待ち', '変換'], sec = Math.max(1, played() / 1000), out = [];
  out.push('1秒あたり(ミリ秒): ' + N.map(function(n, i){ return n + ' ' + (h[p + i] / sec).toFixed(0); }).join(' / ') + ' / 変換した数 ' + h[p + 7] + ' (先回り' + h[p + 10] + ' まとめ' + h[p + 9] + ') / ディスク待ち ' + h[p + 8] + '回');
  var g = p + 12 + 32 * 13 + 3, ms = function(i){ return (h[g + i] / sec).toFixed(0); }; out.push('描画スレッド(1秒あたり): ひま ' + ms(0) + ' / 表示待ち ' + ms(1) + ' / 受け渡し ' + ms(2) + ' / 残りが描画 (' + (h[g + 3] / sec).toFixed(1) + '枚)');
  var c = h[p + 11]; out.push('カクついた回数: ' + c); for (var k = Math.max(0, c - 32); k < c; k++) { var q = p + 12 + (k % 32) * 13; out.push('  ' + h[q + 1].toFixed(0) + 'ms: ' + N.map(function(n, i){ return [n, h[q + 4 + i]]; }).filter(function(x){ return x[1] >= 2; }).map(function(x){ return x[0] + x[1].toFixed(0); }).join(' ') + (h[q + 2] ? ' (変換' + h[q + 2] + '個)' : '') + (h[q + 3] ? ' (ディスク' + h[q + 3] + '回)' : '') + ' [実働' + (h[q + 11] / 1e6).toFixed(1) + 'M 出入り' + h[q + 12] + ' ' + where(h[q], h[q + 1]) + ']'); }
  return out;
}

// ---------- 記録 ----------
function report(){
  var a = hist.map(function(h){ return h.f; }), av = function(x){ return x.length ? (x.reduce(function(p, q){ return p + q; }, 0) / x.length).toFixed(1) : '-'; }, d = M && M.discImageDevice, id = ''; try { id = M.getDiscId(); } catch(e) {}
  var per = []; for (var i = 0; i < a.length; i += 10) per.push(av(a.slice(i, i + 10)));
  return ['PS2ポータブル 版' + VER + ' の記録', 'ファイル: ' + (file ? (on.name || file.name) + ' / ' + (file.size / 1048576).toFixed(0) + ' MB' : '-') + ' / ' + id, '経過: ' + (t0 ? Math.round((played()) / 1000) : 0) + '秒', '速さ: 直近10秒の平均 ' + av(a.slice(-10)) + ' / 全体 ' + av(a) + ' コマ/秒', '10秒ごと: ' + per.slice(-60).join(' '), '1コマの描画: ' + av(hist.slice(-10).map(function(h){ return h.d; })), '表示した絵: ' + shown + '枚 / メモリ: ' + (M && M.wasmMemory ? Math.round(M.wasmMemory.buffer.byteLength / 1048576) + 'MB' : '-') + (stage ? ' / 止まっている場所: ' + stage : ''), 'ディスク読み込み: ' + (d ? d.reads + '回 / ' + (d.bytes / 1048576).toFixed(1) + ' MB' : '-'), '音: ' + (audio ? audio.state + (dead() ? '(止まっている)' : '') + soundInfo() : 'なし'), '分離: ' + window.crossOriginIsolated + ' / コア数: ' + navigator.hardwareConcurrency, '端末: ' + navigator.userAgent, '画面: ' + innerWidth + 'x' + innerHeight].concat(perf(), ['', '--- エミュレーターの記録 ---'], log.slice(0, 40).concat(log.length > 80 ? [{t:'…', n:1}] : [], log.slice(Math.max(40, log.length - 40))).map(function(l){ return l.t + (l.n > 1 ? ' (x' + l.n + ')' : ''); })).join('\n');
}
// 画面がおかしいとき用: 画像メモリと描画命令を0.5秒ぶん記録して、1つのzipで保存する
var CRC = (function(){ var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
async function zip(files){
  var parts = [], dir = [], pos = 0, enc = new TextEncoder();
  for (var f of files) {
    var d = f.data, c = -1; for (var i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); c = (c ^ -1) >>> 0;
    var z = new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()), n = enc.encode(f.name);
    var h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 8, true); h.setUint32(14, c, true); h.setUint32(18, z.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    var e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(10, 8, true); e.setUint32(16, c, true); e.setUint32(20, z.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, pos, true);
    parts.push(h.buffer, n, z); dir.push(e.buffer, n); pos += 30 + n.length + z.length;
  }
  var size = dir.reduce(function(a, b){ return a + b.byteLength; }, 0), t = new DataView(new ArrayBuffer(22)); t.setUint32(0, 0x06054b50, true); t.setUint16(8, files.length, true); t.setUint16(10, files.length, true); t.setUint32(12, size, true); t.setUint32(16, pos, true);
  return new Blob(parts.concat(dir, [t.buffer]), {type:'application/zip'});
}
async function capture(){
  if (!M || !t0) throw new Error('ゲームが動いていません'); var was = paused; if (was) pause(false);
  try {
    M._captureStart(30);
    for (var i = 0; M._captureState() !== 1 && i < 100; i++) await new Promise(function(r){ setTimeout(r, 20); });
    for (i = 0; M._captureState() !== 2; i++) { if (i > 200) throw new Error('記録が終わりませんでした'); await new Promise(function(r){ setTimeout(r, 50); }); }
    var p = M._captureData(), data = new Uint8Array(M.wasmMemory.buffer).slice(p, p + M._captureSize()), pic = await shot(), st = testing ? null : new Uint8Array(await takeState());
    return await zip((st ? [{name:'state.zip', data:st}] : []).concat([{name:'gs.bin', data:data}, {name:'screen.png', data:new Uint8Array(await pic.arrayBuffer())}, {name:'log.txt', data:new TextEncoder().encode(report())}]));
  } finally { if (was) pause(true); }
}

window.PS2 = {VER:VER, ready:ready, log:add, start:start, pause:pause, reset:async function(){ hist = []; codeTick = 0; await boot(); }, unlock:unlock, dead:dead, running:function(){ return !!t0 && !stage && !failed && !lost; },
  volume:function(v){ vol = v; setGain(); }, speed:function(v){ speed = v; M._setSpeed(v); setGain(); }, eco:setEco, key:function(c, d){ if (M && t0) { if (d) M.keyDown(c); else M.keyUp(c); } }, axis:function(i, v){ if (M && t0) M._setAxis(i, Math.round(127 + v * 127.5)); },
  gameId:gameId, take:takeState, load:putState, shot:shot, saveCard:function(){ return cardWatch(true); }, played:played, report:report, capture:capture};
})();
