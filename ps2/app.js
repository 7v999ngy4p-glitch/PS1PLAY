(function(){
'use strict';
var $ = function(i){ return document.getElementById(i); }, VER = '試作1', file = null, M = null, playing = false, testing = false, t0 = 0, log = window.__l = window.__l || [], hist = [], audio = null;
function add(m){ m = String(m).trim(); if (!m) return; var l = log[log.length-1]; if (l && l.t === m) { l.n++; return; } log.push({t:m.slice(0, 300), n:1}); if (log.length > 400) log.splice(120, 1); }
window.PSLog = add; log.splice(0).forEach(add);
window.addEventListener('error', function(e){ add('ERROR ' + (e.message || '')); });
window.addEventListener('unhandledrejection', function(e){ add('ERROR ' + (e.reason && e.reason.message || e.reason)); });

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
$('pick').onclick = function(){ $('in').click(); };
$('in').onchange = function(e){
  var f = e.target.files[0]; if (!f) return;
  var ok = /\.(iso|chd|cso|isz|bin)$/i.test(f.name); file = ok ? f : null; $('go').disabled = !ok;
  $('file').textContent = ok ? f.name + ' / ' + (f.size / 1073741824).toFixed(2) + ' GB' : 'この種類のファイルは使えません。.iso を選んでください(zipは展開してから)。';
};
$('go').onclick = function(){ start(file, false); };
$('test').onclick = async function(){ unlock(); $('test').disabled = true; try { var r = await fetch('test.elf'); if (!r.ok) throw 0; start(new File([await r.blob()], 'test.elf'), true); } catch(e) { $('msg').textContent = 'テスト用プログラムを読み込めませんでした。'; $('test').disabled = false; } };
async function start(f, isTest){
  if (playing || !f) return; unlock(); playing = true; testing = isTest; file = f;
  $('home').hidden = true; $('play').hidden = false; $('load').textContent = 'エミュレーターを準備中…'; layout();
  try {
    await ready;
    var base = location.origin + location.pathname.replace(/[^\/]*$/, '');
    M = await Play({ locateFile:function(p){ return base + p; }, mainScriptUrlOrBlob: base + 'Play.js', print:add, printErr:add, onAbort:function(w){ add('ERROR 停止: ' + w); $('load').textContent = 'エミュレーターが止まりました。\n「記録」を送ってください。'; } });
    M.FS.mkdir('/work');
    M.discImageDevice = { f:null, d:false, reads:0, bytes:0,
      read:function(ptr, off, n){ var s = this; s.d = false; s.reads++; s.bytes += n; s.f.slice(off, off + n).arrayBuffer().then(function(b){ new Uint8Array(M.wasmMemory.buffer).set(new Uint8Array(b), ptr); s.d = true; }, function(e){ add('ERROR ディスク読み込み ' + e.message); $('load').textContent = 'ISOを読めなくなりました。\nファイルのある場所(SDカードなど)を確認してください。'; }); },
      getFileSize:function(){ return this.f.size; }, isDone:function(){ return this.d; }, setFile:function(x){ this.f = x; } };
    M.ccall('initVm', '', [], []);
    $('load').textContent = '起動中…';
    if (isTest) { M.FS.writeFile('/test.elf', new Uint8Array(await f.arrayBuffer())); M.bootElf('/test.elf'); }
    else { M.discImageDevice.setFile(f); M.bootDiscImage('game.' + f.name.split('.').pop().toLowerCase()); }
    t0 = Date.now(); setInterval(tick, 1000);
  } catch(e) { add('ERROR ' + (e.message || e)); $('load').textContent = '起動できませんでした。\n' + (e.message || e); }
}
var last = 0;
function tick(){
  if (document.hidden) { last = 0; M.clearStats(); return; }
  var now = performance.now(), dt = last ? (now - last) / 1000 : 1, f = M.getFrames(), d = M.getDrawCalls(); last = now; M.clearStats();
  var fps = f / dt; hist.push({f:fps, d:f ? d / f : 0}); if (hist.length > 1800) hist.shift();
  if (f && $('load').textContent === '起動中…') $('load').textContent = '';
  $('fps').textContent = fps.toFixed(0) + ' コマ/秒'; $('snd').hidden = !dead();
}
$('snd').onclick = unlock;
$('back').onclick = function(){ if (testing || confirm('終わりますか?(セーブはできません)')) location.reload(); };

// ---------- 記録 ----------
function report(){
  var a = hist.map(function(h){ return h.f; }), av = function(x){ return x.length ? (x.reduce(function(p, q){ return p + q; }, 0) / x.length).toFixed(1) : '-'; }, d = M && M.discImageDevice, id = ''; try { id = M.getDiscId(); } catch(e) {}
  var per = []; for (var i = 0; i < a.length; i += 10) per.push(av(a.slice(i, i + 10)));
  return ['PS2お試し ' + VER + ' の記録', 'ファイル: ' + (file ? file.name + ' / ' + (file.size / 1048576).toFixed(0) + ' MB' : '-') + ' / ' + id, '経過: ' + (t0 ? Math.round((Date.now() - t0) / 1000) : 0) + '秒', '速さ: 直近10秒の平均 ' + av(a.slice(-10)) + ' / 全体 ' + av(a) + ' コマ/秒', '10秒ごと: ' + per.slice(-60).join(' '), '1コマの描画: ' + av(hist.slice(-10).map(function(h){ return h.d; })), 'ディスク読み込み: ' + (d ? d.reads + '回 / ' + (d.bytes / 1048576).toFixed(1) + ' MB' : '-'), '音: ' + (audio ? audio.state + (dead() ? '(止まっている)' : '') : 'なし'), '分離: ' + window.crossOriginIsolated + ' / コア数: ' + navigator.hardwareConcurrency, '端末: ' + navigator.userAgent, '画面: ' + innerWidth + 'x' + innerHeight, '', '--- エミュレーターの記録 ---'].concat(log.slice(0, 40).concat(log.length > 80 ? [{t:'…', n:1}] : [], log.slice(Math.max(40, log.length - 40))).map(function(l){ return l.t + (l.n > 1 ? ' (x' + l.n + ')' : ''); })).join('\n');
}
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
setInterval(function(){ if (!M || !navigator.getGamepads) return; var g = [].filter.call(navigator.getGamepads(), Boolean)[0], now = {}; if (g) { GP.forEach(function(k, i){ if (k && g.buttons[i] && g.buttons[i].pressed) now[k] = 1; }); if (g.axes[0] < -.5) now.left = 1; if (g.axes[0] > .5) now.right = 1; if (g.axes[1] < -.5) now.up = 1; if (g.axes[1] > .5) now.down = 1; } for (var a in gh) if (!now[a]) M.keyUp(B[a]); for (var b in now) if (!gh[b]) M.keyDown(B[b]); gh = now; }, 16);
var rz; window.addEventListener('resize', function(){ clearTimeout(rz); rz = setTimeout(function(){ touches.clear(); upd(); layout(); }, 120); });
document.addEventListener('visibilitychange', function(){ if (!M || !t0) return; if (document.hidden) M.pauseVm(); else M.resumeVm(); });
})();
