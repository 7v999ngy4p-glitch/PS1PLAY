// PS1プレイヤーと共通の部品(音の時計の補正、セーブのバックアップ)
(function(){
  'use strict';
  var addLog = function(m){ if (window.PSLog) window.PSLog(m); };
  function steadyClock(ctx){
    var pr = Object.getPrototypeOf(ctx), d; while (pr && !(d = Object.getOwnPropertyDescriptor(pr, 'currentTime'))) pr = Object.getPrototypeOf(pr);
    if (!d || !d.get) return ctx;
    var now = function(){ return performance.now() / 1000; }, off = 0, real = d.get.call(ctx), tick = now(), stuck = false;
    function clock(){
      var t = d.get.call(ctx), w = now();
      if (t > real) { real = t; tick = w; stuck = false; }
      else if (stuck || w - tick > 0.3) { if (stuck) off += w - tick; stuck = true; tick = w; }
      return t + off;
    }
    var make = ctx.createBufferSource;
    try {
      Object.defineProperty(ctx, 'currentTime', {configurable:true, get:clock});
      ctx.createBufferSource = function(){
        var n = make.call(ctx), start = n.start, stop = n.stop, on = false;
        // 止まっている間の音は捨てる(復帰したときに溜まった音が一斉に鳴らないように)
        n.start = function(t, o, len){ clock(); if (stuck) return; on = true; var a = [Math.max(0, (t || 0) - off)]; if (o !== undefined) a.push(o); if (len !== undefined) a.push(len); return start.apply(n, a); };
        n.stop = function(t){ if (on) return t ? stop.call(n, Math.max(0, t - off)) : stop.call(n); };
        return n;
      };
      ctx.isStuck = function(){ clock(); return stuck; };
    } catch(e) { addLog('ERROR clock ' + e.message); }
    return ctx;
  }

  var BK_DBS = ['/data/saves', 'EmulatorJS-states', 'ps1player-states', 'ps1portable'];
  var KEYS_REC = '?EJS_KEYS!';

  function b64(u8){
    var s = '', CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  }
  function unb64(s){
    var b = atob(s), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function blobToU8(b){
    return new Promise(function(res, rej){
      var fr = new FileReader();
      fr.onload = function(){ res(new Uint8Array(fr.result)); };
      fr.onerror = function(){ rej(fr.error); };
      fr.readAsArrayBuffer(b);
    });
  }
  async function enc(v){
    if (v instanceof Uint8Array) return {$:'u8', d:b64(v)};
    if (v instanceof ArrayBuffer) return {$:'ab', d:b64(new Uint8Array(v))};
    if (ArrayBuffer.isView(v)) return {$:'u8', d:b64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))};
    if (typeof Blob !== 'undefined' && v instanceof Blob) return {$:'blob', t:v.type, d:b64(await blobToU8(v))};
    if (v instanceof Date) return {$:'date', d:v.getTime()};
    if (Array.isArray(v)) { var a = []; for (var i = 0; i < v.length; i++) a.push(await enc(v[i])); return a; }
    if (v && typeof v === 'object') { var o = {}; for (var k in v) o[k] = await enc(v[k]); return {$:'obj', d:o}; }
    return v;
  }
  function dec(v){
    if (Array.isArray(v)) return v.map(dec);
    if (v && typeof v === 'object') {
      switch (v.$) {
        case 'u8': return unb64(v.d);
        case 'ab': return unb64(v.d).buffer;
        case 'blob': return new Blob([unb64(v.d)], {type: v.t || ''});
        case 'date': return new Date(v.d);
        case 'obj': var o = {}; for (var k in v.d) o[k] = dec(v.d[k]); return o;
      }
    }
    return v;
  }

  // 存在するときだけ開く(なければ作らずに null)
  function openExisting(name){
    return new Promise(function(res){
      if (!window.indexedDB) return res(null);
      var r = indexedDB.open(name);
      r.onupgradeneeded = function(){ try { r.transaction.abort(); } catch(e){} };
      r.onsuccess = function(){ res(r.result); };
      r.onerror = function(){ res(null); };
      r.onblocked = function(){ res(null); };
    });
  }
  // 指定バージョンで開き、足りないストアを作る
  function openWithStores(name, version, stores){
    return new Promise(function(res, rej){
      var r = indexedDB.open(name, version);
      r.onupgradeneeded = function(){
        var db = r.result;
        stores.forEach(function(st){
          if (db.objectStoreNames.contains(st.name)) return;
          var os = db.createObjectStore(st.name, st.keyPath != null ? {keyPath: st.keyPath, autoIncrement: !!st.autoIncrement} : (st.autoIncrement ? {autoIncrement:true} : undefined));
          (st.indexes || []).forEach(function(ix){
            try { os.createIndex(ix.name, ix.keyPath, {unique: !!ix.unique, multiEntry: !!ix.multiEntry}); } catch(e){}
          });
        });
      };
      r.onsuccess = function(){ res(r.result); };
      r.onerror = function(){ rej(r.error); };
      r.onblocked = function(){ rej(new Error('blocked')); };
    });
  }
  function storeMeta(os){
    var idx = [];
    Array.prototype.forEach.call(os.indexNames, function(n){
      var ix = os.index(n);
      idx.push({name:n, keyPath:ix.keyPath, unique:ix.unique, multiEntry:ix.multiEntry});
    });
    return {name:os.name, keyPath:os.keyPath, autoIncrement:os.autoIncrement, indexes:idx};
  }
  function readAll(db, name){
    return new Promise(function(res, rej){
      var out = [], tx = db.transaction(name, 'readonly');
      var c = tx.objectStore(name).openCursor();
      c.onsuccess = function(e){
        var cur = e.target.result;
        if (cur) { out.push({k:cur.key, v:cur.value}); cur.continue(); } else res(out);
      };
      c.onerror = function(){ rej(c.error); };
    });
  }
  function isSaveKey(k){ return /\.[A-Za-z0-9]+$/.test(String(k).split('/').pop()); }

  async function makeBackup(){
    var dbs = [];
    for (var i = 0; i < BK_DBS.length; i++) {
      var db = await openExisting(BK_DBS[i]);
      if (!db) continue;
      var stores = [], names = Array.prototype.slice.call(db.objectStoreNames);
      for (var j = 0; j < names.length; j++) {
        var meta = storeMeta(db.transaction(names[j], 'readonly').objectStore(names[j]));
        var rows = await readAll(db, names[j]);
        meta.entries = [];
        for (var n = 0; n < rows.length; n++) meta.entries.push({k: await enc(rows[n].k), v: await enc(rows[n].v)});
        stores.push(meta);
      }
      dbs.push({name:BK_DBS[i], version:db.version, stores:stores});
      db.close();
    }
    return {app:'ps1player', format:1, created:Date.now(), dbs:dbs};
  }
  // メモリーカードの中で使われているセーブの数(ファイルがあるだけの空のカードは数えない)
  function cardSaves(u){
    var n = 0; if (!u || u[0] !== 0x4d || u[1] !== 0x43) return 0;
    for (var i = 1; i < 16; i++) if (u[i * 128] === 0x51) n++;
    return n;
  }
  function countBackup(obj){
    var saves = 0, states = 0;
    (obj.dbs || []).forEach(function(d){
      (d.stores || []).forEach(function(st){
        (st.entries || []).forEach(function(e){
          var k = dec(e.k);
          if (d.name === '/data/saves') { if (isSaveKey(k) && e.v && e.v.$ === 'obj' && e.v.d && e.v.d.contents) saves += cardSaves(dec(e.v.d.contents)); }
          else if (k !== KEYS_REC && d.name !== 'ps1portable') states++;
        });
      });
    });
    return {saves:saves, states:states};
  }
  async function restoreBackup(obj){
    if (!obj || obj.app !== 'ps1player' || !Array.isArray(obj.dbs)) throw new Error('このアプリのバックアップではありません');
    var total = 0;
    for (var i = 0; i < obj.dbs.length; i++) {
      var d = obj.dbs[i];
      if (BK_DBS.indexOf(d.name) < 0) continue;
      var db = await openExisting(d.name);
      if (!db) {
        db = await openWithStores(d.name, d.version || 1, d.stores);
      } else {
        var missing = d.stores.filter(function(st){ return !db.objectStoreNames.contains(st.name); });
        if (missing.length) {
          var ver = db.version + 1; db.close();
          db = await openWithStores(d.name, ver, missing);
        }
      }
      for (var j = 0; j < d.stores.length; j++) total += await putAll(db, d.stores[j]);
      db.close();
    }
    return total;
  }
  function putAll(db, st){
    return new Promise(function(res, rej){
      var tx = db.transaction(st.name, 'readwrite'), os = tx.objectStore(st.name), n = 0;
      st.entries.forEach(function(e){
        var k = dec(e.k), v = dec(e.v);
        if (k === KEYS_REC && Array.isArray(v)) {      // ステート一覧は既存とまとめる
          var g = os.get(k);
          g.onsuccess = function(){
            var cur = Array.isArray(g.result) ? g.result : [];
            v.forEach(function(x){ if (cur.indexOf(x) < 0) cur.push(x); });
            os.put(cur, k);
          };
        } else if (os.keyPath != null) os.put(v); else os.put(v, k);
        n++;
      });
      tx.oncomplete = function(){ res(n); };
      tx.onerror = tx.onabort = function(){ rej(tx.error || new Error('書き込みに失敗しました')); };
    });
  }
  async function summarize(){
    var saves = 0, states = 0, db;
    db = await openExisting('/data/saves');
    if (db) {
      if (db.objectStoreNames.contains('FILE_DATA')) {
        (await readAll(db, 'FILE_DATA')).forEach(function(r){
          if (isSaveKey(r.k) && r.v && r.v.contents) saves += cardSaves(new Uint8Array(r.v.contents));
        });
      }
      db.close();
    }
    db = await openExisting('EmulatorJS-states');
    if (db) {
      if (db.objectStoreNames.contains('states')) {
        var ks = await readAllKeys(db, 'states');
        states = ks.filter(function(k){ return k !== KEYS_REC; }).length;
      }
      db.close();
    }
    db = await openExisting('ps1player-states');
    if (db) {
      if (db.objectStoreNames.contains('slots')) states += (await readAllKeys(db, 'slots')).length;
      db.close();
    }
    return {saves:saves, states:states};
  }
  function readAllKeys(db, name){
    return new Promise(function(res){
      var r = db.transaction(name, 'readonly').objectStore(name).getAllKeys();
      r.onsuccess = function(){ res(r.result || []); };
      r.onerror = function(){ res([]); };
    });
  }


  window.PS1Shared = {steadyClock:steadyClock, makeBackup:makeBackup, restoreBackup:restoreBackup, countBackup:countBackup, summarize:summarize};
})();
