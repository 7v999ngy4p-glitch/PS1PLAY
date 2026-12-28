(function(){
'use strict';
var $ = function(i){ return document.getElementById(i); }, VER = '試作12', stage = '', shown = 0, lost = false, file = null, M = null, playing = false, testing = false, t0 = 0, log = window.__l = window.__l || [], hist = [], audio = null;
function add(m){ m = String(m).trim(); if (!m) return; var l = log[log.length-1]; if (l && l.t === m) { l.n++; return; } log.push({t:m.slice(0, 300), n:1}); if (log.length > 400) log.splice(120, 1); }
window.PSLog = add; log.splice(0).forEach(add);
window.addEventListener('error', function(e){ var m = e.message || '読み込みに失敗'; if (stage) fail(m); else add('ERROR ' + m); });
window.addEventListener('unhandledrejection', function(e){ var m = String(e.reason && e.reason.message || e.reason); if (stage) fail(m); else add('ERROR ' + m); });

// ---------- 使える状態にする ----------
var ready = (async function(){
  if (!('serviceWorker' in navigator)) throw new Error('このブラウザでは動きません。Safariで開いてください。');
  await navigator.serviceWorker.register('sw.js');
  if (window.crossOriginIsolated) { try { sessionStorage.removeItem('ps2r'); } catch(e) {} return; }
  // 初回は設定がまだ効いていないので、準備ができたら1回だけ読み直す
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await Promise.race([new Promise(function(r){ navigator.serviceWorker.addEventListener('controllerchange', r); }), new Promise(function(r){ setTimeout(r, 4000); })]);
  var n = 0; try { n = +sessionStorage.getItem('ps2r') || 0; sessionStorage.setItem('ps2r', n + 1); } catch(e) {}
  if (n < 2) { location.reload(); return new Promise(function(){}); }
  throw new Error('この端末では、必要な機能(マルチスレッド)を使えませんでした。');
})();
$('msg').textContent = '準備中…';
ready.then(function(){ $('msg').textContent = ''; $('test').disabled = false; }, function(e){ $('msg').textContent = e.message; $('test').disabled = $('pick').disabled = true; add('ERROR ' + e.message); });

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

// ---------- 起動 ----------
// 省エネ: 直前と同じ絵は描き直さない
function eco(){ return $('eco').checked; }
try { $('eco').checked = localStorage.getItem('ps2eco') !== '0'; } catch(e) {}
$('eco').onchange = function(){ try { localStorage.setItem('ps2eco', eco() ? '1' : '0'); } catch(e) {} };
// iPadの選択画面は知らない種類のファイルを選べなくすることがあるので、選び方を3通り用意し、種類は中身で見分ける
var pickT = 0;
function picking(on){ clearTimeout(pickT); if (on) pickT = setTimeout(function(){ $('file').textContent = 'ファイルを待っています…\n大きいファイルは、選んでからここに出るまで数分かかることがあります。'; }, 1500); }
[['pick','in'], ['pick2','in2'], ['pick3','in3']].forEach(function(x){
  var i = $(x[1]); $(x[0]).onclick = function(){ i.value = ''; picking(true); i.click(); };
  i.onchange = function(){ picking(false); pickFrom([].slice.call(i.files)); };
  i.addEventListener('cancel', function(){ picking(false); $('file').textContent = file ? file.name : 'ファイルは選ばれませんでした。下の「選べないとき」も試してください。'; });
});
// iPadでは「ファイル」から引っぱってきて放しても渡せる
['dragover','drop'].forEach(function(n){ window.addEventListener(n, function(e){ e.preventDefault(); if (n === 'drop' && !playing && e.dataTransfer.files[0]) pickFrom([].slice.call(e.dataTransfer.files)); }); });
async function kind(f){
  var rd = async function(o, n){ return String.fromCharCode.apply(null, new Uint8Array(await f.slice(o, o + n).arrayBuffer())); }, h = await rd(0, 8);
  if (h === 'MComprHD') return 'chd'; if (h.slice(0, 4) === 'CISO') return 'cso'; if (h.slice(0, 4) === 'IsZ!') return 'isz';
  if (await rd(32769, 5) === 'CD001' || await rd(37657, 5) === 'CD001' || await rd(37649, 5) === 'CD001') return 'iso';
  return h.slice(0, 2) === 'PK' ? 'zip' : '';
}
var kindOf = '';
async function pickFrom(list){
  list.sort(function(a, b){ return b.size - a.size; }); add('選んだファイル: ' + list.length + '個 ' + list.slice(0, 5).map(function(f){ return f.name + ' ' + f.size; }).join(', '));
  if (!list.length) { $('file').textContent = 'ファイルを受け取れませんでした。'; return; }
  file = null; $('go').disabled = true; $('cont').hidden = true; $('file').textContent = 'ファイルを確認中…'; var bad = '', zipped = false;
  for (var i = 0; i < Math.min(list.length, 20); i++) {
    var f = list[i], k = ''; try { k = await kind(f); } catch(e) { bad = e.message || String(e); add('ERROR ファイルを読めない ' + f.name + ' ' + bad); continue; }
    if (k === 'zip') zipped = true;
    else if (k) { file = f; kindOf = k; $('go').disabled = false; $('file').textContent = f.name + ' / ' + (f.size / 1073741824).toFixed(2) + ' GB'; findCont(f); return; }
  }
  $('file').textContent = bad ? 'ファイルを読めませんでした(' + bad + ')。\niCloudなどに置いてある場合は、先に「このiPad内」へ保存してください。' : zipped ? 'zipは展開してから選んでください。' : 'PS2のディスクのファイルが見つかりませんでした(中身を確認しました)。';
}
$('go').onclick = function(){ start(file, false); };
// 同じISOのセーブがあれば、いちばん新しいものから始められるようにする
async function findCont(f){
  try {
    var keys = (await db('readonly', function(s){ return s.getAllKeys(); })).filter(function(k){ return /^st:/.test(k); }), best = null;
    for (var i = 0; i < keys.length; i++) { var v = await db('readonly', function(s){ return s.get(keys[i]); }); if (v.f === f.name + '|' + f.size && (!best || v.t > best.t)) best = {t:v.t, k:keys[i]}; }
    if (best && file === f) { $('cont').hidden = false; $('cont').textContent = '続きから(' + new Date(best.t).toLocaleString('ja-JP', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'}) + ' のセーブ)'; $('cont').onclick = function(){ resume = best.k; start(file, false); }; }
  } catch(e) {}
}
$('test').onclick = async function(){ unlock(); $('test').disabled = true; try { var r = await fetch('test.elf'); if (!r.ok) throw 0; start(new File([await r.blob()], 'test.elf'), true); } catch(e) { $('msg').textContent = 'テスト用プログラムを読み込めませんでした。'; $('test').disabled = false; } };
function step(m){ stage = m; add('段階: ' + m); $('load').textContent = m + '…'; }
function fail(e){ var m = String(e && e.message || e); add('ERROR ' + m); $('load').textContent = '起動できませんでした。\n止まった場所: ' + stage + '\n' + m.slice(0, 200) + '\n\n左上の「記録」を送ってください。'; }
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
    n.onprocessorerror = function(){ add('ERROR 音の処理が止まった'); }; n.connect(audio.destination); soundRing.on = true; return true;
  } catch(e) { add('音の専用スレッドは使えない: ' + e.message); return false; }
}
function soundInfo(){ if (!soundRing.on) return ''; var a = new Uint32Array(M.wasmMemory.buffer, M._soundRing(), 4); return ' / 途切れ ' + a[2] + '回 / 貯め ' + Math.round(a[3] / 44.1) + 'ms'; }
function gone(){ lost = true; add('ERROR 画面の描画が切れた'); $('load').textContent = '画面の描画が切れました。\n「記録」を送ってから、開き直してください。'; }
$('outputCanvas').addEventListener('webglcontextlost', gone);
async function start(f, isTest){
  if (playing || !f) return; unlock(); playing = true; testing = isTest; file = f;
  $('home').hidden = true; $('play').hidden = false; layout(); step('エミュレーターの読み込み');
  try {
    await ready;
    var base = location.origin + location.pathname.replace(/[^\/]*$/, '');
    M = await Play({ locateFile:function(p){ return base + p; }, mainScriptUrlOrBlob: base + 'Play.js', print:add, printErr:add, onAbort:function(w){ fail('停止: ' + w); },
      psFrame:function(b){ shown++; $('outputCanvas').getContext('bitmaprenderer').transferFromImageBitmap(b); requestAnimationFrame(function(){ M._frameShown(); }); },
      psLost:gone });
    step('画面と音の準備');
    M.FS.mkdir('/work');
    M.discImageDevice = { f:null, d:false, reads:0, bytes:0,
      // flag: 1=読み込み中 2=完了 3=失敗。書き終えたら、待っているエミュレーターを起こす
      read:function(ptr, off, n, flag){ var s = this; s.reads++; s.bytes += n; var end = function(v){ var h = new Int32Array(M.wasmMemory.buffer); Atomics.store(h, flag >> 2, v); Atomics.notify(h, flag >> 2); };
        var go = function(left){ s.f.slice(off, off + n).arrayBuffer().then(function(b){ new Uint8Array(M.wasmMemory.buffer).set(new Uint8Array(b), ptr); end(2); }, function(e){ if (left) return setTimeout(function(){ go(left - 1); }, 300); add('ERROR ディスク読み込み ' + e.message); $('load').textContent = 'ISOを読めなくなりました。\nファイルのある場所(SDカードなど)を確認してください。'; end(3); }); }; go(3); },
      getFileSize:function(){ return this.f.size; }, isDone:function(){ return this.d; }, setFile:function(x){ this.f = x; } };
    var own = await workerGL(); add('描画: ' + (own ? '専用スレッド' : '従来')); M.ccall('initVm', '', ['number'], [own ? 1 : 0]);
    for (var w = 0; !M._gsReady(); w++) { if (w > 600) throw new Error('描画の準備が終わりませんでした'); await new Promise(function(r){ setTimeout(r, 50); }); }
    var ring = await soundRing(); add('音: ' + (ring ? '専用スレッド' : '従来')); M._initVm2(ring ? 1 : 0); M._setPowerSave(eco() ? 1 : 0); add('省エネ: ' + (eco() ? 'オン' : 'オフ'));
    step(isTest ? 'テスト用プログラムの起動' : 'ゲームの起動');
    if (isTest) { M.FS.writeFile('/test.elf', new Uint8Array(await f.arrayBuffer())); M.bootElf('/test.elf'); }
    else { await cardLoad(); M.discImageDevice.setFile(f); M.bootDiscImage('game.' + kindOf); }
    t0 = Date.now(); setInterval(tick, 1000);
  } catch(e) { fail(e); }
}
var last = 0;
function tick(){
  if (document.hidden) { last = 0; M.clearStats(); return; }
  var now = performance.now(), dt = last ? (now - last) / 1000 : 1, f = M.getFrames(), d = M.getDrawCalls(); last = now; M.clearStats();
  var fps = f / dt; hist.push({f:fps, d:f ? d / f : 0}); if (hist.length > 1800) hist.shift();
  if (f && stage && !lost) { stage = ''; $('load').textContent = ''; }
  if (stage && Date.now() - t0 > 15000 && !/ERROR/.test(log.map(function(l){ return l.t; }).join())) $('load').textContent = stage + '…\n時間がかかっています。1分たっても変わらなければ、\n左上の「記録」を送ってください。';
  $('fps').textContent = fps.toFixed(0) + ' コマ/秒'; $('snd').hidden = !dead();
  if (!testing && f) { codeWatch(); cardWatch(); if (resume && Date.now() - t0 > 2000) { var k = resume; resume = null; stateLoad(k); } }
}
$('snd').onclick = unlock;
$('back').onclick = function(){ if (testing || confirm('終わりますか?\nセーブしていないところは消えます。')) location.reload(); };

// ---------- セーブ ----------
var resume = null, busy = false, CARD = '/home/web_user/.local/share/Play Data Files/vfs/', cardSig = '', cardLast = '';
function db(mode, fn){
  return new Promise(function(ok, ng){
    var q = indexedDB.open('ps2trial', 1); q.onupgradeneeded = function(){ q.result.createObjectStore('s'); }; q.onerror = function(){ ng(q.error); };
    q.onsuccess = function(){ var d = q.result, t = d.transaction('s', mode), x = fn(t.objectStore('s')); t.oncomplete = function(){ d.close(); ok(x && x.result); }; t.onerror = t.onabort = function(){ d.close(); ng(t.error || new Error('保存できませんでした')); }; };
  });
}
// ゲーム内のセーブ(メモリーカード)を端末に残す
function cardFiles(){
  var o = []; (function w(d, r){ M.FS.readdir(d).forEach(function(n){ if (n === '.' || n === '..') return; var p = d + '/' + n, s = M.FS.stat(p); if (M.FS.isDir(s.mode)) { o.push({p:r + n, dir:1}); w(p, r + n + '/'); } else o.push({p:r + n, size:s.size, t:+s.mtime}); }); })(CARD + 'mc0', '');
  return o;
}
async function cardLoad(){
  try { var c = await db('readonly', function(s){ return s.get('card'); }); if (c) { M.FS.mkdirTree(CARD + 'mc0'); c.forEach(function(f){ if (f.dir) M.FS.mkdirTree(CARD + 'mc0/' + f.p); else M.FS.writeFile(CARD + 'mc0/' + f.p, f.data); }); } cardSig = cardLast = JSON.stringify(cardFiles()); } catch(e) { add('ERROR メモリーカード ' + e.message); }
}
async function cardWatch(){
  try {
    var l = cardFiles(), g = JSON.stringify(l); if (g !== cardLast) { cardLast = g; return; } if (g === cardSig) return; cardSig = g; // 書き終わって落ち着いてから
    l.forEach(function(f){ if (!f.dir) f.data = M.FS.readFile(CARD + 'mc0/' + f.p); }); await db('readwrite', function(s){ return s.put(l, 'card'); }); add('ゲーム内のセーブを端末に保存した'); toast('ゲーム内のセーブを保存しました');
  } catch(e) { cardSig = ''; add('ERROR メモリーカード ' + e.message); }
}
// 遊んだときに通った処理の場所を覚えておき、次はひまな時間に先に用意する(初めて通るときのカクつきを減らす)
var codeSet = null, codeSaved = 0, codeTick = 0;
// 確認済みのゲームは、場所の一覧(番地の数字だけ。ゲームの中身は入っていない)を最初から持っておく
async function codeKnown(id, old){ try { var l = (await (await fetch('codes.json')).json())[id]; if (l) { var x = 0; old = Array.from(new Set(old.concat(l.map(function(d){ return x += d * 4; })))); } } catch(e) {} return old; }
async function codeWatch(){
  if (!M._codeUsed || codeTick < 0) return;
  try {
    if (!codeSet) { codeTick = -1; var id = gameId(), old = await db('readonly', function(s){ return s.get('code:' + id); }).catch(function(){}) || []; codeSaved = old.length; old = await codeKnown(id, old); codeSet = new Set(old); new Uint32Array(M.wasmMemory.buffer).set(old.slice(0, 16384), M._codeSeeds() >> 2); M._codeSeedsReady(Math.min(16384, old.length)); if (old.length) add('前に通った処理を先に用意: ' + old.length); codeTick = 0; return; }
    if (++codeTick % 15) return;
    var p = M._codeUsed() >> 2, n = M._codeUsedCount(), a = new Uint32Array(M.wasmMemory.buffer).slice(p, p + n); a.forEach(function(x){ if (codeSet.size < 16384) codeSet.add(x); });
    if (codeSet.size === codeSaved) return; codeSaved = codeSet.size; await db('readwrite', function(s){ return s.put(Array.from(codeSet), 'code:' + gameId()); });
  } catch(e) { codeTick = -1; add('ERROR 先回り ' + e.message); }
}
function toast(m){ var t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function(){ t.hidden = true; }, 2500); }
async function runState(load){ M._stateRun(load); while (M._stateStatus() === 1) await new Promise(function(r){ setTimeout(r, 30); }); if (M._stateStatus() !== 2) throw new Error(load ? '読み込めませんでした' : '保存できませんでした'); }
function shot(w){ return new Promise(function(r){ var c = document.createElement('canvas'), o = $('outputCanvas'); c.width = w || o.width; c.height = c.width * 3 / 4; c.getContext('2d').drawImage(o, 0, 0, c.width, c.height); c.toBlob(r, w ? 'image/jpeg' : 'image/png', .8); }); }
function gameId(){ return (M && M.getDiscId() || '').replace(/;.*/, '') || 'game'; }
async function stateSave(slot){
  if (busy) return; busy = true; toast('セーブしています…');
  try { var pic = await shot(240); await runState(0); var d = M.FS.readFile('/work/state.zip'), id = gameId(); M.FS.unlink('/work/state.zip');
    await db('readwrite', function(s){ s.put({data:d.buffer, pic:pic, t:Date.now(), v:VER, f:file.name + '|' + file.size}, 'st:' + id + ':' + slot); }); if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); toast('セーブしました'); add('セーブ ' + slot + ' ' + (d.length / 1048576).toFixed(1) + 'MB');
  } catch(e) { add('ERROR セーブ ' + (e.message || e)); toast('セーブできませんでした'); }
  busy = false;
}
async function stateLoad(key){
  if (busy) return; busy = true; toast('ロードしています…');
  try { var v = await db('readonly', function(s){ return s.get(key); }); if (!v) throw new Error('セーブがありません'); M.FS.writeFile('/work/state.zip', new Uint8Array(v.data)); await runState(1); toast('ロードしました'); }
  catch(e) { add('ERROR ロード ' + (e.message || e)); toast('ロードできませんでした'); }
  try { M.FS.unlink('/work/state.zip'); } catch(e) {}
  busy = false;
}
async function drawSlots(){
  var box = $('slots'), id = gameId(); box.textContent = '';
  for (var n = 1; n <= 4; n++) await (async function(n){
    var key = 'st:' + id + ':' + n, v = await db('readonly', function(s){ return s.get(key); }).catch(function(){}), d = document.createElement('div'); d.className = 'slot';
    var im = document.createElement(v ? 'img' : 'div'); im.className = 'pic'; if (v) { im.src = URL.createObjectURL(v.pic); im.alt = ''; }
    var t = document.createElement('div'); t.textContent = n + '. ' + (v ? new Date(v.t).toLocaleString('ja-JP', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'}) : '空き');
    var a = document.createElement('button'); a.textContent = 'セーブ'; a.onclick = async function(){ if (v && !confirm(n + '番のセーブに上書きしますか?')) return; $('save').hidden = true; await stateSave(n); };
    var b = document.createElement('button'); b.textContent = 'ロード'; b.disabled = !v; b.onclick = function(){ if (!confirm(n + '番のセーブから始めますか?\n今の続きは消えます。')) return; $('save').hidden = true; stateLoad(key); };
    d.append(im, t, a, b); box.append(d);
  })(n);
}
$('sv').onclick = function(){ if (testing || !t0 || busy) return; drawSlots(); $('save').hidden = false; }; $('svc').onclick = function(){ $('save').hidden = true; };

// ---------- カクつきの内訳 ----------
// 重いコマで、ゲームのどの番地にいたか(4ミリ秒ごとに見ておく)
var wt = new Float64Array(8192), wa = new Uint32Array(8192), wn = 0;
if (/[?&]diag/.test(location.search)) setInterval(function(){ if (!M || !M._perfData || !t0 || document.hidden) return; var i = wn++ & 8191; wt[i] = performance.now(); wa[i] = new Uint32Array(M.wasmMemory.buffer, M._perfData() + (12 + 32 * 13 + 2) * 8, 1)[0]; }, 4);
function where(end, len){ var c = {}; end -= performance.timeOrigin; for (var i = 0; i < Math.min(wn, 8192); i++) if (wt[i] > end - len && wt[i] <= end) c[wa[i]] = (c[wa[i]] || 0) + 1; return Object.keys(c).sort(function(a, b){ return c[b] - c[a]; }).slice(0, 3).map(function(a){ return (+a).toString(16) + 'x' + c[a]; }).join(' '); }
function perf(){
  if (!M || !M._perfData) return []; var h = new Float64Array(M.wasmMemory.buffer), p = M._perfData() >> 3, N = ['ゲーム計算', '周辺計算', '音', '描画待ち', '余り', 'ディスク待ち', '変換'], sec = Math.max(1, (Date.now() - t0) / 1000), out = [];
  out.push('1秒あたり(ミリ秒): ' + N.map(function(n, i){ return n + ' ' + (h[p + i] / sec).toFixed(0); }).join(' / ') + ' / 変換した数 ' + h[p + 7] + ' (先回り' + h[p + 10] + ' まとめ' + h[p + 9] + ') / ディスク待ち ' + h[p + 8] + '回');
  var g = p + 12 + 32 * 13 + 3, ms = function(i){ return (h[g + i] / sec).toFixed(0); }; out.push('描画スレッド(1秒あたり): ひま ' + ms(0) + ' / 表示待ち ' + ms(1) + ' / 受け渡し ' + ms(2) + ' / 残りが描画 (' + (h[g + 3] / sec).toFixed(1) + '枚)');
  var c = h[p + 11]; out.push('カクついた回数: ' + c); for (var k = Math.max(0, c - 32); k < c; k++) { var q = p + 12 + (k % 32) * 13; out.push('  ' + h[q + 1].toFixed(0) + 'ms: ' + N.map(function(n, i){ return [n, h[q + 4 + i]]; }).filter(function(x){ return x[1] >= 2; }).map(function(x){ return x[0] + x[1].toFixed(0); }).join(' ') + (h[q + 2] ? ' (変換' + h[q + 2] + '個)' : '') + (h[q + 3] ? ' (ディスク' + h[q + 3] + '回)' : '') + ' [実働' + (h[q + 11] / 1e6).toFixed(1) + 'M 出入り' + h[q + 12] + ' ' + where(h[q], h[q + 1]) + ']'); }
  return out;
}

// ---------- 記録 ----------
function report(){
  var a = hist.map(function(h){ return h.f; }), av = function(x){ return x.length ? (x.reduce(function(p, q){ return p + q; }, 0) / x.length).toFixed(1) : '-'; }, d = M && M.discImageDevice, id = ''; try { id = M.getDiscId(); } catch(e) {}
  var per = []; for (var i = 0; i < a.length; i += 10) per.push(av(a.slice(i, i + 10)));
  return ['PS2お試し ' + VER + ' の記録', 'ファイル: ' + (file ? file.name + ' / ' + (file.size / 1048576).toFixed(0) + ' MB' : '-') + ' / ' + id, '経過: ' + (t0 ? Math.round((Date.now() - t0) / 1000) : 0) + '秒', '速さ: 直近10秒の平均 ' + av(a.slice(-10)) + ' / 全体 ' + av(a) + ' コマ/秒', '10秒ごと: ' + per.slice(-60).join(' '), '1コマの描画: ' + av(hist.slice(-10).map(function(h){ return h.d; })), '表示した絵: ' + shown + '枚 / メモリ: ' + (M && M.wasmMemory ? Math.round(M.wasmMemory.buffer.byteLength / 1048576) + 'MB' : '-') + (stage ? ' / 止まっている場所: ' + stage : ''), 'ディスク読み込み: ' + (d ? d.reads + '回 / ' + (d.bytes / 1048576).toFixed(1) + ' MB' : '-'), '音: ' + (audio ? audio.state + (dead() ? '(止まっている)' : '') + soundInfo() : 'なし'), '分離: ' + window.crossOriginIsolated + ' / コア数: ' + navigator.hardwareConcurrency, '端末: ' + navigator.userAgent, '画面: ' + innerWidth + 'x' + innerHeight].concat(perf(), ['', '--- エミュレーターの記録 ---'], log.slice(0, 40).concat(log.length > 80 ? [{t:'…', n:1}] : [], log.slice(Math.max(40, log.length - 40))).map(function(l){ return l.t + (l.n > 1 ? ' (x' + l.n + ')' : ''); })).join('\n');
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
$('cap').onclick = async function(){
  var b = $('cap'); if (!M || !M._captureStart || b.disabled) return; b.disabled = true; b.textContent = '記録中…';
  try {
    M._captureStart(30);
    for (var i = 0; M._captureState() !== 1 && i < 100; i++) await new Promise(function(r){ setTimeout(r, 20); });
    for (i = 0; M._captureState() !== 2; i++) { if (i > 200) throw new Error('記録が終わらない'); await new Promise(function(r){ setTimeout(r, 50); }); }
    var p = M._captureData(), data = new Uint8Array(M.wasmMemory.buffer).slice(p, p + M._captureSize());
    var pic = await new Promise(function(r){ var c = document.createElement('canvas'), o = $('outputCanvas'); c.width = o.width; c.height = o.height; c.getContext('2d').drawImage(o, 0, 0); c.toBlob(r); });
    var st = null; if (!testing && !busy) { busy = true; try { await runState(0); st = M.FS.readFile('/work/state.zip'); M.FS.unlink('/work/state.zip'); } finally { busy = false; } }
    var out = await zip((st ? [{name:'state.zip', data:st}] : []).concat([{name:'gs.bin', data:data}, {name:'screen.png', data:new Uint8Array(await pic.arrayBuffer())}, {name:'log.txt', data:new TextEncoder().encode(report())}]));
    var a = document.createElement('a'); a.href = URL.createObjectURL(out); a.download = 'ps2-gamen.zip'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(a.href); }, 60000);
    b.textContent = '保存した';
  } catch(e) { add('ERROR 画面データ: ' + (e.message || e)); b.textContent = '失敗'; }
  setTimeout(function(){ b.textContent = '画面データ'; b.disabled = false; }, 3000);
};
$('rec').onclick = function(){ $('lt').textContent = report(); $('log').hidden = false; }; $('cl').onclick = function(){ $('log').hidden = true; };
$('cp').onclick = function(){ var b = $('cp'); navigator.clipboard.writeText($('lt').textContent).then(function(){ b.textContent = 'コピーしました'; setTimeout(function(){ b.textContent = 'コピー'; }, 1500); }, function(){ b.textContent = '文字を長押ししてください'; }); };

// ---------- 画面とボタン ----------
var B = {up:'ArrowUp', down:'ArrowDown', left:'ArrowLeft', right:'ArrowRight', '○':'KeyX', '×':'KeyZ', '△':'KeyS', '□':'KeyA', L1:'Key1', L2:'Key2', R1:'Key8', R2:'Key9', SELECT:'Backspace', START:'Enter'}, nodes = {}, touches = new Map(), held = {};
function layout(){
  if ($('play').hidden) return; var W = innerWidth, H = innerHeight, port = H > W, top = port ? 56 : 0, w = Math.min(W, (H - top) * 4 / 3), h = w * 3 / 4, c = $('outputCanvas').style;
  c.width = w + 'px'; c.height = h + 'px'; c.left = (W - w) / 2 + 'px'; c.top = (port ? top + 20 : (H - h) / 2) + 'px';
  var u = Math.max(44, Math.min(74, Math.min(W, H) * .14)), base = H - (port ? u * 1.3 : u * .3), lx = u * 1.75, rx = W - u * 1.75, cy = base - u * 1.6, pos = {
    up:[lx, cy - u, 1, 1, '▲'], down:[lx, cy + u, 1, 1, '▼'], left:[lx - u, cy, 1, 1, '◀'], right:[lx + u, cy, 1, 1, '▶'], '△':[rx, cy - u, 1, 1], '×':[rx, cy + u, 1, 1], '□':[rx - u, cy, 1, 1], '○':[rx + u, cy, 1, 1],
    L1:[u, cy - u * 2.2, 1.4, .7], L2:[u, cy - u * 3.1, 1.4, .7], R1:[W - u, cy - u * 2.2, 1.4, .7], R2:[W - u, cy - u * 3.1, 1.4, .7], SELECT:[W / 2 - u * .85, H - u * .5, 1.4, .55], START:[W / 2 + u * .85, H - u * .5, 1.4, .55] };
  $('pad').textContent = ''; nodes = {};
  for (var k in pos) { var p = pos[k], e = document.createElement('div'); e.className = 'b' + (p[2] !== p[3] ? ' p' : ''); e.textContent = p[4] || k; e.style.cssText = 'left:' + p[0] + 'px;top:' + p[1] + 'px;width:' + u * p[2] * .96 + 'px;height:' + u * p[3] * .96 + 'px;font-size:' + (k.length > 2 && !p[4] ? 11 : 17) + 'px'; $('pad').append(e); nodes[k] = {e:e, x:p[0], y:p[1], w:u * p[2], h:u * p[3]}; }
}
function hit(x, y, t){
  if (t.dir) { var cx = nodes.left.x + nodes.left.w, cy = nodes.left.y, dx = x - cx, dy = y - cy, r = [], m = nodes.left.w * .3; if (Math.hypot(dx, dy) < m) return r; if (Math.abs(dx) > Math.abs(dy) * .45) r.push(dx < 0 ? 'left' : 'right'); if (Math.abs(dy) > Math.abs(dx) * .45) r.push(dy < 0 ? 'up' : 'down'); return r; }
  for (var k in nodes) { var n = nodes[k]; if (Math.abs(x - n.x) < n.w / 2 + 6 && Math.abs(y - n.y) < n.h / 2 + 6) return [k]; } return [];
}
function upd(){ var now = {}; touches.forEach(function(t){ hit(t.x, t.y, t).forEach(function(k){ now[k] = 1; }); }); for (var a in held) if (!now[a]) { if (M) M.keyUp(B[a]); nodes[a].e.classList.remove('on'); } for (var b in now) if (!held[b]) { if (M) M.keyDown(B[b]); nodes[b].e.classList.add('on'); } held = now; }
var pad = $('pad');
pad.addEventListener('pointerdown', function(e){ e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch(x) {} var c = nodes.left, t = {x:e.clientX, y:e.clientY, dir:Math.hypot(e.clientX - c.x - c.w, e.clientY - c.y) < c.w * 1.75}; touches.set(e.pointerId, t); upd(); });
pad.addEventListener('pointermove', function(e){ var t = touches.get(e.pointerId); if (t) { t.x = e.clientX; t.y = e.clientY; upd(); } });
['pointerup','pointercancel'].forEach(function(n){ pad.addEventListener(n, function(e){ touches.delete(e.pointerId); upd(); }); });
['touchstart','touchmove','touchend'].forEach(function(n){ pad.addEventListener(n, function(e){ e.preventDefault(); }, {passive:false}); });
document.addEventListener('gesturestart', function(e){ e.preventDefault(); });
// 外付けコントローラー
var GP = ['×','○','□','△','L1','R1','L2','R2','SELECT','START',null,null,'up','down','left','right'], gh = {};
// つないでいない間は、たまに見るだけにする
var gn = 0; setInterval(function(){ if (!M || !navigator.getGamepads || document.hidden) return; if (gn > 0) { gn--; return; } var g = [].filter.call(navigator.getGamepads(), Boolean)[0], now = {}; if (!g) gn = 60; if (g) { GP.forEach(function(k, i){ if (k && g.buttons[i] && g.buttons[i].pressed) now[k] = 1; }); if (g.axes[0] < -.5) now.left = 1; if (g.axes[0] > .5) now.right = 1; if (g.axes[1] < -.5) now.up = 1; if (g.axes[1] > .5) now.down = 1; } for (var a in gh) if (!now[a]) M.keyUp(B[a]); for (var b in now) if (!gh[b]) M.keyDown(B[b]); gh = now; }, 16);
var rz; window.addEventListener('resize', function(){ clearTimeout(rz); rz = setTimeout(function(){ touches.clear(); upd(); layout(); }, 120); });
document.addEventListener('visibilitychange', function(){ if (!M || !t0) return; if (document.hidden) M.pauseVm(); else M.resumeVm(); });
})();
