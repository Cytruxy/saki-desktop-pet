// Small live movements laid over whatever clip she is in: breathing you can see, her weight going from hip to hip,
// sniffing the air, twitches while she dreams, a leg that kicks when you find the spot, steps while she is dragged in a
// tug, how high she carries her tail. saki.js says what is going on (D, st); nothing in here decides anything.
import * as THREE from 'three';
import { S, clamp, damp, rand } from './state.js';

let B = null, A = null;
const layer = new Map();            // bone -> what is added to its clip pose this frame
const E = new THREE.Euler(), Q = new THREE.Quaternion(), V = new THREE.Vector3();
export function attachBody(model, anim) { B = model.bones; A = anim; layer.clear(); kept = null; breathBones(); }

// turn a bone a little (radians: x down/forward, y left, z roll), on top of its clip pose and anything already added
export function add(name, x, y = 0, z = 0) {
  const b = B[name]; if (!b) return;
  let e = layer.get(b); if (!e) layer.set(b, e = { x: 0, y: 0, z: 0, on: false, base: new THREE.Quaternion(), mine: new THREE.Quaternion(9, 9, 9, 9) });
  e.x += x; e.y += y; e.z += z;
}
function apply() {
  for (const [b, e] of layer) {
    // the mixer writes a bone only when its clip value changes: if it still holds what we wrote, start from the clip's pose again
    const still = e.on && b.quaternion.equals(e.mine);
    if (Math.abs(e.x) + Math.abs(e.y) + Math.abs(e.z) < 1e-5) { if (still) b.quaternion.copy(e.base); e.on = false; continue; }
    if (!still) e.base.copy(b.quaternion);
    b.quaternion.copy(e.base).premultiply(Q.setFromEuler(E.set(e.x, e.y, e.z, 'YXZ')));
    e.mine.copy(b.quaternion); e.on = true; e.x = e.y = e.z = 0;
  }
}
// The ragdoll writes over her clip pose. The mixer does not write a value again that has not changed, so without this a bone
// that is still in the clip would keep its ragdoll turn for good (and add to it every frame): the clip pose is kept
// aside each frame and put back before the clips run again.
let kept = null;
function keepPose() {
  if (!kept) { kept = { on: false, list: [] }; const seen = new Set(); for (const b of Object.values(B)) if (b && b.isBone && !seen.has(b)) { seen.add(b); kept.list.push([b, new THREE.Quaternion()]); } }
  for (const [b, q] of kept.list) q.copy(b.quaternion); kept.on = true;
}
export function putBack() { if (kept && kept.on) { kept.on = false; for (const [b, q] of kept.list) b.quaternion.copy(q); } }
// something else has taken over her bones (the ragdoll): take back what was added and leave them alone
function letGo() { for (const [b, e] of layer) { if (e.on && b.quaternion.equals(e.mine)) b.quaternion.copy(e.base); e.on = false; e.x = e.y = e.z = 0; } }

// ---------- breathing ----------
// Her ribcage swells: the two bones along it widen across their length, and everything that hangs from them is
// shrunk back by as much, so only the ribs grow and her legs and head keep their size.
let ribs = [], hung = [];
function breathBones() {
  ribs = []; hung = [];
  const name = B.spine2 ? ['spine2', 'chest'] : ['chest'];
  for (const n of name) {
    const b = B[n]; if (!b) continue;
    const next = b.children.find(c => c.isBone && (c === B.chest || c === B.neck1 || c === B.neck2)) || b.children.find(c => c.isBone);
    ribs.push({ b, dir: next ? next.position.clone().normalize() : new THREE.Vector3(0, 0, 1), k: n === 'chest' ? 0.65 : 1, base: b.scale.clone(), s: new THREE.Vector3(1, 1, 1) });
  }
  for (const r of ribs) for (const c of r.b.children) if (c.isBone) hung.push({ b: c, from: r, base: c.scale.clone(), rib: ribs.find(q => q.b === c) || null });
}
const br = { ph: 0, amp: 0, rate: 0.35, v: 0 };
const axis = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
function breathe(dt, amp, rate) {
  br.amp = damp(br.amp, amp, 1.6, dt); br.rate = damp(br.rate, rate, 1.2, dt);
  br.ph = (br.ph + dt * br.rate) % 1;
  // in a little quicker than out, with a rest at the end
  const p = br.ph, v = p < 0.4 ? 0.5 - 0.5 * Math.cos(Math.PI * p / 0.4) : p < 0.88 ? 0.5 + 0.5 * Math.cos(Math.PI * (p - 0.4) / 0.48) : 0;
  br.v = v;
  for (const r of ribs) { const w = 1 + br.amp * r.k * v, a = r.dir; r.s.set(1 + (w - 1) * (1 - a.x * a.x), 1 + (w - 1) * (1 - a.y * a.y), 1 + (w - 1) * (1 - a.z * a.z)); }
  if (ribs[0]) ribs[0].b.scale.copy(ribs[0].base).multiply(ribs[0].s);
  for (const h of hung) {
    const f = [1, 1, 1];
    for (let i = 0; i < 3; i++) f[i] = 1 / V.copy(axis[i]).applyQuaternion(h.b.quaternion).multiply(h.from.s).length();
    h.b.scale.set(h.base.x * f[0], h.base.y * f[1], h.base.z * f[2]); if (h.rib) h.b.scale.multiply(h.rib.s);
  }
}

// ---------- everything else ----------
const sh = { x: 0, to: 0, at: 4 }, k = { kick: 0, chin: 0, arch: 0, sniff: 0, step: 0, stepPh: 0, tail: 0, pant: 0, kickPh: 0, dream: 0 };
let tw = [0, 0, 0, 0, 0, 0], twAt = 0, clock = 0;
export const F = { sniffUntil: 0 };         // F.sniffUntil: she tests the air until then (S.time)
const LEGS = [['upperarm_L', 'forearm_L', 0], ['upperarm_R', 'forearm_R', Math.PI], ['thigh_R', 'shin_R', 0], ['thigh_L', 'shin_L', Math.PI]];
// st: { p (posture), asleep, effort 0..1, dream (0..1), kick (-1, 0, 1: which hind leg), chin, arch, tail (-1 low .. 1 high), stepV (m/s), still, holding }
export function live(dt, st) {
  if (!B) return;
  clock += dt;
  const p = st.p, lying = p === 'lie' || p === 'belly';
  k.pant = damp(k.pant, clamp((st.effort - 0.3) / 0.35, 0, 1), 1.5, dt);
  // (asleep about 13 breaths a minute, awake 20 or so, and quick and shallow after a run)
  if (st.asleep) breathe(dt, 0.085, 0.2 + 0.12 * st.dream);
  else breathe(dt, (lying ? 0.06 : p === 'sit' ? 0.045 : 0.035) * (1 - 0.35 * k.pant), (lying ? 0.28 : 0.36) + 2 * k.pant);
  if (st.rag) { letGo(); keepPose(); return; }

  // weight from one hip to the other
  if (p === 'stand' || p === 'sit') {
    if ((sh.at -= dt) <= 0) { sh.at = rand(5, 14); sh.to = sh.to > 0 ? rand(-1, -0.4) : sh.to < 0 ? (Math.random() < 0.25 ? 0 : rand(0.4, 1)) : rand(-1, 1); }
  } else sh.to = 0;
  sh.x = damp(sh.x, st.still ? sh.to : 0, 2.4, dt);
  if (Math.abs(sh.x) > 0.01) {
    const a = sh.x * (p === 'sit' ? 0.022 : 0.05);
    add('hips', 0, 0, a); add('spine1', 0, 0, -a * 0.6); add('spine2', 0, 0, -a * 0.3); add('neck1', 0, 0, -a * 0.2);
    add('thigh_L', 0, 0, -a); add('thigh_R', 0, 0, -a);             // her feet stay where they are
  }
  // nose up, testing the air
  k.sniff = damp(k.sniff, S.time < F.sniffUntil ? 1 : 0, 4.5, dt);
  if (k.sniff > 0.01) { const n = Math.sin(clock * 21) * 0.03 + Math.sin(clock * 3.1) * 0.05; add('neck2', -0.1 * k.sniff); add('head', (-0.2 + n) * k.sniff, Math.sin(clock * 1.7) * 0.1 * k.sniff); }
  // dreaming: her paws run a little, her lip and tail tip twitch
  k.dream = damp(k.dream, st.dream, 6, dt);
  if (k.dream > 0.01) {
    if (clock > twAt) { twAt = clock + rand(0.12, 0.4); tw = tw.map(() => Math.random() < 0.55 ? rand(0.3, 1) : 0); }
    const w = (i, f) => k.dream * tw[i] * Math.sin(clock * f + i * 2);
    add('forearm_L', 0.24 * w(0, 47)); add('wrist_L', 0.3 * w(0, 47)); add('forearm_R', 0.24 * w(1, 52)); add('wrist_R', 0.3 * w(1, 52));
    add('shin_L', 0.16 * w(2, 44)); add('hock_L', 0.2 * w(2, 44)); add('shin_R', 0.16 * w(3, 49)); add('hock_R', 0.2 * w(3, 49));
    add('tail4', 0, 0.22 * w(4, 30)); add('tail5', 0, 0.3 * w(4, 30)); add('jaw', 0.05 * Math.max(0, w(5, 38)));
  }
  // that spot: a hind leg kicks all by itself
  k.kick = damp(k.kick, st.kick, st.kick ? 7 : 5, dt);
  if (Math.abs(k.kick) > 0.02) {
    k.kickPh += dt * 37; const s = k.kick > 0 ? '_L' : '_R', a = Math.abs(k.kick), q = Math.sin(k.kickPh);
    add('thigh' + s, (-0.12 + 0.22 * q) * a); add('shin' + s, (0.1 + 0.26 * Math.sin(k.kickPh - 0.8)) * a); add('hock' + s, 0.2 * Math.sin(k.kickPh - 1.5) * a);
  }
  // chin up into your fingers; her back comes up under your palm
  k.chin = damp(k.chin, st.chin, 3, dt); if (k.chin > 0.01) { add('neck2', -0.08 * k.chin); add('head', -0.16 * k.chin); }
  k.arch = damp(k.arch, st.arch, 3, dt); if (k.arch > 0.01) { add('spine1', -0.05 * k.arch); add('spine2', 0.07 * k.arch); add('chest', 0.03 * k.arch); }
  // dragged along in a tug she steps instead of sliding
  k.step = damp(k.step, clamp(Math.abs(st.stepV) / 0.35, 0, 1), 10, dt);
  if (k.step > 0.02) {
    k.stepPh += dt * (7 + 9 * Math.min(1.5, Math.abs(st.stepV))) * (st.stepV < 0 ? -1 : 1);
    for (const [hi, lo, ph] of LEGS) { const c = Math.cos(k.stepPh + ph), s = Math.max(0, Math.sin(k.stepPh + ph)); add(hi, (-0.2 * c - 0.12 * s) * k.step); add(lo, 0.36 * s * k.step); }
  }
  // tail: high when she is pleased, low when she is unsure or worn out; its tip trails behind her body
  k.tail = damp(k.tail, st.asleep || lying ? 0 : st.tail, 1.8, dt);
  if (Math.abs(k.tail) > 0.01) { add('tail1', (k.tail > 0 ? 0.12 : 0.55) * k.tail); add('tail2', (k.tail > 0 ? 0.06 : 0.3) * k.tail); }
  if (A.sp && !B.tail7) { const s = A.sp.s; add('tail4', s.z * 0.7 - s.y * 0.6, 0, -s.x * 0.7); add('tail5', s.z * 0.9 - s.y * 0.8, 0, -s.x * 0.9); }
  // out of breath: mouth open, jaw and tongue going with it
  if (k.pant > 0.02 && !st.holding && !st.asleep && !['eat', 'drink', 'carried', 'air'].includes(p)) { const q = 0.5 - 0.5 * Math.cos(br.ph * 2 * Math.PI); add('jaw', (0.16 + 0.07 * q) * k.pant); add('tongue1', 0.1 * q * k.pant); }
  apply();
}
export const _breath = br;
