// エミュレーターが共有メモリに書いた音を鳴らす。貯まり具合に合わせて再生速度をごくわずか(±0.5%)変え、
// 足りなくなったら同じ音を繰り返さず、滑らかに絞って、貯まってから戻す
registerProcessor('ring', class extends AudioWorkletProcessor {
  constructor(o){
    super(); const p = o.processorOptions;
    this.h = new Uint32Array(p.buffer, p.ptr, 4); this.s = new Int16Array(p.buffer, p.ptr + 16, p.frames * 2); this.n = p.frames;
    this.step = p.rate / sampleRate; this.want = Math.round(p.rate * 0.12); this.max = Math.round(p.rate * 0.35);
    this.pos = 0; this.frac = 0; this.vol = 0; this.on = false; this.avg = this.want; this.ever = false;
  }
  process(_, out){
    const L = out[0][0], R = out[0][1] || L, h = this.h, s = this.s, m = this.n, w = Atomics.load(h, 0);
    let fill = (w - this.pos) >>> 0; if (fill > m) { this.pos = w; fill = 0; }
    if (!this.on) {
      if (fill >= this.want) { this.on = true; this.ever = true; this.avg = fill; }
      else { if (fill === 0) this.pos = w; Atomics.store(h, 1, this.pos); L.fill(0); R.fill(0); return true; }
    }
    // 長く止まっていて溜まりすぎたら、新しいところまで飛ばす
    if (fill > this.max) { if (this.vol < 0.01) { this.pos = (w - this.want) >>> 0; fill = this.want; this.avg = fill; this.frac = 0; } }
    this.avg += (fill - this.avg) * 0.01;
    const step = this.step * (1 + Math.max(-0.005, Math.min(0.005, (this.avg - this.want) / this.want * 0.01)));
    const need = Math.ceil(L.length * step) + 4, low = fill < need * 3 || fill > this.max, d = 1 / 256;
    for (let i = 0; i < L.length; i++) {
      if (((w - this.pos) >>> 0) < 5) { this.vol = 0; L[i] = R[i] = 0; continue; }
      const a = (this.pos % m) * 2, b = ((this.pos + 1) % m) * 2, c = ((this.pos + 2) % m) * 2, e = ((this.pos + 3) % m) * 2, t = this.frac;
      this.vol = low ? Math.max(0, this.vol - d) : Math.min(1, this.vol + d);
      const g = this.vol / 32768;
      for (let k = 0; k < 2; k++) {
        const p0 = s[a + k], p1 = s[b + k], p2 = s[c + k], p3 = s[e + k];
        const v = (p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))) * g;
        (k ? R : L)[i] = v;
      }
      this.frac += step; while (this.frac >= 1) { this.frac -= 1; this.pos = (this.pos + 1) >>> 0; }
    }
    if (low && this.vol === 0 && fill <= this.max) { this.on = false; Atomics.add(h, 2, 1); }
    Atomics.store(h, 1, this.pos); Atomics.store(h, 3, fill); return true;
  }
});
