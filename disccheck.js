// PS1ディスクイメージの診断。すべて端末内で処理し、どこにも送信しない。
// メモリを節約するため、ファイルは少しずつ読んで捨てる。
(function(g){
  'use strict';
  var RAW = 2352, KEEP = 3000;
  var TAB = new Uint32Array(256);
  for (var i = 0; i < 256; i++) { var c = i; for (var k = 0; k < 8; k++) c = (c >>> 1) ^ ((c & 1) ? 0xD8018001 : 0); TAB[i] = c >>> 0; }
  function edc(b, from, to){ var c = 0; for (var i = from; i < to; i++) c = (c >>> 8) ^ TAB[(c ^ b[i]) & 255]; return c >>> 0; }
  function u32(b, o){ return (b[o] | b[o+1] << 8 | b[o+2] << 16 | b[o+3] << 24) >>> 0; }
  function u16(b, o){ return b[o] | b[o+1] << 8; }
  function bcd(x){ return (x >> 4) * 10 + (x & 15); }
  function ascii(b, o, n){ var s = ''; for (var i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o+i]); return s; }
  function hasSync(b, o){
    if (b[o] !== 0 || b[o+11] !== 0) return false;
    for (var i = 1; i < 11; i++) if (b[o+i] !== 255) return false;
    return true;
  }
  function text(u8){
    try { return new TextDecoder('utf-8', {fatal:true}).decode(u8); }
    catch(e) { return new TextDecoder('shift_jis').decode(u8); }
  }
  async function bytes(blob){ return new Uint8Array(await blob.arrayBuffer()); }
  function base(p){ return p.split(/[\\/]/).pop(); }
  function ext(p){ var m = /\.([^.\/]+)$/.exec(p); return m ? m[1].toLowerCase() : ''; }

  // ---------- zip ----------
  async function openZip(file){
    var n = Math.min(file.size, 65557), t = await bytes(file.slice(file.size - n)), e = -1;
    for (var i = t.length - 22; i >= 0; i--) if (u32(t, i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('zipが途中で切れているか、壊れています');
    var count = u16(t, e+10), size = u32(t, e+12), off = u32(t, e+16);
    if (off === 0xffffffff || off + size > file.size) throw new Error('対応していない形式のzipか、壊れたzipです');
    var d = await bytes(file.slice(off, off + size)), p = 0, out = [];
    for (var j = 0; j < count; j++) {
      if (u32(d, p) !== 0x02014b50) throw new Error('zipの目次が壊れています');
      var nl = u16(d, p+28), name = text(d.subarray(p+46, p+46+nl));
      out.push(zipEntry(file, name, u16(d, p+10), u32(d, p+20), u32(d, p+24), u32(d, p+42), u16(d, p+8), u32(d, p+16)));
      p += 46 + nl + u16(d, p+30) + u16(d, p+32);
    }
    return out.filter(function(x){ return !/\/$/.test(x.name) && !/^__MACOSX\//.test(x.name); });
  }
  function zipEntry(file, name, method, csize, size, lho, flags, crc){
    return { name:name, size:size, method:method, crc:crc, flags:flags,
      // 無圧縮で入っているときの、zipの中での位置
      raw: async function(){ var h = await bytes(file.slice(lho, lho + 30)), s = lho + 30 + u16(h, 26) + u16(h, 28); return file.slice(s, s + size); },
      stream: async function(){
      if (flags & 1) throw new Error('パスワード付きのzipは読めません');
      var h = await bytes(file.slice(lho, lho + 30));
      if (u32(h, 0) !== 0x04034b50) throw new Error('zipの中身が壊れています');
      var s = lho + 30 + u16(h, 26) + u16(h, 28), b = file.slice(s, s + csize);
      if (method === 0) return chunks(b);
      if (method !== 8) throw new Error('対応していない圧縮方式のzipです');
      if (typeof DecompressionStream === 'undefined') throw new Error('このiOSではzipの中を診断できません(iOS 16.4以降が必要です)');
      return reader(b.stream().pipeThrough(new DecompressionStream('deflate-raw')));
    } };
  }
  function chunks(blob){
    var pos = 0, STEP = 2352 * 1024;
    return { next: async function(){
      if (pos >= blob.size) return null;
      var u = await bytes(blob.slice(pos, pos + STEP)); pos += STEP; return u;
    }, stop: function(){} };
  }
  function reader(stream){
    var r = stream.getReader();
    return { next: async function(){ var x = await r.read(); return x.done ? null : x.value; },
             stop: function(){ r.cancel().catch(function(){}); } };
  }
  async function readAll(entry){
    var s = await entry.stream(), a = [], x; while ((x = await s.next())) a.push(x);
    return bytes(new Blob(a));
  }

  // ---------- cue ----------
  function parseCue(t){
    var files = [], f = null, tr = null;
    t.split(/\r?\n/).forEach(function(line){
      var m;
      if ((m = /^\s*FILE\s+(?:"([^"]*)"|(\S+))/i.exec(line))) { f = {name: m[1] || m[2], tracks: []}; files.push(f); }
      else if (f && (m = /^\s*TRACK\s+(\d+)\s+(\S+)/i.exec(line))) { tr = {no:+m[1], type:m[2].toUpperCase(), index:{}}; f.tracks.push(tr); }
      else if (tr && (m = /^\s*INDEX\s+(\d+)\s+(\d+):(\d+):(\d+)/i.exec(line))) tr.index[+m[1]] = (+m[2]*60 + +m[3])*75 + +m[4];
    });
    return files;
  }

  // ---------- セクタの検査 ----------
  function Scanner(limit, pregap){
    this.limit = limit; this.pregap = pregap; this.i = 0;
    this.bad = 0; this.nosync = 0; this.zero = 0; this.shift = 0; this.firstBad = -1; this.mode = 0;
    this.kept = {}; this.want = {}; this.rest = new Uint8Array(0);
  }
  Scanner.prototype.push = function(u){
    if (this.rest.length) { var j = new Uint8Array(this.rest.length + u.length); j.set(this.rest); j.set(u, this.rest.length); u = j; }
    var p = 0;
    for (; p + RAW <= u.length && this.i < this.limit; p += RAW) this.sector(u, p);
    this.rest = u.slice(p, p + RAW);
  };
  Scanner.prototype.mark = function(){ if (this.firstBad < 0) this.firstBad = this.i; };
  Scanner.prototype.sector = function(b, o){
    var i = this.i;
    if (!hasSync(b, o)) {
      if (this.lastSync === i - 1) this.snap = [this.nosync, this.zero, this.firstBad];
      if (!(this.pregap && i >= this.limit - 152)) {
        var z = true; for (var k = 0; k < RAW; k += 8) if (b[o+k]) { z = false; break; }
        if (z) this.zero++; else this.nosync++;
        this.mark();
      }
    } else {
      this.lastSync = i;
      var lba = (bcd(b[o+12])*60 + bcd(b[o+13]))*75 + bcd(b[o+14]) - 150, mode = b[o+15], ok = true;
      if (!this.mode) this.mode = mode;
      if (lba !== i) { this.shift++; this.mark(); }
      var s = b.subarray(o, o + RAW);
      if (mode === 2) {
        if (s[18] & 0x20) { var e = u32(s, 2348); ok = e === 0 || e === edc(s, 16, 2348); }
        else ok = u32(s, 2072) === edc(s, 16, 2072);
      } else if (mode === 1) ok = u32(s, 2064) === edc(s, 0, 2064);
      if (!ok) { this.bad++; this.mark(); }
      if (i < KEEP || this.want[i]) this.kept[i] = s.slice(mode === 1 ? 16 : 24, (mode === 1 ? 16 : 24) + 2048);
    }
    if (i === 16) this.pvd();
    this.i++;
  };
  Scanner.prototype.pvd = function(){
    var d = this.kept[16]; if (!d || ascii(d, 1, 5) !== 'CD001') return;
    this.volume = {system: ascii(d, 0+8, 32).trim(), name: ascii(d, 40, 32).trim(), sectors: u32(d, 80), root: u32(d, 158), rootSize: u32(d, 166)};
    for (var k = 0; k < Math.ceil(this.volume.rootSize / 2048); k++) this.want[this.volume.root + k] = true;
  };
  Scanner.prototype.find = function(name){
    var v = this.volume; if (!v) return null;
    for (var k = 0; k < Math.ceil(v.rootSize / 2048); k++) {
      var d = this.kept[v.root + k]; if (!d) return undefined;
      for (var p = 0; p < 2048 && d[p]; p += d[p]) {
        if (ascii(d, p + 33, d[p+32]).toUpperCase().replace(/;\d+$/, '') === name) return {lba: u32(d, p+2), size: u32(d, p+10)};
      }
    }
    return null;
  };

  function mb(n){ return (n / 1048576).toFixed(0) + ' MB'; }

  // 結果: {level:'ok'|'warn'|'bad', title, lines:[], next}
  async function check(file, onProgress){
    var notes = [], warns = [], bads = [], folder = '';
    var head = await bytes(file.slice(0, 8)), entries;
    if (ascii(head, 0, 2) === 'PK') entries = await openZip(file);
    else if (head[0] === 0x37 && head[1] === 0x7a) return res('warn', '7zは診断できません', ['zipにすると診断できます。'], '');
    else if (ascii(head, 0, 8) === 'MComprHD' || ascii(head, 1, 3) === 'PBP') return res('warn', 'この形式は診断に対応していません', ['.chd と .pbp は中身を調べられません。そのまま起動は試せます。'], '');
    else entries = [{name:file.name, size:file.size, stream:async function(){ return chunks(file); }}];

    if (entries.length === 1 && ext(entries[0].name) === 'cue')
      return res('bad', '.cue だけでは動きません', ['ゲーム本体の .bin か .img が入っていません。'], '.cue と .bin(.img)を1つのzipにまとめて選んでください。');
    var cueE = entries.filter(function(e){ return ext(e.name) === 'cue'; })[0], cue = null;
    var isZip = entries[0].name !== file.name || entries.length > 1;
    var img, dataTrack = null, limit, pregap = false, audio = 0;
    if (cueE) {
      cue = parseCue(text(await readAll(cueE)));
      if (cueE.name.indexOf('/') >= 0) folder = cueE.name.replace(/[^\/]*$/, '');
      if (!cue.length) bads.push('.cue の中身が読み取れません。');
      cue.forEach(function(f, n){
        var e = entries.filter(function(x){ return x.name === folder + f.name; })[0];
        if (!e) {
          bads.push('.cue に書かれた「' + base(f.name) + '」がzipの中にありません。名前が1文字でも違うと動きません。');
          if (n === 0) e = entries.filter(function(x){ return ['bin','img'].indexOf(ext(x.name)) >= 0; })[0];
        }
        if (/[^\x20-\x7e]/.test(f.name)) warns.push('ファイル名に日本語が入っています。起動しないときは、英数字だけの名前にしてください(.cueの中の名前も)。');
        if (n === 0) img = e;
        f.tracks.forEach(function(t){ if (t.type === 'AUDIO') audio++; });
        if (e && e.size % RAW && /2352|AUDIO/.test((f.tracks[0]||{}).type || '')) warns.push('「' + base(e.name) + '」のサイズが半端です。途中で切れている可能性があります。');
      });
      dataTrack = cue[0] && cue[0].tracks[0];
    } else {
      img = entries.filter(function(e){ return ['bin','img','iso'].indexOf(ext(e.name)) >= 0; }).sort(function(a, b){ return b.size - a.size; })[0];
      if (img && isZip) warns.push('.cue が入っていません。BGMや音声が鳴らないことがあります。');
    }
    if (!img) { return res('bad', 'ゲーム本体が見つかりません', bads.concat(['.bin / .img / .iso が見つかりませんでした。']), ''); }
    if (img.size < 1048576) bads.push('ゲーム本体が ' + (img.size/1024).toFixed(0) + ' KB しかありません。吸い出しに失敗しています。');

    var total = Math.floor(img.size / RAW); limit = total;
    if (cue && cue[0] && cue[0].tracks[1]) {
      var ix = cue[0].tracks[1].index; pregap = cue[0].tracks[1].type === 'AUDIO';
      if (ix[1] != null) limit = Math.min(total, ix[1]);
      if (ix[1] > total) bads.push('.cue に書かれた長さより、ゲーム本体が短くなっています。途中で切れています。');
    }
    var st = await img.stream(), sc = new Scanner(limit, pregap), done = 0, x, first = true, last = 0;
    while ((x = await st.next())) {
      if (first && x.length < 12) { var y = await st.next(); if (y) { var j = new Uint8Array(x.length + y.length); j.set(x); j.set(y, x.length); x = j; } }
      if (first && !hasSync(x, 0)) {
        st.stop();
        if (img.size % 2048 === 0 && ext(img.name) === 'iso') return res('warn', '.iso 形式です', ['音声トラックや動画のデータが欠けていることがあります。'], '起動しないときは、吸い出しアプリで取り直してください。');
        return res('bad', 'PS1のゲームデータとして読めません', bads.concat(['先頭にあるはずの目印がありません。']), 'ディスクから吸い出し直してください。');
      }
      first = false; sc.push(x); done += x.length;
      if (onProgress && Date.now() - last > 120) { last = Date.now(); onProgress(Math.min(1, done / (limit * RAW))); await new Promise(function(r){ setTimeout(r); }); }
      if (sc.i >= limit) { if (done < img.size) st.stop(); break; }
    }
    if (sc.i < limit) bads.push('ゲーム本体が途中で終わっています。');

    // cueがないときは、末尾に続く「目印のない部分」を音声トラックとみなす
    if (!cue && sc.snap && sc.lastSync < sc.i - 1) {
      sc.nosync = sc.snap[0]; sc.zero = sc.snap[1]; sc.firstBad = sc.snap[2];
      if (!isZip) warns.push('後ろに音声トラックがあるようです。.cue と一緒にzipにしないと、BGMや音声が鳴らないことがあります。');
    }

    // 中身
    var v = sc.volume, id = '';
    if (!v) bads.push('ディスクの目次が読めません。');
    else {
      if (v.system.indexOf('PLAYSTATION') < 0) warns.push('PS1のディスクではない可能性があります。');
      if (v.sectors > total + 150) bads.push('本来 ' + mb(v.sectors * RAW) + ' あるはずのデータが ' + mb(total * RAW) + ' しかありません。途中で切れています。');
      var cnf = sc.find('SYSTEM.CNF'), exe = 'PSX.EXE';
      if (cnf && sc.kept[cnf.lba]) {
        var m = /BOOT\s*=\s*cdrom:\\*([^;\s]+)/i.exec(ascii(sc.kept[cnf.lba], 0, Math.min(2048, cnf.size)));
        if (m) exe = m[1].toUpperCase();
        else warns.push('起動設定(SYSTEM.CNF)が読み取れません。');
      }
      id = exe;
      if (cnf !== undefined && exe.indexOf('\\') < 0) {
        var ex = sc.find(exe);
        if (ex === null) bads.push('起動プログラム(' + exe + ')が見つかりません。');
        else if (ex && ex.lba + Math.ceil(ex.size / 2048) > sc.i) bads.push('起動プログラム(' + exe + ')が途中で切れています。');
        else if (ex && sc.kept[ex.lba] && ascii(sc.kept[ex.lba], 0, 8) !== 'PS-X EXE') bads.push('起動プログラム(' + exe + ')が壊れています。');
      }
    }
    var broken = sc.bad + sc.nosync + sc.zero;
    if (broken) bads.push('壊れている箇所が ' + broken + ' か所あります(最初は全体の ' + (sc.firstBad / limit * 100).toFixed(1) + '% の位置)。');
    if (sc.shift) bads.push('データの位置がずれている箇所が ' + sc.shift + ' か所あります。');
    if (dataTrack && !/2352/.test(dataTrack.type)) bads.push('.cue の形式(' + dataTrack.type + ')と中身が合っていません。');
    if (dataTrack && sc.mode === 2 && /^MODE1/.test(dataTrack.type)) warns.push('.cue では MODE1 ですが、中身は MODE2 です。');

    notes.push('ゲーム本体: ' + mb(img.size) + ' / 検査したデータ: ' + sc.i + ' セクタ' + (id ? ' / ' + id : ''));
    if (audio) notes.push('音声トラック: ' + audio + '(音声は壊れているか判定できません)');
    if (bads.length) return res('bad', 'データに問題があります', bads.concat(warns, notes), 'このデータでは、BIOSを変えても動かない可能性が高いです。ディスクの汚れを拭いて、吸い出し直してください。');
    if (warns.length) return res('warn', 'データは読めますが、気になる点があります', warns.concat(notes), 'まずそのまま起動を試してください。');
    return res('ok', 'データは正常です', notes, '吸い出しは成功しています。起動しないときは、データ以外(BIOSや相性)が原因です。');

    function res(level, title, lines, next){ return {level:level, title:title, lines:lines, next:next, folder:folder, id:id || ''}; }
  }
  // ---------- 展開済み(無圧縮)のzipを作る ----------
  // 中身を圧縮せずに並べただけのzip。普通のzipとしても読めて、起動のときは展開せずに直接読める。
  var CT = [0,1,2,3].map(function(){ return new Uint32Array(256); });
  for (var ci = 0; ci < 256; ci++) { var cv = ci; for (var ck = 0; ck < 8; ck++) cv = (cv >>> 1) ^ ((cv & 1) ? 0xEDB88320 : 0); CT[0][ci] = cv >>> 0; }
  for (ci = 0; ci < 256; ci++) for (ck = 1; ck < 4; ck++) CT[ck][ci] = (CT[0][CT[ck-1][ci] & 255] ^ (CT[ck-1][ci] >>> 8)) >>> 0;
  function crc32(c, b){
    var n = b.length, i = 0, a = CT[0], b1 = CT[1], c1 = CT[2], d1 = CT[3]; c = ~c;
    for (; i + 4 <= n; i += 4) { c ^= b[i] | b[i+1] << 8 | b[i+2] << 16 | b[i+3] << 24; c = d1[c & 255] ^ c1[(c >>> 8) & 255] ^ b1[(c >>> 16) & 255] ^ a[c >>> 24]; }
    for (; i < n; i++) c = (c >>> 8) ^ a[(c ^ b[i]) & 255];
    return ~c >>> 0;
  }
  function put(a, o, v, n){ for (var i = 0; i < n; i++) a[o+i] = (v >>> (8 * i)) & 255; }
  function heads(files){   // 各ファイルの前に置く見出しと、最後に置く目次
    var hs = [], dir = [], off = 0, dl = 0;
    files.forEach(function(f){
      var nm = new TextEncoder().encode(f.name), h = new Uint8Array(30 + nm.length), c = new Uint8Array(46 + nm.length);
      put(h, 0, 0x04034b50, 4); put(h, 4, 20, 2); put(h, 6, 0x800, 2); put(h, 12, 0x21, 2); put(h, 14, f.crc, 4); put(h, 18, f.size, 4); put(h, 22, f.size, 4); put(h, 26, nm.length, 2); h.set(nm, 30);
      put(c, 0, 0x02014b50, 4); put(c, 4, 20, 2); put(c, 6, 20, 2); put(c, 8, 0x800, 2); put(c, 14, 0x21, 2); put(c, 16, f.crc, 4); put(c, 20, f.size, 4); put(c, 24, f.size, 4); put(c, 28, nm.length, 2); put(c, 42, off, 4); c.set(nm, 46);
      hs.push(h); dir.push(c); off += h.length + f.size; dl += c.length;
    });
    var e = new Uint8Array(22); put(e, 0, 0x06054b50, 4); put(e, 8, files.length, 2); put(e, 10, files.length, 2); put(e, 12, dl, 4); put(e, 16, off, 4);
    return {hs:hs, tail:dir.concat([e])};
  }
  function storedZip(files){ var h = heads(files), out = []; files.forEach(function(f, i){ out.push(h.hs[i]); out = out.concat(f.parts); }); return new Blob(out.concat(h.tail)); }
  function smallZip(fs){ return storedZip(fs.map(function(f){ var b = new TextEncoder().encode(f.text); return {name:f.name, size:b.length, crc:crc32(0, b), parts:[b]}; })); }
  // 圧縮されたzipを無圧縮のzipに変え、小分けにして sink(Blob, 番号) へ渡す。もともと無圧縮か、対象外なら null
  async function toStored(file, onProgress, sink){
    if (ascii(await bytes(file.slice(0, 2)), 0, 2) !== 'PK') return null;
    var en = await openZip(file), total = 0, done = 0, last = 0;
    if (!en.some(function(e){ return e.method !== 0; }) || !en.some(function(e){ return ext(e.name) === 'cue'; })) return null;
    en.forEach(function(e){ total += e.size; }); if (total > 2e9) return null;
    var h = heads(en), hold = [], held = 0, n = 0, size = 0;
    async function out(x, end){
      if (x) { hold.push(x); held += x.length; size += x.length; }
      if (held >= 16777216 || (end && held)) { var b = new Blob(hold); hold = []; held = 0; await sink(b, n++); }
    }
    for (var i = 0; i < en.length; i++) {
      await out(h.hs[i]);
      var st = await en[i].stream(), len = 0, crc = 0, x;
      while ((x = await st.next())) {
        crc = crc32(crc, x); len += x.length; done += x.length; await out(x);
        if (onProgress && Date.now() - last > 150) { last = Date.now(); onProgress(done / total); await new Promise(function(r){ setTimeout(r); }); }
      }
      if (len !== en[i].size || crc !== en[i].crc) throw new Error('zipの中身が壊れています(' + base(en[i].name) + ')');
    }
    for (i = 0; i < h.tail.length; i++) await out(h.tail[i]);
    await out(null, true);
    return {size:size, n:n};
  }
  // 展開済みのzipから、cueなどの小さいファイルだけのzipと、直接読める大きいファイルを取り出す
  async function split(file){
    if (ascii(await bytes(file.slice(0, 2)), 0, 2) !== 'PK') return null;
    var en = await openZip(file); if (en.some(function(e){ return e.method !== 0 || (e.flags & 1); }) || !en.some(function(e){ return ext(e.name) === 'cue'; })) return null;
    var small = [], big = [];
    for (var i = 0; i < en.length; i++) { var b = await en[i].raw(); if (en[i].size > 1048576) big.push({name:en[i].name, blob:b}); else small.push({name:en[i].name, size:en[i].size, crc:en[i].crc, parts:[b]}); }
    return {small:storedZip(small), big:big};
  }

  // 展開済みのzipを、cueごとの「ディスク1枚分」に分ける。[{files:[{name, blob}]}] で、先頭が disc.cue
  async function discs(file){
    var en = await openZip(file), out = [];
    if (en.some(function(e){ return e.method !== 0; })) return null;
    var cues = en.filter(function(e){ return ext(e.name) === 'cue'; }).sort(function(a, b){ return a.name.localeCompare(b.name, 'en', {numeric:true}); });
    for (var i = 0; i < cues.length; i++) {
      var dir = cues[i].name.replace(/[^\/]*$/, ''), cb = await cues[i].raw(), fs = [{name:'disc.cue', blob:cb}], refs = parseCue(text(await bytes(cb)));
      for (var k = 0; k < refs.length; k++) { var e = en.filter(function(x){ return x.name === dir + refs[k].name; })[0]; if (!e) throw new Error('cueに書かれた「' + base(refs[k].name) + '」がzipの中にありません'); fs.push({name:refs[k].name, blob:await e.raw()}); }
      out.push({files:fs});
    }
    return out;
  }

  // zipの中のファイル名一覧(zip以外は null)
  async function names(file){
    var h = await bytes(file.slice(0, 2)); if (ascii(h, 0, 2) !== 'PK') return null;
    return (await openZip(file)).map(function(e){ return e.name; });
  }
  g.DiscCheck = {check:check, names:names, toStored:toStored, split:split, discs:discs, smallZip:smallZip, edc:edc};
})(typeof window !== 'undefined' ? window : globalThis);
