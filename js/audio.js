// Saki's sounds, made live with Web Audio: a soft boof, whine, sigh, panting, sniffs, crunching, lapping,
// sneeze, yawn, tail thumps, ball bounces, the squeaky toy and a small play growl. Everything is quiet and gentle by design.
import { S, rand } from './state.js';
import BARKS from './barks.js';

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
    loadBarks();
  } catch (e) { ctx = null; }
}
// the recorded barks, decoded once
let barkBufs = [];
async function loadBarks() {
  try {
    barkBufs = (await Promise.all(BARKS.map(async (u) => {
      const b64 = u.split(',')[1], bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      try { return await ctx.decodeAudioData(bin.buffer); } catch (e) { return null; }
    }))).filter(Boolean);
  } catch (e) { barkBufs = []; }
}
let lastBarkBuf = -1;
function playBark(t, soft = 1, rate = rand(0.97, 1.07)) {
  let i = Math.floor(Math.random() * barkBufs.length); if (i === lastBarkBuf && barkBufs.length > 1) i = (i + 1) % barkBufs.length; lastBarkBuf = i;
  const src = ctx.createBufferSource(); src.buffer = barkBufs[i]; src.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = 0.62 * soft;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = soft < 0.9 ? 5200 : 9000;      // a softer bark is a little duller
  src.connect(lp); lp.connect(g); g.connect(master);
  src.start(t);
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
const ok = () => ctx && !S.settings.muted && ctx.state === 'running';
const extra = () => ok() && S.settings.otherSounds;   // everything except her barks is off unless asked for
const toy = () => ok() && S.settings.toySounds !== false;   // the squeaker and her play growls have their own switch

export const sfx = {
  boof(soft = 1, times = 1) {      // a real bark (one, or a couple); the synthesized wuff is only a fallback
    if (!ok()) return;
    if (barkBufs.length) { const r = rand(0.97, 1.07); for (let k = 0; k < times; k++) playBark(now() + k * rand(0.26, 0.34), soft * (k ? 0.9 : 1), r * (k ? rand(0.97, 1.02) : 1)); return; }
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
      const g = ctx.createGain(); g.gain.value = 0;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 3.1; const lg = ctx.createGain(); lg.gain.value = 0.022;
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
  if (mode === 'off') return false;
  const gap = mode === 'rare' ? 20 * 60 : 6 * 60;
  if (S.time - lastBark < gap && reason !== 'asked') return false;
  if (Math.random() > chance) return false;
  lastBark = S.time;
  sfx.boof(reason === 'asked' ? 1 : 0.8, reason === 'asked' && Math.random() < 0.45 ? 2 : 1);
  return true;
}
export const barkCount = () => barkBufs.length;
