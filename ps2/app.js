// PS2ポータブル: 一覧・メニュー・設定・画面のボタン。作りはPS1ポータブルと同じ。エミュレーターは engine.js、保存は store.js
(function(){
'use strict';
var $ = function(id){ return document.getElementById(id); }, S = window.PS2Store, Y = window.PS2Sync;
function el(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function btn(text, fn, cls){ var b = el('button', cls, text); b.onclick = fn; return b; }
function toast(t){ var e = $('toast'); e.textContent = t; e.className = 'on'; clearTimeout(toast.t); toast.t = setTimeout(function(){ e.className = ''; }, 2400); }
function when(t){ var d = new Date(t), z = function(n){ return ('0' + n).slice(-2); }; return (d.getMonth()+1) + '/' + d.getDate() + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); }
function mb(n){ return (n / 1048576).toFixed(0) + ' MB'; }
function errText(e){ return e && e.name === 'QuotaExceededError' ? '端末の空き容量が足りません。' : (e && e.message || String(e)); }

function gb(n){ return n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : mb(n); }

// ---------- 設定 ----------
var DEF = [
  {tab:'画面', items:[
    {k:'shader', n:'画面フィルター', def:'smooth', opt:[['smooth','なめらか'],['sharp','くっきり'],['crt','ブラウン管風']]},
    {k:'aspect', n:'画面の形', def:'fit', opt:[['fit','元の比率(4:3)'],['wide','ワイド(16:9)'],['stretch','画面いっぱいに伸ばす']]},
    {k:'zoom', n:'画面の大きさ', def:100, min:50, max:100, step:5, unit:'%'},
    {k:'top', n:'縦持ちでは上に寄せる', d:'下にボタンの場所を空けます', def:true},
    {k:'eco', n:'省エネ', d:'同じ絵を描き直さず、熱と電池の減りを抑えます。絵や動きがおかしいときは切ってください', def:true}
  ]},
  {tab:'速度', items:[
    {k:'ff', n:'早送りの速さ', d:'端末の力が足りないと、選んだ速さまでは出ません。早送り中は音が出ません', def:'2', opt:[['1.5','1.5倍'],['2','2倍'],['3','3倍'],['0','出せるだけ速く']]},
    {k:'fps', n:'コマ数を表示', def:false}
  ]},
  {tab:'音', items:[ {k:'volume', n:'音量', def:100, min:0, max:100, step:5, unit:'%'} ]},
  {tab:'操作', items:[
    {act:'layout', n:'ボタンの配置と大きさ', d:'縦持ちと横持ちで別々に覚えます', b:'変更する'},
    {k:'padShow', n:'画面のボタン', def:'auto', opt:[['auto','コントローラー接続中は隠す'],['on','いつも表示'],['off','表示しない']]},
    {k:'padAlpha', n:'ボタンの濃さ', def:60, min:10, max:100, step:5, unit:'%'},
    {k:'padScale', n:'ボタン全体の大きさ', def:100, min:60, max:160, step:5, unit:'%'},
    {k:'dir', n:'方向キーの形', def:'dpad', opt:[['dpad','十字キー'],['stick','スティック型']]},
    {k:'sticks', n:'アナログスティックを表示', d:'スティックで動かすゲーム用に、左右のスティックを出します', def:false},
    {k:'padStick', n:'コントローラーの左スティックを方向キーにも使う', d:'スティック専用のゲームで二重に動くときは切ってください', def:true}
  ]},
  {tab:'データ', global:true, items:[
    {act:'sync', n:'端末どうしの同期', d:'', b:'…'},
    {act:'bkMake', n:'セーブのバックアップ', d:'セーブ、ジャケット、ゲームごとの設定を1つのファイルに書き出します', b:'書き出す'},
    {act:'bkLoad', n:'バックアップから戻す', d:'同じ場所のセーブは上書きされます', b:'選ぶ'},
    {act:'space', n:'使っている容量', d:'計算中…', b:'更新'},
    {act:'offline', n:'オフラインの準備', d:'確認中…', b:'確認'},
    {act:'test', n:'動作テスト', d:'ゲームなしで、この端末で動くかを確かめます', b:'始める'},
    {act:'help', n:'ファイルを選べないとき', d:'iPhone・iPadで、押しても反応しないとき', b:'開く'},
    {act:'about', n:'このアプリについて', d:'版 ' + PS2.VER + '。エミュレーターはPlay!を使っています。自分で吸い出したディスク専用です。'}
  ]}
];
var BY = {}; DEF.forEach(function(t){ t.items.forEach(function(i){ if (i.k) BY[i.k] = i; }); });
var globalSet = {}; try { globalSet = JSON.parse(localStorage.getItem('ps2portable-settings') || (localStorage.getItem('ps2eco') === '0' ? '{"eco":false}' : '{}')); } catch(e) {}
var cur = null;   // 遊んでいる(または設定中の)ゲーム
function perGame(){ return cur && cur.settings; }
function get(k){ var p = perGame(); if (p && p[k] !== undefined) return p[k]; return globalSet[k] !== undefined ? globalSet[k] : BY[k].def; }
function put(k, v){
  if (perGame()) { cur.settings[k] = v; S.patch(cur.id, {settings:cur.settings}).catch(function(e){ toast('設定を保存できませんでした: ' + errText(e)); }); }
  else { globalSet[k] = v; try { localStorage.setItem('ps2portable-settings', JSON.stringify(globalSet)); } catch(e) {} }
  apply(k);
}
function apply(k){
  var v = get(k);
  if (k === 'aspect' || k === 'zoom' || k === 'top') layoutStage();
  if (/^pad|^dir$|^sticks$/.test(k)) drawPad();
  if (k === 'shader') $('stage').className = v;
  if (k === 'fps') $('fps').hidden = !v || !started;
  if (!started) return;
  if (k === 'volume') PS2.volume(v / 100); else if (k === 'ff' && fast) PS2.speed(+v); else if (k === 'eco') PS2.eco(v);
}

function applyAll(){ Object.keys(BY).forEach(apply); }

// ---------- 準備 ----------
PS2.ready.then(function(){ return S.sweep().catch(function(){}); }, function(e){ $('homeMsg').textContent = e.message; $('btnAdd').disabled = true; blocked = true; });
var blocked = false;
PS2.idle = function(){ return !busy && !Y.state.busy && $('sheet').hidden && $('settings').hidden; };
setInterval(function(){ $('wake').hidden = !(started && !paused && PS2.dead() && !document.hidden); }, 500);
$('wake').onclick = PS2.unlock;

// ---------- 記録 ----------
$('mLog').onclick = $('failLog').onclick = function(){ $('logText').textContent = PS2.report(); $('logCap').hidden = !PS2.running(); $('logbox').hidden = false; };
$('logClose').onclick = function(){ $('logbox').hidden = true; };
$('logCopy').onclick = function(){ navigator.clipboard.writeText($('logText').textContent).then(function(){ toast('コピーしました'); }, function(){ toast('文字を長押しして選んでください'); }); };
$('logCap').onclick = async function(){ var b = this; b.disabled = true; b.textContent = '記録中…'; try { save(new File([await PS2.capture()], 'ps2-gamen.zip', {type:'application/zip'}), true); } catch(e) { toast('保存できませんでした: ' + errText(e)); } b.disabled = false; b.textContent = '画面データを保存'; };
function save(f, plain){
  if (!plain && navigator.canShare && navigator.canShare({files:[f]})) return navigator.share({files:[f]}).catch(function(){});
  var a = el('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(a.href); }, 120000);
}

// ---------- ホーム ----------
var urls = [], SIZES = ['104px','138px','190px'], sizeI = +(localStorage.getItem('ps2portable-size') || 1), sort = localStorage.getItem('ps2portable-sort') || 'last', busy = false;
function pic(blob){ var u = URL.createObjectURL(blob); urls.push(u); return u; }
function titleOf(g){ return g.title || g.name.replace(/\.[^.]+$/, ''); }
async function drawHome(){
  var a; try { a = await S.games(); } catch(e) { $('homeMsg').textContent = '一覧を読めませんでした。' + errText(e); return; }
  a.sort(sort === 'name' ? function(x, y){ return titleOf(x).localeCompare(titleOf(y), 'ja'); } : function(x, y){ return (y.last || y.added) - (x.last || x.added); });
  urls.forEach(URL.revokeObjectURL); urls = [];
  document.documentElement.style.setProperty('--case', SIZES[sizeI] || SIZES[1]);
  document.querySelectorAll('.tabs button').forEach(function(b){ b.setAttribute('aria-selected', b.dataset.sort === sort); });
  $('empty').hidden = !!a.length || busy; $('grid').textContent = '';
  a.forEach(function(g){
    var c = el('div', 'cd'), o = el('button', 'open'), k = el('span', 'case'), t = titleOf(g), art = g.cover || g.auto; c.dataset.id = g.id;
    if (art) { var i = el('img'); i.src = pic(art); i.alt = ''; k.append(i); } else k.append(el('span', 'blank', t));
    if (g.store === 'link') k.append(el('span', 'num', 'ファイル外'));
    o.append(k, el('span', 't', t)); o.onclick = function(){ tapGame(g); };
    var more = btn('⋯', function(){ sheetGame(g); }, 'more'); more.setAttribute('aria-label', t + ' のメニュー');
    c.append(o, more); $('grid').append(c);
  });
}
async function thumb(blob){   // ジャケット用に小さくする(縦横の比はそのまま)
  var u = URL.createObjectURL(blob), im = new Image();
  try {
    await new Promise(function(r, j){ im.onload = r; im.onerror = function(){ j(new Error('画像を読めませんでした')); }; im.src = u; });
    var z = Math.min(1, 720 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * z); c.height = Math.round(im.naturalHeight * z);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return await new Promise(function(r){ c.toBlob(r, 'image/jpeg', .88); });
  } finally { URL.revokeObjectURL(u); }
}
document.querySelectorAll('.tabs button').forEach(function(b){ b.onclick = function(){ sort = b.dataset.sort; localStorage.setItem('ps2portable-sort', sort); drawHome(); }; });
$('btnSize').onclick = function(){ sizeI = (sizeI + 1) % 3; localStorage.setItem('ps2portable-size', sizeI); drawHome(); };
$('btnSettings').onclick = function(){ cur = null; openSettings(); };

// ---------- ゲームの追加 ----------
var pickT = 0;
function pick(id){ clearTimeout(pickT); pickT = setTimeout(function(){ if (!busy) $('homeMsg').textContent = 'ファイルを待っています…\n大きいファイルは、選んでからここに出るまで数分かかることがあります。'; }, 1500); $(id).value = ''; $(id).click(); }
$('btnAdd').onclick = function(){ if (busy) { if (copying && confirm('追加を中止しますか?')) copying.stop(); return; } pick('addFile'); };
['addFile','addFile2','addDir'].forEach(function(id){
  $(id).onchange = function(){ clearTimeout(pickT); addGames([].slice.call($(id).files)); };
  $(id).addEventListener('cancel', function(){ clearTimeout(pickT); if (!busy) $('homeMsg').textContent = ''; });
});
// iPadでは「ファイル」から引っぱってきて放しても追加できる
['dragover','drop'].forEach(function(n){ window.addEventListener(n, function(e){ e.preventDefault(); if (n === 'drop' && !$('home').hidden && e.dataTransfer.files[0]) addGames([].slice.call(e.dataTransfer.files)); }); });
function help(){
  $('settings').hidden = true;
  sheet([el('h2', '', 'ファイルを選べないとき'), el('p', '', 'ファイルが薄く表示されて押せない、押しても反応しないときは、上から順に試してください。'),
    btn('別の画面で選ぶ', function(){ closeSheet(); pick('addFile2'); }), btn('フォルダごと選ぶ', function(){ closeSheet(); pick('addDir'); }),
    el('p', '', '「フォルダごと選ぶ」は、ゲームのファイルだけを入れたフォルダを作って、それを開きます。\nファイルに雲のマークが付いていたら、まだ端末に入っていません。「ファイル」アプリで長押しして「今すぐダウンロード」を選んでください。\n「ファイル」アプリを横に並べて、ゲームをこの画面まで引っぱってきても追加できます。'), btn('閉じる', closeSheet)]);
}
$('btnHelp').onclick = help;
var copying = null, wakeLock = null;
async function addGames(fs){
  if (busy || blocked) return; if (!fs.length) { $('homeMsg').textContent = 'ファイルを受け取れませんでした。'; return; }
  busy = true; $('empty').hidden = true; var done = 0, bad = [], big = [], many = fs.length;
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch(x) {}
  try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch(x) {}   // 写している間に画面が消えないようにする
  fs.sort(function(a, b){ return b.size - a.size; });
  for (var i = 0; i < Math.min(many, 40); i++) {
    var f = fs[i], id = f.name + '|' + f.size, name = '';
    try {
      $('homeMsg').textContent = '確認しています… ' + f.name;
      var k; try { k = await S.inspect(f); } catch(x) { throw new Error('ファイルを読めませんでした。iCloudなどに置いてある場合は、先に端末の中へ保存してください。'); }
      if (k.kind === 'zip' || k.kind === '7z') throw new Error('zipや7zは、展開してから追加してください。');
      if (!k.kind) { if (many > 1) continue; throw new Error('PS2のディスクのファイルではないようです(中身を確認しました)。'); }
      if (k.ps2 === false) throw new Error('PS2のゲームが入っていないディスクのようです。');
      var g = {id:id, name:f.name, size:f.size, kind:k.kind, gid:k.gid || undefined, added:Date.now()}, q = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {}, have = await S.get('game:' + id);
      if (have && have.store === 'opfs') { var okay = await S.gameFile(have).then(function(){ return true; }, function(){ return false; }); if (okay) { bad.push(f.name + ': もう追加してあります。'); continue; } }
      if (!S.canCopy() || (q.quota && q.quota - q.usage < f.size * 1.02)) { big.push(g); continue; }
      name = 'g' + Date.now(); var t0 = Date.now();
      copying = S.copyIn(f, name, function(p){ var s = (Date.now() - t0) / 1000, r = p > .02 && s > 3 ? s / p * (1 - p) : 0; $('homeMsg').textContent = '追加しています… ' + Math.floor(p * 100) + '%' + (r > 5 ? '(あと約' + (r > 90 ? Math.round(r / 60) + '分' : Math.ceil(r / 5) * 5 + '秒') + ')' : '') + '\n' + f.name + '\n終わるまで、この画面を開いたままにしてください。'; });
      $('btnAdd').textContent = '中止';
      try { await copying; } catch(x) { if (x.full) { big.push(g); continue; } throw x; }
      g.store = 'opfs'; g.file = name; await addInfo(g, have); done++;
    } catch(x) { bad.push(f.name + ': ' + errText(x)); }
    finally { copying = null; $('btnAdd').textContent = 'ゲームを追加'; }
  }
  if (wakeLock) wakeLock.release().catch(function(){}); wakeLock = null; busy = false;
  if (!done && !bad.length && !big.length) bad.push('PS2のディスクのファイルが見つかりませんでした。');
  if (done) setTimeout(syncNow, 0);
  $('homeMsg').textContent = bad.length ? '追加できなかったファイルがあります。\n' + bad.join('\n') : ''; if (done) toast(done + '本追加しました'); drawHome();
  if (big.length) sheet([el('h2', '', '端末に入りきりません'), el('p', '', big.map(function(g){ return titleOf(g) + '(' + gb(g.size) + ')'; }).join('\n') + '\n\n空き容量が足りないため、ゲームをアプリの中に入れられませんでした。空きを作ってからもう一度追加するか、中に入れずに一覧へ並べることもできます。その場合は、遊ぶたびに同じファイルを選びます。'),
    btn('中に入れずに並べる', async function(){ for (var i = 0; i < big.length; i++) { var h = await S.get('game:' + big[i].id); big[i].store = 'link'; await addInfo(big[i], h); } closeSheet(); drawHome(); }, 'pri'), btn('やめる', closeSheet)]);
}
async function addInfo(g, have){   // 前に付けた名前やジャケット、前の版のセーブを引き継ぐ
  var m = have || await S.get('meta:' + g.id) || {}; ['title','cover','settings','auto','last'].forEach(function(k){ if (m[k] !== undefined) g[k] = m[k]; });
  if (g.gid && !g.auto) try { var l = await S.list(g.gid); if (l[0] && l[0].pic) g.auto = await thumb(l[0].pic); } catch(e) {}
  await S.put('game:' + g.id, g); await S.del('meta:' + g.id);
}

// ---------- ゲームごとのシート ----------
function closeSheet(){ $('sheet').hidden = true; }
$('sheet').onclick = function(e){ if (e.target === $('sheet')) closeSheet(); };
function sheet(nodes){ nodes = nodes.filter(Boolean); var c = $('sheet').firstElementChild; c.textContent = ''; c.append.apply(c, nodes); $('sheet').hidden = false; c.scrollTop = 0; }
async function tapGame(g){
  if (busy) return toast('追加が終わるまで待ってください'); if (blocked || tapGame.wait) return; PS2.unlock();
  if (Y.state.busy) {   // 新しいセーブが届いている途中なら、少しだけ待つ
    tapGame.wait = true; sheet([el('h2', '', titleOf(g)), el('p', '', '新しいセーブを確認しています…')]); try { await Y.settle(4000); } finally { tapGame.wait = false; } closeSheet();
    g = await S.get('game:' + g.id) || g;
  }
  if (g.gid && Y.state.conflicts.some(function(c){ return c.key.indexOf('st:' + g.gid + ':') === 0 || /^mc:/.test(c.key); })) return sheetConflict();
  var s = g.gid ? await S.list(g.gid).catch(function(){ return []; }) : [];
  if (!s.length && g.store !== 'link') return launch(g, null);
  sheet([el('h2', '', titleOf(g)), g.store === 'link' && el('p', '', 'このゲームは中に入れていないので、押したあとに「' + g.name + '」を選んでください。'),
    s[0] && btn('続きから(' + when(s[0].t) + ')', function(){ launch(g, s[0].slot); }, 'pri'), btn('最初から起動', function(){ launch(g, null); }), btn('閉じる', closeSheet)]);
}
async function sheetGame(g){
  g = await S.get('game:' + g.id); if (!g) return; var again = function(){ sheetGame(g); drawHome(); };
  sheet([el('h2', '', titleOf(g)), el('p', '', g.name + ' / ' + gb(g.size) + (g.gid ? ' / ' + g.gid : '') + (g.store === 'link' ? '\n中に入れていないゲーム(遊ぶたびにファイルを選びます)' : '')),
    btn('このゲームの設定', function(){ closeSheet(); cur = g; openSettings(); }),
    btn('ジャケット画像を選ぶ', function(){ $('coverFile').onchange = async function(e){ var f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await S.patch(g.id, {cover:await thumb(f)}); again(); } catch(x) { toast(errText(x)); } }; $('coverFile').click(); }),
    g.cover && btn('画像を外す(ゲームの場面に戻す)', async function(){ await S.patch(g.id, {cover:undefined}); again(); }),
    btn('名前を変える', function(){
      var i = el('input'); i.type = 'text'; i.value = titleOf(g); i.setAttribute('aria-label', '名前');
      sheet([el('h2', '', '名前を変える'), i, btn('決定', async function(){ await S.patch(g.id, {title:i.value.trim() || undefined}); closeSheet(); drawHome(); }, 'pri'), btn('やめる', closeSheet)]); i.focus();
    }),
    btn('ゲームを削除', async function(){ if (!confirm('「' + titleOf(g) + '」を削除しますか?\n(セーブは消えません)')) return; try { await S.remove(g); closeSheet(); drawHome(); } catch(e) { toast('削除できませんでした。' + errText(e)); } }, 'warn'), btn('閉じる', closeSheet)]);
}

// ---------- 同期 ----------
Y.state.thumb = thumb;
function syncText(){
  var s = Y.state; if (!Y.on()) return s.err && s.err !== 'net' ? s.err : '';
  if (s.busy) return '同期: ' + (s.note || '確認中…'); if (s.conflicts.length) return '同期: どちらのセーブを残すか選んでください(' + s.conflicts.length + '件)';
  if (s.err === 'net') return '同期: つながりません。次につながったときに送ります'; if (s.err) return '同期: ' + s.err; return s.last ? '同期済み ' + when(s.last) : '';
}
Y.watch(function(){ var e = $('syncMsg'), t = syncText(); e.textContent = t; e.hidden = !t; e.disabled = Y.state.busy; if (!$('settings').hidden && syncText.row && syncText.row.isConnected) syncText.row.textContent = t || syncText.def; });
$('syncMsg').onclick = function(){ if (!Y.on()) sheetLogin(); else if (Y.state.conflicts.length) sheetConflict(); else syncNow(); };
async function syncNow(){
  if (!Y.on() || started || $('home').hidden) return; var n = await Y.run('all'); if (started || $('home').hidden) return;
  if (n) drawHome(); if (Y.state.conflicts.length && !busy && $('sheet').hidden && $('settings').hidden) sheetConflict();
}
function syncUp(){ if (Y.on() && !testRun) return Y.run('up'); }
document.addEventListener('visibilitychange', function(){ if (!document.hidden && !started && !busy && (Date.now() - Y.state.last > 30000 || Y.state.err === 'net')) syncNow(); });
window.addEventListener('online', function(){ if (started) syncUp(); else syncNow(); });
function sheetLogin(){
  var f = el('form'), m = el('input'), p = el('input'), msg = el('p', 'bad'), go = btn('ログイン', null, 'pri'); f.className = 'login';
  m.type = 'email'; m.autocomplete = 'username'; m.placeholder = 'メールアドレス'; m.setAttribute('aria-label', 'メールアドレス'); m.required = true; m.value = Y.email();
  p.type = 'password'; p.autocomplete = 'current-password'; p.placeholder = 'パスワード'; p.setAttribute('aria-label', 'パスワード'); p.required = true; go.type = 'submit'; msg.setAttribute('role', 'alert');
  f.append(m, p, go); f.onsubmit = async function(e){
    e.preventDefault(); go.disabled = true; go.textContent = 'ログイン中…'; msg.textContent = '';
    try { await Y.login(m.value.trim(), p.value); } catch(x) { msg.textContent = x.kind === 'net' ? 'つながりませんでした。ネット接続を確認してください。' : errText(x); go.disabled = false; go.textContent = 'ログイン'; return; }
    p.value = ''; closeSheet(); $('settings').hidden = true; drawHome(); toast('ログインしました'); syncNow();
  };
  sheet([el('h2', '', '端末どうしの同期'), el('p', '', '任務指令と同じメールアドレスとパスワードでログインします。セーブ、ジャケット、ゲームごとの設定が、ログインした端末どうしで自動でそろいます。ゲーム本体は、端末ごとに追加してください。'), f, msg, btn('やめる', closeSheet)]);
}
function slotName(k){ if (/^mc:/.test(k)) return 'ゲーム内のセーブ'; var s = k.split(':').pop(); return s === 'auto' ? '自動保存' : 'セーブ ' + s; }
async function sheetConflict(){   // 両方の端末で進めていたとき、どちらを残すか選ぶ
  var c = Y.state.conflicts[0]; if (!c) { closeSheet(); drawHome(); return syncNow(); }
  var gs = await S.games().catch(function(){ return []; }), g = gs.filter(function(x){ return c.key.indexOf('st:' + x.gid + ':') === 0; })[0], n = Y.state.conflicts.length, mc = /^mc:/.test(c.key), newer = c.row.t > c.t ? 'cloud' : 'local';
  var act = async function(list, side){
    $('sheet').querySelectorAll('button').forEach(function(b){ b.disabled = true; });
    try { for (var i = 0; i < list.length; i++) await Y.resolve(list[i], side || (list[i].row.t > list[i].t ? 'cloud' : 'local')); }
    catch(e) { closeSheet(); toast('そろえられませんでした: ' + errText(e)); drawHome(); return syncNow(); }
    sheetConflict();
  };
  sheet([el('h2', '', 'どちらのセーブを残す?'), el('p', '', (g ? titleOf(g) + '\n' : '') + slotName(c.key) + (mc ? '(' + c.key.slice(3) + ')' : '') + 'が、2つの端末で別々に進んでいます。選ばなかったほうは' + (/:auto$/.test(c.key) ? '消えます(この端末の分だけは「1つ前の自動保存」に残ります)。' : '消えます。')),
    btn('この端末のセーブ(' + when(c.t) + ')' + (newer === 'local' ? ' 新しい' : ''), function(){ act([c], 'local'); }, newer === 'local' ? 'pri' : ''),
    btn((c.row.dev === Y.dev ? 'もう1台の' + c.row.dev : c.row.dev || 'ほかの端末') + 'のセーブ(' + when(c.row.t) + ')' + (newer === 'cloud' ? ' 新しい' : ''), function(){ act([c], 'cloud'); }, newer === 'cloud' ? 'pri' : ''),
    n > 1 && btn('残り' + n + '件を、全部新しいほうにする', function(){ act(Y.state.conflicts.slice()); }), btn('あとで決める', closeSheet)]);
}

// ---------- 起動 ----------
var started = false, paused = false, fast = false, rotated = false, leaving = false, testRun = false;
function fail(t){ if (leaving) return; $('loading').hidden = false; $('loadText').textContent = t; document.querySelector('.disc').hidden = true; $('failBar').hidden = false; $('pad').hidden = true; $('fps').hidden = true; }
$('failBack').onclick = function(){ leaving = true; location.reload(); };
function askFile(g){
  return new Promise(function(ok, ng){
    var i = $('linkFile'); i.value = ''; i.onchange = function(){ var f = i.files[0]; if (!f) return ng(new Error('')); if (f.size !== g.size) return ng(new Error('違うファイルのようです。「' + g.name + '」を選んでください。')); ok(f); };
    i.oncancel = function(){ ng(new Error('')); }; i.click();
  });
}
async function launch(g, slot, test){
  if (busy) return; PS2.unlock(); var f = test;
  if (!f && g.store === 'link') try { f = await askFile(g); } catch(e) { if (e.message) toast(e.message); return; }
  busy = true; closeSheet(); cur = g; testRun = !!test;
  $('home').hidden = true; $('play').hidden = false; $('loadText').textContent = titleOf(g) + '\n読み込み中…'; apply('shader'); layoutStage(); drawPad();
  try {
    if (!f) f = await S.gameFile(g);
    var rec = slot ? await S.get('st:' + g.gid + ':' + slot) : null; if (slot && !rec) throw new Error('セーブが見つかりません。');
    if (!testRun) S.patch(g.id, {last:Date.now()}).catch(function(){});
    await PS2.start(f, g.kind, {name:g.name, test:testRun, eco:get('eco'), volume:get('volume') / 100, fail:fail,
      stage:function(t){ $('loadText').textContent = titleOf(g) + '\n' + t; },
      tick:function(v){ $('fps').textContent = v.toFixed(0) + ' コマ/秒'; }, card:function(){ toast('ゲーム内のセーブを保存しました'); },
      started:async function(){
        started = true; busy = false; if (!testRun && cur.gid !== PS2.gameId()) { cur.gid = PS2.gameId(); S.patch(g.id, {gid:cur.gid}).catch(function(){}); }
        drawPad(); layoutStage(); $('fps').hidden = !(get('fps') || testRun); $('outputCanvas').focus();
        if (rec) { $('loadText').textContent = titleOf(g) + '\n続きを読み込み中…'; try { await PS2.load(rec.data); } catch(e) { toast('続きから再開できませんでした: ' + errText(e)); } rec = null; }
        $('loading').hidden = true;
      }});
  } catch(e) { fail(errText(e)); }
}

// ---------- 画面の大きさ ----------
function safe(){ var c = getComputedStyle(document.documentElement), p = el('div'); p.style.cssText = 'position:fixed;visibility:hidden;padding:var(--st) var(--sr) var(--sb) var(--sl)'; document.body.append(p); c = getComputedStyle(p); var r = {t:parseFloat(c.paddingTop), r:parseFloat(c.paddingRight), b:parseFloat(c.paddingBottom), l:parseFloat(c.paddingLeft)}; p.remove(); return r; }
function layoutStage(){
  if ($('play').hidden) return;
  var W = innerWidth, H = innerHeight, s = safe(), port = H > W, top = port && get('top'), aw = W - (port ? 0 : s.l + s.r), ah = H - (port ? s.t : 0), a = get('aspect'), z = get('zoom') / 100, r = a === 'wide' ? 16 / 9 : 4 / 3, w = Math.min(aw, ah * r), h = w / r, st = $('stage').style;
  if (a === 'stretch') { w = aw; h = port ? Math.min(ah, H * .5) : ah; }
  w *= z; h *= z; st.width = w + 'px'; st.height = h + 'px'; st.left = (W - w) / 2 + 'px'; st.top = (top ? s.t : (port ? s.t : 0) + (ah - h) / 2) + 'px';
}
var rz; function onResize(){ clearTimeout(rz); rz = setTimeout(function(){ layoutStage(); drawPad(); }, 120); }
window.addEventListener('resize', onResize); window.addEventListener('orientationchange', onResize);

// ---------- 画面のボタン ----------
var SHAPES = {cross:'M5 5L19 19M19 5L5 19', square:'M5 5H19V19H5Z', circle:'M12 4A8 8 0 1 1 11.99 4Z', tri:'M12 4L21 19H3Z'};
var BT = {
  dir:{n:'方向キー', s:2.7},
  tri:{n:'△', id:'KeyS', g:'tri', s:1, face:[0,-1]}, circle:{n:'○', id:'KeyX', g:'circle', s:1, face:[1,0]}, cross:{n:'×', id:'KeyZ', g:'cross', s:1, face:[0,1]}, square:{n:'□', id:'KeyA', g:'square', s:1, face:[-1,0]},
  l1:{n:'L1', id:'Key1', w:1.35, s:.72, t:'L1', side:-1, row:1}, l2:{n:'L2', id:'Key2', w:1.35, s:.72, t:'L2', side:-1, row:2},
  r1:{n:'R1', id:'Key8', w:1.35, s:.72, t:'R1', side:1, row:1}, r2:{n:'R2', id:'Key9', w:1.35, s:.72, t:'R2', side:1, row:2},
  select:{n:'SELECT', id:'Backspace', w:1.35, s:.56, t:'SELECT', mid:-1}, start:{n:'START', id:'Enter', w:1.35, s:.56, t:'START', mid:1},
  ls:{n:'左スティック', ax:0, s:1.7, st:-1}, rs:{n:'右スティック', ax:2, s:1.7, st:1},
  l3:{n:'L3', id:'Key3', s:.62, t:'L3', in3:-1, hide:true}, r3:{n:'R3', id:'Key0', s:.62, t:'R3', in3:1, hide:true},
  ff:{n:'早送り', act:'ff', s:.68, t:'▶▶', hide:true}, menu:{n:'メニュー', act:'menu', s:.68, t:'≡'}
};
var DK = {4:'ArrowUp', 5:'ArrowDown', 6:'ArrowLeft', 7:'ArrowRight'};
var lay = {}, nodes = {}, editing = false, sel = '', touches = new Map(), held = {};
try { lay = JSON.parse(localStorage.getItem('ps2portable-layout') || '{}'); } catch(e) {}
function ori(){ return innerHeight > innerWidth ? 'p' : 'l'; }
function unit(){ return Math.max(44, Math.min(76, Math.min(innerWidth, innerHeight) * .145)); }
function place(k){   // 中心の位置と大きさ
  var W = innerWidth, H = innerHeight, u = unit(), s = safe(), b = BT[k], o = (lay[ori()] || {})[k] || {}, port = H > W, base = H - s.b - (port ? u * 1.2 : u * .1), x, y;
  if (k === 'dir') { x = s.l + u * 1.65; y = base - u * 1.65; }
  else if (b.face) { x = W - s.r - u * 1.7 + b.face[0] * u * 1.02; y = base - u * 1.65 + b.face[1] * u * 1.02; }
  else if (b.side) { x = b.side < 0 ? s.l + u * .95 : W - s.r - u * .95; y = Math.max(s.t + u * (1.5 + (2 - b.row) * .92), base - u * 3.75 - (b.row - 1) * u * .92); }
  else if (b.st) { if (port) { x = W / 2 + b.st * u * .86; y = base - u * 4.45; } else { x = W / 2 + b.st * Math.max(u, Math.min(u * 2.1, W / 2 - s.l - u * 4.1)); y = base - u * 1.75; } }
  else if (b.in3) { x = W / 2 + b.in3 * u * .85; y = port ? base - u * 5.7 : base - u * 3; }
  else if (b.mid) { x = W / 2 + b.mid * u * .85; y = H - s.b - u * .55; }
  else if (k === 'menu') { x = s.l + u * .55; y = port && get('top') ? base - u * 5.75 : s.t + u * .55; if (port) y = Math.max(y, s.t + u * .55); }
  else { x = W - s.r - u * .55; y = port && get('top') ? base - u * 5.75 : s.t + u * .55; }
  if (o.x != null) { x = o.x * W; y = o.y * H; }
  var z = (o.s || 1) * get('padScale') / 100, h = u * b.s * z, w = u * (b.w || b.s) * z;
  return {x:Math.max(w/2, Math.min(W - w/2, x)), y:Math.max(h/2, Math.min(H - h/2, y)), w:w, h:h, off:o.off != null ? o.off : b.st ? !get('sticks') : !!b.hide};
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
    } else if (b.ax != null) { e.classList.add('stick'); e.append(el('i')); }
    else if (b.g) e.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + SHAPES[b.g] + '"/></svg>';
    else e.textContent = b.t;
    if (editing && k === sel) e.classList.add('sel');
    nodes[k] = {e:e, p:p}; root.append(e);
  });
}
function hit(x, y){   // 指の位置から、押しているボタンの集まりを返す。少し外れても反応させる
  var out = [], best = null, bd = 1e9;
  for (var k in nodes) {
    var p = nodes[k].p, dx = x - p.x, dy = y - p.y;
    if (k === 'dir' || BT[k].ax != null) continue;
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
  var ax = {}; touches.forEach(function(t){ if (t.stick) { if (nodes[t.stick]) ax[t.stick] = t; } else if (t.dir) { dt = t; dirs(t.x, t.y).forEach(function(d){ now[DK[d]] = 1; }); } else t.keys.forEach(function(k){ if (BT[k].id != null) now[BT[k].id] = 1; act[k] = 1; }); });
  for (var i in held) if (!now[i]) PS2.key(i, 0);
  for (var j in now) if (!held[j]) PS2.key(j, 1);
  held = now;
  for (var k in nodes) {
    if (BT[k].ax != null) {
      var q = nodes[k].p, h = ax[k], hx = h ? h.x - q.x : 0, hy = h ? h.y - q.y : 0, len = Math.max(1, Math.hypot(hx, hy) / (q.w * .42)); hx /= len; hy /= len; nodes[k].e.classList.toggle('on2', !!h);
      nodes[k].e.firstChild.style.transform = 'translate(' + hx * .65 + 'px,' + hy * .65 + 'px)'; sendAxis(BT[k].ax, hx / (q.w * .42), hy / (q.w * .42)); continue;
    }
    if (k !== 'dir') { nodes[k].e.classList.toggle('on', !!act[k] || (k === 'ff' && fast)); continue; }
    nodes[k].e.querySelectorAll('path').forEach(function(q){ q.classList.toggle('on', !!now[DK[q.dataset.d]]); });
    var st = nodes[k].e.querySelector('i'); if (st) { var p = nodes[k].p, vx = dt ? dt.x - p.x : 0, vy = dt ? dt.y - p.y : 0, m = Math.max(1, Math.hypot(vx, vy) / (p.w * .27)); st.style.transform = 'translate(' + vx / m + 'px,' + vy / m + 'px)'; }
  }
}
var axv = {}; function sendAxis(i, x, y){ [x, y].forEach(function(v, n){ v = Math.round(v * 100) / 100; if ((axv[i+n] || 0) !== v) { axv[i+n] = v; PS2.axis(i+n, v); } }); }
function releaseAll(){ touches.clear(); update(); }
var pad = $('pad');
pad.addEventListener('pointerdown', function(e){
  e.preventDefault(); if (editing) return editDown(e); if (paused || !started) return;
  try { pad.setPointerCapture(e.pointerId); } catch(x) {}
  var t = {x:e.clientX, y:e.clientY, keys:[], dir:false}, d = nodes.dir && nodes.dir.p, near = function(p, z){ return p && Math.hypot(t.x - p.x, t.y - p.y) < p.w * z; };
  t.keys = hit(t.x, t.y); if (!t.keys.length) ['ls', 'rs'].forEach(function(k){ if (nodes[k] && near(nodes[k].p, .62)) t.stick = k; }); if (!t.keys.length && !t.stick && near(d, .68)) t.dir = true;
  touches.set(e.pointerId, t); update();
});
pad.addEventListener('pointermove', function(e){ if (editing) return editMove(e); var t = touches.get(e.pointerId); if (!t) return; t.x = e.clientX; t.y = e.clientY; if (!t.dir && !t.stick) t.keys = hit(t.x, t.y).filter(function(k){ return !BT[k].act || t.keys.indexOf(k) >= 0; }); update(); });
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
function saveLay(){ try { localStorage.setItem('ps2portable-layout', JSON.stringify(lay)); } catch(e) {} }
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
  if (started) { $('menu').hidden = false; drawPad(); } else { $('play').hidden = true; $('loading').hidden = false; $('home').hidden = false; openSettings('操作'); }
};
function openEditor(){
  $('settings').hidden = $('menu').hidden = true; editing = true; sel = ''; $('home').hidden = true; $('play').hidden = false; if (!started) $('loading').hidden = true;
  $('play').classList.add('editing'); $('editor').hidden = false; layoutStage(); drawPad(); editUI();
}

// ---------- 外付けコントローラー ----------
var GP = {0:'KeyZ', 1:'KeyX', 2:'KeyA', 3:'KeyS', 4:'Key1', 5:'Key8', 6:'Key2', 7:'Key9', 8:'Backspace', 9:'Enter', 10:'Key3', 11:'Key0', 12:'ArrowUp', 13:'ArrowDown', 14:'ArrowLeft', 15:'ArrowRight'}, gh = {}, gn = 0;
setInterval(function(){
  if (!started || document.hidden || !navigator.getGamepads) return; if (gn > 0) { gn--; return; }
  var g = [].filter.call(navigator.getGamepads(), Boolean)[0], now = {}; if (!g) { gn = 60; if (!Object.keys(gh).length) return; }   // つないでいない間は、たまに見るだけ
  if (g && !paused) {
    for (var i in GP) if (g.buttons[i] && g.buttons[i].pressed) now[GP[i]] = 1;
    var z = function(v){ return Math.abs(v || 0) < .12 ? 0 : v; }, x = z(g.axes[0]), y = z(g.axes[1]);
    if (get('padStick')) { if (x < -.5) now.ArrowLeft = 1; if (x > .5) now.ArrowRight = 1; if (y < -.5) now.ArrowUp = 1; if (y > .5) now.ArrowDown = 1; }
    if (!touches.size) { sendAxis(0, x, y); sendAxis(2, z(g.axes[2]), z(g.axes[3])); }
  }
  for (var a in gh) if (!now[a]) PS2.key(a, 0); for (var b in now) if (!gh[b]) PS2.key(b, 1); gh = now;
}, 16);

// ---------- セーブ ----------
async function store(slot, shot){
  var d = await PS2.take(), g = PS2.gameId(); await S.saveState(g, slot, {data:d, pic:shot, t:Date.now(), v:PS2.VER, f:cur.id}, slot === 'auto' && !rotated);
  if (slot === 'auto') rotated = true;
  try { await S.patch(cur.id, {auto:await thumb(shot)}); } catch(e) {}
}
async function loadSlot(slot){ var v = await S.get('st:' + PS2.gameId() + ':' + slot); if (!v) throw new Error('セーブがありません'); await PS2.load(v.data); }
async function autoSave(){
  if (!started || testRun || PS2.played() < 20000) return true;
  try { await store('auto', snap || await PS2.shot(480)); return true; } catch(e) { PS2.log('ERROR 自動保存 ' + errText(e)); return false; }
}
var snap = null, hiding = null;
document.addEventListener('visibilitychange', function(){
  if (!started || leaving) return; releaseAll();
  if (document.hidden) { if (!paused) PS2.pause(true); PS2.saveCard().catch(function(){}); if (!hiding && !$('play').hidden) hiding = autoSave().then(syncUp).finally(function(){ hiding = null; }); }
  else if (!paused) PS2.pause(false);
});
window.addEventListener('pagehide', function(){ if (started) PS2.saveCard().catch(function(){}); });

// ---------- ゲーム中のメニュー ----------
async function openMenu(){
  if (!started || paused || openMenu.busy || !$('loading').hidden) return; openMenu.busy = true; releaseAll();
  try { snap = await PS2.shot(480); } catch(e) { snap = null; }
  PS2.pause(true); paused = true; openMenu.busy = false; $('mFast').textContent = '早送り: ' + (fast ? '入' : '切'); $('mExit').textContent = testRun ? '終了' : '保存して終了';
  $('menu').hidden = false; $('menu').scrollTop = 0; drawSlots();
}
function closeMenu(){ $('menu').hidden = true; snap = null; paused = false; PS2.pause(false); drawPad(); $('outputCanvas').focus(); }
async function drawSlots(){
  var box = $('slots'), by = {}; box.parentNode.hidden = testRun; if (testRun) return; try { (await S.list(PS2.gameId())).forEach(function(r){ by[r.slot] = r; }); } catch(e) {}
  box.textContent = '';
  [['auto','自動保存'],['prev','1つ前の自動保存']].filter(function(x){ return by[x[0]]; }).concat([1,2,3,4,5,6].map(function(n){ return [String(n), 'セーブ ' + n]; })).forEach(function(x){
    var r = by[x[0]], row = el('div', 'slot'), i = el(r && r.pic ? 'img' : 'div', 'pic'), t = el('div'), d = el('div', 'do'), auto = x[0] === 'auto' || x[0] === 'prev'; row.dataset.slot = x[0];
    if (r && r.pic) { i.src = pic(r.pic); i.alt = ''; } t.append(el('b', '', x[1]), el('small', '', r ? when(r.t) : '空き'));
    if (!auto) d.append(btn('セーブ', async function(){
      if (r && !confirm(x[1] + '(' + when(r.t) + ')に上書きしますか?')) return; this.textContent = '保存中…'; lock(true);
      try { await store(x[0], snap); toast(x[1] + ' に保存しました'); syncUp(); } catch(e) { toast('保存できませんでした: ' + errText(e)); } lock(false); drawSlots();
    }));
    if (r) d.append(btn('ロード', async function(){ lock(true); try { await loadSlot(x[0]); closeMenu(); toast('ロードしました'); } catch(e) { toast('ロードできませんでした: ' + errText(e)); } lock(false); }));
    row.append(i, t, d); box.append(row);
  });
}
function lock(v){ $('menu').querySelectorAll('button').forEach(function(b){ b.disabled = v; }); }   // 保存中に別の操作をさせない
function setFast(v){ fast = v; PS2.speed(v ? +get('ff') : 1); update(); $('mFast').textContent = '早送り: ' + (v ? '入' : '切'); }
$('mResume').onclick = closeMenu; $('mFast').onclick = function(){ setFast(!fast); closeMenu(); };
$('mSettings').onclick = function(){ openSettings(); }; $('mLayout').onclick = openEditor;
$('mReset').onclick = async function(){ if (!confirm('ゲームを最初から起動し直しますか?\n(保存していない進行は失われます)')) return; lock(true); try { await PS2.saveCard(); } catch(e) {} lock(false); closeMenu(); PS2.reset(); };
$('mExit').onclick = async function(){
  var b = this; lock(true); b.textContent = '保存中…'; var ok = await autoSave(); if (!testRun) await PS2.saveCard().catch(function(){ ok = false; });
  if (ok === false && !confirm('自動保存ができませんでした。このまま終了しますか?')) { lock(false); b.textContent = '保存して終了'; return; }
  leaving = true; location.reload();
};
document.addEventListener('keydown', function(e){ if (e.key !== 'Escape' || !started || editing) return; e.preventDefault(); e.stopPropagation(); if (!$('logbox').hidden) $('logbox').hidden = true; else if (!$('settings').hidden) $('setClose').click(); else if (paused) closeMenu(); else openMenu(); }, true);

// ---------- 設定画面 ----------
var tabI = 0;
function openSettings(t){
  if (typeof t === 'string') tabI = DEF.findIndex(function(x){ return x.tab === t; }); $('settings').hidden = false; $('settings').scrollTop = 0;
  $('setTitle').textContent = cur && !testRun ? '設定: ' + titleOf(cur) : '設定'; $('scopeRow').hidden = !cur || testRun; $('scope').checked = !!perGame(); drawSettings();
}
$('setClose').onclick = function(){ $('settings').hidden = true; if (!started) { cur = null; drawHome(); syncNow(); } };
$('scope').onchange = async function(){
  if (this.checked) { var s = {}; Object.keys(BY).forEach(function(k){ s[k] = get(k); }); cur.settings = s; } else delete cur.settings;
  try { await S.patch(cur.id, {settings:cur.settings}); } catch(e) { toast('設定を保存できませんでした: ' + errText(e)); } applyAll(); drawSettings();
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
var INIT = { sync: function(sm, row){
  syncText.def = Y.on() ? 'ログイン中' : 'iPad・iPhone・PCで、セーブを自動でそろえます'; syncText.row = sm; sm.textContent = syncText() || syncText.def; var b = row.querySelector('button'); b.textContent = Y.on() ? '今すぐ' : 'ログイン';
  if (Y.on()) row.append(btn('ログアウト', function(){ if (!confirm('ログアウトしますか?\n(この端末のセーブは残ります)')) return; Y.logout(); drawSettings(); }));
}, offline: async function(sm){
  try { var ks = (await caches.keys()).filter(function(k){ return /^ps2trial-app-/.test(k); }), ok = false; for (var i = 0; i < ks.length; i++) { var c = await caches.open(ks[i]), m = await Promise.all(['index.html','engine.js','Play.js','Play.wasm','audio.js','tier2.js'].map(function(f){ return c.match(f); })); if (m.every(Boolean)) ok = true; }
    sm.textContent = ok ? 'できています。ネットがなくても遊べます' : 'まだです。ネットにつないで、このページを開き直してください'; } catch(e) { sm.textContent = '確認できません'; }
}, space: async function(sm){ try { var q = await navigator.storage.estimate(); sm.textContent = 'このサイト全体で ' + gb(q.usage) + ' / 使える上限 ' + gb(q.quota); } catch(e) { sm.textContent = '確認できません'; } } };
var ACT = {
  layout:openEditor, help:help, sync:function(){ if (!Y.on()) return sheetLogin(); $('settings').hidden = true; drawHome(); syncNow(); }, space:function(sm){ INIT.space(sm); }, offline:function(sm){ INIT.offline(sm); }, bkLoad:function(){ $('bkFile').click(); },
  test: async function(){ PS2.unlock(); try { var r = await fetch('test.elf'); if (!r.ok) throw 0; $('settings').hidden = true; launch({id:'test', name:'動作テスト.elf', size:1}, null, new File([await r.blob()], 'test.elf')); } catch(e) { toast('テスト用プログラムを読み込めませんでした'); } },
  bkMake: async function(sm){
    sm.textContent = '作っています…';
    try {
      var o = await S.backup(), z = function(n){ return ('0' + n).slice(-2); }, d = new Date(), f = new File([o.blob], 'ps2-save-backup-' + d.getFullYear() + z(d.getMonth()+1) + z(d.getDate()) + '-' + z(d.getHours()) + z(d.getMinutes()) + '.bin', {type:'application/octet-stream'});
      sm.textContent = 'セーブの書き出しができました(' + mb(f.size) + ')';
      sheet([el('h2', '', 'バックアップができました'), el('p', '', 'ゲーム内のセーブ ' + o.card + '件 / 場面のセーブ ' + o.states + '件 / ' + mb(f.size) + '\n「ファイル」アプリなどに保存してください。ほかの端末でも、このファイルを選べば戻せます。\nゲームのデータの一部を含むので、人には渡さないでください。'), btn('保存する', function(){ save(f); }, 'pri'), btn('閉じる', closeSheet)]);
    } catch(e) { sm.textContent = '作れませんでした: ' + errText(e); }
  }
};
$('bkFile').onchange = async function(e){
  var f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { var o = await S.openBackup(f); if (!confirm(when(o.created) + ' のバックアップ(場面のセーブ ' + o.states + '件)を戻します。\n同じ場所のセーブは上書きされます。よろしいですか?')) return;
    toast('戻しています…'); await o.restore(); toast('戻しました'); drawHome(); } catch(x) { toast('戻せませんでした: ' + errText(x)); }
};
drawHome(); Y.state.conflicts = []; syncNow();
})();
