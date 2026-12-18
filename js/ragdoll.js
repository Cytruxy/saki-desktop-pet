// Saki's ragdoll: when you pick her up her body hangs from where you hold her and her legs and tail swing;
// when you let go or throw her she tumbles, bounces and slides, lies there a moment, then gets up.
// It is an "active" ragdoll: points at her joints move freely (Verlet), held together by her bone lengths and
// a stiff torso, while a soft pull toward her animated pose (turned to match how her body lies) keeps her
// looking like a dog with some muscle tone rather than a sack. The result is written back onto her bones.
import * as THREE from 'three';
import { S, clamp, damp, wx, wy, Wm, GLASS } from './state.js';

// simulated bones, parents before children
const SIM = ['hips', 'spine1', 'spine2', 'chest', 'neck1', 'neck2', 'head', 'jaw', 'ear_L', 'ear_R',
  'shoulder_L', 'upperarm_L', 'forearm_L', 'wrist_L', 'fpaw_L', 'shoulder_R', 'upperarm_R', 'forearm_R', 'wrist_R', 'fpaw_R',
  'thigh_L', 'shin_L', 'hock_L', 'hpaw_L', 'thigh_R', 'shin_R', 'hock_R', 'hpaw_R',
  'tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6', 'tail7', 'tail8'];
// which point a bone points at (its main child); hips, chest and head also take a sideways axis
const AIM = { hips: 'spine1', spine1: 'spine2', spine2: 'chest', chest: 'neck1', neck1: 'neck2', neck2: 'head', head: 'jaw',
  shoulder_L: 'upperarm_L', upperarm_L: 'forearm_L', forearm_L: 'wrist_L', wrist_L: 'fpaw_L',
  shoulder_R: 'upperarm_R', upperarm_R: 'forearm_R', forearm_R: 'wrist_R', wrist_R: 'fpaw_R',
  thigh_L: 'shin_L', shin_L: 'hock_L', hock_L: 'hpaw_L', thigh_R: 'shin_R', shin_R: 'hock_R', hock_R: 'hpaw_R',
  tail1: 'tail2', tail2: 'tail3', tail3: 'tail4', tail4: 'tail5', tail5: 'tail6', tail6: 'tail7', tail7: 'tail8' };
const SIDE = { hips: ['thigh_L', 'thigh_R'], chest: ['shoulder_L', 'shoulder_R'], head: ['ear_L', 'ear_R'] };
// groups held nearly rigid: the pelvis, the ribcage and the skull
const RIGID = [['hips', 'spine1', 'thigh_L', 'thigh_R', 'tail1'], ['spine2', 'chest', 'neck1', 'shoulder_L', 'shoulder_R'], ['neck2', 'head', 'jaw', 'ear_L', 'ear_R']];
const SOFT = [['spine1', 'chest', 0.9], ['hips', 'spine2', 0.85], ['hips', 'chest', 0.7], ['spine1', 'neck1', 0.5], ['chest', 'head', 0.4], ['thigh_L', 'shoulder_L', 0.6], ['thigh_R', 'shoulder_R', 0.6],
  ['thigh_L', 'shoulder_R', 0.5], ['thigh_R', 'shoulder_L', 0.5], ['spine1', 'shoulder_L', 0.6], ['spine1', 'shoulder_R', 0.6], ['spine2', 'thigh_L', 0.6], ['spine2', 'thigh_R', 0.6]];
const GRAB = { head: 'neck2', chest: 'chest', back: 'spine2', rump: 'hips', tail: 'tail2', paw: 'chest' };
const RAD = 0.014;

const N = SIM.length, idx = Object.fromEntries(SIM.map((n, i) => [n, i]));
const P = new Float32Array(N * 3), Q = new Float32Array(N * 3), A = new Float32Array(N * 3), T = new Float32Array(N * 3);
const QA = Array.from({ length: N }, () => new THREE.Quaternion());
let bones = null, group = null, rootBone = null;
const links = [];          // [i, j, stiffness]
export const R = { mode: 'off', w: 0, t: 0, pin: -1, pinOff: new THREE.Vector3(), still: 0, ground: 0, onFloor: false, hits: 0, impact: 0, onLand: null, onUp: null };

export function initRagdoll(model, grp) {
  bones = model.bones; group = grp;
  if (!SIM.every(n => bones[n])) { bones = null; return false; }
  rootBone = bones.hips.parent;
  links.length = 0;
  for (const n of SIM) { const a = AIM[n]; if (a) links.push([idx[n], idx[a], 1]); }
  for (const [n, s] of Object.entries(SIDE)) for (const m of s) links.push([idx[n], idx[m], 1]);
  links.push([idx.neck1, idx.shoulder_L, 1], [idx.neck1, idx.shoulder_R, 1], [idx.chest, idx.shoulder_L, 1], [idx.chest, idx.shoulder_R, 1]);
  links.push([idx.hips, idx.thigh_L, 1], [idx.hips, idx.thigh_R, 1], [idx.hips, idx.tail1, 1]);
  for (const g of RIGID) for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) links.push([idx[g[a]], idx[g[b]], 0.9]);
  for (const [a, b, s] of SOFT) links.push([idx[a], idx[b], s]);
  return true;
}
export const ragActive = () => R.mode !== 'off';

const v = new THREE.Vector3(), u = new THREE.Vector3(), w3 = new THREE.Vector3();
const get = (arr, i, out = v) => out.set(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]);
const put = (arr, i, x) => { arr[i * 3] = x.x; arr[i * 3 + 1] = x.y; arr[i * 3 + 2] = x.z; };

// read the animated pose (world space) after the animation has run this frame
function readAnim() {
  group.updateMatrixWorld(true);
  for (let i = 0; i < N; i++) { const b = bones[SIM[i]]; b.getWorldPosition(v); put(A, i, v); b.getWorldQuaternion(QA[i]); }
}
// a body frame from three points: forward along a->b, sideways along l-r
const mA = new THREE.Matrix4(), mB = new THREE.Matrix4(), qT = new THREE.Quaternion(), QI = new THREE.Quaternion();
function frame(arr, a, b, l, r, out) {
  const f = get(arr, b, new THREE.Vector3()).sub(get(arr, a, u)).normalize();
  const s = get(arr, l, new THREE.Vector3()).sub(get(arr, r, u));
  const up = new THREE.Vector3().crossVectors(f, s).normalize();
  if (up.lengthSq() < 1e-8) up.set(0, 1, 0);
  s.crossVectors(up, f).normalize();
  return out.makeBasis(f, up, s);
}

export function startCarry(region, mouseW) {
  if (!bones) return false;
  readAnim();
  if (R.mode === 'off') { P.set(A); Q.set(A); }
  R.mode = 'carry'; R.t = 0; R.still = 0; R.impact = 0;
  R.pin = idx[GRAB[region] || 'spine2'];
  get(P, R.pin, R.pinOff).sub(mouseW);
  return true;
}
// let go: every point keeps the hand's velocity (m/s); dt is the frame step used to seed Verlet
export function release(vx, vy) {
  if (R.mode === 'off') return;
  R.mode = 'fly'; R.t = 0; R.still = 0; R.pin = -1; R.hits = 0;
  const dt = 1 / 120;
  for (let i = 0; i < N; i++) {
    // keep what the swing already gave each point, plus the throw
    Q[i * 3] = P[i * 3] - vx * dt; Q[i * 3 + 1] = P[i * 3 + 1] - vy * dt;
  }
}
export function stopRagdoll() { R.mode = 'off'; R.w = 0; R.pin = -1; }

function groundAt(x, y, surfaceAt) { return surfaceAt(x, y + 0.04).y; }

function simulate(dt, mouseW, surfaceAt) {
  const steps = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / steps;
  // the animated pose, turned and moved to sit on her body as it lies now
  const torsoA = frame(A, idx.hips, idx.chest, idx.thigh_L, idx.thigh_R, mA);
  const fixed = R.mode === 'up';
  const k = R.kOverride ?? ({ carry: 0.28, fly: 0.16, limp: 0.045, up: 0.35 }[R.mode] ?? 0.05);
  const damping = R.mode === 'carry' ? 0.982 : R.mode === 'fly' ? 0.988 : 0.97;
  for (let s = 0; s < steps; s++) {
    if (fixed) T.set(A);
    else {
      const torsoR = frame(P, idx.hips, idx.chest, idx.thigh_L, idx.thigh_R, mB);
      qT.setFromRotationMatrix(mB.multiply(mA.clone().invert()));
      // held up, she rights herself: her pose is pulled gently back toward upright, so she swings and settles
      // hanging the right way up rather than spinning freely around your hand
      if (R.mode === 'carry') qT.slerp(QI, 0.035);
      const hr = get(P, idx.hips, new THREE.Vector3()), ha = get(A, idx.hips, new THREE.Vector3());
      for (let i = 0; i < N; i++) { get(A, i, u).sub(ha).applyQuaternion(qT).add(hr); put(T, i, u); }
      mA.copy(torsoA);
    }
    const g = -9.8 * h * h * (R.gScale ?? 1);
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      for (let c = 0; c < 3; c++) {
        const x = P[o + c], vel = (x - Q[o + c]) * damping;
        Q[o + c] = x;
        P[o + c] = x + vel + (c === 1 ? g : 0) + (T[o + c] - x) * k;
      }
    }
    if (R.pin >= 0) {
      const o = R.pin * 3;
      u.copy(mouseW).add(R.pinOff);
      P[o] += (u.x - P[o]) * 0.6; P[o + 1] += (u.y - P[o + 1]) * 0.6; P[o + 2] += (u.z - P[o + 2]) * 0.6;
      R.pinOff.z = damp(R.pinOff.z, 0.04 - mouseW.z, 3, h);
    }
    for (let it = 0; it < 6; it++) {
      for (const [i, j, st] of links) {
        const a = i * 3, b = j * 3;
        const ax = A[b] - A[a], ay = A[b + 1] - A[a + 1], az = A[b + 2] - A[a + 2], rest = Math.hypot(ax, ay, az);
        const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2], d = Math.hypot(dx, dy, dz) || 1e-6;
        const f = (d - rest) / d * 0.5 * st;
        const wa = i === R.pin ? 0 : 1, wb = j === R.pin ? 0 : 1, ws = wa + wb || 1;
        P[a] += dx * f * 2 * wa / ws; P[a + 1] += dy * f * 2 * wa / ws; P[a + 2] += dz * f * 2 * wa / ws;
        P[b] -= dx * f * 2 * wb / ws; P[b + 1] -= dy * f * 2 * wb / ws; P[b + 2] -= dz * f * 2 * wb / ws;
      }
      // the floor, window tops and the sides of the screen
      const x1 = Wm() - 0.03, zb = -0.3, zf = GLASS() - 0.04;
      for (let i = 0; i < N; i++) {
        const o = i * 3;
        const gy = groundAt(P[o], Q[o + 1], surfaceAt) + RAD;
        if (P[o + 1] < gy) {
          const vy = P[o + 1] - Q[o + 1];
          if (vy < -0.012 && i === idx.spine2) { R.hits++; R.impact = Math.max(R.impact, -vy / h); }
          P[o + 1] = gy;
          Q[o + 1] = gy + vy * 0.25;                                     // a little bounce
          Q[o] += (P[o] - Q[o]) * 0.35; Q[o + 2] += (P[o + 2] - Q[o + 2]) * 0.35;  // friction
        }
        if (P[o] < 0.03) { P[o] = 0.03; Q[o] = P[o] + (P[o] - Q[o]) * 0.3; }
        if (P[o] > x1) { P[o] = x1; Q[o] = P[o] + (P[o] - Q[o]) * 0.3; }
        if (P[o + 2] < zb) P[o + 2] = zb;
        if (P[o + 2] > zf) P[o + 2] = zf;
      }
    }
  }
}

// write the simulated pose back onto her bones, blended with the animation by R.w
const qw = new THREE.Quaternion(), qp = new THREE.Quaternion(), qr = new THREE.Quaternion(), qo = new THREE.Quaternion();
const OUT = Array.from({ length: N }, () => new THREE.Quaternion());
const fa = new THREE.Matrix4(), fr = new THREE.Matrix4();
function apply(D) {
  const wgt = R.w;
  // move the whole dog so her hips are where the ragdoll's hips are; while she gets up only the drawing
  // moves, so she ends exactly where she was handed back
  get(P, idx.hips, v); get(A, idx.hips, u);
  w3.copy(v).sub(u);
  if (R.mode !== 'up') { D.x += w3.x; D.y += w3.y; D.z += w3.z; group.position.set(D.x, D.y, D.z); }
  else group.position.set(D.x + w3.x * wgt, D.y + w3.y * wgt, D.z + w3.z * wgt);
  group.updateMatrixWorld(true);
  rootBone.getWorldQuaternion(qp);
  for (let i = 0; i < N; i++) {
    const n = SIM[i];
    if (SIDE[n]) {
      const [l, r] = SIDE[n].map(m => idx[m]);
      frame(A, i, idx[AIM[n]], l, r, fa); frame(P, i, idx[AIM[n]], l, r, fr);
      qr.setFromRotationMatrix(fr.multiply(fa.invert()));
    } else if (AIM[n]) {
      const j = idx[AIM[n]];
      const da = get(A, j, new THREE.Vector3()).sub(get(A, i, u)).normalize();
      const dr = get(P, j, new THREE.Vector3()).sub(get(P, i, u)).normalize();
      qr.setFromUnitVectors(da, dr);
    } else {
      // an end bone (jaw, ears, paws, tail tip): turns with its parent
      const pi = idx[bones[n].parent.name];
      qr.copy(OUT[pi]).multiply(qo.copy(QA[pi]).invert());
    }
    qw.copy(qr).multiply(QA[i]);
    OUT[i].copy(QA[i]).slerp(qw, wgt);
  }
  // world -> local, parents first
  for (let i = 0; i < N; i++) {
    const b = bones[SIM[i]], pi = idx[b.parent.name];
    const pw = pi !== undefined ? OUT[pi] : qp;
    b.quaternion.copy(qo.copy(pw).invert().multiply(OUT[i]));
  }
}

// Runs after the animation each frame. mouseW: the hand in world space (when carrying).
export function updateRagdoll(dt, D, mouseW, surfaceAt) {
  if (!bones || R.mode === 'off') return;
  R.t += dt;
  readAnim();
  simulate(dt, mouseW, surfaceAt);
  // how much of her is ragdoll
  const want = R.mode === 'up' ? 0 : 1;
  R.w = damp(R.w, want, R.mode === 'up' ? 5 : 14, dt);
  if (R.mode === 'fly' || R.mode === 'limp') {
    // settled? (slow and low)
    let sp = 0; for (let i = 0; i < N * 3; i++) sp = Math.max(sp, Math.abs(P[i] - Q[i]));
    sp /= Math.max(1e-3, dt / Math.max(1, Math.ceil(dt * 120)));
    const hy = P[idx.spine2 * 3 + 1] - groundAt(P[idx.spine2 * 3], P[idx.spine2 * 3 + 1], surfaceAt);
    R.still = sp < 0.6 && hy < 0.2 ? R.still + dt : 0;
    R.dbg = [+sp.toFixed(2), +hy.toFixed(2), R.mode, +R.t.toFixed(2)];
    if (R.mode === 'fly' && (R.still > 0.2 || R.t > 3.5)) { R.mode = 'limp'; R.t = 0; R.onLand?.(R.impact); }
    else if (R.mode === 'limp' && R.t > 0.7 + Math.min(1.2, R.impact * 0.25)) {
      R.mode = 'up'; R.t = 0;
      // hand her back: standing where her body lies, facing the way her body points
      get(P, idx.hips, v); get(P, idx.chest, u);
      const yaw = Math.atan2(u.x - v.x, u.z - v.z);
      R.onUp?.((v.x + u.x) / 2, yaw);
    }
  }
  apply(D);
  if (R.mode === 'up' && R.w < 0.02) stopRagdoll();
}
export function ragHips(out) { return get(P, idx.hips, out); }
