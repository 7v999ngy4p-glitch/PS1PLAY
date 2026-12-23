// 保存したゲーム本体の読み書き(PS1プレイヤーとPS1ポータブルで共通)
// data[id] は、追加したままのファイルか、{chunks:n, size} = 展開済みzipを data[id + '#0'〜] に小分けしたもの。
(function(){
  'use strict';
  function open(){
    return new Promise(function(res, rej){
      var q = indexedDB.open('ps1player-games');
      q.onupgradeneeded = function(){ q.result.createObjectStore('info', {keyPath:'id'}); q.result.createObjectStore('data'); };
      q.onsuccess = function(){ res(q.result); }; q.onerror = function(){ rej(q.error); };
    });
  }
  async function tx(stores, mode, fn){
    var db = await open();
    try {
      return await new Promise(function(res, rej){
        var t = db.transaction(stores, mode), q = fn(t);
        t.oncomplete = function(){ res(q && q.result); }; t.onabort = t.onerror = function(){ rej(t.error || new Error('保存領域のエラー')); };
      });
    } finally { db.close(); }
  }
  function parts(id){ return IDBKeyRange.bound(id + '#', id + '#\uffff'); }
  async function get(id){
    var r = await tx(['data'], 'readonly', function(t){ return t.objectStore('data').get(id); });
    if (!r || !r.chunks) return r;
    var a = []; await tx(['data'], 'readonly', function(t){ for (var i = 0; i < r.chunks; i++) (function(i){ t.objectStore('data').get(id + '#' + i).onsuccess = function(e){ a[i] = e.target.result; }; })(i); });
    for (var i = 0; i < r.chunks; i++) if (!a[i]) throw new Error('ゲームのデータが欠けています。削除して、もう一度追加してください。');
    var b = new Blob(a); if (b.size !== r.size) throw new Error('ゲームのデータが欠けています。削除して、もう一度追加してください。');
    return b;
  }
  function remove(id){ return tx(['info', 'data'], 'readwrite', function(t){ t.objectStore('data').delete(id); t.objectStore('data').delete(parts(id)); t.objectStore('info').delete(id); }); }
  function clearParts(id){ return tx(['data'], 'readwrite', function(t){ t.objectStore('data').delete(parts(id)); }); }
  // 展開済みに置き換える。最後の1回の書き込みで切り替えるので、途中で止まっても元のファイルは残る
  async function unpack(id, onProgress){
    var f = await tx(['data'], 'readonly', function(t){ return t.objectStore('data').get(id); });
    if (!f) return false; if (f.chunks) return true;
    try {
      await clearParts(id);
      var r = await DiscCheck.toStored(f, onProgress, function(b, i){ return tx(['data'], 'readwrite', function(t){ t.objectStore('data').put(b, id + '#' + i); }); });
      if (!r) return true;   // 展開のいらない形式
      var n = 0, size = 0;
      await tx(['data'], 'readonly', function(t){ t.objectStore('data').openCursor(parts(id)).onsuccess = function(e){ var c = e.target.result; if (c) { n++; size += c.value.size; c.continue(); } }; });
      if (n !== r.n || size !== r.size) throw new Error('展開したデータを確認できませんでした');
      var ok = false;
      await tx(['info', 'data'], 'readwrite', function(t){ var q = t.objectStore('info').get(id); q.onsuccess = function(){ if (q.result) { ok = true; t.objectStore('data').put({chunks:r.n, size:r.size}, id); } }; });
      if (!ok) await clearParts(id);   // 途中で削除されたゲーム
      return ok;
    } catch(e) { await clearParts(id).catch(function(){}); throw e; }
  }
  window.GameStore = {get:get, remove:remove, unpack:unpack, clearParts:clearParts};
})();
