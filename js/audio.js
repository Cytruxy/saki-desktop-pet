// Saki's sounds, made live with Web Audio: a soft boof, whine, sigh, panting, sniffs, crunching, lapping,
// sneeze, yawn, tail thumps, ball bounces, the squeaky toy and a small play growl. Everything is quiet and gentle by design.
import { S, rand, clamp } from './state.js';
import * as BK from './barks.js';
const BARKS = BK.default || [], SOFT = BK.SOFT_BARKS || [];   // her full barks, and softer woofs for the faint ones

let ctx = null, master = null, noiseBuf = null, pantNode = null;
export function audioReady() { return !!ctx; }
export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
    master = ctx.createGain(); master.connect(comp); comp.connect(ctx.destination);
    setVolume();
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); let b = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = w * 0.6 + b * 2.2; }
    room(); loaded = loadBarks();
  } catch (e) { ctx = null; }
}
// the recorded barks, decoded once. A clip that will not decode is left out; with none at all the synthesized wuff is used.
let barkBufs = [], loudClips = [], softClips = [], loaded = null;
function decode(u) {
  return new Promise((res) => {
    try {
      const bin = Uint8Array.from(atob(u.split(',')[1]), c => c.charCodeAt(0));
      const p = ctx.decodeAudioData(bin.buffer, res, () => res(null));
      if (p && p.catch) p.catch(() => res(null));
    } catch (e) { res(null); }
  });
}
async function loadBarks() {
  try {
    const [loud, soft] = await Promise.all([Promise.all(BARKS.map(decode)), Promise.all(SOFT.map(b => decode(b && b.u)))]);
    barkBufs = loud.filter(Boolean);
    loudClips = barkBufs.map(b => measure(b, { kind: 'bark', voice: 'saki', f0: 600 })).filter(Boolean);
    softClips = soft.map((b, i) => b && measure(b, SOFT[i])).filter(Boolean);
  } catch (e) {}
}
export function barksLoaded() { return loaded || Promise.resolve(); }
// where the sound in a clip starts and ends, how loud it is, and its loudness contour (her breath follows that)
function measure(buf, meta) {
  const d = buf.getChannelData(0), hop = Math.max(1, Math.round(buf.sampleRate * 0.002)), dt = hop / buf.sampleRate, n = Math.floor(d.length / hop);
  const env = new Float32Array(n); let pk = 0, ipk = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * hop, e = j + hop; j < e; j++) s += d[j] * d[j]; env[i] = Math.sqrt(s / hop); if (env[i] > pk) { pk = env[i]; ipk = i; } }
  if (!(pk > 1e-4)) return null;
  let a = 0, b = n - 1; while (env[a] < pk * 0.02) a++; while (env[b] < pk * 0.02) b--;
  a = Math.max(0, a - 4); b = Math.min(n - 1, b + 6);
  let sum = 0, cnt = 0; for (let i = a; i <= b; i++) if (env[i] > pk * 0.1) { sum += env[i] * env[i]; cnt++; }
  const m = b - a + 41, air = new Float32Array(m); let y = 0;      // the air runs on for a moment after the voice
  for (let i = 0; i < m; i++) { const x = i <= b - a ? Math.pow(env[a + i] / pk, 0.6) : 0; y = x > y ? y + (x - y) * 0.35 : Math.max(x, y * 0.955); air[i] = y; }
  for (let i = 0; i < 8; i++) { air[i] *= i / 8; air[m - 1 - i] *= i / 8; }
  return { buf, dt, on: a * dt, len: (b - a + 1) * dt, peakAt: (ipk - a) * dt, rms: Math.sqrt(sum / cnt), air, ...meta };
}
// The room she is in: a few early bounces off the floor and walls, then a short dull tail. Built once; the direct sound stays separate.
let roomIn = null;
function room() {
  if (roomIn !== null) return roomIn;
  try {
    const sr = ctx.sampleRate, n = Math.floor(sr * 0.36), ir = ctx.createBuffer(2, n, sr);
    let seed = 20260; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2147483648) - 1;
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0;
      (ch ? [4.3, 9.4, 14.9, 21.3, 27.1, 35.6, 43.9] : [3.4, 8.1, 12.6, 18.7, 24.5, 31.9, 40.2]).forEach((ms, k) => {
        const i = Math.round(ms * sr / 1000), g = (k % 3 === 1 ? -1 : 1) * 0.36 * Math.pow(0.8, k);
        [0.22, 0.5, 0.2, 0.06, 0.02].forEach((w, j) => { d[i + j] += g * w; });      // each bounce a little smeared: soft things soak up the top
      });
      for (let i = Math.floor(sr * 0.015); i < n; i++) {
        const t = i / sr; lp += (0.18 + 0.5 * Math.exp(-t * 16)) * (rnd() - lp);      // the tail gets duller as it dies away (about 0.3 s)
        d[i] += lp * 0.045 * Math.exp(-t * 23) * Math.min(1, (t - 0.015) / 0.02) * Math.min(1, (n - i) / (sr * 0.02));
      }
    }
    const cv = ctx.createConvolver(); cv.normalize = false; cv.buffer = ir;
    roomIn = ctx.createGain(); roomIn.connect(cv); cv.connect(master);
  } catch (e) { roomIn = false; }
  return roomIn;
}
// one bark phrase has one place: slightly left or right, and how much of the room comes back with it (wet 1 = about as much as the bark itself)
function place(pan, wet) {
  const g = ctx.createGain(); let out = g;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); out = ctx.createGain(); out.gain.value = Math.SQRT2; g.connect(p); p.connect(out); }      // the panner takes 3 dB off the middle: put it back
  out.connect(master);
  const r = room(); if (r) { const s = ctx.createGain(); s.gain.value = wet; g.connect(s); s.connect(r); }
  return g;
}
function sakiPan() {      // where she stands on the screen, kept slight
  try { const D = window.__saki.D, p = window.__toScreen({ x: D.x, y: D.y || 0, z: D.z || 0 }); if (isFinite(p[0]) && S.W > 0) return clamp((p[0] / S.W - 0.5) * 0.7, -0.3, 0.3); } catch (e) {}
  return rand(-0.12, 0.12);
}
let lastBarkBuf = -1;
function playBark(t, soft = 1, rate = rand(0.97, 1.07), out = master) {
  let i = Math.floor(Math.random() * barkBufs.length); if (i === lastBarkBuf && barkBufs.length > 1) i = (i + 1) % barkBufs.length; lastBarkBuf = i;
  const src = ctx.createBufferSource(); src.buffer = barkBufs[i]; src.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = 0.62 * soft;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = soft < 0.9 ? 5200 : 9000;      // a softer bark is a little duller
  src.connect(lp); lp.connect(g); g.connect(out);
  src.start(t);
}

// ---------- the faint barks ----------
// A soft bark is not a loud bark turned down. With less push behind it the pitch drops, the top end goes and only opens up mid-bark
// (her mouth hardly opens), it starts slower, is over sooner and has more air in it; and you hear more of the room.
const dB = (x) => Math.pow(10, x / 20), ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x, 0, 1));
// Loudness shapes are single curves (2 ms steps, ending on 0), so nothing can overlap or click however late the audio clock runs.
function curve(len, f) { const n = Math.max(8, Math.round(len / 0.002)), c = new Float32Array(n); for (let i = 0; i < n - 1; i++) c[i] = f(i / (n - 1) * len); return c; }
const TUNE = { wuf: 470, woof: 495, boof: 430, bark: 520 }, CAP = { wuf: 0.135, woof: 0.17, boof: 0.2, bark: 0.13 };      // her soft pitch (Hz) and longest soft bark (s) by kind
// q = softness: 0 a relaxed woof close by, 1 barely voiced from the far side of the room. Returns how long it lasts.
function softBark(c, t, q, out, level = 1, pitch = 1, air = 1) {
  const r = clamp(pitch * (c.f0 ? (TUNE[c.kind] || 470) / c.f0 : 1), 0.78, 1.32);      // every clip is tuned to her voice, a bit under her full bark
  const skip = Math.max(0, c.peakAt - (0.1 + 0.02 * q) * r), R0 = 0.045 + 0.04 * q;      // a very slow lead-in is trimmed; the bark is never cut before its loudest point
  const L = Math.min((c.len - skip) / r, Math.max((CAP[c.kind] || 0.17) * (1.1 - 0.3 * q) * rand(0.9, 1.12), (c.peakAt - skip) / r + R0)), keep = L * r, dull = c.kind === 'bark' ? 0.62 : 1;
  const A = Math.min(L * 0.3, (0.012 + 0.03 * q) * rand(0.8, 1.3)), R = Math.min(L * 0.45, R0);
  const src = ctx.createBufferSource(); src.buffer = c.buf;
  src.playbackRate.setValueAtTime(r, t); src.playbackRate.linearRampToValueAtTime(r * rand(0.955, 0.985), t + L);      // the pitch sags as the air runs out
  const top = (3300 - 1700 * q) * dull * rand(0.9, 1.1), tp = clamp((c.peakAt - skip) / r, A, L * 0.7);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.6;
  lp.frequency.setValueAtTime(top * 0.4, t); lp.frequency.exponentialRampToValueAtTime(top, t + tp); lp.frequency.exponentialRampToValueAtTime(top * 0.45, t + L);
  const sh = ctx.createBiquadFilter(); sh.type = 'highshelf'; sh.frequency.value = 1700; sh.gain.value = -(4 + 9 * q) - (dull < 1 ? 5 : 0);
  const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 400; body.Q.value = 0.8; body.gain.value = 1.5 + 2.5 * q;
  const env = ctx.createGain(); env.gain.value = 0; env.gain.setValueCurveAtTime(curve(L, x => Math.min(ease(x / A), ease((L - x) / R))), t, L);
  const g = ctx.createGain(); g.gain.value = level * 0.09 / c.rms;
  src.connect(lp); lp.connect(sh); sh.connect(body); body.connect(env); env.connect(g); g.connect(out);
  src.start(t, c.on + skip, keep + 0.05); src.stop(t + L + 0.03);
  // her breath: noise that follows the bark's own loudness and runs on a moment after the voice stops
  const i0 = Math.min(Math.round(skip / c.dt), c.air.length - 8), k = clamp(Math.round((keep - 0.5 * R * r) / c.dt), 8, c.air.length - i0), st = c.dt / r, nT = Math.ceil(0.15 / st), Lb = (k + nT) * st;
  const ac = new Float32Array(k + nT); ac.set(c.air.subarray(i0, i0 + k)); for (let i = 0; i < 6; i++) ac[i] *= i / 6;
  for (let i = 0, v = ac[k - 1], f = Math.exp(-st / 0.025); i < nT; i++) ac[k + i] = (v *= f) * (1 - (i + 1) / nT);
  const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rand(900, 1300); bp.Q.value = 0.7;
  const bl = ctx.createBiquadFilter(); bl.type = 'lowpass'; bl.frequency.value = 2100;
  const be = ctx.createGain(); be.gain.value = 0; be.gain.setValueCurveAtTime(ac, t, Lb);
  const bg = ctx.createGain(); bg.gain.value = level * air * 0.26 * (0.3 + 0.7 * q);
  n.connect(bp); bp.connect(bl); bl.connect(be); be.connect(bg); bg.connect(out);
  n.start(t, Math.random() * 1.5); n.stop(t + Lb + 0.03);
  return L;
}
// a huff: a short push of air through her nose, no voice in it
function softHuff(t, out, level) {
  const n = ctx.createBufferSource(); n.buffer = noiseBuf; n.loop = true;
  const lo = ctx.createBiquadFilter(); lo.type = 'bandpass'; lo.frequency.value = rand(720, 950); lo.Q.value = 0.9;
  const hi = ctx.createBiquadFilter(); hi.type = 'bandpass'; hi.frequency.value = rand(1800, 2300); hi.Q.value = 1.1;
  const hg = ctx.createGain(); hg.gain.value = 0.3;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
  const A = rand(0.025, 0.04), tau = rand(0.028, 0.042), g = ctx.createGain(); g.gain.value = 0;
  g.gain.setValueCurveAtTime(curve(A + 0.2, x => level * 0.45 * (x < A ? ease(x / A) : Math.exp(-(x - A) / tau) * (1 - (x - A) / 0.2))), t, A + 0.2);
  n.connect(lo); n.connect(hi); hi.connect(hg); lo.connect(lp); hg.connect(lp); lp.connect(g); g.connect(out);
  n.start(t, Math.random() * 1.5); n.stop(t + A + 0.23);
}
let lastSoft = null, lastPlan = '';
function softClip(pool, kinds, voice) {      // never the same bark twice in a row
  let c = pool.filter(x => x !== lastSoft && (!voice || x.voice === voice) && (!kinds || kinds.includes(x.kind)));
  if (!c.length) c = pool.filter(x => x !== lastSoft && (!voice || x.voice === voice));
  if (!c.length) c = pool.filter(x => x !== lastSoft);
  if (!c.length) c = pool;
  return (lastSoft = c[Math.floor(Math.random() * c.length)]);
}
// One faint bark phrase, as dogs give them: a single boof, boof... boof, a quick wuf-wuf, or a boof with a huff of air before or after.
// Returns when each bark starts, in seconds from now.
function softPhrase(soft, times, { dist = 0, pan = sakiPan(), air = 1, room: rm = 1, plan } = {}) {
  const pool = softClips.length ? softClips : loudClips;
  const q = clamp((1 - soft) / 0.4 + dist * 0.6 + rand(-0.12, 0.12), 0, 1);
  const out = place(pan, (0.3 + 0.45 * q) * rm), t = now() + 0.02, lvl = dB(-2 - 8 * q + rand(-1, 1)), p = rand(0.95, 1.05), at = [0];
  if (times > 1) plan = 'run';
  else if (!plan) { do { const x = Math.random(); plan = x < 0.5 ? 'one' : x < 0.67 ? 'two' : x < 0.84 ? 'wufwuf' : 'huff'; } while (plan !== 'one' && plan === lastPlan); }
  lastPlan = plan;
  if (plan === 'two' || plan === 'wufwuf' || plan === 'run') {
    const pairs = pool.filter(c => pool.some(o => o !== c && o.voice === c.voice)), kinds = plan === 'two' ? ['woof', 'wuf'] : ['wuf'];     // one dog's voice for the whole phrase
    const a = softClip(pairs.length ? pairs : pool, kinds);
    softBark(a, t, q, out, lvl, p, air);
    for (let k = 1, tk = t; k < (plan === 'run' ? times : 2); k++) {
      tk += plan === 'two' ? rand(0.5, 0.75) : rand(0.2, 0.27); at.push(tk - t);
      softBark(softClip(pool, kinds, a.voice), tk, clamp(q + 0.1, 0, 1), out, lvl * dB(rand(-4, -2)), p * rand(0.95, 0.99), air);
    }
  } else if (plan === 'huff') {
    const lead = Math.random() < 0.55 ? rand(0.16, 0.24) : 0;      // the huff comes just before the boof, or after it
    const L = softBark(softClip(pool, ['boof', 'woof']), t + lead, q, out, lvl, p, air);
    softHuff(lead ? t : t + L + rand(0.12, 0.3), out, lvl);
    at[0] = lead;
  } else softBark(softClip(pool), t, q, out, lvl, p, air);
  return at;
}
export function setVolume() { if (master) master.gain.value = S.settings.muted ? 0 : S.settings.volume * 0.9; }

function noise(t0, dur, { type = 'bandpass', f = 1000, q = 1, gain = 0.1, attack = 0.01, release = null, f2 = null } = {}) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.setValueAtTime(f, t0); fl.Q.value = q;
  if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + (release ?? 0));
  src.connect(fl); fl.connect(g); g.connect(master);
  src.start(t0, Math.random() * 1.5); src.stop(t0 + dur + (release ?? 0) + 0.05);
  return g;
}
function voice(t0, dur, freqs, { gain = 0.12, formants = [[650, 5, 1], [1250, 7, 0.5], [2600, 8, 0.2]], wave = 'sawtooth', vib = 0, breath = 0.3 } = {}) {
  const o = ctx.createOscillator(); o.type = wave;
  o.frequency.setValueAtTime(freqs[0], t0);
  freqs.slice(1).forEach((f, i) => o.frequency.exponentialRampToValueAtTime(f, t0 + dur * (i + 1) / (freqs.length - 1)));
  if (vib) { const l = ctx.createOscillator(); l.frequency.value = 6.5; const lg = ctx.createGain(); lg.gain.value = vib; l.connect(lg); lg.connect(o.frequency); l.start(t0); l.stop(t0 + dur + 0.1); }
  const pre = ctx.createGain(); pre.gain.value = 1;
  o.connect(pre);
  const env = ctx.createGain(); env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.03, dur * 0.2));
  env.gain.setValueAtTime(gain, t0 + dur * 0.45);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
  for (const [f, q, a] of formants) {
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
    const ga = ctx.createGain(); ga.gain.value = a; pre.connect(bp); bp.connect(ga); ga.connect(lp);
  }
  lp.connect(env); env.connect(master);
  o.start(t0); o.stop(t0 + dur + 0.05);
  if (breath) noise(t0, dur, { f: 1800, q: 0.7, gain: gain * breath, attack: 0.02 });
}
const now = () => ctx.currentTime + 0.01;
const ok = () => ctx && !S.settings.muted && !S.hidden && ctx.state === 'running';      // (out of sight, she is quiet too)
const extra = () => ok() && S.settings.otherSounds;   // everything except her barks is off unless asked for
const toy = () => ok() && S.settings.toySounds !== false;   // the squeaker and her play growls have their own switch

export const sfx = {
  // A real bark (one, or a couple); the synthesized wuff is only a fallback. soft 1 = her full bark, about 0.8 = a faint boof, lower = fainter.
  // opts (all optional): dist 0..1 how far off she sounds, pan -1..1, air and room scale her breath and the room, plan picks the phrase.
  boof(soft = 1, times = 1, opts) {
    if (!ok()) return;
    try {
      if (soft < 0.88 && (softClips.length || loudClips.length)) return softPhrase(soft, times, opts || {});
      if (barkBufs.length) { const r = rand(0.97, 1.07), out = place(opts?.pan ?? sakiPan(), 0.22), at = []; for (let k = 0; k < times; k++) { at.push(k ? at[k - 1] + rand(0.26, 0.34) : 0); playBark(now() + at[k], soft * (k ? 0.9 : 1), r * (k ? rand(0.97, 1.02) : 1), out); } return at; }
    } catch (e) { return; }      // a sound must never break what she is doing
    const t = now(), p = rand(0.92, 1.08);
    voice(t, 0.2, [250 * p, 300 * p, 175 * p], { gain: 0.2 * soft, formants: [[520, 4, 1], [1100, 6, 0.55], [2300, 7, 0.15]], breath: 0.5 });
    const th = ctx.createOscillator(); th.frequency.setValueAtTime(120, t); th.frequency.exponentialRampToValueAtTime(70, t + 0.09);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12 * soft, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    th.connect(g); g.connect(master); th.start(t); th.stop(t + 0.12);
  },
  whine() {
    if (!extra()) return; const t = now(), p = rand(0.95, 1.1);
    voice(t, 0.55, [760 * p, 1020 * p, 880 * p, 700 * p], { gain: 0.06, wave: 'triangle', formants: [[950, 3, 1], [2100, 5, 0.3]], vib: 14, breath: 0.15 });
  },
  sigh() {
    if (!extra()) return; const t = now();
    noise(t, 0.25, { type: 'lowpass', f: 900, q: 0.5, gain: 0.05, attack: 0.18 });
    noise(t + 0.3, 0.85, { type: 'lowpass', f: 1300, f2: 380, q: 0.6, gain: 0.09, attack: 0.08 });
  },
  huff() { if (!extra()) return; const t = now(); noise(t, 0.12, { f: 900, q: 1.3, gain: 0.07, attack: 0.008 }); },
  sniff() {
    if (!extra()) return; const t = now(); const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) noise(t + i * 0.11, 0.06, { type: 'highpass', f: 2400, q: 0.7, gain: 0.05, attack: 0.012 });
  },
  crunch() {
    if (!extra()) return; const t = now(); const n = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) noise(t + rand(0, 0.07), rand(0.012, 0.035), { f: rand(2200, 5200), q: 2, gain: rand(0.05, 0.1), attack: 0.002 });
  },
  lap() { if (!extra()) return; const t = now(); noise(t, 0.05, { f: 1100, q: 3, gain: 0.07, attack: 0.004 }); noise(t + 0.05, 0.04, { f: 620, q: 4, gain: 0.04, attack: 0.004 }); },
  sneeze() {
    if (!extra()) return; const t = now();
    noise(t, 0.3, { type: 'lowpass', f: 600, f2: 1500, q: 0.6, gain: 0.03, attack: 0.25 });
    noise(t + 0.4, 0.09, { type: 'highpass', f: 1500, q: 0.8, gain: 0.14, attack: 0.004 });
  },
  yawn() {
    if (!extra()) return; const t = now();
    voice(t + 0.2, 0.9, [330, 520, 470, 260], { gain: 0.045, wave: 'triangle', formants: [[700, 3, 1], [1150, 4, 0.5]], vib: 6, breath: 0.8 });
  },
  pant(on) {
    if (!ctx) return;
    if (on && !pantNode && extra()) {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1500; bp.Q.value = 0.8;
      const g = ctx.createGain(); g.gain.value = 0.021;      // swings between silence and full, once a breath
      const lfo = ctx.createOscillator(); lfo.frequency.value = 3.1; const lg = ctx.createGain(); lg.gain.value = 0.02;
      lfo.connect(lg); lg.connect(g.gain);
      src.connect(bp); bp.connect(g); g.connect(master); src.start(); lfo.start();
      pantNode = { src, lfo };
    } else if (!on && pantNode) { try { pantNode.src.stop(); pantNode.lfo.stop(); } catch (e) {} pantNode = null; }
  },
  thump() { if (!extra()) return; const t = now(); const o = ctx.createOscillator(); o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.08); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1); o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.12); },
  bounce(v) { if (!extra()) return; const t = now(), a = Math.min(0.16, 0.03 + v * 0.05); const o = ctx.createOscillator(); o.frequency.setValueAtTime(210, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.06); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(a, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08); o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.1); noise(t, 0.02, { type: 'highpass', f: 3000, gain: a * 0.4, attack: 0.002 }); },
  pour() { if (!extra()) return; const t = now(); for (let i = 0; i < 34; i++) noise(t + rand(0, 0.7), rand(0.01, 0.025), { f: rand(2500, 6000), q: 3, gain: rand(0.03, 0.07), attack: 0.002 }); },
  splash() { if (!extra()) return; const t = now(); noise(t, 0.5, { type: 'lowpass', f: 2200, f2: 700, q: 0.7, gain: 0.06, attack: 0.03 }); },
  squeak(soft = 1, len = 1, pitch = 1) {   // a squeeze of the squeaky toy: a reedy chirp, then a softer wheeze as it fills back up
    if (!toy()) return; const t = now(), p = rand(0.94, 1.08) * pitch, d = Math.max(0.05, Math.min(0.3, 0.11 * len + rand(0, 0.04)));
    const o = ctx.createOscillator(); o.type = 'square';
    o.frequency.setValueAtTime(1250 * p, t); o.frequency.exponentialRampToValueAtTime(2050 * p, t + d * 0.35); o.frequency.exponentialRampToValueAtTime(1650 * p, t + d);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2300 * p; bp.Q.value = 3.5;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 * soft, t + 0.008); g.gain.setValueAtTime(0.05 * soft, t + d * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(bp); bp.connect(g); g.connect(master); o.start(t); o.stop(t + d + 0.03);
    const o2 = ctx.createOscillator(); o2.type = 'triangle'; const t2 = t + d + 0.05, d2 = 0.14 * len;
    o2.frequency.setValueAtTime(980 * p, t2); o2.frequency.exponentialRampToValueAtTime(700 * p, t2 + d2);
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.0001, t2); g2.gain.exponentialRampToValueAtTime(0.014 * soft, t2 + 0.03); g2.gain.exponentialRampToValueAtTime(0.0001, t2 + d2);
    o2.connect(g2); g2.connect(master); o2.start(t2); o2.stop(t2 + d2 + 0.03);
    noise(t2, d2, { f: 2600, q: 1.2, gain: 0.012 * soft, attack: 0.03 });
  },
  growl(soft = 1) {      // a low, rolling play growl through a mouthful of rope; never when barking is off
    if (!toy() || S.settings.barks === 'off') return; const t = now(), p = rand(0.9, 1.12), d = rand(0.45, 0.85);
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(96 * p, t); o.frequency.linearRampToValueAtTime(118 * p, t + d * 0.5); o.frequency.linearRampToValueAtTime(88 * p, t + d);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520; lp.Q.value = 1.2;
    const env = ctx.createGain(); env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(0.055 * soft, t + 0.08); env.gain.setValueAtTime(0.055 * soft, t + d * 0.7); env.gain.exponentialRampToValueAtTime(0.0001, t + d);
    const rr = ctx.createOscillator(); rr.frequency.value = rand(24, 31); const rg = ctx.createGain(); rg.gain.value = 0.42;   // the roll in the growl
    const am = ctx.createGain(); am.gain.value = 0.58; rr.connect(rg); rg.connect(am.gain);
    o.connect(lp); lp.connect(am); am.connect(env); env.connect(master); o.start(t); o.stop(t + d + 0.05); rr.start(t); rr.stop(t + d + 0.05);
    noise(t, d, { type: 'lowpass', f: 700, q: 0.7, gain: 0.018 * soft, attack: 0.06 });
  },
  pop() { if (!extra()) return; const t = now(); const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(880, t + 0.06); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12); o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.14); },
};

// barks are rare and gentle: limited by the bark setting
let lastBark = -1e9;
export function maybeBoof(reason, chance = 1) {
  const mode = S.settings.barks;
  if (mode === 'off' || (S.time < (S.quietUntil || 0) && reason !== 'asked')) return false;      // (Quiet: no barks for a while)
  const gap = mode === 'rare' ? 20 * 60 : 6 * 60;
  if (S.time - lastBark < gap && reason !== 'asked') return false;
  if (Math.random() > chance) return false;
  lastBark = S.time;
  // when each bark of the phrase starts (seconds from now), so her mouth can go with it
  return sfx.boof(reason === 'asked' ? 1 : 0.8, reason === 'asked' && Math.random() < 0.45 ? 2 : 1) || [0];
}
export const barkCount = () => barkBufs.length + softClips.length;
