// PS2ポータブルの同期(自分の端末どうしでセーブをそろえる)
// 置き場は自分のSupabase。表 ps2_sync が索引(どのセーブの中身がどれか)、中身は非公開の置き場 ps2saves/<自分>/<中身のハッシュ>。
// 中身は上書きせず毎回新しい名前で置き、索引を書き換えてから古いほうを消す。途中で切れても、どちらかの完全なセーブが必ず残る。
// 単位(key): 場面のセーブ st:<gid>:<枠> / ゲーム内のセーブ mc:<フォルダ> / 名前・ジャケット・設定 meta:<gid>
(function(){
'use strict';
var S = window.PS2Store, URL_ = window.PS2_SYNC_URL || 'https://rafpvacsjrzulqbvvopu.supabase.co', KEY = 'sb_publishable_kzJ2XBdaOVH_ycY_sIR4Nw_l-9zpCZ8', LS = 'ps2portable-sync';
var ses = null; try { ses = JSON.parse(localStorage.getItem(LS)); } catch(e) {}
function saveSes(s){ ses = s; try { if (s) localStorage.setItem(LS, JSON.stringify(s)); else localStorage.removeItem(LS); } catch(e) {} }
var DEV = /iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android' : /Windows/.test(navigator.userAgent) ? 'PC' : 'PC・ほか';
function err(msg, kind){ var e = new Error(msg); e.kind = kind; return e; }

// ---------- 通信 ----------
async function req(path, o, ms){
  var ac = new AbortController(), t = setTimeout(function(){ ac.abort(); }, ms || 10000); o = o || {};
  try { var r = await fetch(URL_ + path, Object.assign({cache:'no-store', signal:ac.signal}, o, {headers:Object.assign({apikey:KEY}, o.headers)})); var body = o.raw && r.ok ? await r.arrayBuffer() : await r.text(); }
  catch(e) { throw err('つながりませんでした', 'net'); } finally { clearTimeout(t); }
  if (o.raw && r.ok) return {ok:true, status:r.status, data:body};
  var j = null; try { j = body ? JSON.parse(body) : null; } catch(e) {} return {ok:r.ok, status:r.status, data:j};
}
function setTokens(d, email){ saveSes({at:d.access_token, rt:d.refresh_token, exp:Date.now() + (d.expires_in || 3600) * 1000, uid:d.user.id, email:email}); }
async function login(email, pw){
  var r = await req('/auth/v1/token?grant_type=password', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({email:email, password:pw})}, 20000);
  if (!r.ok) throw err(r.status === 400 ? 'メールアドレスかパスワードが違います。' : r.status === 429 ? '回数が多すぎます。少し待ってからやり直してください。' : 'ログインできませんでした(' + r.status + ')');
  setTokens(r.data, email); state.err = '';
}
var refreshing = null;
function token(force){
  if (!ses) return Promise.reject(err('ログインしていません', 'auth'));
  if (!force && ses.exp - Date.now() > 60000) return Promise.resolve(ses.at);
  return refreshing = refreshing || (async function(){
    var was = ses, r = await req('/auth/v1/token?grant_type=refresh_token', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({refresh_token:ses.rt})}, 15000);
    if (ses !== was) throw err('ログインしていません', 'auth');
    if (r.status === 400 || r.status === 401 || r.status === 403) { saveSes(null); throw err('ログインの期限が切れました。もう一度ログインしてください', 'auth'); }   // 通信の失敗ではログインを残す
    if (!r.ok) throw err('つながりませんでした(' + r.status + ')', 'net');
    setTokens(r.data, was.email); return ses.at;
  })().finally(function(){ refreshing = null; });
}
async function api(path, o, ms){
  o = o || {}; var go = async function(f){ return req(path, Object.assign({}, o, {headers:Object.assign({Authorization:'Bearer ' + await token(f)}, o.headers)}), ms); }, r = await go(false);
  if (r.status === 401 || (r.status === 400 && r.data && /jwt|unauthorized/i.test(r.data.message + r.data.error))) r = await go(true); return r;
}
function bad(r, what){ return err(what + 'できませんでした(' + r.status + ')', r.status >= 500 || r.status === 429 ? 'net' : 'srv'); }

// ---------- 中身 ----------
async function sha(buf){ return [].map.call(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), function(x){ return (x + 256).toString(16).slice(1); }).join(''); }
async function packed(key, v){ var b = await (await S.encode([[key, v]], {app:'ps2sync'})).arrayBuffer(); return {buf:b, rev:await sha(b)}; }
function top(p){ return p.split('/')[0]; }
// この端末にあるもの全部。sig は変わったかどうかの目印、t は表示用の時刻
async function locals(){
  var out = {}, ks = await S.tx('readonly', function(s){ return s.getAllKeys(); });
  for (var i = 0; i < ks.length; i++) {
    var m = /^st:(.+):(auto|[1-6])$/.exec(ks[i]); if (!m) continue;   // 1つ前の自動保存は、端末ごとの控えなので送らない
    var c = await S.raw('sm:' + m[1] + ':' + m[2]) || await S.raw(ks[i]); if (c) out[ks[i]] = {t:c.t, sig:'' + c.t, read:S.raw.bind(null, ks[i])};
  }
  var by = {}; (await S.get('card') || []).forEach(function(f){ (by[top(f.p)] = by[top(f.p)] || []).push(f); });
  for (var d in by) {   // 日時は読み込むたびに変わるので、目印は中身だけで作る
    var fs = by[d].slice().sort(function(a, b){ return a.p < b.p ? -1 : 1; }).map(function(f){ return f.dir ? {p:f.p, dir:1} : {p:f.p, size:f.size, data:f.data}; }); if (!fs.some(function(f){ return !f.dir; })) continue;
    var key = 'mc:' + d; out[key] = {t:by[d].reduce(function(n, f){ return Math.max(n, f.t || 0); }, 0), sig:(await packed(key, fs)).rev, read:(function(x){ return function(){ return Promise.resolve(x); }; })(fs)};
  }
  var gs = await S.games();
  for (i = 0; i < gs.length; i++) {
    var g = gs[i]; if (!g.gid || out['meta:' + g.gid]) continue; var o = await S.raw('game:' + g.id), v = {}; ['title','cover','settings'].forEach(function(k){ if (o && o[k] !== undefined) v[k] = o[k]; });
    out['meta:' + g.gid] = {t:0, sig:(await packed('meta', v)).rev, empty:!Object.keys(v).length, read:(function(x){ return function(){ return Promise.resolve(x); }; })(v)};
  }
  return out;
}
async function writeLocal(key, v){   // 受け取ったものを端末に書く
  var m = /^st:(.+):([^:]+)$/.exec(key);
  if (m) {
    await S.saveState(m[1], m[2], v, m[2] === 'auto' && !!await S.raw(key)); var gs = (await S.games()).filter(function(g){ return g.gid === m[1]; }), l = await S.list(m[1]);
    if (l[0] && l[0].slot === m[2] && l[0].pic && state.thumb) for (var i = 0; i < gs.length; i++) try { await S.patch(gs[i].id, {auto:await state.thumb(l[0].pic)}); } catch(e) {}
  } else if (/^mc:/.test(key)) {
    var d = key.slice(3), now = Date.now(); v = v.map(function(f){ return f.dir ? f : Object.assign({t:now}, f); });
    await S.tx('readwrite', function(s){ var q = s.get('card'); q.onsuccess = function(){ s.put((q.result || []).filter(function(f){ return top(f.p) !== d; }).concat(v), 'card'); }; });
  } else if (/^meta:/.test(key)) {
    var gs2 = (await S.games()).filter(function(g){ return g.gid === key.slice(5); });
    for (i = 0; i < gs2.length; i++) await S.patch(gs2[i].id, {title:v.title, cover:v.cover, settings:v.settings});
  }
}

// ---------- そろえる ----------
var state = {busy:false, err:'', last:+localStorage.getItem(LS + '-last') || 0, conflicts:[], note:'', thumb:null}, stop = false, onchange = function(){};
function say(n){ state.note = n; onchange(); }
function halt(){ if (stop) throw err('', 'stop'); }
async function base(){ var b = await S.get('sync'); return b && b.uid === ses.uid ? b : {uid:ses.uid, k:{}}; }
async function mark(b, key, rev, sig){ b.k[key] = {rev:rev, sig:sig}; await S.put('sync', b); }
var Q = function(k, rev){ return '/rest/v1/ps2_sync?key=eq.' + encodeURIComponent(k) + (rev ? '&rev=eq.' + rev : ''); };
async function push(b, key, l, old){   // old: いま索引にあるはずの版(なければ新規)。違っていたら、ほかの端末が先に送っているので何もしない
  var v = await l.read(); if (!v) return false; var p = await packed(key, v), path = '/storage/v1/object/ps2saves/' + ses.uid + '/', r, J = {'Content-Type':'application/json', Prefer:'return=representation'};
  if (p.rev !== old) {
    halt(); r = await api(path + p.rev, {method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:p.buf}, 120000);
    if (!r.ok && !(r.data && (r.data.statusCode == 409 || /exist|duplicate/i.test(r.data.message + r.data.error)))) throw bad(r, '送信');
    var row = {key:key, rev:p.rev, t:l.t, size:p.buf.byteLength, dev:DEV, updated_at:new Date().toISOString()};
    r = old ? await api(Q(key, old), {method:'PATCH', headers:J, body:JSON.stringify(row)}) : await api('/rest/v1/ps2_sync', {method:'POST', headers:J, body:JSON.stringify(row)});
    if (r.status === 409 || (r.ok && !r.data.length)) return false; if (!r.ok) throw bad(r, '送信');
    if (old) api(path + old, {method:'DELETE'}).catch(function(){});
  }
  await mark(b, key, p.rev, l.sig); return true;
}
async function pull(b, row){
  halt(); var r = await api('/storage/v1/object/authenticated/ps2saves/' + ses.uid + '/' + row.rev, {raw:true}, 120000); if (!r.ok) { if (r.status === 400 || r.status === 404) return false; throw bad(r, '受信'); }   // ちょうど差し替わったところ。次の回で取る
  if (await sha(r.data) !== row.rev) throw err('受け取ったセーブが壊れていました', 'net');
  var it = (await S.decode(new Blob([r.data])))[0]; if (!it || it[0] !== row.key) throw err('受け取ったセーブを読めませんでした', 'srv');
  halt(); await writeLocal(row.key, it[1]); var l = (await locals())[row.key]; await mark(b, row.key, row.rev, l ? l.sig : ''); return true;
}
async function pass(up){   // up: 送るだけ(ゲーム中)
  var r = await api('/rest/v1/ps2_sync?select=key,rev,t,size,dev&order=key&limit=1000'); if (!r.ok) throw bad(r, '確認');
  var rem = {}, loc = await locals(), b = await base(), todo = [], con = [], got = 0, gids = {}; r.data.forEach(function(x){ rem[x.key] = x; }); (await S.games()).forEach(function(g){ if (g.gid) gids[g.gid] = 1; });
  Object.keys(Object.assign({}, rem, loc)).forEach(function(k){
    var l = loc[k], x = rem[k], o = b.k[k] || {}, lc = !!l && l.sig !== o.sig, rc = !!x && x.rev !== o.rev, m = /^(?:st:(.+):[^:]+|meta:(.+))$/.exec(k);
    if (!x) { if (l && !l.empty) todo.push([k, l]); return; }
    if (m && !gids[m[1] || m[2]] && !l) return;   // この端末に入れていないゲームの分は、入れたときに受け取る
    if (lc && !rc) todo.push([k, l, x]); else if (rc && !lc) { if (!up) todo.push([k, null, x]); } else if (lc && rc && !up) con.push([k, l, x]);
  });
  for (var i = 0; i < con.length; i++) {
    var k = con[i][0], l = con[i][1], x = con[i][2], v = await l.read();
    if (l.empty || (await packed(k, v)).rev === x.rev) { if (l.empty) todo.push([k, null, x]); else await mark(b, k, x.rev, l.sig); con[i] = null; }
    else if (/^meta:/.test(k)) { todo.push([k, l, x, 1]); con[i] = null; }
  }
  con = con.filter(Boolean);
  for (i = 0; i < todo.length; i++) {
    var d = todo[i]; halt(); say((d[1] && !d[3] ? '送信中… ' : '受信中… ') + (i + 1) + '/' + todo.length);
    if (d[3]) {   // 名前やジャケットは、なくならないように混ぜる(両方にあればこの端末のもの)
      var mine = await d[1].read(), f = await api('/storage/v1/object/authenticated/ps2saves/' + ses.uid + '/' + d[2].rev, {raw:true}, 60000); if (!f.ok) continue;
      var y = Object.assign({}, (await S.decode(new Blob([f.data])))[0][1], mine); await writeLocal(d[0], y); var n = (await locals())[d[0]]; await push(b, d[0], n, d[2].rev); got++;
    } else if (d[1]) await push(b, d[0], d[1], d[2] && d[2].rev); else if (await pull(b, d[2])) got++;
  }
  if (!up) state.conflicts = con.map(function(c){ return {key:c[0], t:c[1].t, row:c[2]}; });
  return got;
}
var running = null, again = '';
// kind: 'all' = 送って受け取る(一覧の画面だけ)、'up' = 送るだけ
function run(kind){
  if (!ses) return Promise.resolve(0);
  if (running) { if (again !== 'all') again = kind; return running; }
  stop = false; state.busy = true; state.err = ''; say('確認中…');
  var job = function(){ return pass(kind === 'up'); };
  running = (navigator.locks ? navigator.locks.request('ps2portable-sync', job) : job()).then(function(n){ state.last = Date.now(); try { localStorage.setItem(LS + '-last', state.last); } catch(e) {} return n; }, function(e){ if (e.kind !== 'stop') { state.err = e.kind === 'net' ? 'net' : e.message || String(e); if (window.PS2) PS2.log('同期 ' + (e.message || e)); } return 0; })
    .then(function(n){ running = null; state.busy = false; say(''); var a = again; again = ''; if (a && !stop && ses && !state.err) return run(a).then(function(m){ return n + m; }); return n; });
  return running;
}
// 食い違ったものの片方を選ぶ。side: 'local' / 'cloud'
async function resolve(c, side){
  var b = await base(); stop = false;
  if (side === 'cloud') { if (!await pull(b, c.row)) throw err('もう一度確認してください'); }
  else { var l = (await locals())[c.key]; if (!await push(b, c.key, l, c.row.rev)) throw err('ほかの端末が先に更新しました。もう一度確認してください'); }
  state.conflicts = state.conflicts.filter(function(x){ return x !== c; }); onchange();
}
// ゲームを始める前に呼ぶ。少し待っても終わらなければ、書き込みの区切りで止める
async function settle(ms){
  if (!running) return; var done = running; await Promise.race([done, new Promise(function(r){ setTimeout(r, ms); })]);
  if (running) { stop = true; again = ''; await Promise.race([done, new Promise(function(r){ setTimeout(r, 15000); })]); }
}
async function logout(){ stop = true; var t = ses && ses.at; saveSes(null); state.conflicts = []; state.err = ''; onchange(); if (t) req('/auth/v1/logout?scope=local', {method:'POST', headers:{Authorization:'Bearer ' + t}}).catch(function(){}); }
window.PS2Sync = {state:state, on:function(){ return !!ses; }, email:function(){ return ses ? ses.email : ''; }, dev:DEV, login:login, logout:logout, run:run, resolve:resolve, settle:settle, watch:function(f){ onchange = f; }};
})();
