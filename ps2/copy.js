// ゲームのファイルを、このアプリ専用の保存場所へ写す(大きいので少しずつ)
let stop = false;
onmessage = async (e) => {
  if (e.data === 'stop') { stop = true; return; }
  const {file, name} = e.data, STEP = 8388608; let h, dir;
  try {
    dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('ps2games', {create:true});
    h = await (await dir.getFileHandle(name, {create:true})).createSyncAccessHandle(); h.truncate(0);
    let next = file.slice(0, STEP).arrayBuffer();
    for (let pos = 0; pos < file.size;) {
      const b = new Uint8Array(await next); if (stop) throw new Error('中止しました');
      if (b.length !== Math.min(STEP, file.size - pos)) throw new Error('ファイルを最後まで読めませんでした。');
      const at = pos; pos += b.length; next = pos < file.size ? file.slice(pos, pos + STEP).arrayBuffer() : null; if (next) next.catch(() => {});
      if (h.write(b, {at}) !== b.length) throw new DOMException('書き込めませんでした', 'QuotaExceededError');
      postMessage({p: pos / file.size});
    }
    h.flush(); const size = h.getSize(); h.close(); h = null;
    if (size !== file.size) throw new Error('保存した内容を確認できませんでした。もう一度試してください。');
    postMessage({ok: 1});
  } catch (x) {
    try { if (h) h.close(); if (dir) await dir.removeEntry(name); } catch (y) {}
    postMessage({err: x && x.message || String(x), full: x && x.name === 'QuotaExceededError'});
  }
};
