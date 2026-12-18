// Saki's body and mind: where she is, how she moves between the floor, window tops and the glass,
// what she wants (gentle needs), what she chooses to do, and how she answers you.
import * as THREE from 'three';
import { S, MODEL, clamp, lerp, rand, pick, smooth, angDiff, damp, wx, wy, Wm, Hm, EYE_D, GLASS, decayNeeds, save } from './state.js';
import { floor, surfaceById, surfaceAt, props, spawn, remove, find, setKibble, setWater, stampPaw, ropeEnd, ropeFreeEnd } from './world.js';
import { sfx, maybeBoof } from './audio.js';
import { toScreen, eyePos } from './render.js';
import { neighbour } from './desk.js';
import { R as RAG, startCarry, release as ragRelease, stopRagdoll } from './ragdoll.js';

export class Cancel extends Error {}
export const hooks = { bubble: () => {}, switchDisplay: async () => false, toast: () => {}, roam: () => [0, Wm()], otherScreens: () => [] };

export const D = {
  x: 1, y: 0, z: 0, yaw: Math.PI / 2 - 0.12, roll: 0, surf: 'floor', posture: 'stand',
  air: false, vx: 0, vy: 0, carried: false, grab: null, moveTarget: null, gait: 'walk',
  jump: null, holding: null, lastRub: -99, rubAccum: 0, rubRegion: null, petStreak: 0,
  lookMode: 'auto', lookPoint: null, asleep: false, lastInteract: 0, cool: {}, pawT: { L: 0, R: 0 }, pawY: { L: 0, R: 0 },
  expr: 'neutral', exprUntil: 0, exprAt: 0,     // her current expression (an EARS name in anim.js) and how long an activity holds it
  tug: null, lookToy: null, lookBias: 0, heldAt: 0, askMiss: 0, squeaks: 0, awayAfter: 900,   // awayAfter: seconds without your mouse before she greets you again
};
let A = null, M = null, group = null, mouthLocal = new THREE.Vector3();
export function attach(anim, model, grp, mouth) { A = anim; M = model; group = grp; mouthLocal.copy(mouth); }

// ---------- coroutine plumbing ----------
let ctx = { cancelled: false }, pending = null, current = '';
const waiters = [];
export function until(cond) { const c = ctx; return new Promise((res, rej) => waiters.push({ cond, res, rej, c })); }
export const wait = (s) => { const t0 = S.time; return until(() => S.time - t0 >= s); };
function tickWaiters() {
  for (let i = waiters.length - 1; i >= 0; i--) {
    const w = waiters[i];
    if (w.c.cancelled) { waiters.splice(i, 1); w.rej(new Cancel()); }
    else { let ok = false; try { ok = w.cond(); } catch (e) { ok = true; } if (ok) { waiters.splice(i, 1); w.res(); } }
  }
}
function guard(p) { const done = { v: false }; p.then(() => done.v = true); return until(() => done.v); }
export function interrupt(fn, name = '') { pending = { fn, name }; ctx.cancelled = true; D.moveTarget = null; }
export function activityName() { return current; }
const cool = (k, sec) => { if ((D.cool[k] ?? -1e9) + sec > S.time) return false; D.cool[k] = S.time; return true; };

// ---------- postures ----------
const LOOP = { stand: 'Idle', sit: 'Sit', lie: 'Lie down', belly: 'Belly up', nap: 'Nap', sleep: 'Sleep side', glass: 'At glass',
  pawask: 'Paw ask', beg: 'Beg', bow: 'Play bow', eat: 'Eat', drink: 'Drink', carried: 'Carried', air: 'Fall', move: 'Walk' };
const EDGES = {
  stand: { sit: ['fade', 'Sit', 0.45], glass: ['once', 'Rear up'], bow: ['fade', 'Play bow', 0.3], eat: ['fade', 'Eat', 0.5], drink: ['fade', 'Drink', 0.5] },
  sit: { stand: ['fade', 'Idle', 0.4], lie: ['fade', 'Lie down', 0.75], pawask: ['fade', 'Paw ask', 0.3], beg: ['fade', 'Beg', 0.5] },
  lie: { sit: ['fade', 'Sit', 0.6], stand: ['fade', 'Idle', 0.6], belly: ['once', 'Roll to back'], nap: ['fade', 'Nap', 1.3], sleep: ['fade', 'Sleep side', 1.5] },
  belly: { lie: ['once', 'Roll off back'] },
  nap: { lie: ['fade', 'Lie down', 0.9] }, sleep: { lie: ['fade', 'Lie down', 1.4] },
  glass: { stand: ['fade', 'Idle', 0.4] }, pawask: { sit: ['fade', 'Sit', 0.3] }, beg: { sit: ['fade', 'Sit', 0.45] },
  bow: { stand: ['fade', 'Idle', 0.3] }, eat: { stand: ['fade', 'Idle', 0.45] }, drink: { stand: ['fade', 'Idle', 0.45] },
  move: { stand: ['fade', 'Idle', 0.3] }, carried: { stand: ['fade', 'Idle', 0.3] }, air: { stand: ['once', 'Land'] },
};
function route(from, to) {
  if (from === to) return [];
  const prev = { [from]: null }, q = [from];
  while (q.length) {
    const p = q.shift();
    for (const n of Object.keys(EDGES[p] || {})) if (!(n in prev)) { prev[n] = p; if (n === to) { const path = [n]; let c = p; while (c !== from) { path.unshift(c); c = prev[c]; } return path; } q.push(n); }
  }
  return null;
}
export async function posture(target) {
  if (D.posture === 'move') { D.moveTarget = null; }
  const path = route(D.posture, target);
  if (!path) return;
  for (const nxt of path) {
    const [kind, clip, fade] = EDGES[D.posture][nxt];
    if (kind === 'fade') { A.play(clip, { fade }); D.posture = nxt; await wait(fade * 0.9); }
    else { await guard(A.play(clip, { fade: 0.25, once: true })); D.posture = nxt; A.play(LOOP[nxt], { fade: 0.12 }); }
    if (nxt === 'belly') D.cool.belly = S.time;
  }
}
// play a one-shot from a posture and come back to it
export async function once(clip, back = D.posture, fade = 0.25) {
  await guard(A.play(clip, { fade, once: true }));
  A.play(LOOP[back], { fade: 0.3 });
}

// ---------- locomotion ----------
const TS = { walk: 1.45, trot: 1, run: 1 };          // walk cadence of a small dog; speed scales with it so paws stay planted
const SPEED = { walk: MODEL.speeds.walk * TS.walk, trot: MODEL.speeds.trot, run: MODEL.speeds.run };
const GAITS = { walk: 'Walk', trot: 'Trot', run: 'Run' };
function surf() { return surfaceById(D.surf) || floor; }
function reachableFrom(a) {
  const out = [];
  for (const b of S.surfaces) {
    if (b === a) continue;
    const dy = b.y - a.y;
    if (dy > 0.95 || dy < -2.6) continue;
    const gap = Math.max(b.x0 - a.x1, a.x0 - b.x1, 0);
    if (gap > 0.55) continue;
    out.push(b);
  }
  return out;
}
function planSurfaces(goal) {
  const start = surf(); if (goal === start) return [start];
  const prev = new Map([[start, null]]), q = [start];
  while (q.length) {
    const s = q.shift();
    for (const n of reachableFrom(s)) if (!prev.has(n)) { prev.set(n, s); if (n === goal) { const p = [n]; let c = s; while (c) { p.unshift(c); c = prev.get(c); } return p; } q.push(n); }
  }
  return null;
}
export function reachableWindows() { return S.surfaces.filter(s => !s.floor && planSurfaces(s)); }
const inset = (s, x, m = 0.16) => clamp(x, s.x0 + m, s.x1 - m);

export async function moveTo(tx, { z = 0, gait = 'walk', surfId = null, face = null } = {}) {
  const goal = surfId ? surfaceById(surfId) : surf();
  if (!goal) return false;
  const chain = planSurfaces(goal);
  if (!chain) return false;
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1], b = chain[i];
    // takeoff and landing points
    let xa, xb;
    const lo = Math.max(a.x0, b.x0) + 0.16, hi = Math.min(a.x1, b.x1) - 0.16;
    if (b.y < a.y - 0.01 && !a.floor) {
      // going down: walk to the edge of this window and drop off past it, toward where we're headed
      let dir = Math.sign(tx - D.x) || (D.x - a.x0 < a.x1 - D.x ? -1 : 1);
      const edge = (d) => d > 0 ? a.x1 : a.x0;
      const fits = (d) => edge(d) + d * 0.3 >= b.x0 + 0.12 && edge(d) + d * 0.3 <= b.x1 - 0.12;
      if (!fits(dir)) dir = -dir;
      xa = edge(dir) - dir * 0.1; xb = clamp(edge(dir) + dir * 0.3, b.x0 + 0.12, b.x1 - 0.12);
    } else if (lo <= hi) { xa = clamp(D.x, lo, hi); xb = clamp(xa + Math.sign((tx - xa) || 1) * 0.22, b.x0 + 0.16, b.x1 - 0.16); }
    else if (b.x0 > a.x1) { xa = a.x1 - 0.12; xb = b.x0 + 0.2; } else { xa = a.x0 + 0.12; xb = b.x1 - 0.2; }
    await walkLeg(xa, 0, gait === 'run' ? 'trot' : gait);
    await jumpTo(b, xb);
  }
  const s = surf();
  const last = s.floor ? tx : inset(s, tx);
  if (s.floor && (last < -0.1 || last > Wm() + 0.1)) return crossTo(last < 0 ? -1 : 1, gait);
  await walkLeg(s.floor ? clamp(last, 0.12, Wm() - 0.12) : last, s.floor ? z : 0, gait);
  if (face !== null) await turnTo(face);
  return true;
}
async function crossTo(side, gait) {
  const nb = neighbour(side);
  if (!nb) { await walkLeg(side < 0 ? 0.2 : Wm() - 0.2, 0, gait); return false; }
  await walkLeg(side < 0 ? -0.34 : Wm() + 0.34, 0, gait, true);
  const ok = await hooks.switchDisplay(nb, side);
  if (ok) await walkLeg(side < 0 ? Wm() - 0.6 : 0.6, 0, gait, true);
  return ok;
}
async function walkLeg(tx, tz, gait, offscreen = false) {
  if (Math.hypot(tx - D.x, tz - D.z) < 0.02) return;
  if (D.posture !== 'move' && D.posture !== 'stand') await posture('stand');
  D.posture = 'move'; D.gait = gait; D.offscreen = offscreen;
  A.play(GAITS[gait], { fade: 0.25, timeScale: TS[gait] });
  D.moveTarget = { x: tx, z: tz };
  await until(() => !D.moveTarget);
}
export async function turnTo(yaw) {
  if (Math.abs(angDiff(D.yaw, yaw)) < 0.12) return;
  if (!['stand', 'move'].includes(D.posture)) await posture('stand');
  D.posture = 'move'; A.play('Walk', { fade: 0.2, timeScale: 0.75 });
  D.turnTarget = yaw;
  await until(() => D.turnTarget === null);
  A.play('Idle', { fade: 0.3 }); D.posture = 'stand';
}
async function jumpTo(b, xb) {
  if (D.posture !== 'stand') await posture('stand');
  const dir = Math.sign(xb - D.x) || Math.sign(Math.sin(D.yaw)) || 1;
  if (Math.abs(D.z) > 0.03) await walkLeg(D.x, 0, 'walk');
  await turnTo(dir > 0 ? Math.PI / 2 - 0.12 : -Math.PI / 2 + 0.12);
  const drop = D.y - b.y;
  if (drop > 0.62) {           // big drop: hop off the edge and fall
    D.posture = 'air'; A.play('Fall', { fade: 0.15 });
    D.air = true; D.vx = dir * Math.max(0.55, Math.abs(xb - D.x) / 0.45); D.vy = 0.9; D.surf = null;
    await until(() => !D.air && D.posture === 'stand');
    return;
  }
  D.jump = { xa: D.x, ya: D.y, xb, yb: b.y, up: b.y > D.y, surf: b.id };
  sfx.huff();
  await guard(A.play('Jump', { fade: 0.15, once: true }));
  D.x = xb; D.y = b.y; D.surf = b.id; D.jump = null;
  A.play('Idle', { fade: 0.2 }); D.posture = 'stand';
}

// ---------- per-frame body update ----------
const tmpV = new THREE.Vector3();
export function updateBody(dt) {
  tickWaiters();
  const s = surf();
  if (D.rag) {
    // the ragdoll moves her (see ragdoll.js); just let her roll settle
    D.roll = 0;
  } else if (D.carried && D.grab) {
    const g = D.grab;
    const tx = wx(S.mouse.x) - g.dx, ty = wy(S.mouse.y) - g.dy;
    const ox = D.x;
    D.x = damp(D.x, tx, 16, dt); D.y = damp(D.y, ty, 16, dt); D.z = damp(D.z, 0, 6, dt);
    const vx = (D.x - ox) / Math.max(dt, 1e-3);
    D.roll = damp(D.roll, clamp(-vx * 0.25, -0.45, 0.45), 6, dt);
    D.yaw = damp(D.yaw, Math.sign(Math.sin(D.yaw) || 1) * 0.75, 3, dt);
  } else if (D.air) {
    const py0 = D.y;
    D.vy -= 9.8 * dt; D.x += D.vx * dt; D.y += D.vy * dt;
    D.roll = damp(D.roll, 0, 5, dt);
    if (D.x < 0.15 || D.x > Wm() - 0.15) { D.x = clamp(D.x, 0.15, Wm() - 0.15); D.vx = 0; }
    if (D.vy < 0) {
      const t = surfaceAt(D.x, py0 + 0.001);
      if (D.y <= t.y) {
        const hard = D.vy < -3;
        D.y = t.y; D.surf = t.id; D.air = false; D.vx = 0; D.vy = 0;
        D.posture = 'air';
        sfx.thump();
        A.play('Land', { fade: 0.08, once: true }).then(() => { if (!D.air && !D.carried) { D.posture = 'stand'; A.play('Idle', { fade: 0.25 }); if (hard && Math.random() < 0.7) setTimeout(() => { if (D.posture === 'stand' && !pending) interrupt(async () => { await once('Shake off', 'stand'); }, 'shake'); }, 400); } });
        setTimeout(() => { if (D.posture === 'air' && !D.air && !D.carried) { D.posture = 'stand'; A.play('Idle', { fade: 0.25 }); } }, 700);
      }
    }
  } else if (D.jump) {
    const j = D.jump, t = A.baseTime();
    const u = j.t0 !== undefined ? clamp((S.time - j.t0) / j.dur, 0, 1) : clamp((t - 0.25) / 0.5, 0, 1);
    D.x = lerp(j.xa, j.xb, smooth(u));
    D.y = j.ya + (j.yb - j.ya) * (j.up ? Math.sin(u * Math.PI / 2) : 1 - Math.cos(u * Math.PI / 2)) + (j.arc || 0) * Math.sin(u * Math.PI);
  } else {
    D.y = s.y; if (!D.moveTarget) D.roll = damp(D.roll, 0, 6, dt);
    if (D.turnTarget != null) {
      const e = angDiff(D.yaw, D.turnTarget);
      const st = clamp(e, -2.4 * dt, 2.4 * dt); D.yaw += st;
      if (Math.abs(e) < 0.05) { D.yaw = D.turnTarget; D.turnTarget = null; }
    } else if (D.moveTarget) {
      const mt = D.moveTarget;
      const dx = mt.x - D.x, dz = mt.z - D.z, dist = Math.hypot(dx, dz);
      let gait = D.gait;
      if (dist < 0.22 && gait !== 'walk' && !mt.dash) { gait = 'walk'; D.gait = 'walk'; A.play('Walk', { fade: 0.25, timeScale: TS.walk }); }
      const want = Math.atan2(dx, dz + 0.12 * Math.abs(dx));
      const err = angDiff(D.yaw, want);
      // turning: quicker at speed, and she banks into the turn a little when trotting or running
      const turn = clamp(err, -3.2 * dt, 3.2 * dt);
      D.yaw += turn;
      const f = Math.max(0.12, Math.cos(clamp(err, -1.5, 1.5)) ** 2);
      // speed builds up and eases off instead of jumping: she accelerates out of a stand and slows into a stop
      const target = SPEED[gait] * f * (mt.dash ? 1 : clamp(dist / (gait === 'walk' ? 0.08 : 0.2), 0.35, 1));
      D.spd = damp(D.spd ?? 0, target, target > (D.spd ?? 0) ? (gait === 'run' ? 5 : 7) : 9, dt);
      const sp = Math.max(D.spd, 0.04);
      A.setSpeed(TS[gait] * clamp(sp / SPEED[gait], 0.45, 1.1));
      const bank = gait === 'walk' ? 0 : clamp(-(turn / Math.max(dt, 1e-3)) * sp * 0.05, -0.13, 0.13);
      D.roll = damp(D.roll, bank, 6, dt);
      const step = Math.min(dist, sp * dt);
      if (dist > 1e-4) { D.x += dx / dist * step; D.z += dz / dist * step; }
      if (!D.offscreen && s.floor) D.x = clamp(D.x, -0.4, Wm() + 0.4);
      if (!s.floor) D.x = clamp(D.x, s.x0 + 0.1, s.x1 - 0.1);
      if (dist < 0.015) { D.moveTarget = null; D.spd = 0; A.play('Idle', { fade: 0.3 }); D.posture = 'stand'; }
      const drain = { walk: 0.25, trot: 0.6, run: 2.4 }[gait];
      S.needs.energy = clamp(S.needs.energy - drain * dt / 3600, 0, 1);
    }
  }
  // needs
  decayNeeds(dt);
  const sleeping = D.posture === 'nap' || D.posture === 'sleep';
  S.needs.energy = clamp(S.needs.energy + (sleeping ? 3.6 : -0.1) * dt / 3600, 0, 1);
  // glass paw prints
  if (D.posture === 'glass' || D.posture === 'pawask') stampPaws();
  // look and mood
  updateLook(dt);
  updatePetting(dt);
  updateExpression();
  watchToys();
  // place
  group.position.set(D.x, D.y, D.z);
  group.rotation.set(0, D.yaw, D.roll, 'YXZ');
  save();
}
function stampPaws() {
  const gz = GLASS();
  for (const s of ['L', 'R']) {
    const b = M.bones['fpaw_' + s]; if (!b) continue;
    b.getWorldPosition(tmpV);
    const vy = tmpV.y - D.pawY[s]; D.pawY[s] = tmpV.y;
    if (tmpV.z > gz - 0.035 && vy < -0.0008 && S.time - D.pawT[s] > 0.55) {
      D.pawT[s] = S.time;
      const [sx, sy] = toScreen(tmpV);
      stampPaw(sx, sy, (EYE_D() / (EYE_D() - tmpV.z)) * S.ppm / 460);
    }
  }
}

// ---------- looking ----------
function headWorld(out) { return M.bones.head ? M.bones.head.getWorldPosition(out) : out.set(D.x, D.y + 0.33, D.z); }
const hv = new THREE.Vector3();
function updateLook(dt) {
  const p = D.posture;
  if (['belly', 'nap', 'sleep', 'eat', 'drink', 'air'].includes(p) || D.jump) { A.noLook(); return; }
  let target = null;
  const mouseRecent = S.time - S.mouse.lastMove < 3.5 && S.mouse.inside;
  if (D.lookMode === 'you') target = eyePos();
  else if (D.lookMode === 'point' && D.lookPoint) target = D.lookPoint;
  else if (D.lookMode === 'toy' && D.lookToy && !D.lookToy.gone && D.holding !== D.lookToy) target = tmpV.set(D.lookToy.x, D.lookToy.y, (D.lookToy.z || 0) + D.lookBias);
  else if (D.lookMode === 'cursor' || (D.lookMode === 'auto' && S.settings.follow && mouseRecent)) target = tmpV.set(wx(S.mouse.x), wy(S.mouse.y), GLASS() * 0.5);
  else if (D.lookMode === 'auto' && (Math.sin(S.time * 0.21) > 0.55)) target = eyePos();
  if (!target) { A.noLook(); return; }
  headWorld(hv);
  const vx = target.x - hv.x, vy = target.y - hv.y, vz = target.z - hv.z;
  const c = Math.cos(D.yaw), s = Math.sin(D.yaw);
  const bx = c * vx - s * vz, bz = s * vx + c * vz;
  const yaw = Math.atan2(bx, bz), pitch = -Math.atan2(vy, Math.hypot(bx, bz));
  if (Math.abs(yaw) > 1.75) { A.noLook(); return; }
  A.lookAt(yaw, pitch, p === 'move' ? 0.5 : 1);
}

// ---------- petting ----------
export function rub(dist, region) {
  if (D.carried) return;
  D.rubAccum += dist; D.rubRegion = region;
  if (D.rubAccum > 90) D.lastRub = S.time;
}
function updatePetting(dt) {
  D.rubAccum *= Math.exp(-dt * 2.5);
  const petting = S.time - D.lastRub < 0.7;
  const p = D.posture;
  if (petting) {
    D.petStreak += dt; D.lastInteract = S.time;
    S.needs.affection = clamp(S.needs.affection + 0.07 * dt, 0, 1);
    const asleep = p === 'nap' || p === 'sleep';
    // she leans into your hand: toward the side of her the cursor is on
    const toHand = clamp(sideOf(wx(S.mouse.x), D.z + 0.25) * 5, -1, 1);
    A.mood({ eyes: asleep ? 1 : (D.rubRegion === 'head' ? 0.72 : 0.5), wag: asleep ? 0.2 : 0.85, lean: D.rubRegion === 'head' ? 0.7 : 0.25, press: asleep || p === 'belly' ? 0 : toHand * (D.rubRegion === 'head' ? 0.6 : 1) });
    if (!asleep && p !== 'belly') D.lookMode = 'you';
    if (p === 'belly' && (D.rubRegion === 'belly') && A.baseName !== 'Belly rub') A.play('Belly rub', { fade: 0.2 });
    if (['lie', 'nap', 'sleep'].includes(p) && cool('thump', 0.55)) sfx.thump();
    if (cool('petSound', 7 + Math.random() * 5)) (Math.random() < 0.6 ? sfx.sigh : sfx.huff)();
    if (p === 'move' && !['fetch', 'eat', 'drink', 'treat', 'trick', 'tug', 'squeak', 'keepaway', 'greet'].includes(current)) interrupt(beingPet, 'pet');
    if (D.petStreak > 7 && ['stand', 'sit', 'lie'].includes(p) && cool('flop', 50) && Math.random() < 0.4 && current !== 'belly') interrupt(showBelly, 'belly');
    if (!D.countedPet) { S.stats.pets++; D.countedPet = true; }
  } else {
    if (D.petStreak > 0) { D.petStreak = Math.max(0, D.petStreak - dt * 2); if (D.petStreak === 0) D.countedPet = false; }
    if (p === 'belly' && A.baseName === 'Belly rub' && S.time - D.lastRub > 1.2) A.play('Belly up', { fade: 0.3 });
    if (D.lookMode === 'you' && S.time - D.lastRub < 2.5 && !D.holdLook) D.lookMode = 'auto';
    A.mood({ press: 0 });
    if (!D.moodHold) A.mood({ eyes: ['nap', 'sleep'].includes(p) ? 1 : 0, wag: baseWag(), lean: 0 });
  }
}
function baseWag() {
  const n = S.needs; const happy = (n.affection + n.fun) / 2;
  if (['nap', 'sleep', 'belly', 'eat', 'drink'].includes(D.posture)) return 0;
  return clamp(0.1 + happy * 0.3, 0, 0.5);
}

// ---------- hit testing ----------
const SPHERES = [['head', 'head', 0.075], ['jaw', 'head', 0.06], ['ear2_L', 'head', 0.035], ['ear2_R', 'head', 0.035], ['neck2', 'chest', 0.075],
  ['chest', 'chest', 0.105], ['spine2', 'back', 0.1], ['spine1', 'back', 0.1], ['hips', 'rump', 0.1], ['tail2', 'tail', 0.055], ['tail4', 'tail', 0.05],
  ['forearm_L', 'paw', 0.035], ['forearm_R', 'paw', 0.035], ['shin_L', 'paw', 0.04], ['shin_R', 'paw', 0.04], ['fpaw_L', 'paw', 0.03], ['fpaw_R', 'paw', 0.03], ['hpaw_L', 'paw', 0.03], ['hpaw_R', 'paw', 0.03]];
export function hitTest(x, y) {
  if (!M || S.hidden) return null;
  let best = null, bd = 1e9;
  for (const [bn, region, r] of SPHERES) {
    const b = M.bones[bn]; if (!b) continue;
    b.getWorldPosition(tmpV);
    const [sx, sy] = toScreen(tmpV);
    const k = EYE_D() / Math.max(0.2, EYE_D() - tmpV.z);
    const rad = r * S.ppm * k + 3;
    const d = Math.hypot(sx - x, sy - y);
    if (d < rad && d / rad < bd) { bd = d / rad; best = region; }
  }
  if (!best) return null;
  if (D.posture === 'belly' && ['chest', 'back', 'paw'].includes(best)) return 'belly';
  return best;
}
export function headScreen() {
  headWorld(hv); hv.y += 0.16;
  return toScreen(hv);
}

// ---------- reactions to you ----------
export function boop() {
  D.lastInteract = S.time;
  S.needs.affection = clamp(S.needs.affection + 0.03, 0, 1);
  if (D.posture === 'nap' || D.posture === 'sleep') { interrupt(wakeUp, 'wake'); return; }
  A.overlay('Ears up'); express('alert', 1.3); D.lookMode = 'you'; D.holdLook = true;
  A.mood({ wag: 0.95 }); D.moodHold = true;
  setTimeout(() => { D.holdLook = false; D.moodHold = false; if (D.lookMode === 'you') D.lookMode = 'auto'; }, 2200);
  if (Math.random() < 0.2) setTimeout(() => A.overlay('Lick lips'), 600);
}
export function grabStart(region) {
  if (D.posture === 'eat' || D.posture === 'drink') { /* lift her away from her bowl anyway */ }
  D.lastInteract = S.time;
  interrupt(async () => { await until(() => !D.carried && !D.air && D.posture === 'stand'); }, 'carried');
  D.moveTarget = null; D.jump = null; D.turnTarget = null;
  if (D.holding) dropHeld(0);
  D.carried = true; D.air = false; D.surf = null;
  D.grab = { dx: 0, dy: 0.3 };
  D.grab.dx = wx(S.mouse.x) - D.x; D.grab.dy = clamp(wy(S.mouse.y) - D.y, 0.18, 0.42);
  D.posture = 'carried'; A.play('Carried', { fade: 0.25 });
  express('airplane', 0.8); A.mood({ wag: 0.25 });
  // ragdoll: she hangs from where you hold her
  D.rag = S.settings.ragdoll !== false && startCarry(region, new THREE.Vector3(wx(S.mouse.x), wy(S.mouse.y), 0));
}
// the ragdoll has come to rest: hand her back to her own legs, where her body lies
export function ragGetUp(x, yaw) {
  const t = surfaceAt(x, D.y + 0.3);
  D.rag = false;
  D.carried = false; D.air = false; D.jump = null; D.moveTarget = null;
  D.x = clamp(x, 0.15, Wm() - 0.15); D.y = t.y; D.z = clamp(D.z, -0.05, 0.05); D.surf = t.id; D.yaw = yaw; D.roll = 0;
  D.posture = 'air';
  A.play('Land', { fade: 0.2, once: true }).then(() => {
    if (D.air || D.carried || D.rag) return;
    D.posture = 'stand'; A.play('Idle', { fade: 0.3 });
    if (Math.random() < 0.75) setTimeout(() => { if (D.posture === 'stand' && !pending && !D.rag) interrupt(async () => { await once('Shake off', 'stand'); }, 'shake'); }, 250);
  });
}
export function grabEnd(vx, vy) {
  if (!D.carried) return;
  if (D.rag) {
    D.carried = false; D.grab = null; D.air = true; D.posture = 'air'; D.z = 0;
    A.play('Fall', { fade: 0.2 });
    ragRelease(clamp(vx * 0.8, -6, 6), clamp(vy * 0.8, -5, 7));
    return;
  }
  D.carried = false; D.grab = null;
  D.air = true; D.vx = clamp(vx * 0.6, -2.2, 2.2); D.vy = clamp(vy * 0.5, -1, 1.8);
  D.posture = 'air'; A.play('Fall', { fade: 0.15 });
  D.z = 0;
}

// ---------- the brain ----------
export async function brain() {
  try { await wait(0.5); } catch (e) {}
  while (true) {
    let next = pending;
    pending = null;
    if (!next) {
      if (D.carried || D.air || S.userHidden) { ctx = { cancelled: false }; try { await wait(0.25); } catch (e) {} continue; }
      next = choose();
    }
    ctx = { cancelled: false };
    current = next.name || '';
    try { await next.fn(); } catch (e) { if (!(e instanceof Cancel)) console.warn('activity', current, e); }
    tidy();
    D.moveTarget = null; D.turnTarget = null;
    if (D.jump) { const j = D.jump; D.jump = null; D.x = j.xb; D.y = j.yb; D.surf = j.surf; if (D.posture !== 'air') { D.posture = 'stand'; A.play('Idle', { fade: 0.25 }); } }
    if (!pending) { ctx = { cancelled: false }; try { await wait(0.2 + Math.random() * 0.6); } catch (e) {} }
  }
}
// whatever an activity was doing to her face and body when it ended or was cut short, put it back
function tidy() {
  A.mood({ shake: 0, wiggle: 0, tilt: 0, press: 0 }); D.moodHold = false; D.tug = null; D.lookToy = null; D.lookBias = 0; D.squeaks = 0;
  if (D.lookMode === 'toy' || D.lookMode === 'cursor') D.lookMode = 'auto';
  A.p.jawT = D.holding ? (TOY_JAW[D.holding.type] ?? 0.25) : 0;
  for (const p of props) if (p.type === 'rope') p.give = 0;
  sfx.pant(false);
}
function choose() {
  const n = S.needs, L = [];
  const add = (w, fn, name) => { if (w > 0) L.push([w, { fn, name }]); };
  const food = find('food'), water = find('water'), ball = find('ball');
  if (D.holding && D.holding.type !== 'ball' && S.time - D.heldAt > 45) dropHeld(0.15);     // she does not carry a toy about for ever
  const toy = restingToy(['squeaker', 'rope']), anyToy = toy || (ball && !ball.held && ball.rest ? ball : null);
  const att = S.settings.attention || 'sometimes', here = S.time - S.mouse.lastMove < 20 && S.mouse.inside, around = S.time - S.mouse.lastMove < 240, ignored = S.time - Math.max(D.lastInteract, D.lastRub);
  if (food && food.amount > 0.05 && n.hunger < 0.97) add(14, () => goEat(food), 'eat');
  if (water && water.amount > 0.05 && n.thirst < 0.95) add(12, () => goDrink(water), 'drink');
  if (n.energy < 0.2) add(16, nap, 'nap'); else if (n.energy < 0.45) add(2.5, nap, 'nap');
  if (n.hunger < 0.3 && !food && (D.cool.askFood ?? -1e9) + 200 < S.time) add(6, askFood, 'askFood');
  if (n.thirst < 0.3 && !water && (D.cool.askWater ?? -1e9) + 200 < S.time) add(6, askWater, 'askWater');
  // asking for attention: when she needs it, and now and then when you are right there but busy with something else
  if (att !== 'off') {
    // each time she is ignored she waits twice as long before trying again; nobody at the mouse, nobody to ask
    const gapNeed = (att === 'rare' ? 1200 : 240) * 2 ** Math.min(D.askMiss, 3), gapIdle = att === 'rare' ? 2700 : 780;
    if (n.affection < 0.35 && around && since('askAtt') > gapNeed) add(5 + (0.35 - n.affection) * 25, askAttention, 'askAttention');
    else if (here && ignored > gapIdle && since('askAtt') > gapIdle && n.energy > 0.25) add(2.5, askAttention, 'askAttention');
    const low = S.H - S.mouse.y, sz = S.settings.size;
    if (S.settings.glass && S.settings.follow && here && low > sz * 0.5 && low < sz * 1.9 && ignored > 150 && since('nudge') > (att === 'rare' ? 1500 : 420) && since('askAtt') > 90)
      add(1 + (n.affection < 0.6 ? 1.5 : 0), nudgeCursor, 'nudge');
  }
  if (n.fun < 0.35 && (D.cool.askPlay ?? -1e9) + 220 < S.time) add(3, askPlay, 'askPlay');
  if (toy && n.fun < 0.9 && n.energy > 0.3 && since('toy') > 75) add(2.2 + (n.fun < 0.5 ? 1.5 : 0), () => playToy(toy), 'squeak');
  if (ball && !ball.held && ball.rest && n.fun < 0.85 && n.energy > 0.3 && (D.cool.fetch ?? -1e9) + 25 < S.time) add(2.5, () => fetchBall(ball), 'fetch');
  add(4, wander, 'wander'); add(2.2, sitWatch, 'sitWatch'); add(1 + (1 - n.energy) * 2.5, restLie, 'rest');
  if (S.settings.windows && S.surfaces.length > 1 && reachableWindows().length) add(2.2, exploreWindow, 'explore');
  add(0.6, groom, 'groom');
  if (surf().floor && n.energy > 0.35 && (D.cool.dig ?? -1e9) + 240 < S.time) add(0.35, digSpot, 'dig');
  if (n.energy > 0.55 && n.fun < 0.8 && (D.cool.tail ?? -1e9) + 900 < S.time) add(0.18, chaseTail, 'tailchase');
  if (n.affection > 0.55 && (D.cool.belly ?? -1e9) + 300 < S.time) add(0.45, showBelly, 'belly');
  if (n.energy > 0.7 && (D.cool.zoom ?? -1e9) + 600 < S.time) add(0.3, zoomies, 'zoomies');
  if (S.settings.follow && S.time - S.mouse.lastMove < 2 && Math.hypot(S.mouse.vx, S.mouse.vy) > 400 && n.energy > 0.35 && (D.cool.chase ?? -1e9) + 50 < S.time) add(3, chaseCursor, 'chase');
  if (S.settings.monitors === 'all' && (neighbour(-1) || neighbour(1) || hooks.otherScreens().length) && (D.cool.cross ?? -1e9) + 400 < S.time) add(0.35, crossDisplay, 'cross');
  let tot = L.reduce((a, b) => a + b[0], 0), r = Math.random() * tot;
  for (const [w, a] of L) { r -= w; if (r <= 0) return a; }
  return L[0][1];
}

// ---------- activities ----------
const face3q = () => (Math.sin(D.yaw) >= 0 ? 0.62 : -0.62);
async function backFromGlass() { if (D.z > 0.45 && surf().floor) { await posture('stand'); await moveTo(clamp(D.x + rand(-0.4, 0.4), 0.4, Wm() - 0.4), { z: rand(-0.03, 0.02), gait: 'trot' }); } }
async function settle(kind = pick(['sit', 'sit', 'stand', 'lie'])) {
  if (kind === 'lie' || kind === 'nap') await backFromGlass();
  if (Math.abs(D.yaw) > 1.1 && Math.random() < 0.7) await turnTo(face3q());
  await posture(kind);
}
async function wander() {
  const s = surf();
  let tx;
  if (s.floor) { const [a, b] = hooks.roam(); tx = rand(a + 0.3, b - 0.3); }          // around the screen she is on
  else if (Math.random() < (s.screen ? 0.12 : 0.45)) { const [a, b] = hooks.roam(); await moveTo(rand(a + 0.4, b - 0.4), { surfId: 'floor', gait: 'walk' }); return settle(); }
  else tx = rand(s.x0 + 0.2, s.x1 - 0.2);
  if (Math.abs(tx - D.x) > 1.4 && Math.random() < 0.5) tx = D.x + Math.sign(tx - D.x) * rand(0.5, 1.2);
  const gait = Math.abs(tx - D.x) > 1.6 ? 'trot' : 'walk';
  const z = s.floor ? rand(-0.05, 0.02) : 0;
  if (Math.random() < 0.35) {
    await moveTo(lerp(D.x, tx, rand(0.3, 0.7)), { z, gait });
    await posture('stand'); A.play('Sniff', { fade: 0.3 }); sfx.sniff(); await wait(rand(1.5, 3.5)); A.play('Idle', { fade: 0.3 });
    if (Math.random() < 0.3) { sfx.sniff(); await wait(0.8); }
  }
  await moveTo(tx, { z, gait });
  if (Math.random() < 0.6) await settle();
  await wait(rand(1.5, 5));
}
async function sitWatch() {
  await settle(pick(['sit', 'sit', 'stand']));
  D.lookMode = 'auto';
  const T = rand(6, 15), t0 = S.time;
  while (S.time - t0 < T) {
    await wait(rand(1.5, 3.5));
    const r = Math.random();
    if (r < 0.18) { A.mood({ tilt: Math.random() < 0.5 ? 0.6 : -0.6 }); express('curious', 1.6); D.moodHold = true; await wait(1.4); A.mood({ tilt: 0 }); D.moodHold = false; }
    else if (r < 0.26) { A.overlay('Yawn'); sfx.yawn(); }
    else if (r < 0.3) { A.overlay('Sneeze'); setTimeout(() => sfx.sneeze(), 300); }
    else if (r < 0.4) { A.overlay('Ears up'); express('alert', 1.4); }
    else if (r < 0.55) express(pick(['listenL', 'listenR']), rand(0.8, 1.6));     // something off to one side
    else if (r < 0.62 && D.posture === 'stand') { await once('Look back', 'stand'); }                   // something behind her
    else if (r < 0.68 && D.posture === 'sit') { A.play('Paw face', { fade: 0.25 }); await wait(rand(1.2, 2.1)); A.play('Sit', { fade: 0.3 }); }
  }
}
async function restLie() {
  await settle('lie');
  const T = rand(10, 26), t0 = S.time;
  while (S.time - t0 < T) {
    await wait(rand(2, 5));
    if (S.needs.energy < 0.4 && Math.random() < 0.35) return nap();
    if (Math.random() < 0.12) { A.overlay('Yawn'); sfx.yawn(); }
    if (S.needs.affection > 0.6 && Math.random() < 0.08) { await turnSideOn(); await posture('lie'); await posture('belly'); await wait(rand(4, 8)); await posture('lie'); }
  }
  if (Math.random() < 0.5) { await posture('stand'); if (Math.random() < 0.5) await once('Stretch', 'stand'); }
}
export async function nap(forced = false) {
  if (D.holding) dropHeld(0.2);
  await backFromGlass();
  const wins = S.settings.windows ? reachableWindows() : [];
  if (!forced && wins.length && Math.random() < 0.4) { const w = pick(wins); await moveTo(rand(w.x0 + 0.2, w.x1 - 0.2), { surfId: w.id }); }
  if (Math.abs(D.yaw) > 1.2) await turnTo(face3q());
  await posture('lie'); sfx.sigh();
  await wait(rand(2, 4));
  const deep = S.needs.energy < 0.3 && Math.random() < 0.55;
  await posture(deep ? 'sleep' : 'nap');
  D.asleep = true;
  const t0 = S.time, max = forced ? rand(70, 160) : rand(60, 220);
  try {
    await until(() => (S.needs.energy > 0.97 && S.time - t0 > 40) || S.time - t0 > max);
  } finally { D.asleep = false; }
  await wakeUp();
}
async function wakeUp() {
  D.asleep = false; express('droop', 2.5);
  if (D.posture === 'nap' || D.posture === 'sleep') { await posture('lie'); await wait(0.6); }
  A.overlay('Yawn'); sfx.yawn(); await wait(1.6);
  if (D.posture === 'lie' || D.posture === 'belly') await posture('stand');
  if (Math.random() < 0.6) await once('Stretch', 'stand');
  if (Math.random() < 0.5) await once('Shake off', 'stand');
}
async function exploreWindow() {
  const wins = reachableWindows(); if (!wins.length) return wander();
  wins.sort((a, b) => b.y - a.y);
  const w = Math.random() < 0.5 ? wins[0] : pick(wins);
  const ok = await moveTo(rand(w.x0 + 0.2, w.x1 - 0.2), { surfId: w.id, gait: 'walk' });
  if (!ok) return;
  A.overlay('Ears up');
  await settle(pick(['sit', 'sit', 'lie', 'stand']));
  await wait(rand(5, 14));
  if (D.posture === 'lie' && S.needs.energy < 0.6 && Math.random() < 0.5) return nap(true);
}
async function groom() {
  const r = Math.random();
  if (r < 0.35) {
    await posture('sit'); A.play('Scratch', { fade: 0.25 }); await wait(rand(1.6, 2.8)); A.play('Sit', { fade: 0.25 }); await wait(0.5);
    if (Math.random() < 0.5) { await posture('stand'); await once('Shake off', 'stand'); }
  }
  else if (r < 0.65) { await posture('stand'); await once('Shake off', 'stand'); }
  else if (r < 0.78) { await posture('stand'); await once('Stretch', 'stand'); }
  else if (r < 0.9) { await posture('sit'); A.play('Paw face', { fade: 0.25 }); await wait(rand(1.4, 2.8)); A.play('Sit', { fade: 0.3 }); await wait(0.4); }
  else { A.overlay('Sneeze'); setTimeout(() => sfx.sneeze(), 300); await wait(1.2); A.overlay('Lick lips'); }
}
// dig at a spot on the floor: a sniff, then both front paws scraping away, then a shake
async function digSpot() {
  D.cool.dig = S.time;
  if (!surf().floor) return;
  const [a, b] = hooks.roam();
  await moveTo(rand(a + 0.4, b - 0.4), { gait: 'walk', z: rand(-0.04, 0.02) });
  await turnTo(face3q());
  await posture('stand');
  A.play('Sniff', { fade: 0.3 }); sfx.sniff(); await wait(rand(1.2, 2.2));
  A.play('Dig', { fade: 0.2 }); A.mood({ wag: 0.9 }); await wait(rand(1.8, 3.4));
  A.play('Sniff', { fade: 0.25 }); await wait(rand(0.8, 1.4));
  A.play('Idle', { fade: 0.3 });
  if (Math.random() < 0.6) { if (Math.random() < 0.4) playSneeze(); await once('Shake off', 'stand'); }
  S.needs.fun = clamp(S.needs.fun + 0.08, 0, 1);
}
// chasing her own tail: a few tight spins with her nose going after it
async function chaseTail() {
  D.cool.tail = S.time;
  if (!surf().floor) return;
  await posture('stand'); express('alert', 1); A.overlay('Ears up');
  await once('Look back', 'stand');
  const dir = Math.random() < 0.5 ? 1 : -1, laps = 2 + Math.floor(Math.random() * 2);
  D.posture = 'move'; A.play('Trot', { fade: 0.15, timeScale: 1.25 }); A.mood({ wag: 1 });
  const y0 = D.yaw, t0 = S.time, T = 0.75 * laps;
  await until(() => { const u = clamp((S.time - t0) / T, 0, 1); D.yaw = y0 + dir * smooth(u) * Math.PI * 2 * laps; D.lookYawBias = dir; return u >= 1; });
  D.lookYawBias = 0;
  A.play('Idle', { fade: 0.25 }); D.posture = 'stand';
  if (Math.random() < 0.5) { A.overlay('Boof'); maybeBoof('play', 0.4); }
  await turnTo(face3q());
  S.needs.fun = clamp(S.needs.fun + 0.1, 0, 1);
}
// rolling over and lying on her back read best side-on to you (seen head-on a roll looks like a somersault)
const sideOn = () => (Math.sin(D.yaw) >= 0 ? 1.22 : -1.22);
async function turnSideOn() { if (Math.abs(Math.abs(D.yaw) - 1.22) > 0.3) { if (D.posture !== 'stand') await posture('stand'); await turnTo(sideOn()); } }
export async function showBelly() {
  D.cool.belly = S.time;
  if (D.holding) dropHeld(0.2);
  await turnSideOn();
  await posture('lie'); await posture('belly');
  D.lookMode = 'you';
  await wait(rand(7, 13));
  await until(() => S.time - D.lastRub > 2.5);
  D.lookMode = 'auto';
  await posture('lie');
  if (Math.random() < 0.6) { await posture('stand'); await once('Shake off', 'stand'); }
}
async function beingPet() {
  if (D.posture === 'move' || D.posture === 'stand') await posture(Math.random() < 0.6 ? 'sit' : 'stand');
  D.lookMode = 'you';
  await until(() => S.time - D.lastRub > 2.2);
  D.lookMode = 'auto';
  A.mood({ wag: 0.8 }); await wait(1.5);
}
async function zoomies() {
  D.cool.zoom = S.time;
  const [za, zb] = hooks.roam(), zw = zb - za;
  if (!surf().floor) await moveTo(rand(za + 0.5, zb - 0.5), { surfId: 'floor' });
  await posture('stand'); await posture('bow'); A.mood({ wag: 1 }); express('alert', 1.2); await wait(1.2); if (Math.random() < 0.3) playSneeze(); await posture('stand');
  for (let i = 0; i < 3; i++) await moveTo(i % 2 === 0 ? rand(za + zw * 0.7, zb - 0.3) : rand(za + 0.3, za + zw * 0.3), { gait: 'run', z: rand(-0.04, 0.02) });
  await posture('stand'); A.play('Pant', { fade: 0.3 }); sfx.pant(true); await wait(rand(3, 5)); sfx.pant(false); A.play('Idle', { fade: 0.4 });
  S.needs.fun = clamp(S.needs.fun + 0.3, 0, 1);
}
async function chaseCursor() {
  D.cool.chase = S.time;
  const t0 = S.time;
  A.overlay('Ears up'); D.lookMode = 'cursor';
  while (S.time - t0 < 14) {
    const cx = clamp(wx(S.mouse.x), 0.3, Wm() - 0.3);
    if (S.time - S.mouse.lastMove > 3) break;
    if (Math.abs(cx - D.x) > 0.25) {
      D.moveTarget = null;
      if (D.posture !== 'move') { await posture('stand'); D.posture = 'move'; D.gait = Math.abs(cx - D.x) > 1 ? 'run' : 'trot'; A.play(GAITS[D.gait], { fade: 0.2 }); }
      D.moveTarget = { x: cx, z: 0.01 };
      await wait(0.25);
    } else {
      if (D.posture === 'move') { D.moveTarget = null; await posture('stand'); }
      if (Math.random() < 0.3) { await posture('bow'); A.mood({ wag: 1 }); express('alert', 1); await wait(1.0); if (Math.random() < 0.25) playSneeze(); await posture('stand'); }
      else await wait(0.4);
    }
  }
  D.moveTarget = null; await posture('stand');
  S.needs.fun = clamp(S.needs.fun + 0.2, 0, 1);
  D.lookMode = 'auto';
}
async function crossDisplay() {
  D.cool.cross = S.time;
  const others = hooks.otherScreens();
  if (others.length) {                // one overlay over every screen: she simply trots over to the next one
    const [a, b] = Math.random() < 0.75 ? others[0] : pick(others);
    if (!surf().floor) await moveTo(D.x, { surfId: 'floor' });
    await moveTo(rand(a + 0.5, b - 0.5), { gait: 'trot', z: rand(-0.04, 0.02) });
    return settle();
  }
  const side = neighbour(1) && (!neighbour(-1) || Math.random() < 0.5) ? 1 : -1;
  if (!surf().floor) await moveTo(D.x, { surfId: 'floor' });
  await moveTo(side > 0 ? Wm() + 0.5 : -0.5, { gait: 'walk' });
  await settle();
}
// come up to the glass, near x
export async function comeToGlass(x = wx(S.mouse.x > 0 ? S.mouse.x : S.W / 2), how = 'sit') {
  if (!S.settings.glass) how = 'stand';
  if (!surf().floor) await moveTo(clamp(x, 0.4, Wm() - 0.4), { surfId: 'floor', gait: 'trot' });
  const zs = how === 'glass' ? GLASS() - MODEL.glassRear - 0.015 : GLASS() - MODEL.glassSit - 0.012;
  const zt = S.settings.glass ? zs : 0.02;
  await moveTo(clamp(x, 0.45, Wm() - 0.45), { z: zt, gait: Math.hypot(x - D.x, zt - D.z) > 0.7 ? 'trot' : 'walk' });
  await turnTo(0);
  D.lookMode = 'you';
  if (how === 'glass') await posture('glass');
  else if (how === 'pawask') { await posture('sit'); await posture('pawask'); }
  else await posture(how);
}
async function leaveGlass() {
  if (D.z > 0.3) { await posture('stand'); await moveTo(clamp(D.x + rand(-0.6, 0.6), 0.4, Wm() - 0.4), { z: rand(-0.03, 0.02) }); }
  D.lookMode = 'auto';
}
async function askFood() {
  D.cool.askFood = S.time;
  await comeToGlass(undefined, 'sit');
  hooks.bubble('food', 4); A.overlay('Lick lips'); express('alert', 2);
  await wait(2); await posture('pawask'); await wait(3); await posture('sit');
  hooks.bubble('food', 3); await wait(rand(6, 10));
  await posture('stand'); await leaveGlass();
}
async function askWater() {
  D.cool.askWater = S.time;
  await comeToGlass(undefined, 'sit');
  hooks.bubble('water', 4); A.overlay('Lick lips');
  await wait(3); hooks.bubble('water', 3); await wait(rand(5, 8));
  await posture('stand'); await leaveGlass();
}
async function askPlay() {
  D.cool.askPlay = S.time;
  const toy = restingToy(['squeaker', 'rope']);
  if (toy && S.needs.energy > 0.2) return playToy(toy, true);      // a toy brought to you is the invitation
  const ball = find('ball');
  if (ball && !ball.held) return fetchBall(ball);
  await comeToGlass(undefined, 'stand');
  hooks.bubble('ball', 4);
  await posture('bow'); A.mood({ wag: 1 }); D.moodHold = true; await wait(2); D.moodHold = false;
  if (Math.random() < 0.3) maybeBoof('play', 0.6);
  await posture('stand'); await wait(rand(3, 5)); await leaveGlass();
}

// ---------- food, water, treats ----------
async function approachBowl(b, noseZ) {
  const s = b.x > D.x ? 1 : -1;
  const yawE = s * 1.05;
  const fx = Math.sin(yawE), fz = Math.cos(yawE);
  if (surfaceAt(b.x, b.y + 0.01).id !== D.surf && b.y > 0.01) {
    const bs = surfaceAt(b.x, b.y + 0.01);
    await moveTo(b.x - fx * noseZ, { surfId: bs.id, gait: 'trot' });
  }
  await moveTo(b.x - fx * noseZ, { z: b.z - fz * noseZ, gait: Math.hypot(b.x - D.x, b.z - D.z) > 0.3 ? 'trot' : 'walk' });
  await turnTo(yawE);
}
export async function goEat(b) {
  if (!b || b.gone) return;
  if (D.holding) dropHeld(0.2);
  await approachBowl(b, MODEL.eatNose[2] - 0.01);
  await posture('eat');
  let t = 0;
  while (b.amount > 0.01 && !b.gone) {
    await wait(0.4); t += 0.4;
    sfx.crunch();
    setKibble(b, b.amount - 0.05);
    S.needs.hunger = clamp(S.needs.hunger + 0.05, 0, 1);
    if (S.needs.hunger > 0.99 && t > 3) break;
  }
  await posture('stand');
  A.overlay('Lick lips'); await wait(0.9); A.overlay('Lick lips');
  S.stats.meals++;
  A.mood({ wag: 0.9 }); D.moodHold = true; await wait(1.5); D.moodHold = false;
  if (b.amount <= 0.02) setTimeout(() => { if (find('food') === b) fadeOut(b); }, 25000);
  if (Math.random() < 0.5) await restLie();
}
export async function goDrink(b) {
  if (!b || b.gone) return;
  if (D.holding) dropHeld(0.2);
  await approachBowl(b, MODEL.drinkNose[2] - 0.005);
  await posture('drink');
  let t = 0;
  while (b.amount > 0.02 && !b.gone && t < 9) {
    await wait(0.6); t += 0.6;
    sfx.lap();
    setWater(b, b.amount - 0.035);
    S.needs.thirst = clamp(S.needs.thirst + 0.06, 0, 1);
    if (S.needs.thirst > 0.99 && t > 3) break;
  }
  await posture('stand'); A.overlay('Lick lips');
  if (Math.random() < 0.4) { await wait(0.6); await once('Shake off', 'stand'); }
  if (b.amount <= 0.03) setTimeout(() => { if (find('water') === b) fadeOut(b); }, 25000);
}
export function fadeOut(p) {
  const t0 = performance.now();
  const step = () => { const k = 1 - (performance.now() - t0) / 700; if (k <= 0) { remove(p); return; } p.obj.scale.setScalar(k); requestAnimationFrame(step); };
  step();
}
// treat held at the cursor: she comes and begs
export async function begForTreat(treat) {
  D.lastInteract = S.time;
  if (D.holding) dropHeld(0.2);
  express('alert', 2);
  await comeToGlass(clamp(wx(S.mouse.x), 0.4, Wm() - 0.4), 'sit');
  D.lookMode = 'cursor';
  await posture('beg'); A.mood({ wag: 0.8 }); D.moodHold = true;
  await until(() => { express('alert', 0.5); return treat.gone || treat.held !== 'user'; });
  D.moodHold = false;
  if (treat.given) {
    await posture('sit');
    for (let i = 0; i < 4; i++) { sfx.crunch(); await wait(0.28); }
    A.overlay('Lick lips'); await wait(0.8);
    A.mood({ wag: 1 }); D.moodHold = true; await wait(1.8); D.moodHold = false;
  } else if (!treat.gone) return fetchTreat(treat);
  await posture('stand'); await leaveGlass();
}
export async function fetchTreat(treat) {
  await until(() => treat.rest || treat.gone);
  if (treat.gone) return;
  const s = surfaceAt(treat.x, treat.y);
  await moveTo(treat.x - Math.sign(treat.x - D.x || 1) * 0.17, { surfId: s.id, gait: 'trot' });
  await posture('eat'); await wait(0.5);
  remove(treat); for (let i = 0; i < 3; i++) { sfx.crunch(); await wait(0.3); }
  S.needs.hunger = clamp(S.needs.hunger + 0.04, 0, 1);
  await posture('stand'); A.overlay('Lick lips'); A.mood({ wag: 0.9 });
}

// ---------- ball ----------
// ---------- catching things in the air ----------
// Where a thrown toy will be over the next two seconds (same gravity as world.js), until it lands.
const TOY_G = 8.5, LEAP = 0.5;          // a catching leap: up and down in half a second
function flightPath(toy, T = 2, dt = 1 / 30) {
  const out = []; let x = toy.x, y = toy.y, vx = toy.vx, vy = toy.vy;
  for (let t = dt; t <= T; t += dt) {
    vy -= TOY_G * dt; x += vx * dt; y += vy * dt;
    // the same bounces as world.js: off the sides and the top of the screen
    if (x < toy.r) { x = toy.r; vx = Math.abs(vx) * 0.6; }
    if (x > Wm() - toy.r) { x = Wm() - toy.r; vx = -Math.abs(vx) * 0.6; }
    if (y > Hm() - toy.r) { y = Hm() - toy.r; vy = -Math.abs(vy) * 0.4; }
    if (y - toy.r <= surfaceAt(x, y + 0.05).y) break;
    out.push({ t, x, y, vy });
  }
  return out;
}
const mouthW = (out) => M.bones.jaw.localToWorld(out.copy(mouthLocal));
// a spot on her flight she can get under in time, at a height she can leap to with her mouth
function planCatch(toy) {
  if (!M || D.rag || D.carried || D.air || D.jump || isAsleep()) return null;
  const sf = surf(), gy = sf.y, mh = mouthW(mv3).y - D.y;
  const lo = sf.floor ? 0.25 : sf.x0 + 0.18, hi = sf.floor ? Wm() - 0.25 : sf.x1 - 0.18;
  const speed = SPEED.run;
  for (const p of flightPath(toy)) {
    const h = p.y - gy;
    if (h < mh - 0.08 || h > mh + 0.45 || p.vy > 0.6) continue;           // too low, too high, or still rising fast
    const side = p.x > D.x ? 1 : -1, stand = p.x - side * 0.2;
    if (stand < lo || stand > hi) continue;
    const away = Math.sin(D.yaw) * side < 0 ? 0.45 : 0;                // turning round first
    const run = Math.abs(stand - D.x) > 0.15 ? Math.abs(stand - D.x) : 0;          // a short way she covers in the leap itself
    const need = run / speed + (run ? 0.25 : 0.1) + away + LEAP / 2;
    if (need <= p.t) return { ...p, gy, mh };
  }
  return null;
}
// run under it, leap, and snap it out of the air. Resolves true when she has it in her mouth.
async function catchFly(toy) {
  const plan = planCatch(toy); D.catchWhy = plan ? 'plan' : 'noplan ' + JSON.stringify({ p: D.posture, air: D.air, jump: !!D.jump, n: flightPath(toy).length, x: D.x, tx: toy.x, ty: toy.y, vx: toy.vx, vy: toy.vy, held: toy.held, rest: toy.rest }); if (!plan) return false;
  const t0 = S.time;
  express('alert', 2.5); A.overlay('Ears up'); A.mood({ wag: 1 }); watch(toy);
  if (!['stand', 'move'].includes(D.posture)) await posture('stand');
  const side = plan.x > D.x ? 1 : -1;
  const sf = surf(), stand = sf.floor ? clamp(plan.x - side * 0.2, 0.25, Wm() - 0.25) : clamp(plan.x - side * 0.2, sf.x0 + 0.18, sf.x1 - 0.18);
  if (Math.abs(stand - D.x) > 0.15) {
    // a dash: full speed all the way (an ordinary walk slows down for the last few steps)
    if (D.posture !== 'move' && D.posture !== 'stand') await posture('stand');
    D.posture = 'move'; D.gait = 'run'; D.offscreen = false;
    A.play(GAITS.run, { fade: 0.15, timeScale: TS.run });
    D.moveTarget = { x: stand, z: clamp(D.z, -0.02, 0.02), dash: true };
    await until(() => !D.moveTarget || toy.gone || toy.held || toy.rest);
    if (D.moveTarget) { D.moveTarget = null; }
    A.play('Idle', { fade: 0.15 }); D.posture = 'stand';
  }
  // face where it will come down
  const fs = Math.sign(plan.x - D.x) || side;
  if (Math.sin(D.yaw) * fs < 0.3) await turnTo(fs > 0 ? Math.PI / 2 - 0.12 : -Math.PI / 2 + 0.12);
  // wait for the moment: her leap peaks about half a second after she takes off
  let pred = null;
  const ready = () => {
    if (toy.gone || toy.held || toy.rest) return true;
    pred = flightPath(toy, 0.6).find(p => p.t >= LEAP / 2) || null;
    if (!pred) return true;
    const m = mouthW(mv3), h = pred.y - plan.gy - plan.mh;
    return Math.abs(pred.x - m.x) < 0.3 && h < 0.48 && h > -0.12;
  };
  await until(() => ready() || S.time - t0 > plan.t + 0.8);
  if (toy.gone || toy.held || toy.rest || !pred) return false;
  // the leap: straight up (a little toward it), high enough to bring her mouth to where it will be
  const gy = plan.gy, s = surf();
  const arc = clamp(pred.y - gy - plan.mh + 0.02, 0.04, 0.46);
  const dir = Math.sign(pred.x - D.x) || side;
  D.jump = { xa: D.x, ya: gy, xb: clamp(D.x + dir * clamp(Math.abs(pred.x - mouthW(mv3).x), 0, 0.26), 0.2, Wm() - 0.2), yb: gy, up: false, arc, surf: s.id, t0: S.time, dur: LEAP };
  sfx.huff();
  let caught = false;
  const snap = () => {
    if (caught || toy.gone || toy.held) return caught || toy.gone || !!toy.held;
    const m = mouthW(mv3), d = Math.hypot(m.x - toy.x, m.y - toy.y);
    // a lunge with her head: close enough and she snatches it in (it is drawn to her mouth over a frame or two)
    if (d < toy.r + 0.17 && d > toy.r + 0.06) { toy.x += (m.x - toy.x) * 0.45; toy.y += (m.y - toy.y) * 0.45; toy.vx *= 0.5; toy.vy *= 0.5; }
    if (d < toy.r + 0.06) { caught = true; toy.vx = 0; toy.vy = 0; pickUp(toy); A.overlay('Ears up'); if (toy.type === 'squeaker') squeakToy(toy, 'saki', 0.8); }
    return false;
  };
  A.play('Jump', { fade: 0.08, once: true, timeScale: 1.25 });
  const tj = S.time;
  await until(() => { snap(); return S.time - tj > LEAP; });        // keep snapping all the way; she lands after the full leap
  D.jump = null; D.y = gy; D.surf = s.id;
  A.play('Idle', { fade: 0.2 }); D.posture = 'stand';
  if (caught) { S.stats.catches = (S.stats.catches || 0) + 1; A.mood({ wag: 1 }); express('soft', 2); }
  return caught;
}

export const _planCatch = (t) => planCatch(t);
export const _catchDbg = (t) => { const sf = surf(); return JSON.stringify({ rag: D.rag, car: D.carried, air: D.air, jump: !!D.jump, asleep: isAsleep(), gy: sf.y, mh: mouthW(mv3).y - D.y, n: flightPath(t).length, path: flightPath(t).filter((p, i) => i % 6 === 0).map(p => [p.t.toFixed(2), p.x.toFixed(2), p.y.toFixed(2), p.vy.toFixed(1)]) }); };
export async function fetchBall(ball, toYou = true) {
  D.cool.fetch = S.time;
  A.overlay('Ears up'); express('alert', 1.5); A.mood({ wag: 0.9 });
  let caught = false;
  if (!ball.rest && !ball.held && S.settings.catch !== false) caught = await catchFly(ball);
  if (!caught) {
  await until(() => ball.gone || ball.held === 'saki' || (ball.rest && !ball.held));
  if (ball.gone || ball.held) return;
  const s = surfaceAt(ball.x, ball.y);
  const side = ball.x > D.x ? 1 : -1;
  const ok = await moveTo(ball.x - side * 0.17, { surfId: s.id, gait: Math.abs(ball.x - D.x) > 0.8 ? 'run' : 'trot' });
  if (!ok || ball.gone || ball.held || Math.abs(ball.x - D.x) > 0.35 || Math.abs(ball.y - (D.y + ball.r)) > 0.12) return;
  await posture('eat'); await wait(0.35);
  if (ball.gone || ball.held) { await posture('stand'); return; }
  pickUp(ball);
  await posture('stand');
  }
  S.needs.fun = clamp(S.needs.fun + 0.08, 0, 1);
  if (!toYou) { await wait(rand(1, 3)); await settle('lie'); await wait(rand(4, 8)); dropHeld(0.2); return; }
  await comeToGlass(undefined, 'stand');
  await wait(0.5);
  dropHeld(0.5);
  await posture('bow'); A.mood({ wag: 1 }); D.moodHold = true;
  if (Math.random() < 0.25) maybeBoof('play', 0.5);
  await wait(2.2); D.moodHold = false;
  await posture('stand');
  D.lookMode = 'cursor';
  await until(() => !ball.rest || ball.held === 'user' || S.time - D.cool.fetch > 25);
  D.lookMode = 'auto';
  if (!ball.held && ball.rest) { await posture('sit'); await wait(rand(2, 4)); await leaveGlass(); }
  else if (ball.held === 'user') { await until(() => ball.held !== 'user'); interrupt(() => fetchBall(ball), 'fetch'); }
  else interrupt(() => fetchBall(ball), 'fetch');
}
function pickUp(ball) {
  if (D.holding && D.holding !== ball) dropHeld(0.2);
  ball.held = 'saki'; ball.rest = false; D.holding = ball; D.heldAt = S.time;
  const jaw = M.bones.jaw;
  jaw.add(ball.obj);
  ball.obj.position.copy(mouthLocal).add(mv3.set(0, -0.012, 0.01));
  ball.obj.rotation.set(0, 0, 0);
  if (ball.type === 'squeaker') ball.obj.position.z -= 0.012;      // the squeaky toy sits crosswise, a little further back in her mouth
  A.p.jawT = TOY_JAW[ball.type] ?? 0.3;
}
export function dropHeld(fwd = 0.3) {
  const b = D.holding; if (!b) return;
  D.holding = null; A.p.jawT = 0;
  if (b.type === 'rope') {      // the rope falls from her mouth, flung out a little so it lies along the floor instead of in a heap
    const m = b.mouth, dir = (m < b.n / 2 ? 1 : -1) * (Math.sin(D.yaw) >= 0 ? -1 : 1);
    if (fwd > 0) for (let i = 0; i < b.n; i++) b.vel[i * 2] += dir * Math.abs(i - m) / b.n * 1.6;
    b.mouth = -1; b.pin = null; b.give = 0; return;
  }
  const wp = new THREE.Vector3(); b.obj.getWorldPosition(wp);
  const sc = group.parent; sc.attach(b.obj);
  b.held = null; b.x = wp.x; b.y = wp.y; b.z = wp.z;
  b.vx = Math.sin(D.yaw) * fwd; b.vy = 0.4; b.rest = false; b.droppedAt = S.time;
}
// you picked up one of her bowls: if she was eating or drinking from it she stops and watches where it goes
let bowlWas = null;
export function bowlLifted(b) {
  bowlWas = (current === 'eat' && b.type === 'food') || (current === 'drink' && b.type === 'water') ? current : null;
  if (bowlWas) interrupt(async () => { await posture('stand'); D.lookToy = b; D.lookMode = 'toy'; await until(() => !b.held || b.gone); }, 'watchbowl');
}
// and put it down: she goes back to it if she was busy at it (or is hungry or thirsty)
export function bowlPlaced(b) {
  D.lookMode = 'auto'; D.lookToy = null;
  const want = bowlWas || (b.type === 'food' && S.needs.hunger < 0.4 && b.amount > 0.05 ? 'eat' : b.type === 'water' && S.needs.thirst < 0.4 && b.amount > 0.05 ? 'drink' : null);
  bowlWas = null;
  if (want && !D.carried && !D.rag) interrupt(() => want === 'eat' ? goEat(b) : goDrink(b), want);
  else if (!D.carried && !D.rag && !isAsleep()) { express('curious', 1.2); D.lookToy = b; D.lookMode = 'toy'; setTimeout(() => { if (D.lookToy === b) { D.lookMode = 'auto'; D.lookToy = null; } }, 2500); }
}
export function ballThrown(ball) {
  S.stats.throws++; D.lastInteract = S.time;
  S.needs.fun = clamp(S.needs.fun + 0.05, 0, 1);
  if (S.needs.energy > 0.15) interrupt(() => fetchBall(ball), 'fetch');
}

// ---------- expression ----------
// One place decides what her ears say. Anything she does can call express(name, seconds) with an EARS name;
// the rest of the time the ears follow what is happening to her: petted, carried, asleep, your cursor.
export function express(name, sec = 1.5) { D.expr = name; D.exprUntil = S.time + sec; }
// > 0 when a point is on her left
const sideOf = (x, z) => (x - D.x) * Math.cos(D.yaw) - (z - D.z) * Math.sin(D.yaw);
// a noise at x: the ear on that side turns to it
export function heard(x) {
  if (!A) return;
  if (S.time < D.exprUntil || isAsleep()) { A.flick(); return; }
  // a sound behind her: she turns her head right round to look (only when she is just standing about)
  const behind = (x - D.x) * Math.sin(D.yaw) < -0.25;
  if (behind && D.posture === 'stand' && !pending && ['wander', 'sitWatch', 'rest', ''].includes(current) && cool('lookback', 6)) { interrupt(async () => { await once('Look back', 'stand'); }, 'lookback'); return; }
  express(sideOf(x, 0) > 0 ? 'listenL' : 'listenR', 0.9);
}
function updateExpression() {
  const p = D.posture, asleep = p === 'nap' || p === 'sleep';
  A.ear.asleep = asleep;
  if (S.time < D.exprUntil) { A.ears(D.expr); D.exprAt = S.time; return; }
  let e = 'neutral';
  if (asleep) e = 'droop';
  else if (S.time - D.lastRub < 0.7) e = 'airplane';
  else if (D.carried || D.air || D.jump) e = 'soft';
  else if (p === 'move' && D.gait === 'run') e = 'soft';
  else if (S.needs.energy < 0.2 || (p === 'lie' && S.needs.energy < 0.4)) e = 'droop';
  else if (S.settings.follow && S.mouse.inside && S.time - S.mouse.lastMove < 1.1 && p !== 'eat' && p !== 'drink') {
    // your cursor: coming close perks both ears; moving about off to one side turns that ear to it
    headWorld(hv); const [sx, sy] = toScreen(hv);
    const d = Math.hypot(S.mouse.x - sx, S.mouse.y - sy), sp = Math.hypot(S.mouse.vx, S.mouse.vy);
    if (d < S.settings.size * 0.9) e = 'alert';
    else if (sp > 180) e = sideOf(wx(S.mouse.x), GLASS() * 0.5) > 0 ? 'listenL' : 'listenR';
    else if (d < S.settings.size * 2) e = 'curious';
  }
  if (e !== A.ear.name) { if (S.time - D.exprAt < 0.4) return; D.exprAt = S.time; }   // no flapping between two moods
  A.ears(e);
}

// ---------- toys: the rope, the squeaky toy and the ball ----------
const REACH = 0.33, REAR_REACH = 0.5;       // how high above her feet her mouth can take something, standing and reared up
const TOY_JAW = { ball: 0.3, squeaker: 0.26, rope: 0.1 };
const mv3 = new THREE.Vector3(), endP = { x: 0, y: 0, z: 0 };
function mouthWorld(out) { const j = M.bones.jaw; j.updateWorldMatrix(true, false); return out.copy(mouthLocal).applyMatrix4(j.matrixWorld); }
const mouthPin = (out) => { mouthWorld(mv3); out.x = mv3.x; out.y = mv3.y; out.z = mv3.z; };
const bnd = [0, 0];      // where she may stand on the surface she is on: never off the screen or off a window's edge
function bounds(m = 0.22) { const s = surf(); bnd[0] = s.floor ? m : s.x0 + 0.14; bnd[1] = s.floor ? Wm() - m : s.x1 - 0.14; return bnd; }
const onSurf = (x, m) => { const [lo, hi] = bounds(m); return clamp(x, lo, hi); };
const sideYaw = (dir) => dir * (Math.PI / 2 - 0.12);
const since = (k) => S.time - (D.cool[k] ?? -1e9);
const answered = (t0) => S.time - D.lastRub < 3 || D.lastInteract > t0;
export function restingToy(types = ['squeaker', 'rope', 'ball']) { return props.find(p => !p.gone && types.includes(p.type) && !p.held && p.rest && D.holding !== p); }
// on a window with the fun going on below: hop down first
async function comeDown(x, h) { if (surf().floor || h > -0.15) return false; await moveTo(clamp(x, 0.3, Wm() - 0.3), { surfId: 'floor', gait: 'trot' }); return true; }
function biteRope(rope, end) {
  if (D.holding && D.holding !== rope) dropHeld(0.2);
  rope.mouth = end < rope.n / 2 ? 1 : rope.n - 2; rope.pin = mouthPin; rope.rest = false;
  D.holding = rope; D.heldAt = S.time; A.p.jawT = TOY_JAW.rope;
  if (rope.snake) snakeSqueak(rope, 'saki', 0.8);
}
// the squeaky snake squeaks lower and longer than the little toy, and swells for a moment where it is squeezed
export function snakeSqueak(snake, by = 'user', soft = 1) {
  snake.squash = 1; sfx.squeak(soft, by === 'saki' ? rand(1.2, 1.9) : 1.6, 0.78);
  if (by === 'user') { D.lastInteract = S.time; if (!D.carried && !D.rag && !isAsleep()) { express('alert', 1.4); A.overlay('Ears up'); } }
}
function playSneeze() { if (!cool('playSneeze', 14)) return; A.overlay('Sneeze'); setTimeout(() => sfx.sneeze(), 300); }
// keep her eyes on a toy wherever it goes
function watch(toy) { D.lookToy = toy; D.lookMode = toy ? 'toy' : 'auto'; }
// follow a moving point along her surface the way chaseCursor does; true once she is standing next to it
async function closeOn(tx, slack = 0.07) {
  tx = onSurf(tx);
  if (Math.abs(tx - D.x) > slack) {
    D.moveTarget = null;
    const gait = Math.abs(tx - D.x) > 0.9 ? 'run' : 'trot';
    if (D.posture !== 'move') { await posture('stand'); D.posture = 'move'; D.gait = gait; A.play(GAITS[gait], { fade: 0.2 }); }
    D.moveTarget = { x: tx, z: 0.01 };
    await wait(0.18);
    return false;
  }
  if (D.posture === 'move') { D.moveTarget = null; await posture('stand'); }
  else if (!['stand', 'glass', 'bow'].includes(D.posture)) await posture('stand');
  return true;
}
// something dangled out of reach: stand up for it, bow at it, tilt her head at it, or tell you about it
async function wantIt(h) {
  const r = Math.random();
  if (h < 0.7 && r < 0.5) { await posture('stand'); await posture('glass'); await wait(rand(0.8, 1.5)); await posture('stand'); }
  else if (r < 0.78) { await posture('stand'); await posture('bow'); A.mood({ wag: 1, wiggle: 0.6 }); await wait(rand(0.7, 1.2)); A.mood({ wiggle: 0 }); if (Math.random() < 0.3) playSneeze(); await posture('stand'); }
  else if (r < 0.92) { await posture('sit'); const t = pick([0.65, -0.65]); A.mood({ tilt: t }); express('curious', 1.4); await wait(1.3); A.mood({ tilt: 0 }); await wait(0.3); }
  else { await posture('stand'); A.overlay('Boof'); if (!maybeBoof('play', 0.6)) sfx.whine(); await wait(0.9); }
}
// a game went well: sometimes it ends in zoomies
async function afterGame(score) {
  S.needs.fun = clamp(S.needs.fun + 0.1 + Math.min(0.3, score * 0.012), 0, 1);
  S.needs.affection = clamp(S.needs.affection + 0.06, 0, 1);
  if (score > 10 && S.needs.energy > 0.45 && surf().floor && since('zoom') > 240 && Math.random() < 0.55) { if (D.holding) dropHeld(0.2); return zoomies(); }
}
// called every frame: she notices a toy moving in your hand even when she was doing something else
const BUSY = new Set(['tug', 'squeak', 'keepaway', 'eat', 'drink', 'treat', 'trick', 'carried', 'fall', 'greet', 'call', 'nap']);
function watchToys() {
  if (D.carried || D.air || S.hidden || isAsleep() || pending || BUSY.has(current)) return;
  if (S.time - S.mouse.lastMove > 0.5 || Math.hypot(S.mouse.vx, S.mouse.vy) < 120) return;
  for (const p of props) {
    if (p.type === 'rope' && p.hand >= 0 && cool('retug', 6)) { ropeGrabbed(p); return; }
    if (p.type === 'squeaker' && p.held === 'user' && cool('rekeep', 6) && S.needs.energy > 0.12) { interrupt(() => keepAway(p), 'keepaway'); return; }
  }
}

// ---------- tug ----------
// You picked up one end of the rope (main.js). She comes for the other end and pulls.
export function ropeGrabbed(rope) {
  D.lastInteract = S.time; D.cool.retug = S.time;
  if (D.carried || D.air || S.hidden || current === 'tug') return;
  if (isAsleep()) { A.flick(); return; }
  if (['eat', 'drink', 'treat', 'trick'].includes(current) && D.holding !== rope) { express('curious', 1.5); return; }
  if (S.needs.energy < 0.12 && D.holding !== rope) { express('curious', 2); A.mood({ wag: 0.6 }); return; }
  interrupt(() => tugRope(rope), 'tug');
}
async function tugRope(rope) {
  let score = 0, rounds = 0;
  try {
    express('alert', 1.4); A.overlay('Ears up'); A.mood({ wag: 0.9 }); D.moodHold = true; D.lookMode = 'cursor';
    while (rounds++ < 6 && !rope.gone) {
      await wait(0.06);
      if (D.holding !== rope && !(await chaseRopeEnd(rope, rounds > 1 ? 9 : 14))) break;
      const T = await tugPull(rope);
      score += T.score;
      if (T.out === 'released') return await tugWon(rope, score);
      if (T.out === 'still') return await tugLetGo(rope, score);
      if (T.out === 'tired') return await tugTired(rope, score);
      if (T.out !== 'slipped' || rope.hand < 0) break;
      // you pulled it out of her mouth: a beat of surprise, then she is after it again
      express('alert', 0.8); A.mood({ shake: 0 });
      await posture('stand'); if (Math.random() < 0.3) playSneeze();
      await wait(rand(0.25, 0.5));
    }
    // you threw it or let it drop before she had it: she fetches it and brings it back
    if (!rope.gone && rope.hand < 0 && D.holding !== rope && rounds < 7) {
      const t0 = S.time; await until(() => rope.rest || rope.gone || rope.hand >= 0 || S.time - t0 > 3);
      if (rope.rest && (await takeRope(rope))) {
        A.mood({ shake: 0.9, wag: 1 }); express('soft', 1.5); await wait(rand(0.8, 1.2)); A.mood({ shake: 0 });
        if (S.settings.glass && surf().floor) await offerToy(rope); else await carryOff(rope);
      }
      return await afterGame(score + 3);
    }
    // could not get hold of it (held too high, or you took it away)
    if (!rope.gone && rope.hand >= 0) { await posture('sit'); D.lookMode = 'cursor'; express('curious', 2.5); A.mood({ tilt: pick([0.6, -0.6]) }); await wait(1.4); A.mood({ tilt: 0 }); await wait(rand(1, 2)); }
    await posture('stand');
    await afterGame(score);
  } finally { D.tug = null; D.lookMode = 'auto'; A.mood({ shake: 0 }); rope.give = 0; }
}
// run to the loose end and bite it; false if she never could
async function chaseRopeEnd(rope, maxSec) {
  const t0 = S.time; let teased = 0;
  D.lookMode = 'cursor';
  while (S.time - t0 < maxSec) {
    await wait(0.06);                       // every pass takes time, whatever happens below
    if (rope.gone || rope.hand < 0) return false;
    const i = ropeFreeEnd(rope); if (i < 0) return false;
    ropeEnd(rope, i, endP);
    const side = endP.x >= D.x ? 1 : -1, h = endP.y - D.y;
    if (await comeDown(endP.x, h)) continue;
    // the loose end is lying up on a window she can get to: go up after it
    const on = surfaceAt(endP.x, endP.y + 0.02);
    if (on !== surf() && !on.floor && Math.abs(endP.y - on.y) < 0.05 && teased < 3) {
      teased++;
      if (await moveTo(endP.x - side * 0.2, { surfId: on.id, gait: 'trot' })) continue;
    }
    if (!(await closeOn(endP.x - side * 0.2))) continue;
    ropeEnd(rope, i, endP);
    const near = () => { ropeEnd(rope, i, endP); return rope.hand >= 0 && Math.abs(endP.x - side * 0.2 - D.x) < 0.16; };
    if (h < REACH) {
      await turnTo(sideYaw(side));
      if (h < 0.1) { await posture('eat'); await wait(0.2); }
      if (!near() || endP.y - D.y > REACH + 0.06) { if (D.posture === 'eat') await posture('stand'); continue; }
      biteRope(rope, i); sfx.huff(); express('pinned', 0.5);
      return true;
    }
    if (h < REAR_REACH && teased < 3) {         // she can just get it standing on her back legs
      await turnTo(sideYaw(side)); await posture('glass'); await wait(0.35);
      if (near() && endP.y - D.y < REAR_REACH + 0.05) { biteRope(rope, i); await posture('stand'); return true; }
      await posture('stand'); teased++; continue;
    }
    await wantIt(h); teased++;
  }
  return false;
}
// the pull itself: braced in a bow, one frame at a time (tugStep), until someone lets go
async function tugPull(rope) {
  await posture('stand'); await posture('bow');
  const T = D.tug = { t0: S.time, last: S.time, max: rand(34, 52), burst: 0, nextBurst: S.time + rand(0.5, 1.1), still: 0, score: 0, out: null, mx: S.mouse.x, my: S.mouse.y, wall: 0, dig: 0 };
  D.lookMode = 'cursor';
  try { await until(() => tugStep(rope, T)); }
  finally { D.tug = null; A.mood({ shake: 0 }); rope.give = 0; }
  return T;
}
function tugStep(rope, T) {
  const dt = clamp(S.time - T.last, 0, 0.05); T.last = S.time;
  if (rope.gone || rope.mouth < 0 || D.holding !== rope) { T.out = 'slipped'; return true; }
  if (rope.hand < 0) { T.out = 'released'; return true; }
  const hx = rope.pinH.x, dir = hx >= D.x ? 1 : -1;      // she faces your hand, side-on to the glass
  D.yaw += clamp(angDiff(D.yaw, sideYaw(dir)), -5 * dt, 5 * dt);
  D.z = damp(D.z, 0, 4, dt);
  const moved = Math.hypot(S.mouse.x - T.mx, S.mouse.y - T.my); T.mx = S.mouse.x; T.my = S.mouse.y;
  T.still = moved > 1.5 ? 0 : T.still + dt;
  // her effort comes in bursts: a hard haul with her head shaking, then a breather with the rope held taut
  if (S.time > T.nextBurst) {
    T.burst = rand(0.5, 1.0); T.nextBurst = S.time + T.burst + rand(0.7, 2.1);
    if (cool('growl', rand(2.6, 5.5))) sfx.growl(rand(0.7, 1));
  }
  const bursting = T.burst > 0; if (bursting) T.burst -= dt;
  rope.give = damp(rope.give, bursting ? 0.014 : 0, bursting ? 14 : 7, dt);
  const ext = rope.ext, over = rope.over;
  let v = 0;
  if (ext > 0.05 || over > 0) v = dir * Math.min(2.6, Math.max(0, ext - 0.05) * 13 + over * 11);   // you are winning: she is dragged, paws braced
  else if (ext < 0.02) v = -dir * (bursting ? 0.45 : 0.17);                                        // she takes up the slack, hauling in a burst
  const b = bounds(), nx = clamp(D.x + v * dt, b[0], b[1]);
  T.wall = (nx !== D.x + v * dt && v * dir > 0) ? T.wall + dt : 0;
  D.x = nx;
  T.dig = damp(T.dig, v * dir > 0.12 ? 1 : 0, 8, dt);
  // pulled further than the rope stretches, or dragged up against the edge of where she can stand: it comes out of her mouth
  if (over > 0.26 || (T.wall > 0.3 && ext > 0.08)) { dropHeld(0); T.out = 'slipped'; return true; }
  A.mood({ shake: bursting && T.dig < 0.5 ? 0.9 : 0.1, wag: 0.9 });
  express(bursting || T.dig > 0.5 ? 'pinned' : ext < 0 ? 'alert' : 'soft', 0.25);
  T.score += dt * (moved > 1.5 || T.dig > 0.3 ? 1 : 0.4);
  S.needs.energy = clamp(S.needs.energy - 1.8 * dt / 3600, 0, 1);
  if (T.still > 9) { T.out = 'still'; return true; }
  if (S.time - T.t0 > T.max || S.needs.energy < 0.06) { T.out = 'tired'; return true; }
  return false;
}
// you let go: the pull she was leaning into carries her back a step, then she owns that rope
async function tugWon(rope, score) {
  const dir = Math.sin(D.yaw) >= 0 ? 1 : -1, x0 = D.x, x1 = onSurf(D.x - dir * 0.19), t0 = S.time;
  express('alert', 0.5); A.play('Land', { fade: 0.1, once: true }); D.posture = 'stand';
  await until(() => { const u = clamp((S.time - t0) / 0.42, 0, 1); D.x = lerp(x0, x1, 1 - (1 - u) ** 2); return u >= 1; });
  A.play('Idle', { fade: 0.25 });
  A.mood({ shake: 1, wag: 1 }); express('soft', 2); D.lookMode = 'you';
  await wait(rand(1.0, 1.5)); A.mood({ shake: 0 });
  // a proud prance with it
  await moveTo(onSurf(D.x + pick([-1, 1]) * rand(0.5, 0.9)), { gait: 'trot', z: rand(-0.03, 0.02) });
  A.mood({ shake: 0.8 }); await wait(0.7); A.mood({ shake: 0 });
  if (rope.gone || D.holding !== rope) return;
  if (S.settings.glass && surf().floor && Math.random() < 0.6) await offerToy(rope);
  else await carryOff(rope);
  await afterGame(score + 6);
}
// you stopped pulling: she lets go and asks whether you are still playing
async function tugLetGo(rope, score) {
  dropHeld(0); await posture('stand');
  await moveTo(onSurf(D.x - (Math.sin(D.yaw) >= 0 ? 1 : -1) * 0.14), { gait: 'walk' });
  D.lookMode = 'you'; express('curious', 2.5); A.mood({ tilt: pick([0.65, -0.65]) }); await wait(1.4); A.mood({ tilt: 0 });
  await posture('bow'); A.mood({ wag: 1 }); express('alert', 1.2); await wait(1.3); await posture('stand');
  await wait(rand(1.5, 2.5));
  await afterGame(score * 0.5);
}
async function tugTired(rope, score) {
  dropHeld(0); await posture('stand'); express('soft', 4);
  A.play('Pant', { fade: 0.3 }); sfx.pant(true);
  try { await wait(rand(3, 4.5)); } finally { sfx.pant(false); }
  A.play('Idle', { fade: 0.4 });
  S.needs.fun = clamp(S.needs.fun + 0.3, 0, 1);
  await afterGame(score);
}
// bring a toy over to you, put it down where you can reach it, and come up to the glass beside it to ask for a game
// (the floor right at the glass is below the edge of the screen, so the toy stays back on the walking line)
async function offerToy(toy) {
  const x = clamp(S.mouse.x > 0 ? wx(S.mouse.x) : Wm() / 2, 0.75, Wm() - 0.75), side = D.x < x ? 1 : -1;
  await moveTo(x - side * 0.3, { gait: 'trot', z: 0.02 });
  await turnTo(sideYaw(side)); await wait(0.3); dropHeld(0.25);
  await wait(0.35);
  await comeToGlass(x - side * 0.42, 'stand');
  await posture('bow'); A.mood({ wag: 1, wiggle: 0.5 }); express('alert', 2.2); hooks.bubble(toy.type === 'squeaker' ? 'toy' : toy.type, 4);
  if (Math.random() < 0.25) maybeBoof('play', 0.5);
  await wait(1.6); A.mood({ wiggle: 0 }); await posture('stand');
  D.lookMode = 'you';
  const t0 = S.time, taken = () => toy.gone || toy.held || toy.hand >= 0 || D.lastInteract > t0;
  await until(() => taken() || S.time - t0 > 6);
  if (!taken()) {           // nothing? nose it toward you and wait a little longer
    watch(toy); await wait(0.5); A.nudge(); if (toy.type === 'squeaker') squeakToy(toy, 'saki', 0.5); await wait(0.6); D.lookMode = 'you'; express('curious', 2);
    await posture('sit'); await until(() => taken() || S.time - t0 > 13);
  }
  if (!taken()) { await posture('stand'); await leaveGlass(); }
}
// or take it somewhere to lie down and chew on it
async function carryOff(toy) {
  const [ra, rb] = hooks.roam();
  await moveTo(onSurf(rand(ra + 0.4, rb - 0.4)), { gait: 'trot', z: rand(-0.04, 0.02) });
  await settle('lie');
  const t0 = S.time, T = rand(5, 9);
  while (S.time - t0 < T && D.holding === toy) {
    await wait(rand(0.9, 2));
    A.p.jawT = 0.08; if (toy.type === 'squeaker' && Math.random() < 0.3) squeakToy(toy, 'saki', 0.45);
    await wait(0.14); A.p.jawT = TOY_JAW[toy.type] ?? 0.25;
  }
  dropHeld(0.1);
}
// a rope nobody is holding: pick up the nearer end
async function takeRope(rope) {
  const i = Math.abs(rope.pts[0] - D.x) < Math.abs(rope.pts[(rope.n - 1) * 2] - D.x) ? 0 : rope.n - 1;
  ropeEnd(rope, i, endP);
  const s = surfaceAt(endP.x, endP.y + 0.02), side = endP.x >= D.x ? 1 : -1;
  const ok = await moveTo(s.floor ? clamp(endP.x - side * 0.19, 0.13, Wm() - 0.13) : endP.x - side * 0.19, { surfId: s.id, gait: 'trot', z: s.floor ? clamp(endP.z, -0.05, GLASS() - 0.3) : 0 });
  ropeEnd(rope, i, endP);
  if (!ok || rope.gone || rope.hand >= 0 || Math.abs(endP.x - D.x) > 0.4 || Math.abs(endP.y - D.y) > 0.12) return false;
  await turnTo(sideYaw(endP.x >= D.x ? 1 : -1));
  await posture('eat'); await wait(0.3);
  if (rope.gone || rope.hand >= 0) { await posture('stand'); return false; }
  biteRope(rope, i);
  await posture('stand');
  return true;
}

// ---------- the squeaky toy ----------
export function squeakToy(toy, by = 'user', soft = 1) {
  toy.squash = 1; sfx.squeak(soft, by === 'saki' ? rand(0.7, 1.4) : 1);
  if (by === 'user') D.lastInteract = S.time;
  if (by === 'user' || S.time - (toy.droppedAt ?? -9) > 2.5) heardSqueak(toy);        // your squeeze, or the toy landing on something (not when she has only just let it fall herself)
}
function heardSqueak(toy) {
  if (D.carried || D.air || S.hidden) return;
  if (isAsleep()) {       // a squeak reaches her in her sleep: an ear twitches, and from a light nap she may get up for it
    A.flick(0, 1); A.flick(1, 0.8);
    if (D.posture === 'nap' && cool('squeakWake', 20) && Math.random() < 0.6) interrupt(async () => { await wakeUp(); await squeakPlay(toy); }, 'squeak');
    return;
  }
  express('alert', 1.6); A.overlay('Ears up');
  if (['eat', 'drink', 'treat', 'trick', 'tug'].includes(current)) return;
  // the first squeak in a while: a head tilt before she goes for it
  if (current !== 'squeak' && current !== 'keepaway' && D.posture === 'stand' && cool('tiltSqueak', 30) && Math.random() < 0.6) {
    interrupt(async () => { watch(toy); A.play('Head tilt', { fade: 0.2 }); await wait(1.3); A.play('Idle', { fade: 0.25 }); await squeakPlay(toy); }, 'squeak'); return;
  }
  if (current === 'squeak' || current === 'keepaway') { D.squeaks++; return; }     // already on it
  if (S.needs.energy < 0.1) return;
  interrupt(() => squeakPlay(toy), 'squeak');
}
// what was that? ears up, head over to one side, then she is on it
async function squeakPlay(toy) {
  if (D.holding && D.holding !== toy) dropHeld(0.2);
  watch(toy); express('alert', 1.5);
  const side = Math.random() < 0.5 ? 0.8 : -0.8;
  D.lookBias = 0.9;                       // her face comes half round to you, so you see the tilt
  A.mood({ tilt: side, wag: 0.7 }); D.moodHold = true;
  await wait(rand(0.7, 1.0));
  if (Math.random() < 0.5 || D.squeaks) { D.squeaks = 0; A.mood({ tilt: -side }); express('curious', 0.8); await wait(0.65); }
  A.mood({ tilt: 0 }); D.lookBias = 0;
  if (toy.gone) return;
  if (toy.held === 'user') return keepAway(toy);
  if (toy.held === 'saki') { await chomp(toy, 2); return toyParade(toy); }
  if (await pounceOn(toy)) { await chomp(toy); await shakeToy(toy); await toyParade(toy); }
}
// run up, stop short, wiggle, and jump the last bit; true when it is in her mouth
async function pounceOn(toy, tries = 0) {
  const t0 = S.time;
  await until(() => toy.gone || toy.held || toy.rest || S.time - t0 > 4);
  if (toy.gone || toy.held) return false;
  const s = surfaceAt(toy.x, toy.y), side = toy.x > D.x ? 1 : -1, far = Math.abs(toy.x - D.x);
  const z = s.floor ? clamp(toy.z, -0.05, GLASS() - 0.3) : 0;
  const stop = toy.x - side * 0.44;
  const inside = s.floor ? stop > 0.2 && stop < Wm() - 0.2 : stop > s.x0 + 0.14 && stop < s.x1 - 0.14;
  if (far > 0.5 && inside && S.needs.energy > 0.2) {
    if (!(await moveTo(stop, { surfId: s.id, z, gait: far > 1.1 ? 'run' : 'trot' })) || toy.gone || toy.held) return false;
    await turnTo(sideYaw(side));
    express('alert', 1.2); A.mood({ wag: 1 });
    // the pounce: crouch with a rump wiggle, spring, and come down on it with both front paws
    const xb = toy.x - side * 0.2, xa = D.x, tp = S.time;
    D.posture = 'stand';
    const pl = guard(A.play('Pounce', { fade: 0.15, once: true }));
    await until(() => { const u = clamp((S.time - tp - 0.62) / 0.28, 0, 1); D.x = xa + (xb - xa) * smooth(u); return S.time - tp > 0.95; });
    if (Math.random() < 0.5) sfx.huff();
    await pl; A.play('Idle', { fade: 0.15 });
    if (toy.gone || toy.held) return false;
  } else if (!(await moveTo(s.floor ? clamp(toy.x - side * 0.17, 0.13, Wm() - 0.13) : toy.x - side * 0.17, { surfId: s.id, z, gait: far > 0.8 ? 'trot' : 'walk' }))) return false;
  if (toy.gone || toy.held || Math.abs(toy.x - D.x) > 0.36 || Math.abs(toy.y - (D.y + toy.r)) > 0.12) return false;
  await turnTo(sideYaw(toy.x > D.x ? 1 : -1));
  await posture('eat'); await wait(0.25);
  if (toy.gone || toy.held) { await posture('stand'); return false; }
  pickUp(toy);
  await posture('stand');
  return true;
}
// a few bites with an uneven rhythm; it squeaks each time her jaw closes on it
async function chomp(toy, n = 3 + Math.floor(Math.random() * 3)) {
  for (let i = 0; i < n && D.holding === toy; i++) {
    A.p.jawT = 0.07; if (toy.type === 'squeaker') squeakToy(toy, 'saki', 0.55); express(i % 2 ? 'soft' : 'alert', 0.5);
    await wait(rand(0.1, 0.15)); A.p.jawT = 0.36;
    await wait(pick([0.16, 0.2, 0.22, 0.32, 0.5, 0.75]));
  }
  A.p.jawT = TOY_JAW[toy.type] ?? 0.25;
}
async function shakeToy(toy) {
  A.mood({ shake: 1, wag: 1 }); express('soft', 1.4);
  await wait(rand(0.5, 0.8)); if (toy.type === 'squeaker' && D.holding === toy) squeakToy(toy, 'saki', 0.5);
  if (toy.snake && D.holding === toy) { snakeSqueak(toy, 'saki', 0.6); await wait(rand(0.2, 0.35)); snakeSqueak(toy, 'saki', 0.5); }
  await wait(rand(0.4, 0.6)); A.mood({ shake: 0 });
}
// she has it: show it off, then bring it to you, dare you to come and get it, or go and chew on it
async function toyParade(toy) {
  S.needs.fun = clamp(S.needs.fun + 0.12, 0, 1);
  await posture('stand');
  await moveTo(onSurf(D.x + pick([-1, 1]) * rand(0.5, 1.0)), { gait: 'trot', z: surf().floor ? rand(-0.03, 0.02) : 0 });
  if (D.holding !== toy) return;
  if (Math.random() < 0.5) await chomp(toy, 2);
  const r = Math.random(), here = S.time - S.mouse.lastMove < 6 && S.mouse.inside;
  if (here && surf().floor && S.settings.follow && r < 0.3) await chaseMe(toy);
  else if (surf().floor && S.settings.glass && r < 0.7) await offerToy(toy);
  else await carryOff(toy);
  await afterGame(6);
}
// keep-away, her way round: she stands there with it, and darts off when your cursor comes for it
async function chaseMe(toy) {
  D.cool.chaseMe = S.time;
  let dodges = 0, t0 = S.time, idle = S.time;
  const cx = () => clamp(wx(S.mouse.x), 0.2, Wm() - 0.2);
  while (S.time - t0 < 24 && dodges < 5 && D.holding === toy) {
    await wait(0.06);
    const dir = cx() >= D.x ? 1 : -1;
    await turnTo(sideYaw(dir));
    await posture('bow'); A.mood({ wag: 1, wiggle: 0.7 }); express('alert', 1.5); D.lookMode = 'cursor';
    const tb = S.time;
    await until(() => (Math.abs(cx() - D.x) < 0.42 && wy(S.mouse.y) - D.y < 0.75 && S.time - S.mouse.lastMove < 0.4) || S.time - tb > 5);
    A.mood({ wiggle: 0 });
    if (S.time - tb > 5) { if (S.time - idle > 9) break; await posture('stand'); await shakeToy(toy); continue; }
    idle = S.time; dodges++;
    // off she goes, away from your hand, to the roomier side
    const away = cx() >= D.x ? -1 : 1, [lo, hi] = bounds(0.3);
    let tx = D.x + away * rand(0.8, 1.4);
    if (tx < lo || tx > hi) tx = away < 0 ? hi - rand(0, 0.3) : lo + rand(0, 0.3);
    await posture('stand'); express('soft', 1.5);
    await moveTo(tx, { gait: 'run', z: rand(-0.03, 0.02) });
    if (Math.random() < 0.25) playSneeze();
  }
  D.lookMode = 'auto';
  if (D.holding === toy) { await posture('stand'); if (S.settings.glass && Math.random() < 0.6) await offerToy(toy); else dropHeld(0.2); }
  await afterGame(4 + dodges * 3);
}
// keep-away: the toy is in your hand. She follows it, jumps up for it, and takes it if you let it come close.
export async function keepAway(toy) {
  if (D.holding) dropHeld(0.2);
  const t0 = S.time; let score = 0;
  watch(toy); A.mood({ wag: 1 }); D.moodHold = true; A.p.jawT = 0.12; express('alert', 1.2);
  while (S.time - t0 < 24 && !toy.gone && toy.held === 'user') {
    await wait(0.06);
    const side = toy.x >= D.x ? 1 : -1, h = toy.y - D.y;
    if (await comeDown(toy.x, h)) continue;
    if (!(await closeOn(toy.x - side * 0.17, 0.1))) continue;
    if (h < REACH && h > -0.15) {
      // close enough to take: a beat for you to whisk it away, then she snaps at it
      express('alert', 0.7); await turnTo(sideYaw(side)); await wait(rand(0.2, 0.55));
      if (toy.held === 'user' && Math.abs(toy.x - D.x) < 0.3 && toy.y - D.y < REACH + 0.03) {
        pickUp(toy); score += 8;
        await chomp(toy, 2); await shakeToy(toy); await toyParade(toy);
        return;
      }
      score += 2;
    } else { await wantIt(h); score += 1.5; }
  }
  A.p.jawT = 0;
  if (!toy.gone && !toy.held) return fetchToy(toy);
  if (!toy.gone && toy.held === 'user') { await posture('sit'); express('curious', 2); await wait(rand(1.5, 2.5)); }
  await afterGame(score);
}
// thrown or dropped: after it
export async function fetchToy(toy) {
  D.cool.toy = S.time;
  express('alert', 1.2); A.overlay('Ears up'); A.mood({ wag: 0.9 }); watch(toy);
  const caught = !toy.rest && !toy.held && S.settings.catch !== false && await catchFly(toy);
  if (!caught && !(await pounceOn(toy))) return;
  await chomp(toy, 2 + Math.floor(Math.random() * 2)); await shakeToy(toy);
  await toyParade(toy);
}
// a toy put down from the action bar: she looks round at it; the squeaky toy calls her itself when it lands
export function toyDropped(toy) {
  D.lastInteract = S.time; D.cool.toy = S.time - 55;
  if (D.carried || D.air || isAsleep()) return;
  express('alert', 1.6); A.overlay('Ears up');
  if (!['eat', 'drink', 'treat', 'trick', 'tug', 'squeak', 'keepaway'].includes(current)) { D.lookToy = toy; D.lookMode = 'toy'; }
}
export function toyThrown(toy) {
  S.stats.throws++; D.lastInteract = S.time;
  S.needs.fun = clamp(S.needs.fun + 0.05, 0, 1);
  if (S.needs.energy > 0.15 && !isAsleep() && !D.carried && !D.air) interrupt(() => fetchToy(toy), 'squeak');
}
// on her own: find a toy that is lying about and play with it, or bring it over to start a game
async function playToy(toy, bring = Math.random() < 0.4) {
  D.cool.toy = S.time;
  if (toy.type === 'ball') return fetchBall(toy, bring);
  if (toy.type === 'squeaker') {
    watch(toy); express('alert', 1.2);
    if (!(await pounceOn(toy))) return;
    await chomp(toy, 2); await shakeToy(toy);
  } else {
    if (!(await takeRope(toy))) return;
    if (toy.snake) { await shakeToy(toy); if (Math.random() < 0.6) await shakeToy(toy); }
    else { A.mood({ shake: 0.9, wag: 1 }); express('soft', 1.5); await wait(rand(0.8, 1.3)); A.mood({ shake: 0 }); }
  }
  if (bring && S.settings.glass && surf().floor) await offerToy(toy); else await toyParade(toy);
}

// ---------- hello again, and asking for attention ----------
let lastSeen = Date.now();
// main.js calls this whenever your mouse moves: coming back after a while away gets a proper welcome
export function userActive() {
  const now = Date.now(), gap = (now - lastSeen) / 1000; lastSeen = now;
  if (gap < D.awayAfter || !A) return;
  if (D.carried || D.air || S.hidden || ['eat', 'drink', 'treat', 'tug', 'greet'].includes(current)) return;
  if (D.posture === 'sleep') { A.flick(); A.mood({ wag: 0.5 }); return; }
  interrupt(async () => { if (isAsleep()) await wakeUp(); await greet(); }, 'greet');
}
async function spin() {
  await posture('stand'); D.posture = 'move'; A.play('Trot', { fade: 0.2, timeScale: 0.9 });
  const y0 = D.yaw, t0 = S.time, dir = Math.random() < 0.5 ? 1 : -1;
  await until(() => { const u = clamp((S.time - t0) / 1.4, 0, 1); D.yaw = y0 + dir * smooth(u) * Math.PI * 2; return u >= 1; });
  D.yaw = y0; A.play('Idle', { fade: 0.3 }); D.posture = 'stand';
}
// you are back! ears flat, whole back end wagging, a bow, a spin, and up at the glass to say hello
export async function greet() {
  D.cool.greet = S.time; D.cool.askAtt = S.time;
  express('airplane', 9); A.mood({ wag: 1 }); D.moodHold = true;
  await comeToGlass(undefined, 'stand');
  D.lookMode = 'you';
  if (S.needs.energy > 0.4) { await once('Hop', 'stand'); if (Math.random() < 0.5) await once('Hop', 'stand'); }
  A.play('Happy wag', { fade: 0.25 }); A.mood({ wiggle: 1 });
  if (Math.random() < 0.5) { A.overlay('Boof'); maybeBoof('greet', 0.6); }
  await wait(rand(1.5, 2.2)); A.mood({ wiggle: 0 }); A.play('Idle', { fade: 0.25 });
  await posture('bow'); express('alert', 1.1); await wait(1); if (Math.random() < 0.35) playSneeze(); await posture('stand');
  if (S.needs.energy > 0.25) { express('soft', 1.5); await spin(); }
  await turnTo(0);
  if (S.settings.glass && Math.random() < 0.6) { express('airplane', 4); await posture('glass'); await wait(rand(1.8, 2.6)); await posture('stand'); }
  await posture('sit'); express('airplane', 3); A.mood({ wiggle: 0.5 });
  const t0 = S.time;
  await until(() => S.time - t0 > 5 && S.time - D.lastRub > 2.5);
  A.mood({ wiggle: 0 });
  S.needs.affection = clamp(S.needs.affection + 0.15, 0, 1);
  if (D.holding) dropHeld(0.3);
  await posture('stand'); await leaveGlass();
}
// a nose print on the glass where her nose is
function nosePrint() {
  mouthWorld(mv3); mv3.y += 0.012;
  if (mv3.z < GLASS() - 0.12) return;
  const [sx, sy] = toScreen(mv3);
  stampPaw(sx, sy, (EYE_D() / (EYE_D() - mv3.z)) * S.ppm / 460 * 0.8, true);
}
// come to the glass under your cursor and bump it with her nose
async function nudgeCursor() {
  D.cool.nudge = S.time;
  const t0 = S.time;
  await comeToGlass(clamp(wx(S.mouse.x), 0.45, Wm() - 0.45), 'stand');
  D.lookMode = 'cursor'; express('curious', 2); A.mood({ wag: 0.8 }); D.moodHold = true;
  await wait(0.6);
  const n = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n && !answered(t0); i++) {
    A.nudge(); express('soft', 0.5); await wait(0.2); nosePrint();
    await wait(rand(0.8, 1.5)); express('alert', 0.8);
  }
  if (answered(t0)) return happyEnd();
  D.lookMode = 'you'; A.mood({ tilt: pick([0.6, -0.6]) }); express('curious', 2); await wait(1.5); A.mood({ tilt: 0 });
  const t1 = S.time; await until(() => answered(t0) || S.time - t1 > 3);
  if (answered(t0)) return happyEnd();
  await leaveGlass();
}
// She wants you: up to the glass, eyes on you, one paw working at it. Ignored, she tries harder in steps:
// paw, paw and a whine, paw and a small boof, then a play bow. Petting or playing with her ends it happily.
async function askAttention() {
  D.cool.askAtt = S.time;
  const t0 = S.time;
  await comeToGlass(undefined, 'sit');
  D.lookMode = 'you'; hooks.bubble('heart', 4); express('soft', 2);
  await wait(rand(0.8, 1.4));
  for (let level = 0; level < 4; level++) {
    if (answered(t0)) return happyEnd();
    if (level < 3) {
      if (D.posture !== 'sit') await posture('sit');
      const reps = level === 0 ? 1 : 2;
      for (let r = 0; r < reps; r++) {
        express(level ? 'airplane' : 'alert', 2.4);
        await posture('pawask');
        if (r === 0 && level === 1) { sfx.whine(); hooks.bubble('heart', 3); }
        if (r === 0 && level === 2) { A.overlay('Boof'); if (!maybeBoof('ask', 0.7)) sfx.huff(); }
        await wait(rand(1.5, 2.6));                // a stroke or two of the paw on the glass
        await posture('sit');
        if (answered(t0)) return happyEnd();
        await wait(rand(0.9, 1.8));
      }
    } else {
      await posture('stand'); await posture('bow'); A.mood({ wag: 1, wiggle: 0.6 }); D.moodHold = true; express('alert', 1.6);
      await wait(rand(1.3, 1.8)); A.mood({ wiggle: 0 }); if (Math.random() < 0.4) playSneeze();
      await posture('stand'); await posture('sit');
    }
    // a hopeful pause, looking at you, before she tries a little harder
    express('curious', 1.5); if (Math.random() < 0.5) { A.mood({ tilt: pick([0.55, -0.55]) }); D.moodHold = true; }
    const tp = S.time, pause = rand(3, 5.5);
    await until(() => answered(t0) || S.time - tp > pause);
    A.mood({ tilt: 0 }); D.moodHold = false;
  }
  if (answered(t0)) return happyEnd();
  // no luck: a sigh, and she lies down by the glass for a while with her ears down
  sfx.sigh(); express('droop', 14); await posture('lie');
  const tl = S.time, T = rand(8, 14);
  await until(() => answered(t0) || S.time - tl > T);
  if (answered(t0)) return happyEnd();
  D.askMiss++;
  await posture('stand'); await leaveGlass();
}
// you stopped petting her: now and then, one paw up for a little more
async function oneMore() {
  if (D.posture !== 'sit' || S.time - D.lastRub > 7 || Math.random() < 0.4 || !cool('morePets', 40)) return;
  express('alert', 2.4); D.lookMode = 'you'; await posture('pawask'); await wait(rand(1.5, 2.3)); await posture('sit');
  const t0 = S.time; await until(() => S.time - D.lastRub < 0.5 || S.time - t0 > 3.5);
  if (S.time - D.lastRub < 0.5) { express('airplane', 2); await until(() => S.time - D.lastRub > 3); }
}
// you answered her
async function happyEnd() {
  D.askMiss = 0;
  express('airplane', 3); A.mood({ wag: 1, wiggle: 0.8 }); D.moodHold = true; D.lookMode = 'you';
  if (D.posture === 'lie') await posture('sit');
  await wait(1.2); A.mood({ wiggle: 0 });
  if (S.time - D.lastRub > 1.5 && Math.random() < 0.4 && S.needs.energy > 0.3) { await spin(); await turnTo(0); }
  await wait(1.2); D.moodHold = false;
  if (D.posture !== 'sit') await posture('sit');
  await until(() => S.time - D.lastRub > 3);
  await oneMore();
  await posture('stand'); await leaveGlass();
}

// ---------- tricks and commands ----------
export async function trick(name) {
  current = 'trick'; D.lastInteract = S.time;
  if (D.posture === 'nap' || D.posture === 'sleep') await wakeUp();
  if (D.holding) dropHeld(0.2);
  if (D.posture === 'belly') await posture('lie');
  if (name === 'roll' || name === 'belly') await turnSideOn();
  else if (Math.abs(D.yaw) > 0.8) await turnTo(face3q() * 0.6);
  D.lookMode = 'you';
  switch (name) {
    case 'sit': await posture('sit'); break;
    case 'down': await posture('lie'); break;
    case 'paw': await posture('sit'); await once('Give paw', 'sit'); break;
    case 'roll': await posture('lie'); D.lookMode = 'auto'; await once('Roll over', 'lie'); break;
    case 'beg': await posture('beg'); await wait(3); await posture('sit'); break;
    case 'bow': await posture('stand'); await posture('bow'); A.mood({ wag: 1 }); await wait(2); await posture('stand'); break;
    case 'speak': await posture('sit'); A.overlay('Boof'); setTimeout(() => maybeBoof('asked'), 90); await wait(1); break;
    case 'spin': {
      await posture('stand'); D.posture = 'move'; A.play('Trot', { fade: 0.2, timeScale: 0.9 });
      const y0 = D.yaw, t0 = S.time;
      await until(() => { const u = clamp((S.time - t0) / 1.5, 0, 1); D.yaw = y0 + smooth(u) * Math.PI * 2; return u >= 1; });
      A.play('Idle', { fade: 0.3 }); D.posture = 'stand'; await turnTo(face3q() * 0.6); break;
    }
    case 'dead': await posture('lie'); await posture('sleep'); await wait(2.6); await posture('lie'); await posture('stand'); await once('Shake off', 'stand'); break;
  }
  S.stats.tricks++;
  A.mood({ wag: 1 }); D.moodHold = true; await wait(1.4); D.moodHold = false;
  if (Math.random() < 0.3) A.overlay('Lick lips');
  D.lookMode = 'auto';
}
export async function callHer() {
  D.lastInteract = S.time;
  if (D.posture === 'nap' || D.posture === 'sleep') await wakeUp();
  if (D.posture === 'belly') await posture('lie');
  if (D.holding) { await comeToGlass(undefined, 'stand'); dropHeld(0.4); await posture('bow'); await wait(1.5); return; }
  express('alert', 1.5);
  const how = Math.random(); await comeToGlass(undefined, how < 0.5 ? 'pawask' : how < 0.8 ? 'glass' : 'sit');
  express('airplane', 3.5); A.mood({ wag: 1 }); D.moodHold = true;
  if (Math.random() < 0.3) maybeBoof('greet', 0.5);
  await wait(rand(3, 5)); D.moodHold = false;
  if (D.posture === 'glass') { await posture('stand'); await posture('sit'); }
  if (D.posture === 'pawask') await posture('sit');
  await until(() => S.time - D.lastRub > 4);
  await oneMore();
  await wait(rand(2, 5));
  await posture('stand'); await leaveGlass();
}
export async function napNow() { await nap(true); }
export function isAsleep() { return D.posture === 'nap' || D.posture === 'sleep'; }
export function activity() { return current; }
export const _test = { askAttention, nudgeCursor, chaseMe, offerToy, playToy, greet, tugRope, squeakPlay, zoomies };
export function _dbg() { return { pending: pending?.name ?? null, current, cancelled: ctx.cancelled, waiters: waiters.length, mt: !!D.moveTarget, tt: D.turnTarget, base: A?.baseName }; }
export const _mouth = () => { const m = mouthW(new THREE.Vector3()); return [+m.x.toFixed(2), +m.y.toFixed(2)]; };
export const _dig = () => digSpot();
export const _tail = () => chaseTail();
export const _pounce = (t) => pounceOn(t);
export const _play = (t) => playToy(t, false);
