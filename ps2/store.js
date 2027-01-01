// PS2ポータブルの保存まわり(ゲームの一覧・本体・セーブ・バックアップ)
// セーブは「PS2お試し」のときと同じ場所(ps2trial)を使い続ける。
(function(){
'use strict';
function tx(mode, fn){
  return new Promise(function(ok, ng){
    var q = indexedDB.open('ps2trial', 1); q.onupgradeneeded = function(){ q.result.createObjectStore('s'); }; q.onerror = function(){ ng(q.error); };
    q.onsuccess = function(){
      var d = q.result, t = d.transaction('s', mode), x = fn(t.objectStore('s'));
      t.oncomplete = function(){ d.close(); ok(x && x.result); }; t.onerror = t.onabort = function(){ d.close(); ng(t.error || new Error('保存できませんでした')); };
    };
  });
}
function rng(p){ return IDBKeyRange.bound(p, p + '\uffff'); }
// 画像をBlobのまま保存できないブラウザがあり、そのときセーブ全体が失敗するので、中身だけにして保存する(読むときに戻す)
var PICS = ['pic', 'cover', 'auto'];
async function pack(v){ if (!v || typeof v !== 'object' || Array.isArray(v)) return v; var o = Object.assign({}, v); for (var i = 0; i < 3; i++) { var b = o[PICS[i]]; if (b instanceof Blob) o[PICS[i]] = {img:await b.arrayBuffer(), type:b.type}; } return o; }
function unpack(v){ if (v && typeof v === 'object') PICS.forEach(function(k){ if (v[k] && v[k].img) v[k] = new Blob([v[k].img], {type:v[k].type}); }); return v; }
function get(k){ return tx('readonly', function(s){ return s.get(k); }).then(unpack); }
function raw(k){ return tx('readonly', function(s){ return s.get(k); }); }   // 画像を戻さず、保存してあるそのまま
async function put(k, v){ v = await pack(v); return tx('readwrite', function(s){ return s.put(v, k); }); }
function del(k){ return tx('readwrite', function(s){ return s.delete(k); }); }

// ---------- ゲームの一覧 ----------
function games(){ return tx('readonly', function(s){ return s.getAll(rng('game:')); }).then(function(a){ return a.map(unpack); }); }
async function patch(id, o){   // undefinedを渡した項目は消す
  o = await pack(o);
  return tx('readwrite', function(s){ var q = s.get('game:' + id); q.onsuccess = function(){ var g = q.result; if (!g) return; for (var k in o) { if (o[k] === undefined) delete g[k]; else g[k] = o[k]; } s.put(g, 'game:' + id); }; });
}
// ---------- ゲーム本体 ----------
async function dir(){ return (await navigator.storage.getDirectory()).getDirectoryHandle('ps2games', {create:true}); }
function canCopy(){ return !!(navigator.storage && navigator.storage.getDirectory); }
function copyIn(file, name, progress){
  var w = new Worker('copy.js'), p = new Promise(function(ok, ng){
    w.onerror = function(e){ ng(new Error(e.message || '保存の処理を始められませんでした')); };
    w.onmessage = function(e){ var d = e.data; if (d.p != null) progress(d.p); else if (d.ok) ok(); else { var x = new Error(d.err); x.full = d.full; ng(x); } };
    w.postMessage({file:file, name:name});
  }).finally(function(){ w.terminate(); });
  p.stop = function(){ w.postMessage('stop'); }; return p;
}
async function gameFile(g){
  if (g.store !== 'opfs') return null;
  var f; try { f = await (await (await dir()).getFileHandle(g.file)).getFile(); } catch(e) { throw new Error('ゲームのデータが見つかりません。もう一度追加してください。'); }
  if (f.size !== g.size) throw new Error('ゲームのデータが欠けています。もう一度追加してください。'); return f;
}
async function remove(g){
  var m = await pack({title:g.title, cover:g.cover, settings:g.settings});
  await tx('readwrite', function(s){ if (g.title || g.cover || g.settings) s.put(m, 'meta:' + g.id); s.delete('game:' + g.id); });
  if (g.file) try { await (await dir()).removeEntry(g.file); } catch(e) {}
}
// 途中で止まったコピーの残りを片付ける
async function sweep(){
  if (!canCopy()) return; var have = {}; (await games()).forEach(function(g){ have[g.file] = 1; });
  var d = await dir(), bad = []; for await (var n of d.keys()) if (!have[n] && +n.slice(1) < Date.now() - 3600000) bad.push(n);
  for (var i = 0; i < bad.length; i++) try { await d.removeEntry(bad[i]); } catch(e) {}
}

// ---------- 中身の判定 ----------
async function bytes(f, o, n){ return new Uint8Array(await f.slice(o, o + n).arrayBuffer()); }
function str(u){ return String.fromCharCode.apply(null, u); }
async function inspect(f){   // {kind, gid}。PS2のディスクでなければkindは空
  var h = str(await bytes(f, 0, 8));
  if (h === 'MComprHD') return {kind:'chd'}; if (h.slice(0, 4) === 'CISO') return {kind:'cso'}; if (h.slice(0, 4) === 'IsZ!') return {kind:'isz'};
  var L = [[2048, 0], [2352, 24], [2352, 16]];
  for (var i = 0; i < 3; i++) {
    var sz = L[i][0], off = L[i][1], sec = function(n, c){ return bytes(f, n * sz + off, Math.min(c || 2048, 2048)); };
    var v = await sec(16); if (str(v.subarray(1, 6)) !== 'CD001') continue;
    var gid = ''; try {
      var u32 = function(b, o){ return b[o] | b[o+1] << 8 | b[o+2] << 16 | b[o+3] << 24; }, lba = u32(v, 158), len = u32(v, 166);
      for (var k = 0; k * 2048 < Math.min(len, 65536) && !gid; k++) {
        var d = await sec(lba + k);
        for (var p = 0; p < 2048 && d[p]; p += d[p]) if (/^SYSTEM\.CNF/i.test(str(d.subarray(p + 33, p + 33 + d[p + 32])))) {
          var m = /BOOT2\s*=\s*cdrom0?:\\?([^;\s]+)/i.exec(str(await sec(u32(d, p + 2), u32(d, p + 10)))); gid = m ? m[1].split('\\').pop() : '-'; break;
        }
      }
    } catch(e) {}
    return {kind:'iso', gid:gid === '-' ? '' : gid, ps2:gid !== '-'};
  }
  return {kind:h.slice(0, 2) === 'PK' ? 'zip' : h.slice(0, 2) === '7z' ? '7z' : ''};
}

// ---------- セーブ ----------
// 本体 st:<gid>:<枠> は大きいので、一覧用の小さい控え sm: を別に持つ
async function list(gid){
  var ks = await tx('readonly', function(s){ return s.getAllKeys(rng('st:' + gid + ':')); }), out = [];
  for (var i = 0; i < ks.length; i++) {
    var slot = ks[i].slice(gid.length + 4), sk = 'sm:' + gid + ':' + slot, m = await get(sk);
    if (!m) { var v = await get(ks[i]); if (!v) continue; m = {t:v.t, pic:v.pic}; await put(sk, m); }   // 前の版で作ったセーブ
    out.push({slot:slot, t:m.t, pic:m.pic});
  }
  return out.sort(function(a, b){ return b.t - a.t; });
}
async function saveState(gid, slot, v, rotate){
  v = await pack(v); var a = 'st:' + gid + ':', b = 'sm:' + gid + ':', m = {t:v.t, pic:v.pic};
  return tx('readwrite', function(s){
    if (!rotate) { s.put(v, a + slot); s.put(m, b + slot); return; }
    [[a, v], [b, m]].forEach(function(x){ var q = s.get(x[0] + slot); q.onsuccess = function(){ if (q.result) s.put(q.result, x[0] + 'prev'); else s.delete(x[0] + 'prev'); s.put(x[1], x[0] + slot); }; });
  });
}

// ---------- バックアップ ----------
// 形式: "PS2BK1\n" + 見出しの長さ(4バイト) + 見出し(JSON) + 中身。中身は見出しから [位置, 長さ] で指す
var MAGIC = 'PS2BK1\n';
async function encode(items, head){   // items: [[キー, 値], …]
  var parts = [], pos = 0, out = [];
  function add(b, t){ var n = b.size != null ? b.size : b.byteLength; parts.push(b); var r = {$:t, o:pos, n:n}; if (b.type) r.m = b.type; pos += n; return r; }
  function enc(v){
    if (v instanceof Blob) return add(v, 'blob'); if (v instanceof ArrayBuffer) return add(new Blob([v]), 'ab'); if (ArrayBuffer.isView(v)) return add(new Blob([v]), 'u8');
    if (Array.isArray(v)) return v.map(enc); if (v && typeof v === 'object') { var o = {}; for (var k in v) if (v[k] !== undefined) o[k] = enc(v[k]); return o; } return v;
  }
  for (var i = 0; i < items.length; i++) out.push([items[i][0], enc(items[i][1])]);
  var j = new TextEncoder().encode(JSON.stringify(Object.assign({}, head, {items:out}))), n = new DataView(new ArrayBuffer(4)); n.setUint32(0, j.length, true);
  return new Blob([MAGIC, n.buffer, j].concat(parts), {type:'application/octet-stream'});
}
async function backup(){
  var ks = (await tx('readonly', function(s){ return s.getAllKeys(); })).filter(function(k){ return /^(st|sm|game|meta):/.test(k) || k === 'card'; }), items = [], states = 0;
  for (var i = 0; i < ks.length; i++) {
    var k = ks[i], v = await get(k); if (/^st:/.test(k)) states++;
    if (/^game:/.test(k)) { if (!v.title && !v.cover && !v.settings) continue; k = 'meta:' + v.id; v = {title:v.title, cover:v.cover, settings:v.settings}; }
    items.push([k, v]);
  }
  return {blob:await encode(items, {app:'ps2portable', created:Date.now(), states:states}), states:states, card:cardCount(await get('card'))};
}
function cardCount(c){ return (c || []).filter(function(f){ return f.dir && f.p.indexOf('/') < 0; }).length; }
async function openBackup(f){
  var h = await bytes(f, 0, 11); if (str(h.subarray(0, 7)) !== MAGIC) throw new Error('このアプリのバックアップではありません');
  var n = new DataView(h.buffer).getUint32(7, true), base = 11 + n, o;
  try { o = JSON.parse(await f.slice(11, base).text()); } catch(e) { throw new Error('バックアップが壊れています'); }
  var end = 0; (function w(v){ if (!v || typeof v !== 'object') return; if (v.$) end = Math.max(end, v.o + v.n); else for (var k in v) w(v[k]); })(o.items);
  if (f.size < base + end) throw new Error('バックアップが途中で切れています');
  async function dec(v){
    if (!v || typeof v !== 'object') return v;
    if (v.$) { var b = f.slice(base + v.o, base + v.o + v.n), a = await b.arrayBuffer(); return v.$ === 'blob' ? new Blob([a], {type:v.m || ''}) : v.$ === 'ab' ? a : new Uint8Array(a); }
    if (Array.isArray(v)) { var r = []; for (var i = 0; i < v.length; i++) r.push(await dec(v[i])); return r; }
    var q = {}; for (var k in v) q[k] = await dec(v[k]); return q;
  }
  return {created:o.created, states:o.states, items:async function(){ var r = []; for (var i = 0; i < o.items.length; i++) r.push([o.items[i][0], await dec(o.items[i][1])]); return r; }, restore:async function(){
    for (var i = 0; i < o.items.length; i++) {
      var k = o.items[i][0], v = await dec(o.items[i][1]); if (!/^(st|sm|meta):/.test(k) && k !== 'card') continue;
      if (k === 'card') {   // メモリーカードは、今あるセーブを残したまま混ぜる(同じ名前だけ上書き)
        var cur = await get('card') || [], by = {}; cur.concat(v).forEach(function(x){ by[x.p] = x; }); v = Object.keys(by).sort().map(function(p){ return by[p]; });
      }
      if (/^meta:/.test(k) && await get('game:' + k.slice(5))) await patch(k.slice(5), v); else await put(k, v);
    }
  }};
}
async function decode(f){ return (await openBackup(f)).items(); }
window.PS2Store = {tx:tx, raw:raw, encode:encode, decode:decode, get:get, put:put, del:del, games:games, patch:patch, canCopy:canCopy, copyIn:copyIn, gameFile:gameFile, remove:remove, sweep:sweep, inspect:inspect, list:list, saveState:saveState, backup:backup, openBackup:openBackup};
})();
