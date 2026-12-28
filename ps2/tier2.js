// 何度も通る処理をまとめて作り直す「2段階目の変換」。
// エミュレーターが1ブロックずつ作った WebAssembly を読み、つながったブロックを1つの関数にまとめ、
// PS2のレジスタをメモリではなくローカル変数に置いて回す。読めない形のブロックは含めない(元の関数のまま動く)。
(function(g){
'use strict';
var ST = {28:1}, stats = g.psTier2Stats = {made:0, blocks:0, refused:{}, ms:0};
function Bail(m){ this.message = m; }
// 1オペランドの数: 数値演算
function arity(op){ if (op === 0x45 || op === 0x50) return 1; if (op >= 0x46 && op <= 0x66) return 2; if (op >= 0x67 && op <= 0x69) return 1; if (op >= 0x6a && op <= 0x78) return 2; if (op >= 0x79 && op <= 0x7b) return 1; if (op >= 0x7c && op <= 0x8a) return 2; if (op >= 0x8b && op <= 0x91) return 1; if (op >= 0x92 && op <= 0x98) return 2; if (op >= 0x99 && op <= 0x9f) return 1; if (op >= 0xa0 && op <= 0xa6) return 2; if (op >= 0xa7 && op <= 0xc4) return 1; return -1; }
var SIMD1 = {}, SIMD2 = {}, SIMD3 = {0x52:1};
[0x0f,0x10,0x11,0x12,0x13,0x14,0x4d,0x53,0x60,0x61,0x63,0x64,0x80,0x81,0x83,0x84,0xa0,0xa1,0xa3,0xa4,0xe0,0xe1,0xe3,0xec,0xed,0xef,0xf8,0xf9,0xfa,0xfb].forEach(function(x){ SIMD1[x] = 1; });
[0x0e].forEach(function(x){ SIMD2[x] = 1; });
function simdArity(s){ if (SIMD1[s]) return 1; if (SIMD3[s]) return 3; if (SIMD2[s] || (s >= 0x23 && s <= 0x4c) || (s >= 0x4e && s <= 0x51) || (s >= 0x65 && s <= 0x7b) || (s >= 0x82 && s <= 0xdc) || (s >= 0xe4 && s <= 0xeb) || (s >= 0xf0 && s <= 0xf7)) return 2; return -1; }

function parse(b){
  var p = 8, types = [], out = null;
  function u(){ var r = 0, s = 0, x; do { x = b[p++]; r += (x & 127) * Math.pow(2, s); s += 7; } while (x & 128); return r; }
  while (p < b.length) {
    var id = b[p++], n = u(), end = p + n;
    if (id === 1) { for (var c = u(); c--;) { p++; var a = []; for (var k = u(); k--;) a.push(b[p++]); var r = []; for (k = u(); k--;) r.push(b[p++]); types.push([a, r]); } }
    else if (id === 10) { u(); u(); var loc = [0x7f]; for (c = u(); c--;) { k = u(); var t = b[p++]; while (k--) loc.push(t); } out = code(b, p, end, types); out.locals = loc; }
    p = end;
  }
  return out;
}
// 文の並び(木)にする
function code(b, p, end, types){
  function u(){ var r = 0, s = 0, x; do { x = b[p++]; r += (x & 127) * Math.pow(2, s); s += 7; } while (x & 128); return r; }
  function raw(f){ var a = p; f(); return b.slice(a, p); }
  function skipLeb(){ while (b[p++] & 128); }
  function sval(r){ var v = 0, s = 0, i = 0, x; do { x = r[i++]; v |= (x & 127) << s; s += 7; } while (x & 128); if (s < 32 && (x & 64)) v |= -1 << s; return v; }
  function seq(){ // block/loop/if の中身。'end' か 'else' で戻る
    var out = [], st = [];
    function stmt(n){ if (st.length) throw new Bail('stack'); out.push(n); }
    function take(k){ if (st.length < k) throw new Bail('underflow'); return st.splice(st.length - k, k); }
    for (;;) {
      if (p >= end) throw new Bail('eof');
      var op = b[p++], n;
      if (op === 0x0b || op === 0x05) { if (st.length) throw new Bail('stack-end'); return {body:out, els:op === 5}; }
      if (op === 0x02 || op === 0x03) { if (b[p++] !== 0x40) throw new Bail('blocktype'); n = {op:op, body:seq().body}; stmt(n); }
      else if (op === 0x04) { var c = take(1); if (b[p++] !== 0x40) throw new Bail('iftype'); var a = seq(), e = a.els ? seq().body : null; stmt({op:op, k:c, body:a.body, els:e}); }
      else if (op === 0x0c) stmt({op:op, d:u()});
      else if (op === 0x0d) { var d = u(); n = {op:op, d:d, k:take(1)}; stmt(n); }
      else if (op === 0x11) { var ty = types[u()]; if (b[p++] !== 0) throw new Bail('table'); n = {op:op, ty:ty, k:take(ty[0].length + 1)}; var f = n.k[n.k.length - 1]; n.id = f.op === 0x41 ? f.v : -1; if (ty[1].length) st.push(n); else stmt(n); }
      else if (op === 0x1b) st.push({op:op, k:take(3)});
      else if (op === 0x20) st.push({op:op, i:u()});
      else if (op === 0x21) { var i = u(); stmt({op:op, i:i, k:take(1)}); }
      else if (op >= 0x28 && op <= 0x35) { var al = u(), of = u(); st.push({op:op, al:al, of:of, k:take(1)}); }
      else if (op >= 0x36 && op <= 0x3e) { al = u(); of = u(); stmt({op:op, al:al, of:of, k:take(2)}); }
      else if (op === 0x41) { var r = raw(skipLeb); st.push({op:op, raw:r, v:sval(r)}); }
      else if (op === 0x42) st.push({op:op, raw:raw(skipLeb)});
      else if (op === 0x43) { st.push({op:op, raw:b.slice(p, p + 4)}); p += 4; }
      else if (op === 0x44) { st.push({op:op, raw:b.slice(p, p + 8)}); p += 8; }
      else if (op === 0xfc) { var s = u(); if (s > 7) throw new Bail('fc' + s); st.push({op:op, s:s, k:take(1)}); }
      else if (op === 0xfd) {
        s = u();
        if (s === 0) { al = u(); of = u(); st.push({op:op, s:s, al:al, of:of, k:take(1)}); }
        else if (s === 11) { al = u(); of = u(); stmt({op:op, s:s, al:al, of:of, k:take(2)}); }
        else if (s === 12) { st.push({op:op, s:s, raw:b.slice(p, p + 16)}); p += 16; }
        else if (s === 13) { r = b.slice(p, p + 16); p += 16; st.push({op:op, s:s, raw:r, k:take(2)}); }
        else if (s >= 0x15 && s <= 0x22) { r = b.slice(p, ++p); st.push({op:op, s:s, raw:r, k:take(s === 0x17 || s === 0x1a || s === 0x1c || s === 0x1e || s === 0x20 || s === 0x22 ? 2 : 1)}); }
        else { a = simdArity(s); if (a < 0) throw new Bail('fd' + s.toString(16)); st.push({op:op, s:s, k:take(a)}); }
      } else { a = arity(op); if (a < 0) throw new Bail('op' + op.toString(16)); st.push({op:op, k:take(a)}); }
    }
  }
  var r = seq(); return {body:r.body};
}
// ctx(CPUの状態)+定数 なら、その位置
function ctx(n){ if (n.op === 0x20 && n.i === 0) return 0; if (n.op === 0x6a && n.k[0].op === 0x20 && n.k[0].i === 0 && n.k[1].op === 0x41) return n.k[1].v; return -1; }
function isMem(n){ return (n.op >= 0x28 && n.op <= 0x3e) || (n.op === 0xfd && (n.s === 0 || n.s === 11)); }
function size(n){ switch (n.op) { case 0x28: case 0x2a: case 0x36: case 0x38: return 4; case 0x29: case 0x2b: case 0x37: case 0x39: return 8; case 0x2d: case 0x2c: case 0x3a: return 1; case 0x2f: case 0x2e: case 0x3b: return 2; case 0xfd: return 16; } throw new Bail('mem' + n.op.toString(16)); }
// 使っている場所を数える
function scan(list, use){
  function ex(n){
    if (isMem(n)) { var c = ctx(n.k[0]); if (c >= 0) { var o = c + n.of, z = size(n), ok = !(o & 3) && (n.op === 0x28 || n.op === 0x36 || n.op === 0x29 || n.op === 0x37 || n.op === 0x2a || n.op === 0x38); for (var q = o & ~3; q < o + z; q += 4) { var s = use[q] || (use[q] = {i:0, f:0, x:0, w:0}); if (!ok) s.x = 1; else if (n.op === 0x2a || n.op === 0x38) s.f = 1; else s.i = 1; if (n.op >= 0x36 && n.op !== 0xfd || n.s === 11) s.w = 1; } } else ex(n.k[0]); if (n.k[1]) ex(n.k[1]); return; }
    if (n.op === 0x11) { n.k.forEach(function(a, i){ if (!(a.op === 0x20 && a.i === 0)) ex(a); }); return; }
    if (n.op === 0x20 && n.i === 0) throw new Bail('ctx');
    if (n.k) n.k.forEach(ex); if (n.body) n.body.forEach(ex); if (n.els) n.els.forEach(ex);
  }
  list.forEach(ex);
}
function uleb(o, v){ do { var x = v & 127; v = Math.floor(v / 128); o.push(v ? x | 128 : x); } while (v); }
function sleb(o, v){ for (;;) { var x = v & 127; v >>= 7; if ((v === 0 && !(x & 64)) || (v === -1 && (x & 64))) { o.push(x); return; } o.push(x | 128); } }

// blocks: [{pc, bytes}]  o: {mask, pc, exc, gpr, gprEnd, proxies}  戻り値: {bytes, used:[blocksの番号]}
g.psTier2 = function(blocks, o){
  var t = performance.now(), B = [], use = {};
  blocks.forEach(function(b, i){ try { var c = parse(b.bytes), u = {}; scan(c.body, u); c.n = i; c.pc = b.pc; B.push(c); for (var k in u) { var a = use[k] || (use[k] = {i:0, f:0, x:0, w:0}), s = u[k]; a.i |= s.i; a.f |= s.f; a.x |= s.x; a.w |= s.w; } } catch(e) { if (!(e instanceof Bail)) throw e; stats.refused[e.message] = (stats.refused[e.message] || 0) + 1; if (i === 0) B = null; } if (!B) B = []; });
  if (!B.length || B[0].n !== 0) return null;
  [o.pc, o.exc].forEach(function(k){ var a = use[k] || (use[k] = {i:1, f:0, x:0, w:0}); a.i = 1; });
  // 128ビットでも使われる場所は、4つまとめてメモリのままにする
  Object.keys(use).forEach(function(k){ if (use[k].x) for (var q = k & ~15, e = q + 16; q < e; q += 4) if (use[q]) use[q].x = 1; });
  if (use[o.pc].x || use[o.exc].x) return null;
  // ローカル変数の割り当て
  var L = [0x7f], T = {}, slots = [], zero = o.gpr;
  function newLocal(ty){ L.push(ty); return L.length - 1; }
  Object.keys(use).map(Number).sort(function(a, b){ return a - b; }).forEach(function(k){ var a = use[k]; if (a.x || (k >= zero && k < zero + 16)) return; slots.push(k); T[k] = {l:0, f:a.f && !a.i, w:a.w, k:k}; });
  if (slots.length > 220) { stats.refused.slots = (stats.refused.slots || 0) + 1; return null; }
  slots.forEach(function(k){ T[k].l = newLocal(T[k].f ? 0x7d : 0x7f); });
  var pools = {}, tmp64 = -1;
  B.forEach(function(c){ var n = {}; c.map = c.locals.map(function(ty, i){ if (!i) return 0; var q = pools[ty] || (pools[ty] = []), j = n[ty] || 0; n[ty] = j + 1; if (j >= q.length) q.push(newLocal(ty)); return q[j]; }); });
  var types = [[[0x7f], []]], tkey = {'127|':0}, out = [], map = null;
  function typeOf(ty){ var k = ty[0].join() + '|' + ty[1].join(); if (!(k in tkey)) { tkey[k] = types.length; types.push(ty); } return tkey[k]; }
  function load(s){ out.push(0x20, 0, s.f ? 0x2a : 0x28, 2); uleb(out, s.k); out.push(0x21); uleb(out, s.l); }
  function store(s){ out.push(0x20, 0, 0x20); uleb(out, s.l); out.push(s.f ? 0x38 : 0x36, 2); uleb(out, s.k); }
  function isGpr(k){ return k >= o.gpr && k < o.gprEnd; }
  function get(k){ out.push(0x20); uleb(out, T[k].l); }
  function set(k){ out.push(0x21); uleb(out, T[k].l); }
  var FC = {};
  function em(n){
    var op = n.op, i;
    if (isMem(n)) {
      var c = ctx(n.k[0]), k = c + n.of;
      if (c >= 0) {
        var z = k >= zero && k < zero + 16 && !(use[k] && use[k].x), s = T[k];
        if (z && op === 0x28) { out.push(0x41, 0); return; }
        if (z && op === 0x29) { out.push(0x42, 0); return; }
        if (z && op === 0x36) { em(n.k[1]); out.push(0x1a); return; }
        if (z && op === 0x37) { em(n.k[1]); out.push(0x1a); return; }
        if (op === 0x28 && s) { get(k); if (s.f) out.push(0xbc); return; }
        if (op === 0x2a && s) { get(k); if (!s.f) out.push(0xbe); return; }
        if (op === 0x36 && s) { em(n.k[1]); set(k); return; }
        if (op === 0x38 && s) { em(n.k[1]); if (!s.f) out.push(0xbc); set(k); return; }
        if (op === 0x29 && s && T[k + 4]) { get(k + 4); out.push(0xad, 0x42, 32, 0x86); get(k); out.push(0xad, 0x84); return; }
        if (op === 0x37 && s && T[k + 4]) { if (tmp64 < 0) tmp64 = newLocal(0x7e); em(n.k[1]); out.push(0x21); uleb(out, tmp64); out.push(0x20); uleb(out, tmp64); out.push(0xa7); set(k); out.push(0x20); uleb(out, tmp64); out.push(0x42, 32, 0x88, 0xa7); set(k + 4); return; }
        if (s || (size(n) === 8 && T[k + 4])) throw new Error('mixed'); // 半分だけローカル、は起きない
        out.push(0x20, 0); if (n.k[1]) em(n.k[1]); out.push(op); if (op === 0xfd) uleb(out, n.s); uleb(out, n.al); uleb(out, k); return;
      }
      em(n.k[0]); if (n.k[1]) em(n.k[1]); out.push(op); if (op === 0xfd) uleb(out, n.s); uleb(out, n.al); uleb(out, n.of); return;
    }
    switch (op) {
    case 0x02: case 0x03: out.push(op, 0x40); n.body.forEach(em); out.push(0x0b); return;
    case 0x04: em(n.k[0]); out.push(op, 0x40); n.body.forEach(em); if (n.els) { out.push(5); n.els.forEach(em); } out.push(0x0b); return;
    case 0x0c: out.push(op); uleb(out, n.d); return;
    case 0x0d: em(n.k[0]); out.push(op); uleb(out, n.d); return;
    case 0x11:
      n.k.forEach(em); var all = !(n.id >= 1 && n.id <= o.proxies);
      slots.forEach(function(k){ if (T[k].w && (all || !isGpr(k))) store(T[k]); });
      out.push(op); uleb(out, typeOf(n.ty)); out.push(0);
      slots.forEach(function(k){ if (all || !isGpr(k)) load(T[k]); }); return;
    case 0x20: out.push(op); uleb(out, map[n.i]); return;
    case 0x21: em(n.k[0]); out.push(op); uleb(out, map[n.i]); return;
    case 0x41: case 0x42: case 0x43: case 0x44: out.push(op); for (i = 0; i < n.raw.length; i++) out.push(n.raw[i]); return;
    case 0xfc: n.k.forEach(em); out.push(op); uleb(out, n.s); return;
    case 0xfd: if (n.k) n.k.forEach(em); out.push(op); uleb(out, n.s); if (n.raw) for (i = 0; i < n.raw.length; i++) out.push(n.raw[i]); return;
    }
    n.k.forEach(em); out.push(op);
  }
  // 組み立て: loop { 例外なら抜ける; PCで分岐; 各ブロック }
  var N = B.length, lo = Infinity, hi = 0; B.forEach(function(c){ lo = Math.min(lo, c.pc); hi = Math.max(hi, c.pc); });
  slots.forEach(function(k){ load(T[k]); });
  out.push(0x03, 0x40, 0x02, 0x40); get(o.exc); out.push(0x0d, 0);
  for (var i = 0; i < N; i++) out.push(0x02, 0x40);
  get(o.pc); out.push(0x41); sleb(out, o.mask | 0); out.push(0x71, 0x41); sleb(out, lo | 0); out.push(0x6b, 0x41, 2, 0x76, 0x0e);
  var at = {}; B.forEach(function(c, i){ at[c.pc] = i; }); uleb(out, (hi - lo) / 4 + 1); for (var a = lo; a <= hi; a += 4) uleb(out, a in at ? at[a] : N); uleb(out, N);
  B.forEach(function(c, i){ out.push(0x0b, 0x02, 0x40); map = c.map; c.body.forEach(em); out.push(0x0b, 0x0c); uleb(out, N - i); });
  out.push(0x0b, 0x0b); slots.forEach(function(k){ if (T[k].w) store(T[k]); }); out.push(0x0b);
  // モジュールにする
  var m = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
  function section(id, a){ m.push(id); uleb(m, a.length); for (var i = 0; i < a.length; i++) m.push(a[i]); }
  var s = []; uleb(s, types.length); types.forEach(function(ty){ s.push(0x60); uleb(s, ty[0].length); ty[0].forEach(function(x){ s.push(x); }); uleb(s, ty[1].length); ty[1].forEach(function(x){ s.push(x); }); }); section(1, s);
  s = [2]; function name(x){ s.push(x.length); for (var i = 0; i < x.length; i++) s.push(x.charCodeAt(i)); } name('env'); name('memory'); s.push(2, 3, 1); uleb(s, 32768); name('env'); name('fctTable'); s.push(1, 0x70, 0, 1); section(2, s);
  section(3, [1, 0]); s = [1]; name('codeGenFunc'); s.push(0, 0); section(7, s);
  var d = []; uleb(d, L.length - 1); for (i = 1; i < L.length; i++) d.push(1, L[i]);
  s = [1]; uleb(s, d.length + out.length); s = s.concat(d); for (i = 0; i < out.length; i++) s.push(out[i]); section(10, s);
  stats.made++; stats.blocks += N; stats.ms += performance.now() - t;
  return {bytes:new Uint8Array(m), used:B.map(function(c){ return c.n; })};
};
})(typeof self !== 'undefined' ? self : globalThis);
