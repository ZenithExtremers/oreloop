// オレループ BGM：その場で音を作るチップチューン（音声ファイルなし）
const BPM = 132;
const STEP = 60 / BPM / 4; // 16分音符
// Am → F → C → G（1小節ずつ）
const CHORDS = [
  [57, 60, 64, 69], // Am
  [53, 57, 60, 65], // F
  [48, 52, 55, 60], // C
  [55, 59, 62, 67], // G
];
const ARP = [0, 1, 2, 3, 2, 1, 2, 3, 0, 2, 1, 3, 2, 3, 1, 2];
const BASS = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1];
// 主旋律（8小節で一周、nullは休み）
const LEAD = [
  76, null, 74, 76, null, 72, null, 69, null, null, 72, null, 74, null, 76, null,
  77, null, 76, 74, null, 72, null, 69, null, null, null, null, 72, null, 74, null,
  76, null, 79, null, 76, null, 74, 72, null, 74, null, 76, null, null, 72, null,
  74, null, 71, null, 74, null, 79, null, 78, null, 74, null, 71, null, null, null,
];
const midi = n => 440 * Math.pow(2, (n - 69) / 12);

export function createBgm(getCtx) {
  let master = null, noiseBuf = null, timer = null;
  let step = 0, nextT = 0;
  let on = true, intense = false, playing = false;

  function setup(ctx) {
    if (master) return;
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  function tone(ctx, t, freq, dur, type, vol, slideTo) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noise(ctx, t, dur, vol, hp) {
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf;
    f.type = 'highpass'; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(master);
    s.start(t); s.stop(t + dur + 0.02);
  }

  function schedule(ctx, t, s) {
    const bar = Math.floor(s / 16) % 4, k = s % 16;
    const ch = CHORDS[bar];
    // ベース
    if (BASS[k]) tone(ctx, t, midi(ch[0] - 24 + (k % 4 === 2 ? 12 : 0)), STEP * 0.9, 'square', 0.22);
    // アルペジオ
    tone(ctx, t, midi(ch[ARP[k]] + 12), STEP * 0.8, 'triangle', intense ? 0.12 : 0.16);
    if (intense) {
      // ドラム
      if (k % 4 === 0) tone(ctx, t, 150, 0.12, 'sine', 0.5, 40);
      if (k === 4 || k === 12) noise(ctx, t, 0.12, 0.25, 1200);
      if (k % 2 === 1) noise(ctx, t, 0.03, 0.08, 7000);
      // 主旋律
      const n = LEAD[s % 64];
      if (n) tone(ctx, t, midi(n), STEP * 1.8, 'square', 0.07);
    }
  }

  function tick() {
    const ctx = getCtx();
    if (!ctx) return;
    while (nextT < ctx.currentTime + 0.15) {
      schedule(ctx, nextT, step);
      step++;
      nextT += STEP;
    }
  }

  function apply() {
    const ctx = getCtx();
    if (!ctx || !master) return;
    const target = on ? (intense ? 0.32 : 0.22) : 0;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(target, ctx.currentTime, 0.15);
  }

  return {
    start() {
      const ctx = getCtx();
      if (!ctx || playing) return;
      setup(ctx);
      playing = true;
      step = 0;
      nextT = ctx.currentTime + 0.05;
      timer = setInterval(tick, 30);
      apply();
    },
    setOn(v) { on = v; apply(); },
    setIntense(v) { if (intense !== v) { intense = v; apply(); } },
    // 巻き戻しのときに一瞬音を下げる
    duck() {
      const ctx = getCtx();
      if (!ctx || !master || !on) return;
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(0.05, t);
      master.gain.setTargetAtTime(intense ? 0.32 : 0.22, t + 0.5, 0.2);
    },
    stop() { if (timer) clearInterval(timer); timer = null; playing = false; },
  };
}
