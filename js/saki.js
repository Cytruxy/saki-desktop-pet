// Saki's body and mind: where she is, how she moves between the floor, window tops and the glass,
// what she wants (gentle needs), what she chooses to do, and how she answers you.
import * as THREE from 'three';
import { S, MODEL, LIFT_PX, clamp, lerp, rand, pick, smooth, angDiff, damp, wx, wy, Wm, Hm, EYE_D, GLASS, decayNeeds, save, log } from './state.js';
import { floor, surfaceById, surfaceAt, props, spawn, remove, find, setKibble, setWater, stampPaw, ropeEnd, ropeFreeEnd, zones, zoneAt } from './world.js';
import * as WORLD from './world.js';
import { sfx, maybeBoof } from './audio.js';
import { toScreen, eyePos } from './render.js';
import { neighbour, screenRects } from './desk.js';
import { masked } from './mask.js';
import { R as RAG, startCarry, release as ragRelease, stopRagdoll } from './ragdoll.js';
import { attachBody, live, putBack, add as bend, F as BODY } from './body.js';

export class Cancel extends Error {}
export const hooks = { bubble: () => {}, switchDisplay: async () => false, toast: () => {}, error: (w, e) => console.warn(w, e), roam: () => [0, Wm()], otherScreens: () => [] };

export const D = {
  x: 1, y: 0, z: 0, yaw: Math.PI / 2 - 0.12, roll: 0, surf: 'floor', posture: 'stand',
  air: false, vx: 0, vy: 0, carried: false, grab: null, moveTarget: null, gait: 'walk',
  jump: null, holding: null, lastRub: -99, rubAccum: 0, rubRegion: null, petStreak: 0,
  lookMode: 'auto', lookPoint: null, asleep: false, lastInteract: 0, cool: {}, pawT: { L: 0, R: 0 }, pawY: { L: 0, R: 0 },
  expr: 'neutral', exprUntil: 0, exprAt: 0,     // her current expression (an EARS name in anim.js) and how long an activity holds it
  did: {}, effort: 0, wokeAt: 0, drowsy: 0, dream: null,      // out of breath 0..1; when she last woke; heavy eyelids 0..1; the dream she is having
  rx: 0, ry: 0, brace: 0, hour: null,                // how far the drawing still trails a window that moved with her on it; hour: set by tests
  tug: null, lookToy: null, lookBias: 0, heldAt: 0, askMiss: 0, squeaks: 0, awayAfter: 900,   // awayAfter: seconds without your mouse before she greets you again
};
let A = null, M = null, group = null, mouthLocal = new THREE.Vector3();
let rootY0 = 0, rootS = 1;       // the root bone at rest: a clip that lifts her whole body (the Jump clip's own little hop) shows as a change from this
export function attach(anim, model, grp, mouth) {
  A = anim; M = model; group = grp; mouthLocal.copy(mouth); attachBody(model, anim);
  const r = model.bones && model.bones.root;
  if (r) { rootY0 = r.position.y; try { rootS = r.parent ? r.parent.getWorldScale(new THREE.Vector3()).y : 1; } catch (e) { rootS = 1; } }
}

// ---------- coroutine plumbing ----------
let ctx = { cancelled: false }, pending = null, current = '';
const waiters = [];
export function until(cond) { const c = ctx; return new Promise((res, rej) => waiters.push({ cond, res, rej, c })); }
export const wait = (s) => { const t0 = S.time; return until(() => S.time - t0 >= s); };
// something to do a moment from now, in her time (it waits while she is paused, unlike a browser timer)
const soon = [];
export function later(sec, fn) { soon.push({ at: S.time + sec, fn }); }
let erred = '', erredAt = -99;
function oops(where, e) { const k = where + (e && e.message); if (k === erred && S.time - erredAt < 60) return; erred = k; erredAt = S.time; hooks.error(where, e); }
function tickWaiters() {
  for (let i = soon.length - 1; i >= 0; i--) if (S.time >= soon[i].at) { const f = soon.splice(i, 1)[0].fn; try { f(); } catch (e) { oops('later', e); } }
  for (let i = waiters.length - 1; i >= 0; i--) {
    const w = waiters[i];
    if (w.c.cancelled) { waiters.splice(i, 1); w.rej(new Cancel()); }
    else { let ok = false; try { ok = w.cond(); } catch (e) { ok = true; oops('waiting in ' + current, e); } if (ok) { waiters.splice(i, 1); w.res(); } }
  }
}
function guard(p) { const done = { v: false }; p.then(() => done.v = true); const u = until(() => done.v); u.catch(() => {}); return u; }       // (it may be cancelled while nobody is waiting on it yet)
// commands.js sets these: gate(name, fn) = false keeps something from interrupting a held command; tick(dt) runs every frame
export const cmd = { gate: null, tick: null };
export function interrupt(fn, name = '') { if (cmd.gate && !cmd.gate(name, fn)) return; pending = { fn, name }; ctx.cancelled = true; D.moveTarget = null; }
export function activityName() { return current; }
// main.js: she has stepped aside (a full-screen app) or you hid her: whatever she was doing stops, quietly
export function park() { if (!D.carried && !D.air && !D.rag && current !== 'parked') interrupt(async () => { await until(() => !S.hidden); }, 'parked'); }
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
  if (D.under && D.crawl && D.posture === 'move' && D.crawl.phase !== 'up' && !['lie', 'nap', 'sleep'].includes(target)) { D.moveTarget = null; D.crawl.phase = 'rest'; D.posture = 'lie'; }      // half way under a window she cannot just stand up
  if (D.under && D.crawl && D.posture === 'lie' && !['lie', 'nap', 'sleep'].includes(target)) await crawlOut();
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
// ---------- getting about: the floor, ledges (window tops, screen edges) and the leaps between them ----------
export const LEAP_UP = Math.min(1.15, 2.5 * MODEL.height);   // one leap takes her up about two and a half times her own height
const LEAP_GAP = 0.6, DROP_MAX = 2.6;       // the open air she crosses sideways in one leap; the furthest she drops
const JUMP_G = 9.2, EDGE = 0.16;            // gravity of a leap; how close to the end of a ledge she stands
export const OFF = 0.3;                     // how far past the edge of the screen she is out of sight
const canHop = (a, b) => { const dy = b.y - a.y; return dy <= LEAP_UP && dy >= -DROP_MAX && Math.max(b.x0 - a.x1, a.x0 - b.x1, 0) <= LEAP_GAP; };
function reachableFrom(a) {
  const out = [];
  for (const b of S.surfaces) if (b !== a && canHop(a, b)) out.push(b);
  return out;
}
// the fewest leaps from where she stands to a surface: a ledge too high for one leap is reached over the ones between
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
const inset = (s, x, m = EDGE) => { m = Math.min(m, (s.x1 - s.x0) / 2 - 0.01); return clamp(x, s.x0 + m, s.x1 - m); };
// where she may stand on a surface
const span = (s) => { const m = s.floor ? 0.12 : Math.min(EDGE, (s.x1 - s.x0) / 2 - 0.01); return [s.x0 + m, s.x1 - m]; };
// where she takes off on a and where she lands on b, for a walk that goes on toward tx
function hopPoints(a, b, tx) {
  const [A0, A1] = span(a), [B0, B1] = span(b), lo = Math.max(A0, B0), hi = Math.min(A1, B1), c = [];
  if (b.y > a.y) {
    // up: from beside it onto its corner where the lower surface runs on past its end, or from right in front of it
    if (A0 <= b.x0 - 0.2 && A1 >= b.x0 - 0.34) c.push([clamp(b.x0 - 0.32, A0, A1), Math.min(B1, b.x0 + 0.26)]);
    if (A1 >= b.x1 + 0.2 && A0 <= b.x1 + 0.34) c.push([clamp(b.x1 + 0.32, A0, A1), Math.max(B0, b.x1 - 0.26)]);
    if (lo <= hi) { const xa = clamp(D.x, lo, hi); c.push([xa, clamp(xa + (Math.sign(tx - xa) || 1) * 0.22, B0, B1)]); }
  } else {
    // down: off the end of her ledge and a little out from it, or straight down where the lower one lies under her
    if (B0 <= a.x0 - 0.36 && B1 >= a.x0 - 0.36) c.push([a.x0 + 0.1, a.x0 - 0.36]);
    if (B0 <= a.x1 + 0.36 && B1 >= a.x1 + 0.36) c.push([a.x1 - 0.1, a.x1 + 0.36]);
    if (lo <= hi) { const xa = clamp(D.x, lo, hi); c.push([xa, clamp(xa + (Math.sign(tx - xa) || 1) * 0.22, B0, B1)]); }
  }
  // across a gap: from the end of one to the near end of the other
  if (!c.length) c.push(b.x0 >= a.x1 - 0.05 ? [a.x1 - 0.1, Math.min(B1, b.x0 + 0.2)] : [a.x0 + 0.1, Math.max(B0, b.x1 - 0.2)]);
  let best = c[0], bc = Infinity;
  for (const k of c) { const cost = Math.abs(D.x - k[0]) + 0.6 * Math.abs(k[1] - tx); if (cost < bc) { bc = cost; best = k; } }
  return best;
}

// front: she keeps to the open floor in front of a low window instead of going under it (for a mad dash)
export async function moveTo(tx, { z = 0, gait = 'walk', surfId = null, face = null, front = false } = {}) {
  const goalId = surfId || surf().id;
  for (let tries = 0; surf().id !== goalId; tries++) {
    // the windows can move, close or be covered while she is on her way: plan again from where she is, a few times
    const goal = surfaceById(goalId);
    if (!goal || tries > 4) return false;
    const chain = planSurfaces(goal);
    if (!chain) return false;
    for (let i = 1; i < chain.length; i++) {
      const a = surfaceById(chain[i - 1].id), b = surfaceById(chain[i].id);
      if (!a || !b || a !== surf() || !canHop(a, b)) break;
      const [xa, xb] = hopPoints(a, b, surfaceById(goalId) === b ? inset(b, tx) : tx);
      await walkLeg(xa, 0, gait === 'run' ? 'trot' : gait);
      // look again now that she is there: is it still where it was?
      const a2 = surfaceById(a.id), b2 = surfaceById(b.id);
      if (!a2 || !b2 || a2 !== surf() || !canHop(a2, b2) || Math.abs(b2.y - b.y) > 0.04 || xb < b2.x0 + 0.04 || xb > b2.x1 - 0.04 || Math.abs(D.x - xa) > 0.12) break;
      if (!(await jumpTo(b2, xb, gait))) break;
    }
    if (D.air || D.carried) return false;
  }
  const s = surf();
  const last = s.floor ? tx : inset(s, tx);
  if (s.floor && !S.spanned && (last < -0.1 || last > Wm() + 0.1)) return crossTo(last < 0 ? -1 : 1, gait);
  // a low window between her and where she is going: she goes under it along the wall, so from out by the glass
  // she first steps back to the walking line (unless she is already in front of that window)
  const low = zones.length && !front && !FRONT.has(current) ? zones.find(q => q.kind === 'crawl' && q.surf === s.id && q.x0 < Math.max(D.x, last) + NOSE && q.x1 > Math.min(D.x, last) - NOSE) : null;
  if (low && !D.under && Math.abs(D.z) > 0.08 && (D.x < low.x0 - 0.04 || D.x > low.x1 + 0.04)) await walkLeg(D.x, 0, gait === 'run' ? 'trot' : gait);
  const zEnd = low && last > low.x0 - TAIL && last < low.x1 + TAIL && (D.under || D.x < low.x0 || D.x > low.x1) ? 0 : z;      // (and under it she stays on that line)
  await walkLeg(s.floor ? clamp(last, floor.x0 + 0.12, floor.x1 - 0.12) : last, s.floor ? zEnd : 0, gait);
  if (D.crawled) {            // out from under a window: sometimes a shake to put her coat back in order
    const fresh = S.time - D.crawled < 1.5; D.crawled = 0;
    if (fresh && gait === 'walk' && D.posture === 'stand' && !D.under && Math.random() < 0.4) { sfx.huff(); await once('Shake off', 'stand'); }
  }
  if (face !== null) await turnTo(face);
  return true;
}
// One screen at a time: she trots out past the edge of this screen, the overlay moves to the next screen, and
// she trots in there. If the screen next door is busy with a full-screen app she stays where she is.
async function crossTo(side, gait) {
  const nb = neighbour(side, WORLD.fullscreenDisp);
  if (!nb) { await walkLeg(side < 0 ? 0.2 : Wm() - 0.2, 0, gait); return false; }
  const g = gait === 'walk' ? 'trot' : gait;      // through the gap at a trot: out of sight for a moment only
  D.away = S.time + 8;                            // (the safety net knows she is meant to be out of sight)
  await walkLeg(side < 0 ? -OFF : Wm() + OFF, 0, g, true, true);       // (no slowing down for a stop nobody sees)
  const ok = await hooks.switchDisplay(nb, side);
  D.away = S.time + 4;
  if (ok) await walkLeg(side < 0 ? Wm() - 0.6 : 0.6, 0, g, true);
  D.away = 0;
  return ok;
}
async function walkLeg(tx, tz, gait, offscreen = false, dash = false) {
  if (Math.hypot(tx - D.x, tz - D.z) < 0.02) return;
  const down = D.under && D.crawl && ['lie', 'move', 'stand'].includes(D.posture);     // lying under a low window: she sets off on her belly
  if (D.posture !== 'move' && D.posture !== 'stand' && !down) await posture('stand');
  const g0 = gait === 'run' && !dash && (D.spd || 0) < 0.4 ? 'trot' : gait;       // into a run through a few strides of trot
  D.posture = 'move'; D.gait = g0; D.offscreen = offscreen; D.stuck = 0;
  if (down) { D.crawl.phase = 'go'; A.play(crawlClip(), { fade: 0.3 }); }
  else A.play(GAITS[g0], { fade: 0.25, timeScale: TS[g0] });
  D.moveTarget = { x: tx, z: tz, dash, want: gait };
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
// a wait that an interruption cannot cut short: a leap is finished once it has begun
function untilHard(cond) { return new Promise(res => waiters.push({ cond, res, rej: res, c: { cancelled: false } })); }
const lookV = new THREE.Vector3();
// One leap, the way a dog does it: she looks at where she is going, crouches, springs along an arc and lands
// with a small settle. Down the same way: a hop off the edge, or for a long drop a fall and a landing.
// Resolves true when she stands on b.
async function jumpTo(b, xb, gait = 'walk') {
  if (D.posture !== 'stand') await posture('stand');
  const dir = Math.sign(xb - D.x) || Math.sign(Math.sin(D.yaw)) || 1;
  if (Math.abs(D.z) > 0.03) await walkLeg(D.x, 0, 'walk');
  await turnTo(sideYaw(dir));
  const live = surfaceById(b.id);
  if (!live || Math.abs(live.y - b.y) > 0.04 || !canHop(surf(), live)) return false;
  const me = ctx, ya = D.y, rise = b.y - ya, big = clamp(Math.abs(rise) / LEAP_UP, 0, 1), up = rise > -0.02;
  const hurry = gait !== 'walk';
  clearUnder();
  // the look: up at the edge she means to land on (longer for a bigger leap), or down over the edge
  const lookWas = D.lookMode;
  D.lookMode = 'point'; D.lookPoint = lookV.set(xb, b.y + (up ? 0.12 : 0.02), 0.05); express('alert', 1.2); A.overlay('Ears up');
  await wait((up ? 0.22 + 0.38 * big : 0.2) * (hurry ? 0.4 : 1));
  // the leap itself is a throw: up to a little over the higher of the two, then down onto it
  const apex = Math.max(ya, b.y) + (up ? 0.07 + 0.06 * big : 0.05);
  const vy0 = Math.sqrt(2 * JUMP_G * (apex - ya)), T = vy0 / JUMP_G + Math.sqrt(2 * (apex - b.y) / JUMP_G);
  const fall = rise < -0.9, hasJump = hasClip('Jump');
  const j = D.jump = { par: true, xa: D.x, ya, xb, yb: b.y, surf: b.id, vy0, g: JUMP_G, T, t0: null, dip: up ? -(0.05 + 0.05 * big) : -0.035 };
  // crouch (the first quarter second of the Jump clip, held longer before a big leap)
  const crouch = (0.2 + 0.2 * big) * (hurry ? 0.7 : 1);
  if (hasJump) A.play('Jump', { fade: 0.12, once: true, timeScale: 0.25 / crouch / mixTS() });
  const tc = S.time;
  await untilHard(() => D.jump !== j || S.time - tc >= crouch);
  if (D.jump !== j) { D.lookMode = lookWas; if (me.cancelled) throw new Cancel(); return false; }
  if (me.cancelled) { D.jump = null; D.lookMode = lookWas; A.play('Idle', { fade: 0.2 }); D.posture = 'stand'; throw new Cancel(); }     // not off the ground yet: she just stands up again
  // off the ground
  j.t0 = S.time; sfx.huff(); D.sqv = 1.1 + 0.6 * big; D.lookMode = lookWas;
  if (fall) A.play('Fall', { fade: 0.2 }); else if (hasJump) A.setSpeed(0.5 / T / mixTS());       // the airborne half second of the clip lasts as long as the flight
  await untilHard(() => D.jump !== j || S.time - j.t0 >= T);
  if (D.jump !== j) { if (me.cancelled) throw new Cancel(); await until(() => !D.air && !D.carried && D.posture === 'stand'); return false; }   // it went from under her in mid-air: she fell (see dropJump)
  // down: is it still there?
  const land = surfaceById(b.id), vland = vy0 - JUMP_G * T;
  D.jump = null;
  if (!land || Math.abs(land.y - b.y) > 0.06 || xb < land.x0 - 0.05 || xb > land.x1 + 0.05) { startFall((xb - j.xa) / T, vland); if (me.cancelled) throw new Cancel(); await until(() => !D.air && !D.carried && D.posture === 'stand'); return false; }
  D.x = xb; D.y = land.y; D.surf = land.id;
  D.sqv = -clamp(-vland * 0.5, 0.9, 2.3);                  // the settle: her body gives a little and comes back
  if (-vland > 2.4) sfx.thump();
  if (fall) await guard(A.play('Land', { fade: 0.08, once: true }));
  else if (hasJump) { A.setSpeed(1.15 / mixTS()); const t1 = S.time; await until(() => A.baseName !== 'Jump' || A.baseTime() >= 1.12 || S.time - t1 > 0.6); }
  A.play('Idle', { fade: 0.22 }); D.posture = 'stand';
  if (fall && rise < -1.5 && Math.random() < 0.5) { sfx.huff(); await once('Shake off', 'stand'); }
  return true;
}
// she is in the air with nothing under her any more: from here she falls, from where she is, at the speed she has
function startFall(vx = 0, vy = 0) {
  clearUnder();
  D.jump = null; D.air = true; D.vx = clamp(vx, -3, 3); D.vy = clamp(vy, -6, 4); D.surf = null; D.moveTarget = null; D.turnTarget = null;
  D.posture = 'air'; A.play('Fall', { fade: 0.15 });
}
// the ledge under her has gone (its window closed, moved, was minimised or covered): she drops, gets up and shakes it off
export function fallOff() {
  const wasAsleep = isAsleep();
  startFall(0, 0);
  interrupt(async () => {
    await until(() => !D.air && D.posture === 'stand');
    if (wasAsleep || Math.random() < 0.5) { sfx.huff(); await once('Shake off', 'stand'); }
    A.overlay('Ears up');
  }, 'fall');
}
// main.js: the window she is leaping to has gone or moved. Before take-off she just stays; in the air she falls.
export function dropJump() {
  const j = D.jump; if (!j || !j.par) return;
  if (j.t0 == null) { D.jump = null; A.play('Idle', { fade: 0.2 }); D.posture = 'stand'; return; }
  const t = S.time - j.t0;
  startFall((j.xb - j.xa) / j.T, j.vy0 - j.g * t);
}
function clearUnder() { D.crawl = null; D.under = null; D.hide = null; }
// what hides her right now (page px): the window she is crawling under, or the one she slipped behind
export function maskRects() {
  const out = [];
  // (never for ever: behind a window she has a deadline; and a window that is taken away uncovers her)
  if (D.hide) { const z = S.time < D.hide.until ? liveZone(D.hide.zone) : null; if (z) { D.hide.zone = z; out.push(z.rect); } else D.hide = null; }
  if (D.under) { const z = liveZone(D.under); if (z) out.push(z.rect); else { D.under = null; if (D.crawl && D.crawl.phase === 'rest') D.crawl = null; } }
  return out;
}
// a spot near x that is not under a low window (for walks that could end anywhere)
function openX(s, x) {
  const z = zoneAt(s.id, x, 'crawl', 0.3); if (!z) return x;
  const [lo, hi] = span(s), l = z.x0 - 0.45, r = z.x1 + 0.45, okL = l >= lo, okR = r <= hi;
  if (!okL && !okR) return x;
  return okL && (!okR || Math.abs(x - l) < Math.abs(x - r)) ? l : r;
}
// out from under the window she is lying under, at the nearer end
async function crawlOut() {
  const z = D.under, s = surf(); if (!z) return;
  const [lo, hi] = span(s), l = z.x0 - 0.45, r = z.x1 + 0.45;
  const x = l >= lo && (r > hi || Math.abs(D.x - l) < Math.abs(D.x - r)) ? l : r <= hi ? r : null;
  if (x === null) { clearUnder(); return; }
  await walkLeg(x, clamp(D.z, -0.05, 0.05), 'walk');
}
const hasClip = (n) => (A.has ? A.has(n) : !!(A.clips && A.clips[n]));
const crawlClip = () => (hasClip('Crawl') ? 'Crawl' : 'Lie down');
const mixTS = () => (A.mixer && A.mixer.timeScale) || 1;          // a model's own clip speed (its feel)

// ---------- under the windows ----------
// A window whose lower edge hangs lower than she stands is a low ceiling: she gets down on her belly a step before
// it, crawls under, and gets up when her whole body is out. D.under (the zone) tells main.js what hides her.
// a Crawl clip plants her paws at MODEL.speeds.crawl; she scurries a bit quicker than that, clip and ground speed together
const CRAWL_TS = clamp(0.22 / (MODEL.speeds.crawl || 0.09), 1, 2), CRAWL_SPEED = (MODEL.speeds.crawl || 0.09) * CRAWL_TS, NOSE = 0.27, TAIL = 0.25;
// in the middle of a game, or on her way to you, she stays out in front of the windows where you can see her
const FRONT = new Set(['keepaway', 'fetch', 'tug', 'squeak', 'heel', 'stalk', 'chase', 'zoomies', 'treat', 'call', 'greet', 'trick', 'eat', 'drink', 'hello', 'petcall']);
const liveZone = (z) => zones.find(q => q.kind === z.kind && q.hwnd === z.hwnd && q.surf === z.surf && q.x0 < z.x1 && q.x1 > z.x0) || null;
function crawlStep(s, mt, dt) {
  const c = D.crawl, dir = Math.sign(mt.x - D.x) || 1;
  if (!c) {
    if (!zones.length || D.hide || FRONT.has(current) || Math.abs(mt.x - D.x) < 0.04) return null;
    // her nose is about to go under it, coming along the wall from beside it. (Standing out toward the glass she is
    // in front of the window, as she always was, and walks past in front of it.)
    const z = zoneAt(s.id, D.x + dir * NOSE);
    if (!z || Math.abs(D.z) > 0.12 || (D.x > z.x0 + 0.04 && D.x < z.x1 - 0.04)) return null;
    if (dir > 0 ? mt.x < z.x0 - 0.1 : mt.x > z.x1 + 0.1) return null;                   // she stops short of it
    D.crawl = { zone: z, phase: 'down', t: 0 }; D.under = z;
    A.play(crawlClip(), { fade: 0.38 }); express('soft', 0.8);
    return 'down';
  }
  c.t += dt;
  const z = liveZone(c.zone);
  if (!z) { D.under = null; if (c.phase !== 'up') { c.phase = 'up'; c.t = 0; A.play(GAITS[D.gait], { fade: 0.35, timeScale: TS[D.gait] }); } }      // the window went away
  else { c.zone = z; if (D.under) D.under = z; }
  if (c.phase === 'rest') { c.phase = 'go'; c.t = 0; A.play(crawlClip(), { fade: 0.3 }); }
  if (c.phase === 'down') { if (c.t > 0.5) { c.phase = 'go'; c.t = 0; } return c.phase; }
  if (c.phase === 'go') {
    // still under it until her whole body is out at the end she is heading for (or she has backed right out the way she came)
    if (z && (dir > 0 ? D.x < z.x1 + TAIL && D.x > z.x0 - NOSE - 0.06 : D.x > z.x0 - TAIL && D.x < z.x1 + NOSE + 0.06)) return 'go';
    const n = z && zoneAt(s.id, D.x + dir * NOSE);                                       // the next low window starts right here
    if (n && n !== z) { c.zone = n; D.under = n; return 'go'; }
    c.phase = 'up'; c.t = 0; D.under = null; D.crawled = S.time;
    A.play(GAITS[D.gait], { fade: 0.4, timeScale: TS[D.gait] });
    return 'up';
  }
  if (c.t > 0.42) { D.crawl = null; return null; }
  return 'up';
}

// Called by main.js after the clips are applied, every frame: the small live movements (body.js), and for a model
// without a Crawl clip a crawl made from its lying pose: the front legs reach and pull in turn, the hind legs push,
// and her body rocks a little from side to side.
let padK = 0, padPh = 0;
export function postAnim(dt) {
  if (!M || !A) return;
  const on = D.crawl && D.crawl.phase === 'go' && D.posture === 'move' && !hasClip('Crawl');
  padK = damp(padK, on ? 1 : 0, on ? 7 : 10, dt);
  if (padK < 0.01) { D.padY = 0; D.padRoll = 0; live(dt, bodyState()); return; }
  const k = padK * clamp((D.spd || 0) / CRAWL_SPEED, 0.25, 1);
  padPh += dt * 8.2 * clamp((D.spd || 0) / CRAWL_SPEED, 0.3, 1.1);
  for (const [sd, ph] of [['L', 0], ['R', Math.PI]]) {
    const a = Math.sin(padPh + ph), c = Math.cos(padPh + ph);
    bend('upperarm_' + sd, (0.42 * a - 0.1) * k);                 // reach forward, pull back
    bend('forearm_' + sd, (0.38 * Math.max(0, c) + 0.12) * k);    // the paw lifts as it comes forward
    bend('thigh_' + sd, -0.2 * a * k);                            // the hind leg on the other beat pushes
    bend('shin_' + sd, 0.16 * Math.max(0, -c) * k);
  }
  D.padY = -0.012 * k + 0.006 * Math.sin(2 * padPh) * k; D.padRoll = 0.045 * Math.sin(padPh) * k;
  group.position.y = D.y + D.ry + D.padY; group.rotation.z = D.roll + D.padRoll;
  live(dt, bodyState());
}
// ---------- per-frame body update ----------
const tmpV = new THREE.Vector3();
export function updateBody(dt) {
  putBack();
  tickWaiters();
  // the ledge she stands on is no longer there: she drops from it (never a snap down to the floor)
  if (D.surf && D.surf !== 'floor' && !D.air && !D.carried && !D.rag && !D.jump && !surfaceById(D.surf)) fallOff();
  const s = surf();
  if (D.rag) {
    // the ragdoll moves her (see ragdoll.js); just let her roll settle
    D.roll = 0;
    // how fast she comes down or flies into something
    if (D.air && !D.carried && D.fly && dt > 0) { D.fallV = Math.max(D.fallV || 0, 0.7 * Math.hypot(D.x - D.fly[0], D.y - D.fly[1]) / dt); } D.fly = [D.x, D.y];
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
    D.vy -= 9.8 * dt; D.x += D.vx * dt; D.y += D.vy * dt; D.vy0 = D.vy;
    D.roll = damp(D.roll, 0, 5, dt);
    if (D.x < 0.15 || D.x > Wm() - 0.15) { D.x = clamp(D.x, 0.15, Wm() - 0.15); D.vx = 0; }
    if (D.vy < 0) {
      const t = surfaceAt(D.x, py0 + 0.001);
      if (D.y <= t.y) {
        const hard = D.vy < -3;
        if (t.floor) D.x = clamp(D.x, floor.x0 + 0.15, floor.x1 - 0.15);      // the floor only runs under the screens that reach it
        D.y = t.y; D.surf = t.id; D.air = false; D.vx = 0; D.vy = 0; D.sqv = -clamp(-(D.vy0 || 0) * 0.4, 0.9, 2.3);
        D.posture = 'air';
        sfx.thump();
        A.play('Land', { fade: 0.08, once: true }).then(() => { if (!D.air && !D.carried) { D.posture = 'stand'; A.play('Idle', { fade: 0.25 }); if (hard && Math.random() < 0.7) later(0.4, () => { if (D.posture === 'stand' && !pending) interrupt(async () => { await once('Shake off', 'stand'); await backToBed(); }, 'shake'); }); } });
        later(0.9, () => { if (D.posture === 'air' && !D.air && !D.carried && !D.rag) { D.posture = 'stand'; A.play('Idle', { fade: 0.25 }); } });
      }
    }
  } else if (D.jump) {
    const j = D.jump, t = A.baseTime();
    if (j.par) {
      // a leap between surfaces: a thrown arc from take-off to landing (see jumpTo)
      if (j.t0 == null) { D.x = j.xa; D.y = j.ya; }
      else { const tt = Math.min(S.time - j.t0, j.T); D.x = lerp(j.xa, j.xb, tt / j.T); D.y = tt >= j.T ? j.yb : j.ya + j.vy0 * tt - 0.5 * j.g * tt * tt; }
    } else {
    const u = j.t0 !== undefined ? clamp((S.time - j.t0) / j.dur, 0, 1) : clamp((t - 0.25) / 0.5, 0, 1);
    D.x = lerp(j.xa, j.xb, smooth(u));
    D.y = j.ya + (j.yb - j.ya) * (j.up ? Math.sin(u * Math.PI / 2) : 1 - Math.cos(u * Math.PI / 2)) + (j.arc || 0) * Math.sin(u * Math.PI);
    }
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
      const cr = crawlStep(s, mt, dt);          // a low window on her way: null, or 'down' | 'go' | 'up'
      // she changes gait on the way: up from a trot into a run once she has some speed, down through a trot into a walk to stop
      if (mt.want === undefined) mt.want = gait;
      if (!cr && !mt.dash) {
        let g = mt.want;
        if (g === 'run' && (dist < 0.55 || (gait !== 'run' && (D.spd || 0) < 0.4))) g = 'trot';
        if (dist < 0.22) g = 'walk';
        if (g !== gait) { gait = D.gait = g; A.play(GAITS[g], { fade: 0.22, timeScale: TS[g] }); }
      }
      const want = Math.atan2(dx, dz + 0.12 * Math.abs(dx));
      const err = angDiff(D.yaw, want);
      // turning: quicker at speed, and she banks into the turn a little when trotting or running
      const turn = clamp(err, -3.2 * dt, 3.2 * dt);
      D.yaw += turn;
      const f = Math.max(0.12, Math.cos(clamp(err, -1.5, 1.5)) ** 2);
      // speed builds up and eases off instead of jumping: she accelerates out of a stand and slows into a stop
      let target = SPEED[gait] * (mt.k || 1) * f * (mt.dash ? 1 : clamp(dist / (gait === 'walk' ? 0.08 : 0.2), 0.35, 1));
      if (cr) target = cr === 'go' ? Math.min(target, CRAWL_SPEED) : 0;       // on her belly she is slow; getting down and up she stays put
      D.spd = damp(D.spd ?? 0, target, target > (D.spd ?? 0) ? (mt.k ? 14 : gait === 'run' ? 5 : 7) : (cr ? 14 : 9), dt);
      const sp = cr && cr !== 'go' ? D.spd : Math.max(D.spd, 0.04);
      if (cr) { if (cr === 'go') A.setSpeed(hasClip('Crawl') ? CRAWL_TS * clamp(sp / CRAWL_SPEED, 0.4, 1.2) : 1); }
      else A.setSpeed(TS[gait] * clamp(sp / SPEED[gait], 0.45, 1.1 * (mt.k || 1)));
      const bank = gait === 'walk' ? 0 : clamp(-(turn / Math.max(dt, 1e-3)) * sp * 0.05, -0.13, 0.13);
      D.roll = damp(D.roll, bank, 6, dt);
      const step = Math.min(dist, sp * dt), x0 = D.x, z0 = D.z;
      if (dist > 1e-4) { D.x += dx / dist * step; D.z += dz / dist * step; }
      if (!D.offscreen && s.floor) D.x = clamp(D.x, floor.x0 - 0.4, floor.x1 + 0.4);
      if (!s.floor) D.x = clamp(D.x, s.x0 + 0.1, s.x1 - 0.1);
      // held back by the end of a ledge that shrank under her plan: stop there instead of treading on the spot
      D.stuck = !cr && Math.hypot(D.x - x0, D.z - z0) < 0.2 * step ? (D.stuck || 0) + dt : 0;
      if (dist < 0.015 || D.stuck > 0.7) {
        D.moveTarget = null; D.stuck = 0; if (!mt.dash) D.spd = 0;       // (a dash keeps its pace into the next leg)
        if (D.crawl && D.under) { D.crawl.phase = 'rest'; D.posture = 'lie'; A.play('Lie down', { fade: 0.35 }); }      // she stops under the window: she stays down there
        else { A.play('Idle', { fade: 0.3 }); D.posture = 'stand'; }
      }
      const drain = { walk: 0.25, trot: 0.6, run: 2.4 }[gait];
      S.needs.energy = clamp(S.needs.energy - drain * dt / 3600, 0, 1);
      D.effort = clamp(D.effort + { walk: -0.03, trot: 0.012, run: 0.12 }[gait] * dt, 0, 1);
    } else D.spd = 0;
  }
  // needs
  decayNeeds(dt);
  const sleeping = D.posture === 'nap' || D.posture === 'sleep';
  S.needs.energy = clamp(S.needs.energy + (sleeping ? 3.6 : -0.35) * dt / 3600, 0, 1);
  // glass paw prints
  if (D.posture === 'glass' || D.posture === 'pawask') stampPaws();
  // look and mood
  updateLook(dt);
  updatePetting(dt);
  updateExpression();
  cmd.tick?.(dt);
  watchToys();
  sense(dt);
  // the settle after a landing (and the stretch as she leaves the ground): a small squash that springs back
  // (D.sqT: where it rests; she gathers herself, a little lower, in the crouch before a leap)
  const sqT = D.jump && D.jump.par && D.jump.t0 == null ? D.jump.dip : D.brace > 0.05 ? -0.07 * D.brace : 0;
  if (D.sq || D.sqv || sqT) {
    D.sqv = (D.sqv || 0) + (-170 * ((D.sq || 0) - sqT) - 12 * (D.sqv || 0)) * dt; D.sq = clamp((D.sq || 0) + D.sqv * dt, -0.13, 0.09);
    if (!sqT && Math.abs(D.sq) < 0.0015 && Math.abs(D.sqv) < 0.02) { D.sq = 0; D.sqv = 0; }
  }
  const sq = D.sq || 0;
  // A leap between surfaces follows its own arc: most of the hop that the Jump clip adds on top is taken out again,
  // so her paws clear the edge she lands on by a hand's breadth and not by half her height.
  let lift = D.bedLift || 0;       // (standing or lying on her bed: commands.js)
  if (D.jump && D.jump.par && D.jump.t0 != null && M.bones.root && A.baseName === 'Jump') lift = -0.85 * Math.max(0, (M.bones.root.position.y - rootY0) * rootS);
  D.lift = damp(D.lift || 0, lift, 30, dt);
  // place
  D.rx = damp(D.rx, 0, 12, dt); D.ry = damp(D.ry, 0, 12, dt); if (Math.abs(D.rx) + Math.abs(D.ry) < 0.0015) D.rx = D.ry = 0;
  group.position.set(D.x + D.rx, D.y + D.lift + D.ry, D.z);
  group.rotation.set(0, D.yaw, D.roll, 'YXZ');
  group.scale.set(1 - sq * 0.45, 1 + sq, 1 - sq * 0.45);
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
// Left to herself her eyes go somewhere for a reason, stay there a moment and move on: your cursor when it comes close or
// moves fast, a window that has just come up, a toy on the move, where she is walking to, you, a slow look round the room.
const gz = { kind: '', x: 0, y: 0, z: 0, until: 0, bored: 0 };
function gaze(kind, hold, x = 0, y = 0, z = 0) {
  if (kind !== gz.kind && A.blinkT < 0 && Math.random() < 0.6) A.blink();       // the eyes close for an instant as they jump
  gz.kind = kind; gz.until = S.time + hold; gz.x = x; gz.y = y; gz.z = z;
}
function autoGaze() {
  const t = S.time, m = S.mouse, since = t - m.lastMove, sp = Math.hypot(m.vx, m.vy);
  const mx = wx(m.x), my = wy(m.y), canSee = S.settings.follow && m.inside, d = canSee ? Math.hypot(mx - D.x, my - D.y - 0.3) : 99;
  if (D.posture === 'move') {                                                   // on her way she looks where she is going
    if (gz.kind === 'notice' && t < gz.until) return gz;
    const mt = D.moveTarget; if (!mt) return null;
    if (canSee && since < 1 && d < 1.1) { gz.kind = 'cursor'; gz.until = t + 0.5; gz.x = mx; gz.y = my; gz.z = GLASS() * 0.5; return gz; }
    const far = Math.min(1.4, Math.abs(mt.x - D.x)); if (far < 0.25) return null;
    gz.kind = 'way'; gz.until = t + 0.2; gz.x = D.x + Math.sign(mt.x - D.x) * (0.5 + far); gz.y = D.y + 0.2; gz.z = (mt.z || 0) + 0.08; return gz;
  }
  // the cursor: she follows it while it does something, then has had enough of it for a moment
  if (canSee && since < 0.4 && gz.kind !== 'cursor' && gz.kind !== 'notice' && (d < 1.3 || sp > 350) && t > gz.bored) gaze('cursor', rand(2, 5));
  if (gz.kind === 'cursor') {
    if (canSee && since < 0.5 && d < 0.9) gz.until = Math.max(gz.until, t + 0.8);
    if (!canSee) gz.until = 0;
    if (t < gz.until) { gz.x = mx; gz.y = my; gz.z = GLASS() * 0.5; return gz; }
    gz.bored = t + rand(1.5, 5);
  }
  if (t >= gz.until) {
    const joy = mem('joy', 0.6), L = [];
    const w = (x, f) => { if (x > 0) L.push([x, f]); };
    w(canSee && since < 1 && t > gz.bored ? 3 : canSee && since < 8 ? 0.7 : 0, () => gaze('cursor', rand(1, 3)));
    w(0.7 + 1.1 * joy + (t - Math.max(D.lastInteract, D.lastRub) < 40 ? 1.2 : 0), () => { gaze('you', rand(1.2, 3.8)); if (joy > 0.5 && Math.random() < 0.3) later(0.7, () => { if (gz.kind === 'you') D.slowBlink = S.time + 0.55; }); });      // a slow blink: she likes you
    w(1.5, () => { const a = D.yaw + rand(-0.95, 0.95); gaze('room', rand(0.9, 3), D.x + Math.sin(a) * 2, D.y + rand(0.05, 0.75), D.z + Math.cos(a) * 2); });
    w(1.3, () => gaze('', rand(0.8, 3)));
    const toy = props.find(p => !p.gone && !p.held && !p.rest && p.type !== 'food' && p.type !== 'water'), f = WORLD.front;
    if (toy) w(6, () => gaze('toy', 0.7, toy.x, toy.y, toy.z || 0));
    if (f && S.settings.windows) w(0.5, () => gaze('window', rand(1, 2.5), wx((f.x0 + f.x1) / 2), clamp(wy(f.y0), 0, Hm()), 0.1));
    let r = Math.random() * L.reduce((a, b) => a + b[0], 0);
    for (const [x, f2] of L) if ((r -= x) <= 0) { f2(); break; }
  }
  if (gz.kind === 'you') return eyePos();
  return gz.kind ? gz : null;
}
// something happened over there (a window opened or came to the front): she looks, and an ear goes with it
export function noticed(x, y) {
  if (!A || D.carried || D.air || S.hidden || Math.abs(x - D.x) > 6) return;
  if (isAsleep()) { if (Math.abs(x - D.x) < 1.5) A.flick(); return; }
  if (!cool('notice', 4)) return;
  gaze('notice', rand(1, 2.2), x, clamp(y, 0, Hm()), 0.15);
  if (D.lookMode === 'auto') express(sideOf(x, 0) > 0 ? 'listenL' : 'listenR', 0.9);
}
function updateLook(dt) {
  const p = D.posture;
  if (['belly', 'nap', 'sleep', 'eat', 'drink', 'air'].includes(p) || D.jump) { A.noLook(); return; }
  if (D.crawl && D.crawl.phase !== 'up' && p === 'move') { if (hasClip('Crawl')) A.noLook(); else A.lookAt(0, 0.42, 1); return; }
  let target = null;
  if (D.lookMode === 'you') target = eyePos();
  else if (D.lookMode === 'point' && D.lookPoint) target = D.lookPoint;
  else if (D.lookMode === 'toy' && D.lookToy && !D.lookToy.gone && D.holding !== D.lookToy) target = tmpV.set(D.lookToy.x, D.lookToy.y, (D.lookToy.z || 0) + D.lookBias);
  else if (D.lookMode === 'cursor') target = tmpV.set(wx(S.mouse.x), wy(S.mouse.y), GLASS() * 0.5);
  else if (D.lookMode === 'auto') target = autoGaze();
  if (!target) { A.noLook(); return; }
  headWorld(hv);
  const vx = target.x - hv.x, vy = target.y - hv.y, vz = target.z - hv.z;
  const c = Math.cos(D.yaw), s = Math.sin(D.yaw);
  const bx = c * vx - s * vz, bz = s * vx + c * vz;
  const yaw = Math.atan2(bx, bz), pitch = -Math.atan2(vy, Math.hypot(bx, bz));
  if (Math.abs(yaw) > 1.75) { A.noLook(); if (D.lookMode === 'auto') gz.until = 0; return; }
  A.lookAt(yaw, pitch, p === 'move' ? 0.5 : 1);
}
// ---------- petting ----------
export function rub(dist, region) {
  if (D.carried) return;
  // the first touch in a while: an ear flicks and she glances at the hand
  if (dist > 0 && S.time - (D.touchAt ?? -99) > 6 && !isAsleep()) { A.flick(sideOf(wx(S.mouse.x), D.z + 0.25) > 0 ? 0 : 1, 0.7); if (D.lookMode === 'auto') gaze('cursor', 1); }
  D.touchAt = S.time;
  // (whipping past her at speed is not petting)
  if (Math.hypot(S.mouse.vx, S.mouse.vy) > 2200 * Math.max(0.7, S.settings.size / 210)) return;
  D.rubAccum += dist; D.rubRegion = region;
  if (D.rubAccum > clamp(S.settings.size / 210, 0.6, 1.8) * 42) D.lastRub = S.time;
}
// calm things she does by herself: your hand, a tease or a fright may come in between
const CALM = new Set(['', 'wander', 'sitWatch', 'rest', 'explore', 'groom', 'companion', 'heel', 'sniff', 'pet', 'perch', 'peer', 'lookback', 'wait', 'den', 'follow', 'dig']);
function updatePetting(dt) {
  D.rubAccum *= Math.exp(-dt * 2.5);
  if (D.boopUntil && S.time > D.boopUntil) { D.boopUntil = 0; D.holdLook = false; D.moodHold = false; if (D.lookMode === 'you') D.lookMode = 'auto'; }
  const petting = S.time - D.lastRub < 0.7;
  const p = D.posture, asleep = p === 'nap' || p === 'sleep', R = D.rubRegion;
  D.kick = 0; D.chin = 0; D.arch = 0;
  if (petting) {
    D.petStreak += dt; D.lastInteract = S.time;
    S.needs.affection = clamp(S.needs.affection + 0.07 * dt, 0, 1); feel(0.012 * dt, 0.01 * dt);
    // she leans into your hand: toward the side of her the cursor is on
    const side = sideOf(wx(S.mouse.x), D.z + 0.25), toHand = clamp(side * 5, -1, 1), rump = R === 'rump' || R === 'tail', up = p === 'stand' || p === 'sit';
    A.mood({ eyes: asleep ? 1 : R === 'head' ? 0.78 : R === 'chest' ? 0.62 : 0.45, wag: asleep ? 0.2 : rump ? 1 : 0.85, lean: 0.25, wiggle: rump && p === 'stand' ? 0.55 : 0,
      press: asleep || p === 'belly' ? 0 : toHand * (R === 'head' ? 0.6 : 1) });
    if (!asleep) { D.chin = up && (R === 'head' || R === 'chest') ? 1 : 0; D.arch = up && R === 'back' ? 1 : 0; }
    // her belly, or that spot by her hip: the leg goes
    if (D.petStreak > 1.2 && ((p === 'belly' && R === 'belly') || (p === 'lie' && rump))) D.kick = Math.sin(S.time * 0.9) > -0.45 ? (toHand >= 0 ? 1 : -1) : 0;
    if (!asleep && p !== 'belly') D.lookMode = 'you';
    if (p === 'belly' && R === 'belly' && A.baseName !== 'Belly rub') A.play('Belly rub', { fade: 0.2 });
    if (['lie', 'nap', 'sleep'].includes(p) && cool('thump', 0.55)) sfx.thump();
    if (cool('petSound', 7 + Math.random() * 5)) (Math.random() < 0.6 ? sfx.sigh : sfx.huff)();
    if (D.petStreak > 3 && cool('petHeart', 6)) hooks.bubble('heart', 1.7);
    if (current !== 'pet' && CALM.has(current) && !pending && !asleep && p !== 'belly' && (p === 'move' || D.petStreak > 0.8)) interrupt(beingPet, 'pet');
    if (!D.countedPet) { S.stats.pets++; D.countedPet = true; S.stats.lastPet = Date.now(); }
    if (D.petStreak > 10) D.followUntil = S.time + 120;       // after a good long cuddle she stays close for a while
  } else {
    if (D.petStreak > 0) { D.petStreak = Math.max(0, D.petStreak - dt * 2); if (D.petStreak === 0) D.countedPet = false; if (S.time - D.lastRub < 1) A.mood({ wiggle: 0 }); }
    if (p === 'belly' && A.baseName === 'Belly rub' && S.time - D.lastRub > 1.2) A.play('Belly up', { fade: 0.3 });
    if (D.lookMode === 'you' && S.time - D.lastRub < 2.5 && !D.holdLook) D.lookMode = 'auto';
    A.mood({ press: 0 });
    if (!D.moodHold) A.mood({ eyes: asleep ? 1 : Math.max(D.drowsy, S.time < (D.slowBlink || 0) ? 0.9 : 0), wag: baseWag(), lean: 0 });
  }
}
function baseWag() {
  if (['nap', 'sleep', 'belly', 'eat', 'drink'].includes(D.posture)) return 0;
  const n = S.needs, happy = (n.affection + n.fun) / 2 * 0.5 + mem('joy', 0.6) * 0.5;
  if (S.time < (D.waryUntil || 0)) return 0;
  return clamp(0.04 + happy * 0.28 + (gz.kind === 'you' && D.lookMode === 'auto' ? 0.12 : 0) - D.drowsy * 0.3, 0, 0.5);
}

// ---------- mood, memory, the time of day and you ----------
// What stays with her is kept in the saved stats: joy (0..1, how things have been lately), trust (0..1), when you last
// petted, fed and played with her, which toy she likes, where she likes to sleep. Both moods drift back over hours.
const mem = (k, d) => Number.isFinite(S.stats[k]) ? S.stats[k] : d;
export function feel(joy, trust = 0) { S.stats.joy = clamp(mem('joy', 0.6) + joy, 0, 1); S.stats.trust = clamp(mem('trust', 0.85) + trust, 0.2, 1); }
function liked(toy) { const k = 'toy_' + (toy.snake ? 'snake' : toy.type); S.stats[k] = mem(k, 0) + 1; S.stats.lastPlay = Date.now(); feel(0.04); }
let hourNow = 12, hourAt = -99;
function phase() {
  if (S.time - hourAt > 20) { const d = new Date(); hourNow = d.getHours() + d.getMinutes() / 60; hourAt = S.time; }
  const h = D.hour ?? hourNow;
  return h < 6 || h >= 22 ? 'night' : h < 9 ? 'morning' : h >= 12.5 && h < 15 ? 'siesta' : h >= 17 && h < 20.5 ? 'evening' : 'day';
}
const zest = () => clamp(A.energy || 1, 0.3, 2);         // how lively this model is meant to be
// You: the mouse over the overlay, and (from the windows helper) how long ago any key or the mouse was used at all.
// Input that is not the mouse over her screen means you are busy: typing, or working on another screen.
let inputAt = -1e9, busyAt = -1e9, busySince = 0;
export function ownerInput(idle) {
  const at = S.time - Math.max(0, idle);
  if (at > inputAt + 0.3) {
    inputAt = at;
    if (S.time - S.mouse.lastMove > idle + 1.5) { if (at - busyAt > 12) busySince = at; busyAt = at; }
  }
  if (idle < 2) here();
}
const ownerIdle = () => S.time - Math.max(S.mouse.lastMove, inputAt, D.lastInteract, D.lastRub);
const typing = () => S.time - busyAt < 4;
const calmNow = () => CALM.has(current) && !pending && !D.carried && !D.air && !D.jump && !D.rag && !D.under && !D.hide && !isAsleep();
// what the live layer (body.js) needs to know about her, each frame
const bs = { p: 'stand', asleep: false, effort: 0, dream: 0, kick: 0, chin: 0, arch: 0, tail: 0, stepV: 0, still: true, holding: false, rag: false };
function bodyState() {
  const joy = mem('joy', 0.6), w = S.time < (D.waryUntil || 0);
  bs.p = D.posture; bs.asleep = isAsleep(); bs.effort = D.effort; bs.kick = D.kick || 0; bs.chin = D.chin || 0; bs.arch = D.arch || 0;
  bs.dream = D.dream ? clamp(Math.min((S.time - D.dream.t0) / 0.4, (D.dream.t0 + D.dream.T - S.time) / 0.4), 0, 1) * D.dream.k : 0;
  bs.tail = w ? -1 : clamp((joy - 0.45) * 1.6, -0.5, 0.8) - (S.needs.energy < 0.25 ? 0.4 : 0);
  bs.stepV = D.tug ? D.tug.v || 0 : 0; bs.still = !D.moveTarget && !D.jump && !D.tug && A.fadeU >= 1 && A.p.shake < 0.05; bs.holding = !!D.holding; bs.rag = !!(D.rag || RAG.mode !== 'off');
  return bs;
}
// main.js: does she need smooth pictures for something the clips don't know about?
export const fidget = () => (D.dream ? 1 : 0);
// every frame: breath, sleepiness, what the cursor is up to, what happened among the windows
let tease = 0, rest = 0, pantOn = false, pmx = -1, pmy = -1;
// how near the head (hx, hy) the mouse came on its way from where it was last frame to where it is now
function passed(hx, hy, ax, ay, bx, by) { const ux = bx - ax, uy = by - ay, l = ux * ux + uy * uy, t = l ? clamp(((hx - ax) * ux + (hy - ay) * uy) / l, 0, 1) : 0; return Math.hypot(ax + ux * t - hx, ay + uy * t - hy); }
function sense(dt) {
  if (isAsleep()) D.wokeAt = S.time;
  D.effort = clamp(D.effort - dt * (D.posture === 'move' ? 0.01 : isAsleep() || D.posture === 'lie' ? 0.075 : 0.05), 0, 1);
  const pant = D.effort > 0.42 && !D.holding && !['eat', 'drink'].includes(D.posture) && !S.hidden;
  if (pant || pantOn) { if (pant !== pantOn || cool('pant', 1)) sfx.pant(pant); pantOn = pant; }
  S.stats.joy = damp(mem('joy', 0.6), 0.5, 1 / 7200, dt); S.stats.trust = damp(mem('trust', 0.85), 0.9, 1 / 2400, dt);
  D.brace = damp(D.brace, S.time - (D.rideAt ?? -9) < 0.6 ? clamp((D.shook || 0) * 1.6, 0.3, 1) : 0, 7, dt); D.shook = Math.max(0, (D.shook || 0) - dt * 0.18);
  for (const e of WORLD.events.splice(0)) noticed(wx(e.x), wy(e.y));
  const m = S.mouse, moving = S.time - m.lastMove < 0.25, ax = pmx < 0 ? m.x : pmx, ay = pmx < 0 ? m.y : pmy; pmx = m.x; pmy = m.y;
  if (!m.inside || !S.settings.follow || !calmNow() || S.time - D.lastRub < 2) { tease = 0; rest = 0; return; }
  headWorld(hv); const [hx, hy] = toScreen(hv), size = S.settings.size, dpx = Math.hypot(m.x - hx, m.y - hy), sp = moving ? Math.hypot(m.vx, m.vy) : 0;
  // a very quick swipe right past her face
  if (sp > 2900 * size / 210 && passed(hx, hy, ax, ay, m.x, m.y) < size * 0.5 && ['stand', 'sit', 'lie'].includes(D.posture) && cool('startle', 70)) { interrupt(startle, 'startle'); return; }
  // slow little wiggles low down in front of her are prey
  const dx = Math.abs(wx(m.x) - D.x), h = wy(m.y) - D.y;
  tease = dx > 0.25 && dx < 1.5 && h < 0.34 && h > -0.05 && sp > 25 && sp < 700 ? tease + dt : Math.max(0, tease - dt * 0.7);
  if (tease > 1.8 && S.needs.energy > 0.2 && since('stalk') > 40) { tease = 0; interrupt(stalk, 'stalk'); return; }
  // your cursor resting on her nose gets a lick
  rest = dpx < size * 0.16 && S.time - m.lastMove > 1.6 ? rest + dt : 0;
  if (rest > 0.8 && since('lick') > 25) { D.cool.lick = S.time; rest = 0; A.nudge(); later(0.15, () => A.overlay('Lick lips')); express('soft', 1.5); A.mood({ wag: 0.8 }); feel(0.01); }
}
// ---------- riding a window that you move ----------
// main.js: the window under her has moved by (dx, dy) m since its last report. She goes with it at once; the drawing
// catches up over the next moment, so she glides along instead of jumping.
export function ride(dx, dy) {
  D.rx = clamp(D.rx - dx, -1.5, 1.5); D.ry = clamp(D.ry - dy, -1.5, 1.5);
  const d = Math.hypot(dx, dy); if (d < 0.004) return;
  // back and forth shakes her far more than a long steady pull
  const flip = dx * (D.rideDx || 0) < 0; if (Math.abs(dx) > 0.02) D.rideDx = dx;
  D.rideAt = S.time; D.shook = Math.min(1.3, (D.shook || 0) + d * (flip ? 0.7 : 0.22));
  if (isAsleep() || D.carried || D.air || D.jump) return;
  express('pinned', 0.5); if (D.lookMode === 'auto') gaze('room', 0.5, D.x + Math.sign(dx || 1) * 1.5, D.y + 0.1, 0.2);
  if (D.shook > 1.1 && !surf().floor && cool('hopoff', 25) && !pending) interrupt(hopOff, 'hopoff');                // too wild a ride: she gets off
  else if (cool('steady', 1.2)) later(1.1, () => { if (S.time - D.rideAt > 0.9 && CALM.has(current) && !pending && D.posture === 'stand' && (D.shook || 0) > 0.3) interrupt(async () => { sfx.huff(); await once('Shake off', 'stand'); }, 'shake'); });
}
export const riding = () => D.rx !== 0 || D.ry !== 0;
async function hopOff() {
  await posture('stand');
  const [a, b] = hooks.roam(); if (!(await moveTo(clamp(D.x + pick([-1, 1]) * 0.6, a + 0.3, b - 0.3), { surfId: 'floor', gait: 'trot' }))) return;
  await turnTo(face3q()); await once('Shake off', 'stand'); D.lookMode = 'you'; express('curious', 2); await wait(1.5); D.lookMode = 'auto';
}
// ---------- hit testing ----------
const SPHERES = [['head', 'head', 0.075], ['jaw', 'head', 0.06], ['ear2_L', 'head', 0.035], ['ear2_R', 'head', 0.035], ['neck2', 'chest', 0.075],
  ['chest', 'chest', 0.105], ['spine2', 'back', 0.1], ['spine1', 'back', 0.1], ['hips', 'rump', 0.1], ['tail2', 'tail', 0.055], ['tail4', 'tail', 0.05],
  ['forearm_L', 'paw', 0.035], ['forearm_R', 'paw', 0.035], ['shin_L', 'paw', 0.04], ['shin_R', 'paw', 0.04], ['fpaw_L', 'paw', 0.03], ['fpaw_R', 'paw', 0.03], ['hpaw_L', 'paw', 0.03], ['hpaw_R', 'paw', 0.03]];
export function hitTest(x, y) {
  if (!M || S.hidden || masked(x, y)) return null;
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
  A.mood({ wag: 0.95 }); D.moodHold = true; D.boopUntil = S.time + 2.2; feel(0.02);
  if (Math.random() < 0.2) later(0.6, () => A.overlay('Lick lips'));
}
export function grabStart(region) {
  if (D.posture === 'eat' || D.posture === 'drink') { /* lift her away from her bowl anyway */ }
  D.lastInteract = S.time;
  interrupt(async () => { await until(() => !D.carried && !D.air && D.posture === 'stand'); }, 'carried');
  D.moveTarget = null; D.jump = null; D.turnTarget = null; clearUnder(); D.away = 0;
  if (D.holding) dropHeld(0);
  D.carried = true; D.air = false; D.surf = null;
  D.grab = { dx: 0, dy: 0.3 };
  D.sleepy = isAsleep();                       // lifted out of her sleep: drowsy in your hand, and back to it afterwards
  D.grab.dx = wx(S.mouse.x) - D.x; D.grab.dy = clamp(wy(S.mouse.y) - D.y, 0.18, 0.42);
  D.posture = 'carried'; A.play('Carried', { fade: 0.25 });
  express(D.sleepy ? 'droop' : 'airplane', D.sleepy ? 3 : 0.8); A.mood({ wag: D.sleepy ? 0 : 0.25 }); D.drowsy = D.sleepy ? 0.6 : 0;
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
    if (D.hurt || D.sleepy || Math.random() < 0.75) later(0.25, () => { if (D.posture === 'stand' && !pending && !D.rag) interrupt(async () => { await once('Shake off', 'stand'); if (D.hurt) return wary(); await backToBed(); }, 'shake'); });
  });
}
export function grabEnd(vx, vy) {
  if (!D.carried) return;
  if (D.rag) {
    D.carried = false; D.grab = null; D.air = true; D.posture = 'air'; D.z = 0; D.fallV = 0; D.fly = null;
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
let lastAct = '';
export async function brain() {
  try { await wait(0.5); } catch (e) {}
  while (true) {
    let next = pending;
    pending = null;
    if (!next) {
      // carried, falling, or out of sight (hidden by you, or stepped aside for a full-screen app): nothing to choose
      if (D.carried || D.air || S.userHidden || S.hidden) { ctx = { cancelled: false }; try { await wait(0.25); } catch (e) {} continue; }
      try { next = choose(); } catch (e) { oops('choose', e); next = { name: 'wait', fn: () => wait(1) }; }
    }
    ctx = { cancelled: false };
    current = next.name || '';
    if (current !== lastAct) { lastAct = current; log('act', current); }
    try { await comeBack(); await next.fn(); } catch (e) { if (!(e instanceof Cancel)) { oops('activity ' + current, e); await new Promise(r => setTimeout(r, 300)); } }
    D.did[current] = S.time;
    tidy();
    D.moveTarget = null; D.turnTarget = null;
    // a walk that was cut short: she stops walking (under a low window she stays down on her belly)
    if (D.posture === 'move' && !D.jump && !D.air && !D.carried) {
      if (D.crawl && D.under) { D.crawl.phase = 'rest'; D.posture = 'lie'; A.play('Lie down', { fade: 0.3 }); }
      else { D.crawl = null; D.under = null; D.posture = 'stand'; A.play('Idle', { fade: 0.25 }); }
    }
    if (D.jump && D.jump.par) dropJump();
    else if (D.jump) { const j = D.jump; D.jump = null; D.x = j.xb; D.y = j.yb; D.surf = j.surf; if (D.posture !== 'air') { D.posture = 'stand'; A.play('Idle', { fade: 0.25 }); } }
    if (!pending) { ctx = { cancelled: false }; try { await wait(0.2 + Math.random() * 0.6); } catch (e) {} }
  }
}
// ---------- never lost ----------
// Her middle, in page px, and whether that point is on a screen (and inside the part of the overlay that is drawn).
const midX = () => D.x * S.ppm, midY = () => S.H - LIFT_PX - (D.y + 0.2) * S.ppm;
function inSight() {
  const x = midX(), y = midY(), v = S.view;
  if (v && (x < v.x || x > v.x + v.w || y < v.y - 0.25 * S.ppm || y > v.y + v.h)) return false;
  for (const r of screenRects()) if (x >= r.x && x <= r.x + r.w && y >= r.y - 0.25 * S.ppm && y <= r.y + r.h) return true;
  return false;
}
// Before she starts anything: if she was left out of sight (a walk to the next screen cut short, a window she was
// hiding behind) she comes back into view first, on her own feet.
async function comeBack() {
  if (D.carried || D.air || D.rag || D.jump || S.mode === 'loading') return;
  if (D.hide) {              // behind a window: out at the nearer end
    const z = D.hide.zone, x = Math.abs(D.x - z.x0) < Math.abs(D.x - z.x1) ? z.x0 - 0.42 : z.x1 + 0.42;
    try { if (D.x > z.x0 - 0.3 && D.x < z.x1 + 0.3) await walkLeg(clamp(x, floor.x0 + 0.15, floor.x1 - 0.15), 0.01, 'trot'); } finally { D.hide = null; }
  }
  const s = surf();
  if (s.floor && (D.x < floor.x0 + 0.08 || D.x > floor.x1 - 0.08 || !inSight())) {
    D.x = clamp(D.x, floor.x0 - OFF, floor.x1 + OFF);          // (from far out she starts just past the edge: nobody sees that part)
    D.away = S.time + 5;
    await walkLeg(clamp(D.x, floor.x0 + 0.55, floor.x1 - 0.55), 0.01, 'trot', true);
    D.away = 0;
  }
}
// The safety net, every frame: she is never left with a broken position, under the floor, or out of sight of every
// screen for more than about a second. If that happens she is put just outside the nearest screen edge and trots
// back in, and a line goes into the log (Downloads/saki-log.txt) and the diagnostics file.
const WD = { t: 0, gx: 1, gy: 0, gs: 'floor' };
export const recoveries = [];
export function watchdog(dt) {
  if (!A || S.mode === 'loading') return;
  let why = null;
  if (![D.x, D.y, D.z, D.yaw, D.roll].every(Number.isFinite)) why = 'a broken position';
  else if (D.carried || S.hidden || S.placing) { WD.t = 0; return; }
  else if (D.y < -0.08) why = 'under the floor';
  else if (inSight()) { WD.t = 0; if (!D.air && !D.jump && !D.rag) { WD.gx = D.x; WD.gy = D.y; WD.gs = D.surf || 'floor'; } return; }
  else {
    // out of sight on purpose (between two screens, behind a window) gets a deadline instead of a second
    const meant = (D.away && S.time < D.away) || (D.hide && S.time < D.hide.until);
    // thrown or falling she comes back down by herself, as long as there is a screen under her
    const flying = (D.air || D.rag || D.jump) && screenRects().some(r => midX() >= r.x && midX() <= r.x + r.w);
    WD.t += dt;
    if (meant || WD.t < (flying ? 4 : 1.1)) return;
    why = D.away ? 'lost between screens' : D.hide ? 'behind a window too long' : 'out of sight';
  }
  recover(why);
}
function recover(why) {
  WD.t = 0;
  const was = { x: D.x, y: D.y, surf: D.surf, posture: D.posture, act: current, air: !!D.air, jump: !!D.jump, view: S.view ? [S.view.x, S.view.y, S.view.w, S.view.h] : null };
  // the screen nearest to where she was last seen, and its floor (a screen that ends above the others has a ledge)
  const gx = WD.gx * S.ppm, gy = S.H - LIFT_PX - (WD.gy + 0.2) * S.ppm;
  let best = null, bd = Infinity;
  for (const r of screenRects()) { const d = Math.max(r.x - gx, 0, gx - (r.x + r.w)) + Math.max(r.y - gy, 0, gy - (r.y + r.h)); if (d < bd) { bd = d; best = r; } }
  const led = best && surfaceById(`scr${best.id}:0`), s = led || floor;
  const lo = best ? Math.max(s.x0, wx(best.x)) : s.x0, hi = best ? Math.min(s.x1, wx(best.x + best.w)) : s.x1;
  const fromLeft = Number.isFinite(D.x) ? D.x < (lo + hi) / 2 : WD.gx < (lo + hi) / 2;
  if (D.rag) { try { stopRagdoll(); } catch (e) {} D.rag = false; }
  clearUnder(); D.jump = null; D.air = false; D.carried = false; D.grab = null; D.vx = 0; D.vy = 0; D.moveTarget = null; D.turnTarget = null; D.roll = 0; D.spd = 0; D.sq = 0; D.sqv = 0;
  D.surf = s.id; D.y = s.y; D.z = 0.01; D.x = fromLeft ? lo - OFF : hi + OFF; D.yaw = sideYaw(fromLeft ? 1 : -1);
  D.posture = 'stand'; D.away = S.time + 5;
  const line = `${why}: was at x ${Number.isFinite(was.x) ? was.x.toFixed(2) : was.x} y ${Number.isFinite(was.y) ? was.y.toFixed(2) : was.y} on ${was.surf} (${was.posture}, ${was.act || 'idle'}), back in on ${best ? best.label || best.id : 'the screen'}`;
  recoveries.push(new Date().toTimeString().slice(0, 8) + ' ' + line); if (recoveries.length > 12) recoveries.shift();
  log('recovered Saki', line, was);
  try { A.play('Idle', { fade: 0.1 }); } catch (e) {}
  interrupt(async () => {
    await walkLeg(fromLeft ? lo + 0.7 : hi - 0.7, 0.01, 'trot', true);
    D.away = 0;
    if (Math.random() < 0.6) { sfx.huff(); await once('Shake off', 'stand'); }
  }, 'comeback');
}

// whatever an activity was doing to her face and body when it ended or was cut short, put it back
function tidy() {
  A.mood({ shake: 0, wiggle: 0, tilt: 0, press: 0 }); D.moodHold = false; D.boopUntil = 0; D.holdLook = false; D.dream = null; D.tug = null; D.lookToy = null; D.lookBias = 0; D.squeaks = 0;
  if (D.lookMode === 'toy' || D.lookMode === 'cursor' || D.lookMode === 'point') D.lookMode = 'auto';
  A.p.jawT = D.holding ? (TOY_JAW[D.holding.type] ?? 0.25) : 0;
  for (const p of props) if (p.type === 'rope') p.give = 0;
}
// What next? Every option gets a weight from her needs, her mood, the time of day, how long she has been up and what
// you are doing; what she has only just done counts for less, so an hour with her is not the same three things.
function choose() {
  const n = S.needs, L = [], z = zest(), ph = phase(), joy = mem('joy', 0.6);
  const add = (w, fn, name) => { if (w > 0) L.push([w, { fn, name }]); };
  const fresh = (name, sec) => clamp((S.time - (D.did[name] ?? -1e9)) / sec, 0.12, 1);
  if (S.time - D.lastRub < 1.5) return { fn: beingPet, name: 'pet' };                       // your hand is on her: nothing else starts
  const food = find('food'), water = find('water'), ball = find('ball'), treat = props.find(p => p.type === 'treat' && !p.gone && !p.held && p.rest);
  if (D.holding && D.holding.type !== 'ball' && S.time - D.heldAt > 45) dropHeld(0.15);     // she does not carry a toy about for ever
  const toys = props.filter(p => !p.gone && ['squeaker', 'rope'].includes(p.type) && !p.held && p.rest && D.holding !== p);
  const toy = toys.sort((a, b) => mem('toy_' + (b.snake ? 'snake' : b.type), 0) - mem('toy_' + (a.snake ? 'snake' : a.type), 0))[Math.random() < 0.7 ? 0 : toys.length - 1] || null;      // mostly her favourite
  const idle = ownerIdle(), alone = idle > 180, busy = typing() && S.time - busySince > 15;
  const att = S.settings.attention || 'sometimes', here = S.time - S.mouse.lastMove < 20 && S.mouse.inside, around = S.time - S.mouse.lastMove < 240, ignored = S.time - Math.max(D.lastInteract, D.lastRub);
  const canTry = since('noReach') > 60;          // a bowl she could not get to a moment ago: not again straight away
  if (treat && canTry) add(10, () => fetchTreat(treat), 'treat');
  if (food && food.amount > 0.05 && n.hunger < 0.75 && canTry) add(14, () => goEat(food), 'eat');
  if (water && water.amount > 0.05 && n.thirst < 0.72 && canTry) add(12, () => goDrink(water), 'drink');
  if (food && food.amount <= 0.05 && n.hunger < 0.5 && canTry && since('askFood') > 200) add(5, () => askAtBowl(food), 'askFood');
  // one screen at a time: her bowl may be on the screen next door
  for (const [k, t] of [['hunger', 'food'], ['thirst', 'water']]) if (n[k] < 0.5 && !find(t)) for (const sd of [-1, 1]) { const nb = neighbour(sd, WORLD.fullscreenDisp), b = nb && WORLD.stowedOn(nb.id, t); if (b && b.amount > 0.05) add(6, () => moveTo(sd > 0 ? Wm() + 0.5 : -0.5, { gait: 'trot' }), 'cross'); }

  // sleep: the longer she has been up the likelier, more so at night, after lunch and when you are away
  const up = (S.time - D.wokeAt) / 60, press = clamp((up - 4) / 5, 0, 2.5) * { night: 3, siesta: 1.8, morning: 0.5, evening: 0.5, day: 1 }[ph] * (alone ? 2 : ignored < 120 ? 0.2 : 1) / z;
  add(1.7 * press + (n.energy < 0.2 ? 16 : n.energy < 0.45 ? 3 : 0) + (ph === 'night' && ignored > 90 ? 5 : 0), nap, 'nap');

  if (n.hunger < (ph === 'morning' ? 0.6 : 0.3) && !food && since('askFood') > 200 && !alone) add(6, askFood, 'askFood');
  if (n.thirst < 0.3 && !water && since('askWater') > 200 && !alone) add(6, askWater, 'askWater');
  // asking for attention: when she needs it, and now and then when you are right there but busy with something else
  if (att !== 'off' && ph !== 'night') {
    // each time she is ignored she waits twice as long before trying again; nobody at the mouse, nobody to ask
    const gapNeed = (att === 'rare' ? 1200 : 240) * 2 ** Math.min(D.askMiss, 3), gapIdle = att === 'rare' ? 2700 : 780;
    if (n.affection < 0.35 && around && since('askAtt') > gapNeed) add(5 + (0.35 - n.affection) * 25, askAttention, 'askAttention');
    else if (here && ignored > gapIdle && since('askAtt') > gapIdle && n.energy > 0.25) add(2.5, askAttention, 'askAttention');
    const low = S.H - S.mouse.y, sz = S.settings.size;
    if (S.settings.glass && S.settings.follow && here && low > sz * 0.5 && low < sz * 1.9 && ignored > 150 && since('nudge') > (att === 'rare' ? 1500 : 420) && since('askAtt') > 90)
      add(1 + (n.affection < 0.6 ? 1.5 : 0), nudgeCursor, 'nudge');
  }
  const playful = (ph === 'evening' ? 1.8 : ph === 'night' ? 0.2 : 1) * z * (0.6 + joy * 0.8) * (n.energy > 0.3 ? 1 : 0.3);
  if (n.fun < (ph === 'evening' ? 0.6 : 0.35) && !alone && since('askPlay') > 220) add(3 * playful, askPlay, 'askPlay');
  if (toy && n.fun < 0.9 && since('toy') > 75) add((2 + (n.fun < 0.5 ? 1.5 : 0)) * playful, () => playToy(toy), 'squeak');
  if (ball && !ball.held && ball.rest && n.fun < 0.85 && since('fetch') > ((ball.stuck || 0) > 1 ? 300 : 40)) add(2 * playful, () => fetchBall(ball, !alone), 'fetch');

  // quiet company: you are typing or working, so she settles close by; you are moving about down here, so she comes along
  if (busy && S.settings.follow) add(4 * fresh('companion', 200), companion, 'companion');
  else if (idle > 60 && idle < 1200 && ph !== 'night') add(1.2 * fresh('companion', 400), companion, 'companion');
  const lowCursor = S.settings.follow && here && S.time - S.mouse.lastMove < 8 && wy(S.mouse.y) - floor.y < 0.8;
  if (lowCursor && surf().floor) add((S.time < (D.followUntil || 0) ? 5 : 1.2) * fresh('heel', 90), heel, 'heel');

  add(2.8 * fresh('wander', 50) * (0.5 + 0.5 * z), wander, 'wander'); add(2.4 * fresh('sitWatch', 60), sitWatch, 'sitWatch'); add((1.4 + (1 - n.energy) * 2.5 + (ph === 'night' ? 2 : 0)) * fresh('rest', 70) / z, restLie, 'rest');
  add(0.8 * fresh('sniff', 150), airSniff, 'sniff');
  if (S.settings.windows && S.surfaces.length > 1 && reachableWindows().length) add(2 * fresh('explore', 120), exploreWindow, 'explore');
  if (!surf().floor && S.settings.follow && here && wy(S.mouse.y) < D.y - 0.1) add(2.5 * fresh('peer', 60), peerDown, 'peer');
  add(0.8 * fresh('groom', 100), groom, 'groom');
  if (surf().floor && n.energy > 0.35 && since('dig') > 240) add(0.35 * playful, digSpot, 'dig');
  if (n.energy > 0.45 && n.fun < 0.8 && since('tail') > 900) add(0.18 * playful, chaseTail, 'tailchase');
  if (n.affection > 0.55 && mem('trust', 0.85) > 0.6 && since('belly') > 300) add(0.45, showBelly, 'belly');
  if (n.energy > 0.5 && since('zoom') > 500) add((ph === 'evening' ? 0.6 : 0.3) * playful, zoomies, 'zoomies');
  if (S.settings.follow && S.time - S.mouse.lastMove < 2 && Math.hypot(S.mouse.vx, S.mouse.vy) > 400 && n.energy > 0.35 && since('chase') > 50) add(3 * playful, chaseCursor, 'chase');
  if (S.settings.monitors === 'all' && (neighbour(-1, WORLD.fullscreenDisp) || neighbour(1, WORLD.fullscreenDisp) || hooks.otherScreens().length) && since('cross') > 400) add(0.35, crossDisplay, 'cross');
  // windows: up onto the one your cursor rests over; in behind one that stands on the floor; a den under a low one
  if (S.settings.windows && S.surfaces.length > 1 && since('perch') > 80 && cursorLedge()) add(3, perchByCursor, 'perch');
  if (zones.length && n.energy > 0.2) {
    if (since('sneak') > 150 && hideSpot()) add(1.1 * playful, sneakBehind, 'sneak');
    if (since('den') > 200 && denSpot()) add(0.5 + (1 - n.energy) * 1.2, denRest, 'den');
  }
  let r = Math.random() * L.reduce((a, b) => a + b[0], 0);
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
  tx = openX(s, tx);
  const gait = Math.abs(tx - D.x) > 1.6 ? 'trot' : 'walk';
  const z = s.floor ? rand(-0.05, 0.02) : 0;
  if (Math.random() < 0.35) {
    await moveTo(openX(s, lerp(D.x, tx, rand(0.3, 0.7))), { z, gait });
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
  const T = rand(12, 32) / zest(), t0 = S.time;
  while (S.time - t0 < T) {
    await wait(rand(1.8, 4.5) / zest());
    const r = Math.random();
    if (r < 0.14) { A.mood({ tilt: Math.random() < 0.5 ? 0.6 : -0.6 }); express('curious', 1.6); D.moodHold = true; await wait(1.4); A.mood({ tilt: 0 }); D.moodHold = false; }
    else if (r < 0.19) { A.overlay('Yawn'); sfx.yawn(); }
    else if (r < 0.22) sneeze();
    else if (r < 0.32) { A.overlay('Ears up'); express('alert', 1.4); }
    else if (r < 0.45) express(pick(['listenL', 'listenR']), rand(0.8, 1.6));     // something off to one side
    else if (r < 0.52 && D.posture === 'stand') { await once('Look back', 'stand'); }                   // something behind her
    else if (r < 0.58 && D.posture === 'sit') { A.play('Paw face', { fade: 0.25 }); await wait(rand(1.2, 2.1)); A.play('Sit', { fade: 0.3 }); }
    else if (r < 0.66) { sniffAir(rand(1.2, 2.4)); await wait(1.5); }
    else if (r < 0.7) A.overlay('Lick lips');
    else if (r < 0.75 && D.posture === 'stand') { await posture('sit'); }
  }
}
// nose up: something on the air
function sniffAir(sec) { BODY.sniffUntil = S.time + sec; express('alert', sec); sfx.sniff(); }
async function airSniff() {
  await posture(D.posture === 'sit' ? 'sit' : 'stand');
  sniffAir(rand(1.6, 2.8)); await wait(2);
  if (surf().floor && Math.random() < 0.6) {                    // and off after it, nose to the ground
    const [a, b] = hooks.roam(), dir = D.x < a + 0.8 ? 1 : D.x > b - 0.8 ? -1 : pick([-1, 1]);
    for (let i = 0, m = 2 + Math.floor(Math.random() * 2); i < m; i++) {
      await moveTo(openX(surf(), clamp(D.x + dir * rand(0.22, 0.45), a + 0.3, b - 0.3)), { gait: 'walk', z: rand(-0.04, 0.03) });
      A.play('Sniff', { fade: 0.3 }); sfx.sniff(); await wait(rand(1, 2.2)); A.play('Idle', { fade: 0.3 });
    }
    if (Math.random() < 0.3) { A.overlay('Ears up'); express('alert', 1.2); await wait(0.8); }
    if (Math.random() < 0.2) sneeze();
  }
}
async function restLie() {
  await settle('lie'); if (Math.random() < 0.4) sfx.sigh();
  const T = rand(20, 55) / zest(), t0 = S.time;
  while (S.time - t0 < T) {
    await wait(rand(3, 7));
    const r = Math.random();
    if (S.needs.energy < 0.4 && r < 0.35) return nap();
    if (r < 0.1) { A.overlay('Yawn'); sfx.yawn(); }
    else if (r < 0.18) A.overlay('Lick lips');
    else if (r < 0.26) { sniffAir(1.4); await wait(1.4); }
    else if (r < 0.34) { D.drowsy = 0.55; await wait(rand(3, 6)); D.drowsy = 0; }                       // nearly nods off
    else if (r < 0.4) express(pick(['listenL', 'listenR']), 1.2);
    else if (r < 0.45 && S.needs.affection > 0.6 && mem('trust', 0.85) > 0.6 && since('belly') > 120) { D.cool.belly = S.time; await turnSideOn(); await posture('lie'); await posture('belly'); await wait(rand(4, 8)); await posture('lie'); }
  }
  if (Math.random() < 0.5) { await posture('stand'); if (Math.random() < 0.5) await once('Stretch', 'stand'); }
}
// ---------- sleep ----------
// She picks a spot (often the one she liked before), yawns, turns round on it, lies down and gets heavy eyes. A nap has a
// light start; later she dreams now and then, shifts, or lifts her head to check on you. Then up, a yawn and a stretch.
export async function nap(forced = false) {
  const ph = phase(), alone = ownerIdle() > 180;
  if (D.holding) dropHeld(0.2);
  await backFromGlass();
  const s0 = surf(), wins = S.settings.windows ? reachableWindows() : [], bed = find('bed');
  if (bed && !bed.held && Math.random() < 0.8 && (await moveTo(bed.x, { surfId: surfaceAt(bed.x, bed.y + 0.01).id, z: bed.z, gait: 'walk' }))) { /* she has a bed: that is where she sleeps, mostly */ }
  else if (!forced && wins.length && Math.random() < 0.35) { const w = wins.find(q => WORLD.front && q.hwnd === WORLD.front.h) || pick(wins); await moveTo(openX(w, rand(w.x0 + 0.2, w.x1 - 0.2)), { surfId: w.id }); }
  else if (!forced && s0.floor && Math.random() < 0.6 && Number.isFinite(S.stats.napAt)) { const [a, b] = hooks.roam(); await moveTo(openX(floor, clamp(a + (b - a) * S.stats.napAt + rand(-0.1, 0.1), a + 0.3, b - 0.3)), { z: rand(-0.03, 0.01) }); }
  if (Math.random() < 0.6) { A.overlay('Yawn'); sfx.yawn(); await wait(1.3); }
  if (['stand', 'sit'].includes(D.posture) && Math.random() < 0.7) await circle();
  if (Math.abs(D.yaw) > 1.2) await turnTo(face3q());
  await posture('lie'); sfx.sigh();
  try { D.drowsy = 0.4; await wait(rand(1.5, 3)); D.drowsy = 0.7; await wait(rand(1.5, 3)); } finally { D.drowsy = 0; }
  if (surf().floor) { const [a, b] = hooks.roam(), u = clamp((D.x - a) / Math.max(0.5, b - a), 0, 1); S.stats.napAt = Number.isFinite(S.stats.napAt) ? lerp(S.stats.napAt, u, 0.4) : u; }
  const min = forced ? rand(3, 7) : ph === 'night' ? rand(20, 60) : alone ? rand(6, 14) : rand(3.5, 9);
  await sleepFor(min * 60 / Math.sqrt(zest()), S.needs.energy < 0.4 || ph === 'night' ? 0.6 : 0.3);
  await wakeUp();
}
// once or twice round on the spot, as dogs do before they lie down
async function circle() {
  await posture('stand'); D.posture = 'move'; A.play('Walk', { fade: 0.25, timeScale: 1.25 });
  const y0 = D.yaw, t0 = S.time, dir = pick([-1, 1]), T = 2.5;
  await until(() => { const u = clamp((S.time - t0) / T, 0, 1); D.yaw = y0 + dir * smooth(u) * Math.PI * 2; return u >= 1; });
  D.yaw = y0; A.play('Idle', { fade: 0.3 }); D.posture = 'stand';
}
async function sleepFor(max, deep = 0.3) {
  await posture(Math.random() < deep ? 'sleep' : 'nap');
  D.asleep = true;
  const t0 = S.time;
  try {
    while (S.time - t0 < max) {
      await wait(Math.min(rand(14, 40), Math.max(1, max - (S.time - t0))));
      const age = S.time - t0, r = Math.random();
      if (S.needs.energy > 0.98 && age > max * 0.6 && phase() !== 'night') break;
      if (age > 50 && r < 0.45) await dream();
      else if (r < 0.55) sfx.sigh();
      else if (r < 0.7) A.flick();
      else if (r < 0.8 && age > 70 && max - age > 40) {
        // half awake: head up, a look round (is everybody still there?), and down again, perhaps the other way
        await posture('lie'); D.drowsy = 0.5; express('droop', 3); D.lookMode = Math.random() < 0.6 ? 'you' : 'auto';
        await wait(rand(2, 4.5)); if (Math.random() < 0.4) A.overlay('Lick lips'); D.lookMode = 'auto'; D.drowsy = 0.8; await wait(1.2); D.drowsy = 0;
        await posture(Math.random() < deep + 0.2 ? 'sleep' : 'nap');
      }
    }
  } finally { D.asleep = false; D.drowsy = 0; }
}
// a dream: her paws run, her lip twitches, sometimes the smallest woof
async function dream() {
  D.dream = { t0: S.time, T: rand(1.6, 4), k: rand(0.6, 1) };
  if (S.settings.barks !== 'off' && S.time > (S.quietUntil || 0) && Math.random() < 0.4 && cool('dreamWoof', S.settings.barks === 'rare' ? 1500 : 500)) later(rand(0.5, 1.2), () => { if (D.dream) sfx.boof(0.62, 1, { dist: 0.9, plan: 'one' }); });
  try { await wait(D.dream.T); } finally { D.dream = null; }
}
async function wakeUp() {
  D.asleep = false; express('droop', 2.5);
  if (D.posture === 'nap' || D.posture === 'sleep') { D.drowsy = 0.6; try { await posture('lie'); await wait(0.6); } finally { D.drowsy = 0; } }
  A.overlay('Yawn'); sfx.yawn(); await wait(1.6);
  if (D.posture === 'lie' || D.posture === 'belly') await posture('stand');
  if (Math.random() < 0.8) await once('Stretch', 'stand');
  if (Math.random() < 0.4) await once('Shake off', 'stand');
}
// you lifted her out of a nap and put her down: she goes straight back to it
async function backToBed() { const s = D.sleepy; D.sleepy = false; if (s && S.needs.energy < 0.9) { A.overlay('Yawn'); sfx.yawn(); await wait(1.4); await nap(true); } }
// ---------- quiet company ----------
// you are busy: she lies down near where you are working, and looks up when you stop for a moment
async function companion() {
  const f = WORLD.front, s = surf(), here = S.time - S.mouse.lastMove < 120 && S.mouse.inside;
  let x = here ? wx(S.mouse.x) : f ? wx(clamp((f.x0 + f.x1) / 2, 0, S.W)) : null, sid = s.id;
  const top = f && S.settings.windows ? reachableWindows().find(q => q.hwnd === f.h) : null;
  if (top && Math.random() < 0.45) { sid = top.id; x = clamp(x ?? (top.x0 + top.x1) / 2, top.x0 + 0.2, top.x1 - 0.2); }
  else if (!s.floor && !(f && s.hwnd === f.h)) sid = 'floor';
  const [a, b] = hooks.roam(), q = surfaceById(sid) || s;
  if (x !== null) await moveTo(openX(q, q.floor ? clamp(x + pick([-0.3, 0.3]), a + 0.35, b - 0.35) : x), { surfId: q.id, gait: 'walk', z: q.floor ? rand(-0.02, 0.03) : 0 });
  await settle(Math.random() < 0.8 ? 'lie' : 'sit');
  const t0 = S.time, T = rand(40, 100); let was = typing();
  while (S.time - t0 < T) {
    await wait(rand(1.5, 3.5));
    const now = typing();
    if (was && !now) { D.lookMode = 'you'; express('alert', 1.6); A.mood({ wag: 0.6 }); D.moodHold = true; await wait(rand(1.4, 2.4)); D.slowBlink = S.time + 0.6; D.moodHold = false; D.lookMode = 'auto'; }     // done? do you want something?
    was = now;
    const r = Math.random();
    if (r < 0.06) { A.overlay('Yawn'); sfx.yawn(); } else if (r < 0.14 && D.posture === 'sit') await posture('lie');
    else if (r < 0.2) { D.drowsy = 0.6; await wait(rand(3, 6)); D.drowsy = 0; } else if (r < 0.26) A.overlay('Lick lips');
    if (D.posture === 'lie' && (S.time - D.wokeAt) > 420 && r > 0.93) return nap(false);
  }
}
// at your heel: she trots along to the cursor while it is down here with her, sits when it stops and looks up
async function heel() {
  const t0 = S.time; let sat = 0;
  A.overlay('Ears up'); express('alert', 1); A.mood({ wag: 0.7 }); D.moodHold = true;
  while (S.time - t0 < 26) {
    await wait(0.08);
    if (!S.mouse.inside || S.time - S.mouse.lastMove > 9 || wy(S.mouse.y) - D.y > 1.3) break;
    const cx = wx(S.mouse.x), side = D.x < cx ? -1 : 1, tx = onSurf(cx + side * 0.3);
    if (Math.abs(tx - D.x) > (D.posture === 'move' ? 0.08 : 0.45)) { sat = 0; D.lookMode = 'cursor'; if (D.posture === 'sit') await posture('stand'); await closeOn(tx, 0.08); continue; }
    if (D.posture === 'move') { D.moveTarget = null; await posture('stand'); }
    if (S.time - S.mouse.lastMove > 0.7 && D.posture !== 'sit') { await posture('sit'); }
    if (D.posture === 'sit') { sat += 0.08; if (sat > 0.6) D.lookMode = sat % 5 < 2.6 ? 'you' : 'cursor'; }
  }
  D.moodHold = false; D.lookMode = 'auto'; feel(0.02);
}
// a slow wiggle by the floor: down on her elbows, rump going, and then the jump
async function stalk() {
  D.cool.stalk = S.time;
  const cx = () => onSurf(wx(S.mouse.x)); let hits = 0;
  D.lookMode = 'cursor'; express('alert', 2);
  await posture('stand');
  for (let i = 0; i < 3 && S.time - S.mouse.lastMove < 2.5; i++) {
    const side = cx() > D.x ? 1 : -1;
    if (Math.abs(cx() - D.x) > 0.75) { await moveTo(onSurf(cx() - side * 0.6), { gait: 'walk' }); }
    await turnTo(sideYaw(side));
    await posture('bow'); express('alert', 1.5); A.mood({ wag: 1 }); await wait(rand(0.3, 0.8)); A.mood({ wiggle: 1 }); await wait(rand(0.4, 0.8)); A.mood({ wiggle: 0 });
    await posture('stand');
    // she lands where it was a moment ago, so it can get away
    const xa = D.x, xb = onSurf(cx() - side * 0.18), own = hasClip('Pounce'), p0 = own ? 0.62 : 0.24, p1 = own ? 0.28 : 0.46, tp = S.time;
    if (Math.sin(D.yaw) * side < 0) await turnTo(sideYaw(side));
    const pl = guard(A.play(own ? 'Pounce' : 'Jump', { fade: 0.12, once: true }));
    await until(() => { const u = clamp((S.time - tp - p0) / p1, 0, 1); D.x = xa + clamp(xb - xa, -0.8, 0.8) * smooth(u); return u >= 1; });
    sfx.huff(); await pl; A.play('Idle', { fade: 0.2 });
    D.effort = clamp(D.effort + 0.08, 0, 1);
    if (Math.abs(wx(S.mouse.x) - D.x) < 0.3 && wy(S.mouse.y) - D.y < 0.35) { hits++; A.nudge(); A.mood({ wag: 1 }); await wait(0.5); if (Math.random() < 0.6) break; }
    await wait(rand(0.3, 0.7));
  }
  if (hits) { S.needs.fun = clamp(S.needs.fun + 0.12, 0, 1); feel(0.03); D.lookMode = 'you'; express('soft', 1.5); await wait(1.2); }
  else if (Math.random() < 0.5) { A.mood({ tilt: pick([0.6, -0.6]) }); express('curious', 1.3); await wait(1.3); A.mood({ tilt: 0 }); }
  S.needs.fun = clamp(S.needs.fun + 0.06, 0, 1); D.lookMode = 'auto';
}
// whoosh, right past her nose: a start back, and then she wants to know what it was
async function startle() {
  const side = Math.sign(wx(S.mouse.x) - D.x) || 1, back = surf().floor ? -Math.sign(Math.sin(D.yaw) || 1) : 0;
  express('pinned', 0.6); A.blink(); D.sqv = 1.2;
  if (D.posture === 'lie') { await posture('sit'); }
  else { if (D.posture === 'sit') { A.play('Idle', { fade: 0.15 }); D.posture = 'stand'; } const x0 = D.x, x1 = onSurf(D.x + back * 0.13), t0 = S.time; await until(() => { const u = clamp((S.time - t0) / 0.2, 0, 1); D.x = lerp(x0, x1, smooth(u)); return u >= 1; }); D.sqv = -1.2; }
  D.lookMode = 'cursor'; express('alert', 1.2); await wait(rand(0.6, 1));
  express('curious', 1.8); A.mood({ tilt: 0.55 * side }); await wait(1); A.mood({ tilt: 0 });
  sniffAir(1.3); await wait(1.3);
  if (mem('joy', 0.6) > 0.5 && S.needs.energy > 0.3 && Math.random() < 0.5) { await posture('stand'); await posture('bow'); A.mood({ wag: 1 }); await wait(1.1); await posture('stand'); }
  D.lookMode = 'auto';
}
// up on a window with your cursor down below: she goes to the edge and looks over
async function peerDown() {
  const s = surf(); if (s.floor) return;
  const cx = wx(S.mouse.x), x = inset(s, cx);
  D.lookMode = 'cursor'; express('curious', 2);
  await moveTo(x, { gait: 'walk' }); await turnTo(clamp(cx, s.x0, s.x1) !== cx ? sideYaw(cx > D.x ? 1 : -1) : 0.5 * Math.sign(Math.sin(D.yaw) || 1));
  await posture(Math.random() < 0.5 ? 'lie' : 'stand'); A.mood({ wag: 0.6 }); D.moodHold = true;
  const t0 = S.time; await until(() => S.time - t0 > 9 || (S.time - t0 > 3 && S.time - S.mouse.lastMove > 5) || wy(S.mouse.y) > D.y + 0.1);
  D.moodHold = false; D.lookMode = 'auto';
  if (Math.random() < 0.35 && S.needs.energy > 0.35) await moveTo(clamp(cx, 0.4, Wm() - 0.4), { surfId: 'floor', gait: 'trot' });
}
// ---------- hard landings ----------
// main.js: how hard she came down after you threw her. A rough one she remembers for a while.
export function landed(impact) { impact = Math.max(impact, D.fallV || 0); if (impact > 3.7 && cool('hurt', 20)) { D.hurt = true; feel(-0.08, -0.12); D.waryUntil = S.time + 25; } else if (impact < 3) feel(0.01); }
// not so nice: tail down, a few steps away, a look back at you. A little later she comes to make it up.
async function wary() {
  D.hurt = false; D.sleepy = false; express('airplane', 4);
  const [a, b] = hooks.roam(), away = wx(S.mouse.x) > D.x ? -1 : 1;
  if (surf().floor) await moveTo(clamp(D.x + away * rand(0.5, 0.9), a + 0.3, b - 0.3), { gait: 'walk' });
  await turnTo(face3q()); D.lookMode = 'you'; express('droop', 4); await wait(rand(2.5, 4)); D.lookMode = 'auto';
  await posture('sit'); const t0 = S.time, T = rand(7, 12); await until(() => S.time - t0 > T || S.time - D.lastRub < 1);
  D.waryUntil = 0; feel(0.03, 0.05);
  await comeToGlass(undefined, 'sit'); express('soft', 3); D.slowBlink = S.time + 0.7; hooks.bubble('heart', 2.5); await wait(3); await posture('stand'); await leaveGlass();
}
async function exploreWindow() {
  const wins = reachableWindows(); if (!wins.length) return wander();
  wins.sort((a, b) => b.y - a.y);
  const mine = WORLD.front && wins.find(q => q.hwnd === WORLD.front.h);          // the one you are working in, more often than not
  const w = mine && Math.random() < 0.5 ? mine : Math.random() < 0.5 ? wins[0] : pick(wins);
  const ok = await moveTo(openX(w, rand(w.x0 + 0.2, w.x1 - 0.2)), { surfId: w.id, gait: 'walk' });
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
  else { sneeze(); await wait(1.2); A.overlay('Lick lips'); }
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
  if (Math.random() < 0.6) { if (Math.random() < 0.4) { playSneeze(); await wait(1); } await once('Shake off', 'stand'); }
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
  if (Math.random() < 0.5) bark('play', 0.4);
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
  if (D.posture === 'move') await posture('stand');
  D.lookMode = 'you';
  const t0 = S.time;
  while (S.time - D.lastRub < 2.2) {
    await wait(0.3);
    // the longer it goes on the further she sinks into it: sits, lies down, rolls over
    const t = S.time - t0, soft = D.rubRegion !== 'rump' && D.rubRegion !== 'tail';
    if (S.time - D.lastRub > 0.7) continue;
    if (D.posture === 'stand' && t > 3.5 && soft && Math.random() < 0.15) { if (Math.abs(D.yaw) > 1.1) await turnTo(face3q()); await posture('sit'); }
    else if (D.posture === 'sit' && t > 11 && Math.random() < 0.06) await posture('lie');
    else if (D.posture === 'lie' && t > 17 && mem('trust', 0.85) > 0.55 && Math.random() < 0.06) return showBelly();
  }
  D.lookMode = 'auto';
  A.mood({ wag: 0.85 }); D.moodHold = true; await wait(1.3); D.moodHold = false;
  const long = S.time - t0;
  if (long > 6 && D.posture === 'sit') return oneMore();
  if (long > 5 && D.posture === 'stand' && Math.random() < 0.35) { await once('Shake off', 'stand'); }
  else if (long > 4 && Math.random() < 0.4) A.overlay('Lick lips');
}
async function zoomies() {
  D.cool.zoom = S.time;
  const [za, zb] = hooks.roam(), zw = zb - za;
  if (!surf().floor) await moveTo(rand(za + 0.5, zb - 0.5), { surfId: 'floor' });
  await posture('stand'); await posture('bow'); A.mood({ wag: 1 }); express('alert', 1.2); await wait(1.2); if (Math.random() < 0.3) playSneeze(); await posture('stand');
  const out = zones.some(q => q.kind === 'crawl' && q.surf === 'floor');       // a low window in the way: past in front of it
  if (out) await moveTo(D.x, { z: 0.17, front: true });
  for (let i = 0; i < 3; i++) await moveTo(i % 2 === 0 ? rand(za + zw * 0.7, zb - 0.3) : rand(za + 0.3, za + zw * 0.3), { gait: 'run', z: out ? rand(0.15, 0.2) : rand(-0.04, 0.02), front: out });
  D.effort = Math.max(D.effort, 0.7);
  await posture('stand'); A.play('Pant', { fade: 0.3 }); await wait(rand(3, 5)); A.play('Idle', { fade: 0.4 });
  S.needs.fun = clamp(S.needs.fun + 0.3, 0, 1);
}
async function chaseCursor() {
  D.cool.chase = S.time;
  const t0 = S.time;
  A.overlay('Ears up'); D.lookMode = 'cursor';
  while (S.time - t0 < 14) {
    await wait(0.03);
    if (S.time - S.mouse.lastMove > 3) break;
    const mx = wx(S.mouse.x);
    // up on a window: down after it if it is well below, and never treading on the spot at the edge
    if (await comeDown(mx, wy(S.mouse.y) - D.y)) continue;
    const cx = onSurf(mx, 0.3);
    if (Math.abs(cx - D.x) > 0.25) await closeOn(cx, 0.1);
    else {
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
  const nb = (d) => neighbour(d, WORLD.fullscreenDisp);
  if (!nb(1) && !nb(-1)) return wander();
  const side = nb(1) && (!nb(-1) || Math.random() < 0.5) ? 1 : -1;
  if (!surf().floor) await moveTo(D.x, { surfId: 'floor' });
  await moveTo(side > 0 ? Wm() + 0.5 : -0.5, { gait: 'walk' });
  await settle();
}
// ---------- on, under and behind the windows ----------
// a window she can get onto, with your cursor resting over it
function cursorLedge() {
  if (!S.settings.follow || !S.mouse.inside || S.time - S.mouse.lastMove > 25) return null;
  const mx = wx(S.mouse.x), my = wy(S.mouse.y), here = surf();
  let best = null;
  for (const s of S.surfaces) if (!s.floor && s !== here && mx > s.x0 + 0.1 && mx < s.x1 - 0.1 && my > s.y - 0.2 && my < s.y + 0.9 && (!best || s.y > best.y)) best = s;
  return best && planSurfaces(best) ? best : null;
}
// your cursor is up on a window: she comes up to sit beside it
async function perchByCursor() {
  D.cool.perch = S.time;
  const s = cursorLedge(); if (!s) return;
  express('curious', 1.5); A.overlay('Ears up'); D.lookMode = 'cursor';
  await wait(rand(0.4, 0.9));
  const mx = wx(S.mouse.x);
  if (!(await moveTo(inset(s, mx + (D.x < mx ? -0.28 : 0.28)), { surfId: s.id, gait: 'trot' }))) { D.lookMode = 'auto'; return; }
  D.lookMode = 'cursor'; await posture('sit'); A.mood({ wag: 0.85 }); D.moodHold = true;
  const t0 = S.time;
  await until(() => S.time - t0 > 14 || (S.time - t0 > 4 && S.time - S.mouse.lastMove > 6));
  D.moodHold = false; D.lookMode = 'auto';
  S.needs.fun = clamp(S.needs.fun + 0.05, 0, 1);
}
// a window standing on her floor that she can get round both ends of
function hideSpot() {
  const s = surf(); if (!s.floor && !s.screen) return null;
  const [lo, hi] = span(s);
  const c = zones.filter(z => z.kind === 'hide' && z.surf === s.id && z.x0 - 0.5 > lo && z.x1 + 0.5 < hi);
  return c.length ? pick(c) : null;
}
// In behind a window at one end; a moment later her face comes round the other end for a look, and then the rest of her.
async function sneakBehind() {
  D.cool.sneak = S.time;
  let z = hideSpot(); if (!z) return;
  const from = D.x < (z.x0 + z.x1) / 2 ? -1 : 1, dir = -from;         // in at the nearer end, out at the other
  await moveTo(from < 0 ? z.x0 - 0.45 : z.x1 + 0.45, { gait: 'walk', z: 0.01 });
  z = liveZone(z); if (!z) return;
  await turnTo(sideYaw(dir));
  express('curious', 1.2); D.lookMode = 'you'; await wait(rand(0.5, 1.0)); D.lookMode = 'auto';       // is anybody watching?
  z = liveZone(z); if (!z) return;
  D.hide = { zone: z, until: S.time + 16 };
  const edge = () => { const q = liveZone(z) || z; return dir > 0 ? q.x1 : q.x0; };
  await walkLeg(edge() - dir * 0.05, 0.01, 'trot');                  // all the way along behind it, to where only her head is out
  if (!D.hide) return;
  // the peek
  D.lookMode = 'you'; express('alert', 1.6); A.overlay('Ears up');
  await wait(rand(0.9, 1.5));
  if (Math.random() < 0.45) {                                         // ducks back in, and has another look
    const slide = async (d) => { const x0 = D.x, t0 = S.time; await until(() => { const u = clamp((S.time - t0) / 0.24, 0, 1); D.x = x0 + d * smooth(u); return u >= 1; }); };
    await slide(-dir * 0.26); await wait(rand(0.5, 1.0));
    await slide(dir * 0.26); express('curious', 1.2); A.mood({ tilt: pick([0.55, -0.55]) }); await wait(rand(0.8, 1.3)); A.mood({ tilt: 0 });
  }
  D.lookMode = 'auto';
  await walkLeg(clamp(edge() + dir * 0.55, floor.x0 + 0.15, floor.x1 - 0.15), 0.01, 'trot');
  D.hide = null;
  A.mood({ wag: 1 }); D.moodHold = true; express('soft', 1.5);
  if (Math.random() < 0.4) { sfx.huff(); await once('Shake off', 'stand'); } else await wait(rand(0.8, 1.4));
  D.moodHold = false;
  S.needs.fun = clamp(S.needs.fun + 0.08, 0, 1);
}
// a low window with room under it for her to lie in
function denSpot() { const s = surf(); const c = zones.filter(z => z.kind === 'crawl' && z.surf === s.id && z.x1 - z.x0 > 0.6 && z.gap > 0.2); return c.length ? pick(c) : null; }
// under a low window is a den: she crawls in, lies there a while (dozes if she is tired) and crawls out again
async function denRest() {
  D.cool.den = S.time;
  const z = denSpot(); if (!z) return restLie();
  if (D.holding) dropHeld(0.2);
  await moveTo(lerp(z.x0, z.x1, rand(0.35, 0.65)), { gait: 'walk', z: 0.01 });
  if (!D.under) return;
  sfx.sigh(); await wait(rand(7, 16));
  if (D.under && S.needs.energy < 0.55 && Math.random() < 0.6) {
    await posture('nap'); D.asleep = true;
    const t0 = S.time, max = rand(40, 110);
    try { await until(() => S.time - t0 > max || (S.needs.energy > 0.97 && S.time - t0 > 30)); } finally { D.asleep = false; }
    await posture('lie'); await wait(0.6); A.overlay('Yawn'); sfx.yawn(); await wait(1.4);
  }
  await crawlOut();
  if (Math.random() < 0.6) await once('Stretch', 'stand');
}
// main.js: a full-screen app has come up on her screen. If there is another screen to go to she runs over to it
// (true); if not, main.js hides her.
export function stepAside() {
  if (D.carried || D.rag || S.settings.monitors !== 'all') return false;
  const others = hooks.otherScreens(), side = neighbour(1, WORLD.fullscreenDisp) ? 1 : neighbour(-1, WORLD.fullscreenDisp) ? -1 : 0;
  if (!others.length && !side) return false;
  interrupt(async () => {
    if (isAsleep()) await wakeUp();
    if (!surf().floor) await moveTo(D.x, { surfId: 'floor', gait: 'trot' });
    if (others.length) { const [a, b] = others[0]; await moveTo(rand(a + 0.5, b - 0.5), { gait: 'run', z: 0.01 }); }
    else await moveTo(side > 0 ? Wm() + 0.5 : -0.5, { gait: 'run' });
    await settle('sit');
  }, 'cross');
  return true;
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
  if (Math.random() < 0.3) bark('play', 0.6);
  await posture('stand'); await wait(rand(3, 5)); await leaveGlass();
}

// ---------- food, water, treats ----------
async function approachBowl(b, noseZ) {
  const s = b.x > D.x ? 1 : -1;
  const yawE = s * 1.05;
  const fx = Math.sin(yawE), fz = Math.cos(yawE);
  const bs = surfaceAt(b.x, b.y + 0.01);
  if (bs.id !== surf().id && !(await moveTo(b.x - fx * noseZ, { surfId: bs.id, gait: 'trot' }))) return cannotReach(b);
  await moveTo(b.x - fx * noseZ, { z: b.z - fz * noseZ, gait: Math.hypot(b.x - D.x, b.z - D.z) > 0.3 ? 'trot' : 'walk' });
  if (Math.abs(b.x - D.x) > 0.45 || Math.abs(b.y - D.y) > 0.12) return cannotReach(b);
  await turnTo(yawE);
  return true;
}
// it is somewhere she cannot get to (a ledge too high, a window that moved): she looks at it, asks, and leaves it a while
async function cannotReach(thing) {
  D.cool.noReach = S.time;
  if (D.posture !== 'stand' && D.posture !== 'sit') await posture('stand');
  watch(thing); express('curious', 2); await wait(0.8);
  A.mood({ tilt: pick([0.55, -0.55]) }); if (Math.random() < 0.6) sfx.whine(); hooks.bubble(thing.type === 'water' ? 'water' : 'food', 3);
  await wait(1.6); A.mood({ tilt: 0 }); D.lookMode = 'auto'; D.lookToy = null;
  return false;
}
export async function goEat(b) {
  if (!b || b.gone) return;
  if (D.holding) dropHeld(0.2);
  const asked = S.time - D.lastInteract < 30;
  await until(() => !b.vy || b.gone);
  if (!(await approachBowl(b, MODEL.eatNose[2] - 0.01))) return;
  // not hungry: she has a sniff to be polite, and leaves it for later
  if (S.needs.hunger > 0.93) {
    A.play('Sniff', { fade: 0.35 }); sfx.sniff(); await wait(rand(1.4, 2.2));
    if (!asked || Math.random() < 0.4) { A.play('Idle', { fade: 0.3 }); A.overlay('Lick lips'); D.lookMode = 'you'; await wait(1.4); D.lookMode = 'auto'; return; }
  }
  await posture('eat');
  let t = 0, up = rand(5, 9);
  while (b.amount > 0.01 && !b.gone && !b.held) {
    await wait(0.4); t += 0.4;
    sfx.crunch();
    setKibble(b, b.amount - 0.05);
    S.needs.hunger = clamp(S.needs.hunger + 0.05, 0, 1);
    if (S.needs.hunger > 0.99 && t > 2) break;
    if (t > up && b.amount > 0.1) {            // head up to chew, a look round, and back to it
      up = t + rand(5, 9); await posture('stand'); A.overlay('Lick lips'); express('soft', 1.2); for (let i = 0; i < 3; i++) { await wait(0.35); sfx.crunch(); } await wait(0.4);
      if (b.gone || b.held) break; await posture('eat');
    }
  }
  await posture('stand');
  A.overlay('Lick lips'); await wait(0.9); A.overlay('Lick lips');
  S.stats.meals++; S.stats.lastFed = Date.now(); feel(0.05, 0.01);
  A.mood({ wag: 0.9 }); D.moodHold = true; if (asked) D.lookMode = 'you'; await wait(1.5); D.moodHold = false; D.lookMode = 'auto';
  if (b.amount <= 0.02) emptied(b);
  const w = find('water'); if (w && w.amount > 0.05 && S.needs.thirst < 0.9 && since('noReach') > 60 && Math.random() < 0.7) return goDrink(w);      // kibble is dry
  if (Math.random() < 0.5) await restLie();
}
export async function goDrink(b) {
  if (!b || b.gone) return;
  if (D.holding) dropHeld(0.2);
  await until(() => !b.vy || b.gone);
  if (!(await approachBowl(b, MODEL.drinkNose[2] - 0.005))) return;
  await posture('drink');
  let t = 0;
  while (b.amount > 0.02 && !b.gone && !b.held && t < 9) {
    await wait(0.6); t += 0.6;
    sfx.lap();
    setWater(b, b.amount - 0.035);
    S.needs.thirst = clamp(S.needs.thirst + 0.06, 0, 1);
    if (S.needs.thirst > 0.99 && t > 2.4) break;
  }
  await posture('stand'); A.overlay('Lick lips');
  if (Math.random() < 0.4) { await wait(0.6); await once('Shake off', 'stand'); }
  if (b.amount <= 0.03) emptied(b);
}
// an empty bowl stays where you put it (she will go and nose at it when she is hungry); it is only cleared away if
// nobody has filled or moved it for a long while
function emptied(b) {
  const at = b.emptyAt = S.time;
  later(900, () => { if (b.emptyAt === at && !b.gone && !b.held && b.amount <= 0.03 && props.includes(b)) fadeOut(b); });
}
// her bowl is empty: she noses at it, looks at you, noses at it again
async function askAtBowl(b) {
  D.cool.askFood = S.time;
  if (!(await approachBowl(b, MODEL.eatNose[2] - 0.01))) return;
  A.play('Sniff', { fade: 0.3 }); sfx.sniff(); await wait(1.4); A.nudge(); sfx.bounce(0.3); await wait(0.5);
  A.play('Idle', { fade: 0.3 }); await turnTo(0.35 * Math.sign(Math.sin(D.yaw) || 1)); await posture('sit');
  D.lookMode = 'you'; express('alert', 3); hooks.bubble('food', 4); A.overlay('Lick lips');
  const full = () => b.gone || b.amount > 0.05, t0 = S.time;
  await until(() => full() || S.time - t0 > 6);
  if (!full()) { A.mood({ tilt: pick([0.6, -0.6]) }); express('curious', 1.5); sfx.whine(); await wait(1.4); A.mood({ tilt: 0 }); hooks.bubble('food', 3); await until(() => full() || S.time - t0 > 14); }
  D.lookMode = 'auto';
  if (!b.gone && b.amount > 0.05) return goEat(b);
  await posture('stand');
}
export function fadeOut(p) {
  const t0 = performance.now(), a0 = p.amount;
  const step = () => {
    if (p.gone) return;
    if (p.held || p.amount > a0 + 0.01) { p.obj.scale.setScalar(1); return; }        // filled or picked up after all
    const k = 1 - (performance.now() - t0) / 700; if (k <= 0) { remove(p); return; } p.obj.scale.setScalar(k); requestAnimationFrame(step);
  };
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
  const ok = await moveTo(treat.x - Math.sign(treat.x - D.x || 1) * 0.17, { surfId: s.id, gait: 'trot' });
  if (!ok || treat.gone || Math.abs(treat.x - D.x) > 0.45 || Math.abs(treat.y - D.y) > 0.15) { if (!treat.gone) await cannotReach(treat); return; }
  await posture('eat'); await wait(0.5);
  remove(treat); for (let i = 0; i < 3; i++) { sfx.crunch(); await wait(0.3); }
  S.needs.hunger = clamp(S.needs.hunger + 0.04, 0, 1);
  await posture('stand'); A.overlay('Lick lips'); A.mood({ wag: 0.9 });
}

// ---------- ball ----------
// ---------- catching things in the air ----------
// Where a thrown toy will be over the next two seconds (same gravity as world.js), until it lands.
const TOY_G = 8.5, LEAP = 0.5, DIP = 0.12, SPRINT = 1.35;          // a catching leap: a quick crouch, then up and down in half a second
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
  const speed = SPEED.run * SPRINT;
  for (const p of flightPath(toy)) {
    const h = p.y - gy;
    if (h < mh - 0.08 || h > mh + 0.45 || p.vy > 0.6) continue;           // too low, too high, or still rising fast
    const side = p.x > D.x ? 1 : -1, stand = p.x - side * 0.2;
    if (stand < lo || stand > hi) continue;
    const away = Math.sin(D.yaw) * side < 0 ? 0.45 : 0;                // turning round first
    const run = Math.abs(stand - D.x) > 0.15 ? Math.abs(stand - D.x) : 0;          // a short way she covers in the leap itself
    const need = run / speed + (run ? 0.16 : 0.06) + away + DIP + LEAP / 2;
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
    A.play(GAITS.run, { fade: 0.12, timeScale: TS.run * SPRINT });
    D.moveTarget = { x: stand, z: clamp(D.z, -0.02, 0.02), dash: true, k: SPRINT };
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
    pred = flightPath(toy, 0.7).find(p => p.t >= DIP + LEAP / 2) || null;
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
  D.jump = { xa: D.x, ya: gy, xb: clamp(D.x + dir * clamp(2 * (Math.abs(pred.x - D.x) - Math.abs(mouthW(mv3).x - D.x)), -0.12, 0.44), 0.2, Wm() - 0.2)       /* half of it is behind her at the top of the leap, where she meets it */, yb: gy, up: false, arc, surf: s.id, t0: S.time + DIP, dur: LEAP };
  D.effort = clamp(D.effort + 0.06, 0, 1);
  let caught = false;
  const snap = () => {
    if (caught || toy.gone || toy.held) return caught || toy.gone || !!toy.held;
    const m = mouthW(mv3), d = Math.hypot(m.x - toy.x, m.y - toy.y);
    // a lunge with her head: close enough and she snatches it in (it is drawn to her mouth over a frame or two)
    if (d < toy.r + 0.2 && d > toy.r + 0.06) { toy.x += (m.x - toy.x) * 0.45; toy.y += (m.y - toy.y) * 0.45; toy.vx *= 0.5; toy.vy *= 0.5; }
    if (d < toy.r + 0.06) { caught = true; toy.vx = 0; toy.vy = 0; pickUp(toy); A.overlay('Ears up'); if (toy.type === 'squeaker') squeakToy(toy, 'saki', 0.8); }
    return false;
  };
  A.play('Jump', { fade: 0.06, once: true, timeScale: 0.25 / DIP / mixTS() }); D.sqv = -1;
  const tj = S.time + DIP; let up = false;
  await until(() => { if (!up && S.time >= tj) { up = true; A.setSpeed(0.5 / LEAP / mixTS()); sfx.huff(); D.sqv = 1.3; } snap(); return S.time - tj > LEAP; });        // keep snapping all the way; she lands after the full leap
  D.jump = null; D.y = gy; D.surf = s.id; D.sqv = -1.2;
  A.play('Idle', { fade: 0.2 }); D.posture = 'stand';
  if (caught) { S.stats.catches = (S.stats.catches || 0) + 1; A.mood({ wag: 1 }); express('soft', 2); }
  return caught;
}

export const _planCatch = (t) => planCatch(t);
export const _catchDbg = (t) => { const sf = surf(); return JSON.stringify({ rag: D.rag, car: D.carried, air: D.air, jump: !!D.jump, asleep: isAsleep(), gy: sf.y, mh: mouthW(mv3).y - D.y, n: flightPath(t).length, path: flightPath(t).filter((p, i) => i % 6 === 0).map(p => [p.t.toFixed(2), p.x.toFixed(2), p.y.toFixed(2), p.vy.toFixed(1)]) }); };
// After a ball on the move: she runs with it from the moment it leaves your hand, tries for it on the bounce, and picks it
// up once it is slow enough. Resolves 'got', 'gone' (you or nobody has it), or 'stuck' (it lies where she cannot go).
async function chaseBall(ball) {
  const t0 = S.time; let leaps = 0;
  watch(ball);
  while (S.time - t0 < 16) {
    await wait(0.03);
    if (ball.gone || ball.held) return ball.held === 'saki' ? 'got' : 'gone';
    const s = surfaceAt(ball.x, ball.y + 0.02), h = ball.y - ball.r - D.y;
    if (s !== surf()) {
      if (!ball.rest && !ball.ground) { if (Math.abs(ball.x - D.x) > 0.5) await closeOn(ball.x + ball.vx * 0.3, 0.2); continue; }       // still flying: keep under it
      const side = ball.x > D.x ? 1 : -1;
      if (!(await moveTo(ball.x - side * 0.17, { surfId: s.id, gait: 'trot' }))) return 'stuck';
      watch(ball); continue;
    }
    // now that she is nearer, or off a bounce, it may come down within reach after all
    if (leaps < 3 && !ball.ground && !ball.rest && S.settings.catch !== false && planCatch(ball)) { leaps++; if (await catchFly(ball)) return 'got'; watch(ball); continue; }
    const side = ball.x > D.x ? 1 : -1, off = ball.x - side * 0.17 - D.x, slow = Math.abs(ball.vx) < 0.55 && h < 0.08;
    if (slow && Math.abs(off) < 0.09 && Math.sin(D.yaw) * side > 0.3) {
      if (D.posture === 'move') { D.moveTarget = null; await posture('stand'); }
      ball.vx *= 0.15;                                                   // a paw on it
      await posture('eat'); await wait(0.25);
      if (ball.gone || ball.held) { await posture('stand'); return 'gone'; }
      if (Math.abs(ball.x - D.x) > 0.36 || ball.y - D.y > 0.12) { await posture('stand'); continue; }
      pickUp(ball); await posture('stand'); return 'got';
    }
    // in the air: to where it will come down and a little further, to be under it on the bounce; rolling: a little ahead of it
    let tx = ball.x - side * 0.17 + clamp(ball.vx * 0.35, -0.6, 0.6);
    if (!ball.ground && !ball.rest) { const fl = flightPath(ball), e = fl[fl.length - 1]; if (e) { const at = clamp(e.x + ball.vx * 0.22, 0.1, Wm() - 0.1); tx = at - (at > D.x ? 1 : -1) * 0.2; } }
    const to = onSurf(tx, 0.13);
    if (Math.abs(to - D.x) <= 0.07) {                                    // as near as she can get, or it is coming to her
      if (D.posture === 'move') { D.moveTarget = null; await posture('stand'); }
      if (Math.abs(ball.x - D.x) < 0.33 && slow) { if (Math.sin(D.yaw) * side <= 0.3) await turnTo(sideYaw(side)); else { const x0 = D.x, x1 = onSurf(ball.x - side * 0.17, 0.05), t1 = S.time; await until(() => { const u = clamp((S.time - t1) / 0.25, 0, 1); D.x = lerp(x0, x1, smooth(u)); return u >= 1; }); if (Math.abs(ball.x - side * 0.17 - D.x) > 0.09) return 'stuck'; } }
      else await wait(0.08);
      continue;
    }
    await closeOn(tx, 0.07);
  }
  return 'stuck';
}
export async function fetchBall(ball, toYou = true) {
  D.cool.fetch = S.time;
  A.overlay('Ears up'); express('alert', 1.5); A.mood({ wag: 0.9 });
  let caught = false;
  if (!ball.rest && !ball.held && S.settings.catch !== false) caught = await catchFly(ball);
  if (!caught) {
    const r = await chaseBall(ball);
    if (r === 'stuck') {              // up where she cannot get it: she looks at it, makes a fuss, and leaves it be for a while
      ball.stuck = (ball.stuck || 0) + 1;
      await posture('stand'); await turnTo(sideYaw(ball.x > D.x ? 1 : -1)); watch(ball); hooks.bubble('ball', 3.5); await wantIt(ball.y - D.y); await wait(0.6);
      D.lookMode = 'you'; await wait(1.2); D.lookMode = 'auto'; return;
    }
    if (r !== 'got') return;
  }
  liked(ball);
  S.needs.fun = clamp(S.needs.fun + 0.08, 0, 1);
  // a good few throws in a row: she keeps the ball and has a lie-down with it first
  const tired = (D.row || 0) >= 5;
  if (tired) { D.row = 0; await moveTo(onSurf(D.x + pick([-0.3, 0.3])), { gait: 'walk' }); await settle('lie'); dropHeld(0.12); D.effort = Math.max(D.effort, 0.75); await wait(rand(6, 10)); if (!ball.held && !ball.gone && Math.abs(ball.x - D.x) < 0.5) { await posture('stand'); if (await chaseBall(ball) !== 'got') return; } else return; }
  if (!toYou) { await wait(rand(1, 3)); await settle('lie'); await wait(rand(4, 8)); dropHeld(0.2); return; }
  await comeToGlass(undefined, 'stand');
  await wait(0.5);
  dropHeld(0.5);
  await posture('bow'); A.mood({ wag: 1 }); D.moodHold = true;
  if (Math.random() < 0.25) bark('play', 0.5);
  await wait(1.6); D.moodHold = false;
  await posture('stand');
  watch(ball); express('alert', 3);              // eyes on the ball, then on you, then on the ball
  const t0 = S.time;
  await until(() => { if (D.lookMode !== 'auto') D.lookMode = (S.time - t0) % 4 < 2.4 ? 'toy' : 'you'; return ball.gone || (!ball.rest && !ball.ground && S.time - t0 > 1.5) || ball.held === 'user' || S.time - t0 > 14; });
  D.lookMode = 'auto';
  if (ball.gone) return;
  if (ball.held === 'user') return keepAway(ball);
  if (!ball.held && ball.rest) { await posture('sit'); await wait(rand(2, 4)); await leaveGlass(); }
}
// you have picked up her ball
export function ballHeld(ball) {
  D.lastInteract = S.time;
  if (D.carried || D.air || D.rag || S.hidden || D.holding === ball) return;
  if (isAsleep()) { A.flick(0, 0.8); A.flick(1, 0.8); return; }
  if (['eat', 'drink', 'treat', 'trick', 'tug', 'keepaway'].includes(current) || S.needs.energy < 0.12) { express('curious', 1.5); return; }
  express('alert', 1.5); A.overlay('Ears up'); D.cool.rekeep = S.time;
  interrupt(() => keepAway(ball), 'keepaway');
}
function pickUp(ball) {
  if (D.holding && D.holding !== ball) dropHeld(0.2);
  ball.held = 'saki'; ball.rest = ball.ground = false; ball.stuck = 0; D.holding = ball; D.heldAt = S.time;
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
  const sc = group.parent; sc.add(b.obj); b.obj.position.copy(wp); b.obj.rotation.set(0, 0, 0); b.obj.scale.set(1, 1, 1);       // (level again, whatever the tilt of her jaw)
  b.held = null; b.x = wp.x; b.y = wp.y; b.z = wp.z;
  b.vx = Math.sin(D.yaw) * fwd; b.vy = 0.4; b.rest = b.ground = false; b.droppedAt = S.time;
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
  else if (!D.carried && !D.rag && !isAsleep()) { express('curious', 1.2); D.lookToy = b; D.lookMode = 'toy'; later(2.5, () => { if (D.lookToy === b && b.held !== 'user') { D.lookMode = 'auto'; D.lookToy = null; } }); }
}
export function ballThrown(ball) {
  S.stats.throws++; D.lastInteract = S.time;
  S.needs.fun = clamp(S.needs.fun + 0.05, 0, 1); feel(0.02);
  D.row = S.time - (D.throwAt ?? -999) < 60 ? (D.row || 0) + 1 : 1; D.throwAt = S.time; ball.stuck = 0;      // throws in a row: fetch tires her
  if (S.needs.energy > 0.15 && !D.carried && !D.rag && !D.air) interrupt(() => fetchBall(ball), 'fetch');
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
function playSneeze() { if (!cool('playSneeze', 14)) return; sneeze(); }
function sneeze() { A.overlay('Sneeze'); later(0.3, () => sfx.sneeze()); }
// a bark she decides on (the bark setting may say no: then she does the quieter thing instead, or nothing, but never mouths it)
export function bark(reason, chance = 1, quiet = null) {
  const at = maybeBoof(reason, chance);
  if (!at) { if (quiet) quiet(); return false; }
  mouthBarks(at); return true;
}
// her mouth goes with every bark of a phrase; at: when each one starts, in seconds from now (what sfx.boof returns)
export function mouthBarks(at) {
  const list = Array.isArray(at) ? at : [0];
  for (const t of list) {
    const open = () => { A.overlay('Boof'); const o = A.overlays && A.overlays.Boof; if (o) { o.timeScale = list.length > 1 ? 1.5 : 1; if (t < 0.09) o.time = 0.09 - t; } };
    if (t < 0.09) open(); else later(t - 0.09, open);
  }
}
// keep her eyes on a toy wherever it goes
function watch(toy) { D.lookToy = toy; D.lookMode = toy ? 'toy' : 'auto'; }
// follow a moving point along her surface the way chaseCursor does; true once she is standing next to it
async function closeOn(tx, slack = 0.07) {
  tx = onSurf(tx);
  if (Math.abs(tx - D.x) > slack) {
    D.moveTarget = null;
    const gait = Math.abs(tx - D.x) > 0.9 ? 'run' : 'trot';
    if (D.posture !== 'move') { await posture('stand'); D.posture = 'move'; D.gait = gait === 'run' && (D.spd || 0) < 0.4 ? 'trot' : gait; A.play(GAITS[D.gait], { fade: 0.2 }); }
    D.moveTarget = { x: tx, z: 0.01, want: gait };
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
  else { await posture('stand'); bark('play', 0.6, sfx.whine); await wait(0.9); }
}
// a game went well: sometimes it ends in zoomies
async function afterGame(score) {
  S.needs.fun = clamp(S.needs.fun + 0.1 + Math.min(0.3, score * 0.012), 0, 1);
  S.needs.affection = clamp(S.needs.affection + 0.06, 0, 1);
  if (score > 10 && S.needs.energy > 0.45 && surf().floor && since('zoom') > 240 && Math.random() < 0.55) { if (D.holding) dropHeld(0.2); return zoomies(); }
}
// called every frame: she notices a toy moving in your hand even when she was doing something else
const BUSY = new Set(['trickhold', 'comeback', 'tug', 'squeak', 'keepaway', 'eat', 'drink', 'treat', 'trick', 'carried', 'fall', 'greet', 'call', 'nap']);
function watchToys() {
  if (D.carried || D.air || S.hidden || isAsleep() || pending || BUSY.has(current)) return;
  if (S.time - S.mouse.lastMove > 0.5 || Math.hypot(S.mouse.vx, S.mouse.vy) < 120) return;
  for (const p of props) {
    if (p.type === 'rope' && p.hand >= 0 && cool('retug', 6)) { ropeGrabbed(p); return; }
    if ((p.type === 'squeaker' || p.type === 'ball') && p.held === 'user' && cool('rekeep', 6) && S.needs.energy > 0.12) { interrupt(() => keepAway(p), 'keepaway'); return; }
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
  let v = 0; D.effort = clamp(D.effort + 0.035 * dt, 0, 1);
  if (ext > 0.05 || over > 0) v = dir * Math.min(2.6, Math.max(0, ext - 0.05) * 13 + over * 11);   // you are winning: she is dragged, paws braced
  else if (ext < 0.02) v = -dir * (bursting ? 0.45 : 0.17);                                        // she takes up the slack, hauling in a burst
  const b = bounds(), nx = clamp(D.x + v * dt, b[0], b[1]);
  T.v = damp(T.v || 0, (nx - D.x) / Math.max(dt, 1e-3) * (Math.sin(D.yaw) >= 0 ? 1 : -1), 12, dt);         // forward or back, for her steps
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
  D.effort = Math.max(D.effort, 0.7);
  A.play('Pant', { fade: 0.3 }); await wait(rand(3, 4.5));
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
  if (Math.random() < 0.25) bark('play', 0.5);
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
    const own = hasClip('Pounce'), p0 = own ? 0.62 : 0.24, p1 = own ? 0.28 : 0.46;       // (without a Pounce clip she jumps on it)
    if (!own) { A.mood({ wiggle: 1 }); await posture('bow'); await wait(0.45); A.mood({ wiggle: 0 }); await posture('stand'); }
    const tq = own ? tp : S.time, pl = guard(A.play(own ? 'Pounce' : 'Jump', { fade: 0.15, once: true }));
    await until(() => { const u = clamp((S.time - tq - p0) / p1, 0, 1); D.x = xa + (xb - xa) * smooth(u); return S.time - tq > p0 + p1 + 0.05; });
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
  S.needs.fun = clamp(S.needs.fun + 0.12, 0, 1); liked(toy);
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
  if (!toy.gone && !toy.held) return toy.type === 'ball' ? fetchBall(toy) : fetchToy(toy);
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
export function userActive() { here(); }
function here() {
  const now = Date.now(), gap = (now - lastSeen) / 1000; lastSeen = now;
  if (gap < 75 || !A) return;
  if (D.carried || D.air || S.hidden || ['eat', 'drink', 'treat', 'tug', 'greet', 'trick'].includes(current)) return;
  if (gap < D.awayAfter) { if (gap < 90 && Math.random() < 0.5) return; if (isAsleep() || CALM.has(current)) interrupt(() => backSoon(gap), 'hello'); return; }
  if (D.posture === 'sleep' && phase() === 'night') { A.flick(); A.mood({ wag: 0.5 }); return; }
  interrupt(async () => { if (isAsleep()) await wakeUp(); await greet(); }, 'greet');
}
// back after a few minutes: no big welcome, but she did notice. Asleep: her head comes up and her tail thumps.
async function backSoon(gap = 200) {
  if (isAsleep()) {
    A.flick(0, 0.8); A.flick(1, 0.8); await wait(0.5);
    await posture('lie'); D.drowsy = 0.35; D.lookMode = 'you'; express('soft', 3); A.mood({ wag: 0.8 }); D.moodHold = true;
    for (let i = 0; i < 4; i++) { sfx.thump(); await wait(0.32); }
    await wait(1); D.moodHold = false; D.lookMode = 'auto'; D.drowsy = 0;
    if (S.needs.energy < 0.6 || gap < 180 || phase() === 'night') { D.drowsy = 0.7; await wait(1.5); D.drowsy = 0; return sleepFor(rand(90, 260)); }
    await posture('stand'); await once('Stretch', 'stand');
  }
  D.lookMode = 'you'; express('alert', 1.6); A.mood({ wag: 0.95 }); D.moodHold = true; await wait(rand(0.8, 1.4));
  if (gap > 240 && surf().floor && Math.random() < 0.7) { await comeToGlass(undefined, 'sit'); express('airplane', 2.5); await wait(rand(2.5, 4.5)); D.moodHold = false; await posture('stand'); return leaveGlass(); }
  await wait(0.8); D.moodHold = false; D.lookMode = 'auto'; feel(0.02);
}
// you pressed something on her bar: she answers at once, before she has gone anywhere
export function ack() {
  if (!A || D.carried || D.air || D.rag) return;
  if (isAsleep()) { A.flick(0, 1); A.flick(1, 0.9); return; }
  A.overlay('Ears up'); express('alert', 1.4); gaze('you', 1.2); A.mood({ wag: 0.95 }); D.moodHold = true; D.boopUntil = S.time + 1.2;
}
// she got the treat. Right after a trick it is a reward, and she knows what for.
export function gotTreat() { const prize = S.time - (D.trickAt ?? -99) < 8; feel(prize ? 0.08 : 0.03, prize ? 0.04 : 0.01); if (prize) S.stats.rewards = mem('rewards', 0) + 1; }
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
  if (Math.random() < 0.5) bark('greet', 0.6);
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
        if (r === 0 && level === 2) bark('ask', 0.7, sfx.huff);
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
    case 'speak': await posture('sit'); bark('asked'); await wait(1); break;
    case 'spin': {
      await posture('stand'); D.posture = 'move'; A.play('Trot', { fade: 0.2, timeScale: 0.9 });
      const y0 = D.yaw, t0 = S.time;
      await until(() => { const u = clamp((S.time - t0) / 1.5, 0, 1); D.yaw = y0 + smooth(u) * Math.PI * 2; return u >= 1; });
      A.play('Idle', { fade: 0.3 }); D.posture = 'stand'; await turnTo(face3q() * 0.6); break;
    }
    case 'dead': await posture('lie'); await posture('sleep'); await wait(2.6); await posture('lie'); await posture('stand'); await once('Shake off', 'stand'); break;
  }
  S.stats.tricks++; D.trickAt = S.time;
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
  if (Math.random() < 0.3) bark('greet', 0.5);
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
export const _test = { askAttention, nudgeCursor, chaseMe, offerToy, playToy, greet, tugRope, squeakPlay, zoomies, nap, companion, heel, stalk, startle, backSoon, wary, peerDown, airSniff, dream, fetchBall, chaseCursor, choose, zoneAt, sneakBehind, denRest, perchByCursor, exploreWindow, crossDisplay };
export function _dbg() { return { pending: pending?.name ?? null, current, cancelled: ctx.cancelled, waiters: waiters.length, mt: !!D.moveTarget, tt: D.turnTarget, base: A?.baseName }; }
export const _mouth = () => { const m = mouthW(new THREE.Vector3()); return [+m.x.toFixed(2), +m.y.toFixed(2)]; };
export const _dig = () => digSpot();
export const _tail = () => chaseTail();
// for commands.js
export const _k = { LOOP, EDGES, GAITS, TS, SPEED, surf, span, openX, sideYaw, face3q, turnSideOn, walkLeg, catchFly, pickUp, crawlOut, get A() { return A; } };
export const _pounce = (t) => pounceOn(t);
export const _play = (t) => playToy(t, false);
