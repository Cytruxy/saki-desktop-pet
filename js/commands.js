// Dog commands: the 20 you can ask for (and a few extras), how she carries each one out, and how you release or praise her.
// A command is an activity of the brain in saki.js. While one is held, gate() keeps other things from interrupting it,
// and tick() holds her eyes, ears and tail the way the command wants them.
import * as THREE from 'three';
import { S, clamp, rand, pick, damp, wx, wy, Wm, GLASS, angDiff, save, log } from './state.js';
import * as W from './world.js';
import * as K from './saki.js';
import { sfx } from './audio.js';

const { D, wait, until, posture, once, turnTo, moveTo, dropHeld, express } = K;
const k = K._k;
const QUIET_FOR = 600;                       // seconds without barks after "Quiet"
let A = null;
let act = null;                              // the command she is on: { id, def, hold, done, look, ears, mood, later }
let cheer = 0, lastDone = { at: -1e9, praised: true }, lastPraise = -1e9;

// ---------- the list ----------
// hold: 'soft' = food, toys and calls you offer still get her; 'hard' = nothing does until you release her (what came up waits)
export const GROUPS = ['Basics', 'Movement', 'Manners', 'Attention', 'Tricks', 'More'];
export const COMMANDS = [
  { id: 'sit', label: 'Sit', group: 'Basics', hint: 'She sits and holds it for about half a minute.', start: (m) => pose(m, 'sit') },
  { id: 'down', label: 'Down', group: 'Basics', hint: 'She lies down and holds it for about half a minute.', start: (m) => pose(m, 'lie') },
  { id: 'stand', label: 'Stand', group: 'Basics', hint: 'She stands square and alert for about half a minute.', start: (m) => pose(m, 'stand') },
  { id: 'stay', label: 'Stay', group: 'Basics', hold: 'hard', hint: 'She keeps her spot and pose, whatever happens, until OK.', start: stay },
  { id: 'come', label: 'Come', group: 'Movement', hint: 'She runs to your cursor and sits facing you.', start: come },
  { id: 'heel', label: 'Heel', group: 'Movement', hint: 'She walks beside your cursor and sits when it stops, until OK.', start: heel },
  { id: 'wait', label: 'Wait', group: 'Movement', hold: 'hard', hint: 'She leaves the next treat or ball alone until OK.', start: waitFor },
  { id: 'place', label: 'Place', group: 'Movement', hint: 'She goes to her bed and lies down. Drag the bed to move it.', start: place },
  { id: 'leave', label: 'Leave it', group: 'Manners', hold: 'hard', hint: 'She turns away from the nearest toy or treat for 15 seconds.', start: leaveIt },
  { id: 'drop', label: 'Drop it', group: 'Manners', hold: 'hard', hint: 'She lets go of what is in her mouth.', start: dropIt },
  { id: 'off', label: 'Off', group: 'Manners', hint: 'She jumps down from the window she is on.', start: off },
  { id: 'quiet', label: 'Quiet', group: 'Manners', hint: 'No barking for 10 minutes.', start: quiet },
  { id: 'watch', label: 'Watch me', group: 'Attention', hold: 'hard', hint: 'Her eyes stay on your cursor for 15 seconds.', start: watchMe },
  { id: 'speak', label: 'Speak', group: 'Attention', hint: 'She barks, once or twice.', start: speak },
  { id: 'shake', label: 'Shake', group: 'Attention', hint: 'She gives you a paw.', start: (m) => paw(m, 'Give paw') },
  { id: 'five', label: 'High five', group: 'Attention', hint: 'One paw up high.', start: (m) => paw(m, A.has('High five') ? 'High five' : 'Give paw') },
  { id: 'roll', label: 'Roll over', group: 'Tricks', hint: 'All the way over and back onto her belly.', start: rollOver },
  { id: 'spin', label: 'Spin', group: 'Tricks', hint: 'A quick circle on the spot.', start: spin },
  { id: 'dead', label: 'Play dead', group: 'Tricks', hold: 'hard', hint: 'She flops over and lies still (mostly) until OK.', start: playDead },
  { id: 'fetch', label: 'Fetch', group: 'Tricks', hint: 'She brings the ball to your cursor, ready to go again.', start: fetch },
  { id: 'beg', label: 'Sit pretty', group: 'More', hint: 'Up on her haunches, paws at her chest.', start: beg },
  { id: 'bow', label: 'Play bow', group: 'More', hint: 'Front down, tail up: come and play.', start: bow },
  { id: 'belly', label: 'Belly rubs', group: 'More', hint: 'She rolls onto her back. Rub her belly.' },
  { id: 'bedaway', label: 'Put bed away', group: 'More', hint: 'Takes her bed off the screen. Place brings it back.' },
];
const BY_ID = Object.fromEntries(COMMANDS.map(c => [c.id, c]));
const ALIAS = { paw: 'shake', playdead: 'dead', good: 'praise', free: 'ok' };
export const holding = () => (act && !act.done ? act.id : null);
export const hasBed = () => !!W.find('bed');
// for the right-click menu
export function menuItems(runIt) {
  const item = (c) => ({ label: c.label, click: () => runIt(c.id) });
  return [{ label: 'OK / Free', click: () => runIt('ok') }, { label: 'Good girl', click: () => runIt('praise') }, { type: 'separator' },
    ...GROUPS.map(g => ({ label: g, submenu: COMMANDS.filter(c => c.group === g).map(item) }))];
}

export function initCommands() {
  A = k.A;
  if (A.has('Play dead')) {
    k.LOOP.dead = 'Play dead';
    k.EDGES.stand.dead = A.has('Play dead down') ? ['once', 'Play dead down'] : ['fade', 'Play dead', 0.7];
    k.EDGES.dead = { lie: A.has('Play dead up') ? ['once', 'Play dead up'] : ['fade', 'Lie down', 0.8] };
  } else {                                   // a model without the clips lies down and rolls onto her side
    k.LOOP.dead = 'Sleep side';
    k.EDGES.lie.dead = ['fade', 'Sleep side', 0.7]; k.EDGES.dead = { lie: ['fade', 'Lie down', 0.9] };
  }
  // no silent barking after Quiet: her mouth stays shut too
  const overlay = A.overlay.bind(A);
  A.overlay = (name) => overlay(name === 'Boof' && S.time < (S.quietUntil || 0) && holding() !== 'speak' ? 'Ears up' : name);
  K.cmd.gate = gate; K.cmd.tick = tick;
}

// ---------- asking, releasing, praising ----------
export function run(id) {
  id = ALIAS[id] || id;
  if (!A || S.hidden) return false;
  D.lastInteract = S.time;
  if (id === 'ok') return release();
  if (id === 'praise') return praise();
  if (id === 'bedaway') { const b = W.find('bed'); if (b) { rememberBed(b); K.fadeOut(b); setTimeout(() => save(true), 900); } return true; }
  const def = BY_ID[id]; if (!def) return false;
  if (act) act.done = true;
  if (id === 'belly') { act = null; K.interrupt(K.showBelly, 'belly'); return true; }
  const me = { id, def, hold: def.hold || 'soft', done: false, look: null, ears: null, mood: null, later: null, treat: null };
  act = me;
  log('command', id);
  K.interrupt(() => carryOut(me), 'trick');
  return true;
}
async function carryOut(me) {
  try {
    // in your hand, in the air or tumbling: as soon as she is back on her feet
    await until(() => !D.carried && !D.air && !D.rag && !D.jump && !['air', 'carried'].includes(D.posture));
    await finishMove();
    if (K.isAsleep()) { express('droop', 1.2); await posture('lie'); if (S.needs.energy < 0.4) { A.overlay('Yawn'); sfx.yawn(); await wait(0.7); } }
    D.lookMode = 'you';
    if (!['quiet', 'drop', 'leave', 'stay'].includes(me.id)) await think();
    await me.def.start(me);
  } finally {
    me.done = true; if (act === me) act = null;
    if (D.lookMode === 'none' || D.lookMode === 'you') D.lookMode = 'auto';
  }
}
// She is quick about it, unless she is tired or wound up: then a beat, or a tilt of the head, first. Never more than about a second.
async function think() {
  const tired = clamp((0.4 - S.needs.energy) * 1.8, 0, 0.65), wild = clamp((A.energy - 1) * 0.35, 0, 0.3) + (A.sp.sv.length() > 0.5 ? 0.15 : 0);
  if (Math.random() >= tired + wild) { A.ears('alert'); express('alert', 0.6); return wait(0.08); }
  if (Math.random() < 0.55) { A.mood({ tilt: pick([0.65, -0.65]) }); express('curious', 1); await wait(rand(0.5, 0.8)); A.mood({ tilt: 0 }); }
  else { express(tired > wild ? 'droop' : 'alert', 0.8); if (tired > wild) sfx.sigh(); await wait(rand(0.35, 0.9)); }
}
// a roll or a flop that was under way is finished first: she cannot sit from lying upside down
const ENDS = { 'Roll to back': 'belly', 'Roll off back': 'lie', 'Roll over': 'lie', 'Play dead down': 'dead', 'Play dead up': 'lie', 'Rear up': 'glass' };
async function finishMove() {
  const n = A.baseName, to = ENDS[n], c = to && A.base && A.base.getClip(); if (!c || c.name !== n) return;
  const t0 = S.time;
  await until(() => A.baseName !== n || A.baseTime() >= c.duration - 0.04 || S.time - t0 > 3);
  D.posture = to; A.play(k.LOOP[to], { fade: 0.12 });
}
// into a posture, and really in it (an interrupted move can leave another clip playing)
async function get(p) {
  if (D.posture !== p) await posture(p);
  if (A.baseName !== k.LOOP[p] && !(p === 'stand' && A.baseName === 'Stand')) A.play(k.LOOP[p], { fade: 0.35 });
}
export function release() {
  const was = act; act = null; if (was) was.done = true;
  if (!was && (K.isAsleep() || D.carried || D.air)) { A.flick(); return true; }
  if (!was && ['eat', 'drink', 'treat', 'fetch', 'tug'].includes(K.activityName())) return true;      // she is free, and busy
  K.interrupt(() => free(was), 'free');
  return true;
}
async function free(was) {
  await until(() => !D.carried && !D.air && !D.rag && !D.jump && !['air', 'carried'].includes(D.posture));
  await finishMove();
  express('alert', 1.2); A.overlay('Ears up'); A.mood({ wag: 1 }); D.moodHold = true;
  const treat = W.props.find(p => p.type === 'treat' && !p.gone), later = was && was.id !== 'leave' ? was.later : null;
  if (treat && was) { await get('stand'); return treat.held === 'user' ? K.begForTreat(treat) : K.fetchTreat(treat); }
  if (later) { await get('stand'); return later(); }
  const flat = D.posture === 'dead';
  await get('stand');
  if (flat || Math.random() < 0.3) { sfx.huff(); await once('Shake off', 'stand'); }
  else if (S.needs.energy > 0.35 && Math.random() < 0.5 * A.energy) await once('Hop', 'stand');
  await wait(0.8); D.moodHold = false;
}
export function praise() {
  const now = Date.now(), st = S.stats;
  if (K.isAsleep()) { A.flick(); sfx.thump(); return true; }
  // a streak is commands in a row that you praised; it starts over after a quarter of an hour without
  if (!lastDone.praised && S.time - lastDone.at < 90) {
    st.streak = S.time - lastPraise < 900 ? (st.streak || 0) + 1 : 1; st.bestStreak = Math.max(st.bestStreak || 0, st.streak);
    lastDone.praised = true; lastPraise = S.time;
  }
  st.praise = (st.praise || 0) + 1;
  S.needs.affection = clamp(S.needs.affection + 0.05, 0, 1); S.needs.fun = clamp(S.needs.fun + 0.03, 0, 1);
  K.feel?.(0.05, 0.02);
  cheer = S.time + 2.6; D.askMiss = 0; K.hooks.bubble('heart', 2.2); if (Math.random() < 0.4) A.overlay('Lick lips');
  save(true); return true;
}
function obeyed(me) { if (me.ok) return; me.ok = true; S.stats.tricks++; D.trickAt = S.time; lastDone = { at: S.time, praised: false }; }

// ---------- what may interrupt a held command ----------
const ALWAYS = new Set(['trick', 'carried', 'fall', 'comeback', 'cross', 'arrive', 'parked', 'call', 'nap', 'wake', 'free']);
const OFFERED = new Set(['eat', 'drink', 'treat', 'fetch', 'squeak', 'keepaway', 'tug', 'petcall']);
function gate(name, fn) {
  const me = act; if (!me || me.done) return true;
  if (name === 'trick') return true;
  if (ALWAYS.has(name)) { me.done = true; act = null; return true; }
  if (me.id === 'fetch' && name === 'fetch') return false;          // the game itself notices a throw
  if (!OFFERED.has(name)) return false;                             // her own ideas wait
  if (me.hold === 'soft') { me.done = true; act = null; return true; }
  if (name !== 'petcall' && name !== 'treat') me.later = fn;        // she goes for it once you say OK
  if (me.id === 'stay' && ['eat', 'drink'].includes(name)) K.hooks.toast('She is on Stay. Press OK to let her go.');
  me.tempt = S.time;
  return false;
}

// ---------- every frame ----------
function tick(dt) {
  bedLift(dt);
  const me = act;
  if (S.time < cheer) {
    A.mood({ wag: 1, wiggle: ['stand', 'sit'].includes(D.posture) ? 0.45 : 0, eyes: 0.3 }); express('airplane', 0.2);
    if (D.posture !== 'dead' && D.posture !== 'move') D.lookMode = 'you';
    if (S.time + dt >= cheer) A.mood({ wiggle: 0 });
    if (D.posture !== 'dead') return;
  }
  if (!me || me.done) return;
  const petted = S.time - D.lastRub < 0.7;
  if (me.look) D.lookMode = me.look;
  if (me.ears) express(me.ears, 0.2);
  if (me.mood) { const m = { ...me.mood }; if (petted) { delete m.wag; if (me.id !== 'dead') delete m.eyes; } A.mood(m); }
  // a treat held out to her while she may not come for it: given at her nose, she takes it where she is
  if (me.hold === 'hard') {
    const t = W.props.find(p => p.type === 'treat' && p.held === 'user'); if (t && me.treat !== t) { me.treat = t; me.tempt = S.time; }
    if (me.treat && me.treat.given) { me.treat = null; me.crunch = 3; me.crunchAt = 0; }
    if (me.crunch > 0 && S.time > me.crunchAt) { me.crunch--; me.crunchAt = S.time + 0.3; sfx.crunch(); if (!me.crunch) { A.overlay('Lick lips'); cheer = Math.max(cheer, S.time + 1.2); } }
  }
}
const rest = (me, sec) => { const t0 = S.time; return until(() => me.done || S.time - t0 >= sec); };

// ---------- small life while she holds something ----------
async function hold(me, sec) {
  obeyed(me);
  const t0 = S.time, base = { wag: 0.12 }; me.mood = base; me.look = 'you';
  while (!me.done && S.time - t0 < sec) {
    await rest(me, rand(1.3, 3.2) / A.energy); if (me.done) break;
    const r = Math.random();
    if (r < 0.24) { me.look = 'cursor'; await rest(me, rand(0.9, 1.8)); me.look = 'you'; }            // a glance at your cursor
    else if (r < 0.46) { A.flick(); if (Math.random() < 0.4) express(pick(['listenL', 'listenR']), 0.7); }
    else if (r < 0.72) { me.mood = { wag: rand(0.3, 0.5) }; await rest(me, rand(1.2, 2.4)); me.mood = base; }      // a slow wag
    else if (r < 0.8) { me.mood = { ...base, tilt: pick([0.5, -0.5]) }; express('curious', 1); await rest(me, 1.1); me.mood = { ...base, tilt: 0 }; }
    else if (r < 0.88) A.overlay('Lick lips');
    else if (r < 0.93 && S.needs.energy < 0.6) { A.overlay('Yawn'); sfx.yawn(); }
    else { me.look = 'auto'; await rest(me, rand(0.8, 1.6)); me.look = 'you'; }
  }
}
// turned enough toward you; only from her feet, so Sit to Down goes straight down
async function faceYou(max = 0.8, to = k.face3q() * 0.6) { if (['stand', 'move'].includes(D.posture) && Math.abs(D.yaw) > max) await turnTo(to); }
async function offGlass() { if (D.z > 0.45 && k.surf().floor) { await get('stand'); await moveTo(D.x, { z: 0.02, gait: 'trot' }); } }

async function pose(me, p) {
  if (p === 'lie') await offGlass();
  await faceYou();
  await get(p);
  if (p === 'stand' && A.has('Stand')) A.play('Stand', { fade: 0.35 });
  await hold(me, rand(30, 40));
}

// ---------- basics ----------
async function stay(me) {
  const p = ['sit', 'lie', 'stand'].includes(D.posture) ? D.posture : 'sit';
  if (!(p === 'stand' && A.baseName === 'Stand')) await get(p);
  if (p === 'stand' && A.has('Stand')) A.play('Stand', { fade: 0.35 });
  obeyed(me); await resist(me, 1200);
}
// her eyes on you, and an effort to keep still: a shift of weight, a lick of the lips, a look at the toy and straight back
async function resist(me, sec) {
  const t0 = S.time; me.look = 'you'; me.ears = 'soft'; me.mood = { wag: 0.05 };
  while (!me.done && S.time - t0 < sec) {
    const hot = S.time - (me.tempt ?? -99) < 12 || W.props.some(p => (p.type === 'ball' || p.type === 'squeaker') && (!p.rest || p.held === 'user'));
    await rest(me, hot ? rand(0.5, 1.3) : rand(1.6, 4)); if (me.done) break;
    const toy = tempting(), r = Math.random();
    if (hot && toy && r < 0.45) {              // she cannot help one look
      D.lookToy = toy; me.look = 'toy'; me.ears = 'alert'; me.mood = { wag: 0.4 }; await rest(me, rand(0.35, 0.8));
      me.look = 'you'; me.ears = 'airplane'; me.mood = { wag: 0.05 }; await rest(me, 0.4); me.ears = 'soft';
    } else if (r < 0.62) { me.mood = { wag: 0.05, press: pick([0.7, -0.7]), wiggle: hot ? 0.12 : 0 }; await rest(me, rand(0.5, 0.9)); me.mood = { wag: 0.05, press: 0, wiggle: 0 }; }
    else if (r < 0.76) A.overlay('Lick lips');
    else if (r < 0.84 && hot) sfx.whine();
    else if (r < 0.92) A.flick();
    else { sfx.huff(); A.nudge(); }
  }
}
function tempting() {
  let best = null, bd = 9;
  for (const p of W.props) { if (p.gone || p === D.holding || !['treat', 'ball', 'squeaker', 'rope'].includes(p.type)) continue; const d = Math.hypot(p.x - D.x, p.y - D.y) - (p.type === 'treat' ? 0.5 : 0); if (d < bd) { bd = d; best = p; } }
  return best;
}

// ---------- movement ----------
const cursorX = () => clamp(S.mouse.x >= 0 ? wx(S.mouse.x) : Wm() / 2, 0.3, Wm() - 0.3);
const cursorY = () => (S.mouse.x >= 0 ? wy(S.mouse.y) : 0.5);
async function come(me) {
  let far = false, ok = true;
  for (let i = 0; i < 4; i++) {
    const s = k.surf(), mx = cursorX(), my = cursorY();
    const up = !s.floor && mx > s.x0 && mx < s.x1 && my > s.y - 0.1 && my < s.y + 1.1;      // your cursor is over the window she is on: she is there
    const to = up ? s : W.floor, x = k.openX(to, clamp(mx, to.x0 + 0.3, to.x1 - 0.3)), d = Math.abs(x - D.x);
    if (d < 0.12 && s === to && D.z < 0.4) break;
    if (d > 1) far = true;
    ok = await moveTo(x, { surfId: to.id, z: up ? 0 : 0.02, gait: d > 0.9 && S.needs.energy > 0.15 ? 'run' : 'trot' });
    if (!ok) break;
    if (Math.abs(cursorX() - mx) < 0.4) break;                   // (you moved on meanwhile: after you)
  }
  await turnTo(clamp((cursorX() - D.x) * 0.5, -0.3, 0.3));
  await get('sit'); me.look = 'you'; me.mood = { wag: 1 }; express('airplane', 1.6);
  if (!ok) { A.mood({ tilt: 0.6 }); await rest(me, 1.2); A.mood({ tilt: 0 }); }
  if (far && Math.random() < 0.5) A.overlay('Lick lips');
  obeyed(me); await rest(me, 2.2); await hold(me, rand(16, 24));
}
async function heel(me) {
  obeyed(me); me.look = 'cursor'; me.mood = { wag: 0.4 };
  let side = D.x < cursorX() ? -1 : 1, last = cursorX(), v = 0, t = S.time, still = 0, above = 0, idle = S.time, gaitAt = 0;
  while (!me.done && S.time - idle < 300) {
    await rest(me, 0.05); if (me.done) break;
    const dt = Math.max(0.01, S.time - t); t = S.time;
    const c = cursorX(), s = k.surf(); v = damp(v, (c - last) / dt, 7, dt); last = c;
    const moving = Math.abs(v) > 0.1; if (moving) idle = S.time;
    const [lo, hi] = k.span(s);
    // you went on without her, past the end of this window or well below it: she hops down after you
    if (!s.floor && (c < s.x0 - 0.3 || c > s.x1 + 0.3 || cursorY() < s.y - 0.45)) { above += dt; if (above > 0.7) { above = 0; await moveTo(c + side * 0.26, { surfId: 'floor', gait: 'trot' }); continue; } } else above = 0;
    if (c + side * 0.26 < lo || c + side * 0.26 > hi) side = -side;
    const dir = Math.sign(v) || 1, tx = clamp(c + side * 0.26, lo, hi), d = tx - D.x, on = D.posture === 'move';
    if (Math.abs(d) > (on ? 0.02 : D.posture === 'stand' ? 0.1 : 0.22) || (moving && on)) {
      still = 0;
      if (D.under && D.posture === 'lie') { await k.walkLeg(tx, 0.01, 'walk'); continue; }
      const pace = moving ? Math.abs(v) + 2 * d * dir : Math.abs(d) * 1.6, g = pace > 0.85 ? 'run' : pace > 0.3 ? 'trot' : 'walk';
      if (!on) { await get('stand'); D.posture = 'move'; D.gait = g; gaitAt = S.time; A.play(k.GAITS[g], { fade: 0.2, timeScale: k.TS[g] }); }
      else if (g !== D.gait && S.time - gaitAt > 0.45 && !D.crawl) { D.gait = g; gaitAt = S.time; A.play(k.GAITS[g], { fade: 0.25, timeScale: k.TS[g] }); }
      // while you walk she aims a little ahead of your side, so she keeps going instead of stopping and starting
      D.moveTarget = { x: clamp(tx + (moving && pace > 0 ? dir * 0.22 : 0), lo, hi), z: 0.01, dash: moving };
    } else if (!on) {
      still += dt;
      if (still > 0.6 && D.posture === 'stand') { await faceYou(0.9, k.face3q()); await get('sit'); }
    }
  }
  D.moveTarget = null;
}
async function waitFor(me) {
  const p = ['sit', 'lie'].includes(D.posture) ? D.posture : 'stand';
  await get(p); if (p === 'stand' && A.has('Stand')) A.play('Stand', { fade: 0.35 });
  obeyed(me);
  const t0 = S.time; me.ears = 'alert'; me.mood = { wag: 0.3 };
  while (!me.done) {
    // her eyes are on the thing itself, unlike Stay
    const it = W.props.find(q => q.type === 'treat' && !q.gone) || (me.later || S.time - t0 < 60 ? tempting() : null);
    if (it) { D.lookToy = it; me.look = Math.random() < 0.7 ? 'toy' : 'you'; } else me.look = 'you';
    await rest(me, rand(0.6, 1.6)); if (me.done) break;
    if (it && Math.random() < 0.3) A.overlay('Lick lips'); else if (it && Math.random() < 0.15) sfx.whine();
    else if (Math.random() < 0.3) { me.mood = { wag: 0.6, press: pick([0.6, -0.6]) }; await rest(me, 0.7); me.mood = { wag: 0.3, press: 0 }; }
    if (S.time - t0 > (me.later || me.tempt ? 600 : 120)) break;                    // you have forgotten: she lets it go
  }
}
// ---------- her bed ----------
function rememberBed(b) { S.settings.bedAt = +(b.x / Wm()).toFixed(4); }
function getBed() {
  let b = W.find('bed'); if (b) return b;
  const [a, z] = K.hooks.roam(), fx = S.settings.bedAt;
  let x = Number.isFinite(fx) ? fx * Wm() : a + (z - a) * 0.16;
  if (x < a || x > z) x = a + (z - a) * 0.16;                       // on the screen she is on
  b = W.spawn('bed', clamp(x, a + 0.45, z - 0.45), 0.25, 0, { surf: 'floor', grow: 0 });
  sfx.pop(); rememberBed(b); save(true); return b;
}
// on the bed she stands on its cushion
let bedX = null;
function bedLift(dt) {
  const b = W.find('bed'); let y = 0;
  if (b && !b.held && b.x !== bedX) { bedX = b.x; rememberBed(b); }          // (you put it somewhere else)
  if (b && !b.held && !D.air && !D.jump && !D.carried && !D.rag && Math.abs(b.y - D.y) < 0.03) {
    const u = Math.hypot((D.x - b.x) / (W.BED.rx + 0.1), (D.z - b.z) / (W.BED.rz + 0.12));
    y = W.BED.top * clamp((1 - u) / 0.3, 0, 1);
  }
  D.bedLift = damp(D.bedLift || 0, y, 14, dt); if (D.bedLift < 1e-4) D.bedLift = 0;
}
async function place(me) {
  for (let tries = 0; tries < 5 && !me.done; tries++) {
    const b = getBed(); D.lookToy = b; me.look = 'toy'; me.mood = { wag: 0.5 };
    await until(() => me.done || b.gone || (!b.held && b.vy === 0 && b.y - W.surfaceAt(b.x, b.y + 0.01).y < 0.01));
    if (me.done || b.gone) continue;
    const s = W.surfaceAt(b.x, b.y + 0.01), x0 = b.x, moved = () => b.gone || b.held || Math.abs(b.x - x0) > 0.05;
    const ok = await moveTo(b.x, { surfId: s.id, z: b.z, gait: Math.abs(b.x - D.x) > 0.8 || s !== k.surf() ? 'trot' : 'walk' });
    if (!ok) { me.look = 'you'; express('curious', 1.5); me.mood = { tilt: 0.6 }; await rest(me, 1.4); me.mood = { tilt: 0 }; return; }
    if (moved()) continue;
    // round once before she settles, now and then
    if (Math.random() < 0.4 && A.has('Spin')) await circle(2.4);
    await turnTo(k.face3q()); await get('lie'); sfx.sigh(); me.look = 'you'; me.mood = { wag: 0.4 }; obeyed(me);
    await rest(me, 1.5); D.lookToy = null;
    const t0 = S.time, T = rand(100, 160); me.mood = { wag: 0.1 };
    while (!me.done && !moved() && S.time - t0 < T) {
      const t1 = S.time, gap = rand(2, 5); await until(() => me.done || moved() || S.time - t1 > gap);
      const r = Math.random(); if (r < 0.3) A.flick(); else if (r < 0.45) me.look = 'cursor'; else if (r < 0.7) me.look = 'you'; else if (r < 0.8) { me.mood = { wag: 0.45 }; await rest(me, 1.4); me.mood = { wag: 0.1 }; }
      if (S.time - t0 > 25 && S.needs.energy < 0.6 && !moved()) {          // it is comfortable: she drops off
        me.look = null; me.mood = null; await posture('nap'); D.asleep = true;
        const t2 = S.time; try { await until(() => me.done || moved() || S.time - t2 > 120); } finally { D.asleep = false; }
        await posture('lie'); me.mood = { wag: 0.1 };
      }
    }
    if (!moved() || b.gone) return;
    await get('stand');                       // you are moving her bed: she gets up, watches, and goes after it
    express('curious', 1.5);
  }
}

// ---------- manners ----------
async function leaveIt(me) {
  if (D.holding) { const h = D.holding; dropHeld(0.25); D.lookToy = h; await wait(0.25); }
  const t = tempting() || W.find('food'); me.ears = 'airplane'; me.mood = { wag: 0.05 };
  if (['belly', 'glass', 'pawask', 'beg', 'eat', 'drink', 'bow', 'dead'].includes(D.posture)) await get('stand');
  const dir = t ? (D.x >= t.x ? 1 : -1) : pick([1, -1]), [lo, hi] = k.span(k.surf());
  if (t) { D.lookToy = t; me.look = 'toy'; await rest(me, 0.3); }           // one look at it, and away
  const near = t && Math.abs(t.x - D.x) < 0.45, x = clamp(D.x + dir * 0.35, lo, hi);
  if (near && ['stand', 'move', 'sit'].includes(D.posture) && Math.abs(x - D.x) > 0.1) { me.look = 'none'; await moveTo(x, { gait: 'walk', z: clamp(D.z, -0.05, 0.05) }); }
  if (t && Math.sin(D.yaw) * dir < 0.3) await turnTo(dir * 0.7);
  if (D.posture === 'stand') await get('sit');
  const away = new THREE.Vector3(D.x + dir * 1.1, D.y + 0.34, 0.8);
  D.lookPoint = away; me.look = 'point'; obeyed(me);
  const t0 = S.time;
  while (!me.done && S.time - t0 < 15) {
    D.lookPoint = away; me.look = Math.random() < 0.4 ? 'you' : 'point'; await rest(me, rand(1.2, 2.6)); if (me.done) break;
    if (t && !t.gone && Math.random() < 0.3) { D.lookToy = t; me.look = 'toy'; await rest(me, 0.28); me.look = 'point'; A.overlay('Lick lips'); await rest(me, 0.8); }     // a peek
    else if (Math.random() < 0.3) A.flick();
  }
  D.cool.toy = D.cool.fetch = S.time; me.later = null;            // and it is forgotten for now
}
async function dropIt(me) {
  if (D.holding) {
    const it = D.holding; me.look = 'none';
    if (['stand', 'move'].includes(D.posture)) { await get('stand'); A.play('Eat', { fade: 0.25 }); D.posture = 'eat'; await wait(0.3); }
    dropHeld(it.type === 'rope' ? 0 : 0.15); await wait(0.15); await get(D.posture === 'eat' ? 'stand' : D.posture);
    obeyed(me); D.lookToy = it; me.look = 'toy'; me.ears = 'alert'; await rest(me, 0.6);
    me.look = 'you'; me.mood = { wag: 0.7 }; await rest(me, 5);
    D.cool.toy = D.cool.fetch = S.time;
    return;
  }
  // nothing in her mouth: what do you mean?
  me.look = 'you'; me.ears = 'curious'; const s = pick([0.75, -0.75]);
  me.mood = { tilt: s }; await rest(me, 1.2); me.mood = { tilt: -s }; await rest(me, 0.9); me.mood = { tilt: 0 }; await rest(me, 0.6);
}
async function off(me) {
  if (!k.surf().floor) {
    const s = k.surf(), left = D.x - s.x0 < s.x1 - D.x, x = clamp(left ? s.x0 - 0.45 : s.x1 + 0.45, W.floor.x0 + 0.3, W.floor.x1 - 0.3);
    if (!(await moveTo(x, { surfId: 'floor', gait: 'trot' })) && !k.surf().floor) { K.fallOff(); return; }      // too high for her usual hops: straight down
  } else if (D.z > 0.45 || D.posture === 'glass') { await get('stand'); await moveTo(D.x, { z: 0.02, gait: 'trot' }); }
  else if (W.find('bed') && D.bedLift > 0.005) { const b = W.find('bed'), [lo, hi] = k.span(W.floor); await moveTo(b.x + 0.75 < hi ? b.x + 0.75 : Math.max(lo, b.x - 0.75), { gait: 'walk', z: 0.02 }); }
  else return dropConfused(me);
  await faceYou(); await get('sit'); await hold(me, rand(8, 12));
}
async function dropConfused(me) { me.look = 'you'; me.ears = 'curious'; me.mood = { tilt: pick([0.7, -0.7]) }; await rest(me, 1.4); me.mood = { tilt: 0 }; await rest(me, 0.5); }
async function quiet(me) {
  S.quietUntil = S.time + QUIET_FOR; A.overlays.Boof?.stop(); sfx.pant(false);
  me.look = 'you'; me.ears = 'airplane'; me.mood = { wag: 0.15 };
  if (!['sit', 'lie', 'stand'].includes(D.posture)) await get('stand');
  await rest(me, 0.35); sfx.huff(); A.nudge(); obeyed(me);
  await rest(me, 3);
}

// ---------- attention ----------
async function watchMe(me) {
  const yawTo = () => clamp(Math.atan2(cursorX() - D.x, GLASS() * 0.5), -1.3, 1.3);
  const sit = D.posture !== 'lie'; me.ears = 'alert'; me.look = 'cursor'; me.mood = { wag: 0.25 };
  if (['stand', 'move'].includes(D.posture)) await turnTo(yawTo() * 0.7);
  if (sit) await get('sit');
  obeyed(me); const t0 = S.time;
  while (!me.done && S.time - t0 < 15) {
    await rest(me, 0.25);
    // the cursor went round behind her: she turns with it
    if (Math.abs(angDiff(D.yaw, Math.atan2(cursorX() - D.x, GLASS() * 0.5))) > 1.15 && Math.abs(angDiff(D.yaw, yawTo())) > 0.4) { await get('stand'); await turnTo(yawTo() * 0.8); await get('sit'); }
  }
}
async function speak(me) {
  if (D.holding) dropHeld(0.2);
  if (!['sit', 'stand', 'lie'].includes(D.posture)) await get('sit');
  await faceYou(); me.look = 'you'; me.ears = 'alert'; me.mood = { wag: 0.6 };
  if (S.settings.barks === 'off') K.hooks.toast('Her barks are switched off in Settings.');
  await wait(0.1);
  K.bark('asked', 1, () => A.overlay('Boof'));          // (with barks off she still mouths it)
  obeyed(me); await wait(1.1);
  await hold(me, rand(5, 8));
}
async function paw(me, clip) {
  if (D.holding) dropHeld(0.2);
  await offGlass(); await faceYou(0.6, k.face3q() * 0.5); await get('sit');
  me.look = 'you'; me.ears = 'alert'; me.mood = { wag: 0.6 };
  obeyed(me); await once(clip, 'sit', 0.2);
  await hold(me, rand(6, 9));
}

// ---------- tricks ----------
async function rollOver(me) {
  if (D.holding) dropHeld(0.2);
  await offGlass(); if (D.posture === 'belly') await get('lie'); await k.turnSideOn(); await get('lie');
  me.look = 'none'; obeyed(me); await once('Roll over', 'lie');
  me.look = 'you'; me.mood = { wag: 0.8 }; await rest(me, 1.2); await hold(me, rand(6, 9));
}
// one turn to her left on the spot; the Spin clip steps a quarter turn each time round
async function circle(T) {
  await get('stand'); D.posture = 'move';
  const own = A.has('Spin'), y0 = D.yaw, t0 = S.time;
  A.play(own ? 'Spin' : 'Trot', { fade: 0.15, timeScale: own ? 4 * A.clips.Spin.duration / T / ((A.mixer && A.mixer.timeScale) || 1) : 0.9 });
  await until(() => { const u = clamp((S.time - t0) / T, 0, 1), e = u < 0.12 ? u * u / 0.24 : u > 0.88 ? 0.88 - (1 - u) ** 2 / 0.24 : u - 0.06; D.yaw = y0 + e / 0.88 * Math.PI * 2; return u >= 1; });
  D.yaw = y0; A.play('Idle', { fade: 0.25 }); D.posture = 'stand';
}
async function spin(me) {
  await offGlass(); await get('stand'); me.look = 'none'; me.mood = { wag: 0.5 };
  await circle(1.45);
  me.look = 'you'; await faceYou(); me.mood = { wag: 1 }; express('soft', 1.5); obeyed(me); await rest(me, 1.6);
}
async function playDead(me) {
  if (D.holding) dropHeld(0.1);
  await offGlass();
  if (D.posture !== 'dead') { await get('stand'); await turnTo(-1.22); express('airplane', 0.8); }        // this way round you see her face and paws
  me.look = 'none'; me.mood = { wag: 0, eyes: 0 };
  await get('dead');
  me.ears = 'droop'; me.mood = { wag: 0, eyes: 1 }; obeyed(me);
  const t0 = S.time;
  while (!me.done && S.time - t0 < 60) {
    await rest(me, rand(3, 6)); if (me.done) break;
    // is anybody looking?  one eye opens, the tail gives her away, and she is dead again
    me.mood = { wag: 0, eyes: 0.25 }; A.flick(0, 0.8); await rest(me, rand(0.5, 0.9));
    if (Math.random() < 0.6) { me.mood = { wag: 0.35, eyes: 0.4 }; await rest(me, 0.7); }
    me.mood = { wag: 0, eyes: 1 };
  }
  if (me.done) return;                        // (OK: free() gets her up)
  me.mood = { wag: 0.8, eyes: 0 }; await get('stand'); await once('Shake off', 'stand');
}
async function beg(me) { await offGlass(); await faceYou(); await get('beg'); me.look = 'you'; me.ears = 'alert'; me.mood = { wag: 0.7 }; obeyed(me); await rest(me, 8); await get('sit'); await hold(me, 5); }
async function bow(me) { await get('stand'); await faceYou(1.2, k.face3q()); await get('bow'); me.look = 'you'; me.ears = 'alert'; me.mood = { wag: 1, wiggle: 0.4 }; obeyed(me); await rest(me, 3); me.mood = { wag: 1, wiggle: 0 }; await get('stand'); await rest(me, 1); }

// ---------- fetch ----------
async function fetch(me) {
  if (D.holding && D.holding.type !== 'ball') dropHeld(0.2);
  let ball = W.find('ball');
  if (!ball) {                                // none out: one is tossed from your cursor
    const x = cursorX(), dir = x < Wm() / 2 ? 1 : -1;
    ball = W.spawn('ball', x, clamp(cursorY(), D.y + 0.7, D.y + 1.3), 0); ball.vx = dir * rand(0.9, 1.7); ball.vy = 0.8; sfx.pop(); S.stats.throws++;
  }
  for (let n = 0; n < 40 && !me.done && !ball.gone; n++) {
    me.look = 'toy'; D.lookToy = ball; me.ears = 'alert'; me.mood = { wag: 0.8 };
    if (ball.held === 'user') { if (!['stand', 'sit'].includes(D.posture)) await get('stand'); await until(() => me.done || ball.gone || ball.held !== 'user'); continue; }
    if (D.holding !== ball && !(await grab(ball))) { if (ball.gone || me.done) break; if (n > 3 && ball.rest) return dropConfused(me); await wait(0.2); continue; }
    // back to you with it
    me.look = null; me.ears = 'soft';
    const c = cursorX(), side = D.x < c ? -1 : 1;
    const ok = await moveTo(k.openX(W.floor, clamp(c + side * 0.2, 0.35, Wm() - 0.35)), { surfId: 'floor', gait: Math.abs(c - D.x) > 1 ? 'run' : 'trot', z: 0.01 });
    if (!ok) return;
    if (D.holding !== ball) continue;
    A.play('Eat', { fade: 0.22 }); D.posture = 'eat'; await wait(0.3); dropHeld(0.12); await wait(0.12); await get('stand');
    me.ok = false; obeyed(me); S.needs.fun = clamp(S.needs.fun + 0.08, 0, 1); S.needs.energy = clamp(S.needs.energy - 0.004, 0, 1);
    await until(() => ball.rest || ball.held || ball.gone);
    // a step back, a bow at it, and a look from the ball to you: again?
    if (!ball.held) { const bx = clamp(D.x + side * 0.22, 0.25, Wm() - 0.25); await moveTo(bx, { gait: 'walk', z: 0.01 }); await turnTo(-side * 0.9); }
    if (!ball.held && Math.random() < 0.6) { await get('bow'); me.mood = { wag: 1 }; await rest(me, 1); await get('stand'); }
    const t0 = S.time, idle = () => ball.rest && !ball.held && !ball.gone;
    me.mood = { wag: 0.7 };
    while (!me.done && idle() && S.time - t0 < 25) {
      me.look = me.look === 'toy' ? 'you' : 'toy'; D.lookToy = ball; const t1 = S.time, T = rand(0.7, 1.6);
      await until(() => me.done || !idle() || S.time - t1 > T);
      if (S.time - t0 > 9 && D.posture === 'stand' && idle()) await get('sit');
    }
    if (idle()) return;                       // that was the last one
  }
}
async function grab(ball) {
  if (!ball.rest && !ball.held && S.settings.catch !== false && D.posture !== 'sit' && await k.catchFly(ball)) return true;
  // off after it while it is still rolling
  const t0 = S.time; await until(() => ball.gone || ball.held || ball.rest || S.time - t0 > 0.5);
  if (!ball.rest && !ball.gone && !ball.held) { await get('stand'); await moveTo(clamp(ball.x + ball.vx * 0.35, 0.3, Wm() - 0.3), { surfId: 'floor', gait: 'run', z: 0.01 }); }
  await until(() => ball.gone || ball.held || ball.rest || S.time - t0 > 6);
  if (ball.gone || ball.held) return D.holding === ball;
  const s = W.surfaceAt(ball.x, ball.y), side = ball.x > D.x ? 1 : -1, [lo, hi] = k.span(s);
  const ok = await moveTo(clamp(ball.x - side * 0.17, lo, hi), { surfId: s.id, gait: Math.abs(ball.x - D.x) > 0.8 ? 'run' : 'trot', z: s.floor ? 0.01 : 0 });
  if (!ok || ball.gone || ball.held || Math.abs(ball.x - D.x) > 0.35 || Math.abs(ball.y - (D.y + ball.r)) > 0.12) return false;
  if (Math.sin(D.yaw) * (ball.x - D.x) < 0) await turnTo(k.sideYaw(Math.sign(ball.x - D.x)));
  await get('eat'); await wait(0.25);
  if (ball.gone || ball.held) { await get('stand'); return false; }
  k.pickUp(ball); await get('stand');
  return true;
}
export const _dbg = () => (act ? { id: act.id, done: act.done, later: !!act.later, look: act.look } : null);
