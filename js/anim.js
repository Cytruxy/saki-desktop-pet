// Animation: a base layer of body clips with crossfades, additive face overlays (yawn, lick, sneeze, boof),
// and a live procedural layer on top: looking at things, ears, tail, eyelids, carrying toys, and the small
// body overlays play needs (head shakes in tug, a nose nudge, a rear-end wiggle, leaning into a hand).
import * as THREE from 'three';
import { damp, clamp, MODEL } from './state.js';

// Ear expressions, as total angles in radians over the three ear bones: [forward, outward, swivel] for the
// left and the right ear (forward < 0 lays the ear back; swivel > 0 turns its opening out to the side).
// Everything she does names one of these and the ear springs follow it.
export const EARS = {
  neutral: [0, 0, 0, 0, 0, 0],
  alert: [0.34, -0.15, -0.14, 0.34, -0.15, -0.14],       // straight up and forward: a squeak, a treat, the cursor coming close
  curious: [0.3, -0.1, -0.1, 0.1, 0.14, 0.3],            // one forward, one out to the side
  soft: [-0.3, 0.2, 0.1, -0.3, 0.2, 0.1],                // content, carried, running
  airplane: [-0.5, 0.62, 0.32, -0.5, 0.62, 0.32],        // back and out: petted, greeting, submissive, guilty
  pinned: [-0.92, 0.22, 0.16, -0.92, 0.22, 0.16],        // flat back: straining in tug
  droop: [-0.2, 0.44, 0.12, -0.2, 0.44, 0.12],           // sleepy or sad
  listenL: [0.06, 0.3, 0.6, 0.24, -0.1, -0.08],          // the left ear swivels toward a sound
  listenR: [0.24, -0.1, -0.08, 0.06, 0.3, 0.6],
};
const EAR_K = [[175, 125, 88], [150, 112, 80]], EAR_Z = [[0.42, 0.5, 0.56], [0.39, 0.48, 0.53]];   // spring stiffness / damping ratio: left, right x base, mid, tip
const EAR_SHARE = [0.6, 0.28, 0.12], EAR_SHARE_FWD = [0.36, 0.4, 0.24];   // how a pose is spread from base to tip; a perk forward comes more from the tip, so the base stays on her head

const ONESHOT = new Set(['Roll to back', 'Roll off back', 'Roll over', 'Rear up', 'Give paw', 'Stretch', 'Shake off', 'Jump', 'Land', 'Bark', 'Pounce', 'Hop', 'Look back']);

// A model may lack a clip (Saki v1 has none of the newer ones). play() then uses the first of these it does have,
// and after them Idle, then any clip at all: a missing clip never throws and never leaves her frozen.
export const FALLBACK = {
  'Crawl': ['Sniff', 'Walk'], 'Climb': ['Jump', 'Rear up'], 'Dig': ['Sniff', 'Scratch'], 'Pounce': ['Jump', 'Play bow'], 'Hop': ['Jump'],
  'Paw face': ['Scratch', 'Paw ask'], 'Look back': ['Head tilt'], 'Spin': ['Roll over', 'Happy wag'], 'Howl': ['Bark'], 'Speak': ['Bark'],
  'Run': ['Trot', 'Walk'], 'Trot': ['Run', 'Walk'], 'Walk': ['Trot', 'Run'], 'Land': ['Jump'], 'Fall': ['Carried', 'Jump'], 'Carried': ['Fall'],
  'Sit': ['Beg', 'Lie down'], 'Lie down': ['Nap', 'Sit'], 'Nap': ['Sleep side', 'Lie down'], 'Sleep side': ['Nap', 'Lie down'],
  'Belly up': ['Belly rub', 'Sleep side', 'Lie down'], 'Belly rub': ['Belly up', 'Lie down'], 'Roll to back': ['Roll over', 'Lie down'], 'Roll off back': ['Roll over'], 'Roll over': ['Lie down'],
  'Beg': ['Rear up', 'Sit'], 'Rear up': ['Beg', 'Jump'], 'At glass': ['Rear up', 'Beg', 'Sit'], 'Paw ask': ['Give paw', 'At glass', 'Sit'], 'Give paw': ['Paw ask', 'Sit'],
  'Eat': ['Sniff', 'Drink'], 'Drink': ['Sniff', 'Eat'], 'Sniff': ['Eat'], 'Play bow': ['Stretch', 'Happy wag'], 'Stretch': ['Play bow'], 'Shake off': ['Happy wag'],
  'Scratch': ['Sit'], 'Bark': ['Pant'], 'Pant': ['Happy wag'], 'Happy wag': ['Pant'], 'Head tilt': ['Idle'],
};
const SLOW = ['ears', 'wag', 'eyes', 'lean', 'tilt'], QUICK = ['shake', 'wiggle', 'press'];
const GAITS = { Walk: 1, Trot: 1, Run: 1, Crawl: 0.5 };       // clips that get the footfall bob, and how much of it
// runtime feel of a model (its registry "anim" block); these defaults are Saki v1
const FEEL = { timeScale: 1, blend: 1, stepFps: 0, bounce: 0, energy: 1 };

export class Anim {
  constructor(model) {
    this.m = model;
    // feel: timeScale = clip speed, blend = scale on cross-fade times, stepFps = stop-motion pose rate (0 = smooth),
    // bounce = extra bob on footfalls, energy = how lively she is (the brain reads anim.energy)
    const F = this.feel = { ...FEEL, ...(MODEL.anim || {}), ...(model.feel || {}) };
    for (const k of Object.keys(FEEL)) if (!Number.isFinite(+F[k])) F[k] = FEEL[k];
    F.timeScale = clamp(+F.timeScale, 0.4, 2); F.blend = clamp(+F.blend, 0, 3); F.stepFps = F.stepFps > 0 ? clamp(+F.stepFps, 4, 30) : 0; F.bounce = clamp(+F.bounce, 0, 2);
    this.energy = clamp(+F.energy, 0.3, 2);
    this.mixer = new THREE.AnimationMixer(model.root);
    this.mixer.timeScale = F.timeScale;
    this.clips = {};
    for (const c of model.clips) this.clips[c.name] = c;
    const jump = this.clips['Jump'];
    if (jump && !this.clips['Land']) this.clips['Land'] = THREE.AnimationUtils.subclip(jump, 'Land', 22, 36, 30);
    this.resolved = {};        // asked-for clip name -> the clip that plays for it
    this.actions = {};
    this.base = null; this.baseName = '';
    this.waiting = new Map();
    this.live = [];            // body clips heard now: { a, w: weight, s: weight when the running fade began }
    this.fadeU = 1; this.fadeT = 0; this.twins = new Map();
    this.mixer.addEventListener('finished', (e) => {
      const w = this.waiting.get(e.action); if (w) { this.waiting.delete(e.action); w(); }
    });
    // additive overlays
    this.overlays = {};
    for (const name of Object.keys(this.clips)) {
      if (!name.startsWith('+')) continue;
      const add = THREE.AnimationUtils.makeClipAdditive(this.clips[name].clone());
      const a = this.mixer.clipAction(add);
      a.blendMode = THREE.AdditiveAnimationBlendMode; a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = false;
      this.overlays[name.slice(1)] = a;
    }
    // procedural state
    const B = model.bones;
    this.B = B;
    this.procBones = ['neck1', 'neck2', 'head', 'ear_L', 'ear_R', 'ear2_L', 'ear2_R', 'ear3_L', 'ear3_R', 'tail1', 'tail2', 'tail3', 'tail6', 'tail7', 'tail8', 'jaw',
      'eye_L', 'eye_R', 'brow_L', 'brow_R', 'cheek_L', 'cheek_R', 'ruff', 'britch_L', 'britch_R', 'hips', 'spine1', 'spine2', 'chest'].map(n => B[n]).filter(Boolean);
    this.rest = new Map(this.procBones.map(b => [b, b.quaternion.clone()]));
    this.mixed = new Map(); this.mixedMorph = new Map();
    this.look = { yaw: 0, pitch: 0, w: 0, tYaw: 0, tPitch: 0, tW: 0 };
    this.p = { ears: 0, wag: 0, wagPh: 0, eyes: 0, blink: 0, jaw: 0, jawT: 0, lean: 0, tilt: 0, shake: 0, shakePh: 0, wiggle: 0, wigglePh: 0, press: 0 };
    this.t = { ears: 0, wag: 0, eyes: 0, lean: 0, tilt: 0, shake: 0, wiggle: 0, press: 0 };
    // ears: one target (an EARS row) and a spring per ear, per bone, per axis, so the tips lag and overshoot
    this.ear = { name: 'neutral', tgt: new Float32Array(6), lag: new Float32Array(6), x: new Float32Array(18), v: new Float32Array(18), flickT: 3, asleep: false,
                 bones: [[B.ear_L, B.ear2_L, B.ear3_L], [B.ear_R, B.ear2_R, B.ear3_R]], hp: new THREE.Vector3(), hv: new THREE.Vector3(), ha: new THREE.Vector3(), has: false, alert: 0 };
    this.nudgeT = -1;
    this.tmp = { q: new THREE.Quaternion(), e: new THREE.Euler(), v: new THREE.Vector3(), a: new THREE.Vector3(), m: new THREE.Matrix4() };
    this.nextBlink = 2;
    this.blinkT = -1;
    this.sacT = 0; this.sac = [0, 0]; this.ex = 0; this.ey = 0;
    this.sp = { has: false, prev: new THREE.Vector3(), now: new THREE.Vector3(), acc: new THREE.Vector3(), v: new THREE.Vector3(), s: new THREE.Vector3(), sv: new THREE.Vector3() };
    this.sway = new THREE.Vector3();
    // stop-motion (stepFps): the whole pose is worked out at that rate and held in between
    const sk = model.body && model.body.skeleton ? model.body.skeleton.bones : [];
    const snap = () => sk.map(b => ({ b, p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }));
    this.hold = F.stepFps > 0 ? { acc: 0, now: true, mix: snap(), out: snap() } : null;
    // footfall bob (bounce): how high each paw sits when she stands, to tell when one is off the ground
    this.paws = ['fpaw_L', 'fpaw_R', 'hpaw_L', 'hpaw_R'].map(n => B[n]).filter(Boolean);
    this.bob = { w: 0, y: 0, rest: null };
    if (F.bounce > 0 && this.paws.length) {
      model.root.updateMatrixWorld(true);
      const ry = model.root.getWorldPosition(new THREE.Vector3()).y;
      this.bob.rest = this.paws.map(b => b.getWorldPosition(new THREE.Vector3()).y - ry);
    }
  }
  // the clip that plays when `name` is asked for: itself, or the nearest thing this model has (see FALLBACK)
  clipFor(name) {
    if (name in this.resolved) return this.resolved[name];
    let c = this.clips[name] || null;
    if (!c) for (const alt of FALLBACK[name] || []) if (this.clips[alt]) { c = this.clips[alt]; break; }
    if (!c) c = this.clips['Idle'] || Object.values(this.clips).find(x => !x.name.startsWith('+')) || null;
    return (this.resolved[name] = c);
  }
  has(name) { return !!this.clips[name]; }
  action(name) {
    if (!this.actions[name]) {
      const c = this.clipFor(name); if (!c) return null;
      this.actions[name] = this.mixer.clipAction(c);     // a stand-in clip shares its action with its own name
    }
    return this.actions[name];
  }
  // play a body clip; resolves when a one-shot ends (or after the fade for loops)
  play(name, { fade = 0.35, timeScale = 1, once = ONESHOT.has(name), restart = false } = {}) {
    let a = this.action(name);
    if (!a) return Promise.resolve();
    if (this.base && this.base.getClip() === a.getClip() && !restart && !once && this.base.loop === THREE.LoopRepeat) a = this.base;
    if (a === this.base && !restart && !once) { a.timeScale = timeScale; this.baseName = name; return Promise.resolve(); }
    fade *= this.feel.blend;
    // The weights are ours, not three's fades: whatever is heard now fades from the weight it really has, so a clip
    // that starts in the middle of a fade never jumps. A loop still heard keeps its place in the clip.
    let e = this.live.find(l => l.a === a);
    if (e && (once || restart) && fade > 0 && e.w > 0.01) { a = this.twin(a); e = this.live.find(l => l.a === a); }    // the same move again: a second copy fades in over the first
    if (!e) { e = { a, w: this.live.length ? 0 : 1, s: 0 }; this.live.push(e); a.reset(); }
    else if (once || restart) a.reset();
    for (const l of this.live) l.s = l.w;
    this.fadeU = 0; this.fadeT = fade;                   // blend 0 gives a hard cut
    a.timeScale = timeScale; a.enabled = true; a.paused = false;
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = once;
    a.setEffectiveWeight(e.w); a.play();
    this.base = a; this.baseName = name;
    if (this.hold) this.hold.now = true;                 // a new move shows on the very next frame
    if (once) return new Promise(res => this.waiting.set(a, res));
    return new Promise(res => setTimeout(res, fade * 1000));
  }
  // a second action on the same clip
  twin(a) {
    let t = this.twins.get(a);
    if (!t) { const c = a.getClip().clone(); c.name = a.getClip().name; t = this.mixer.clipAction(c); this.twins.set(a, t); this.twins.set(t, a); }
    return t;
  }
  // move the weights of the running cross-fade; they always add up to 1
  updateFade(dt) {
    if (this.fadeU >= 1) return;
    this.fadeU = this.fadeT > 0 ? Math.min(1, this.fadeU + dt * this.mixer.timeScale / this.fadeT) : 1;
    const L = this.live, u = this.fadeU;
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i];
      l.w = l.a === this.base ? l.s + (1 - l.s) * u : l.s * (1 - u);
      if (l.w <= 0 && l.a !== this.base) { this.waiting.delete(l.a); l.a.stop(); L.splice(i, 1); } else l.a.setEffectiveWeight(l.w);
    }
  }
  // how much is going on, for the frame rate: 2 = the body is changing pose, 1 = ears, tail or face, 0 = only breathing
  get lively() {
    const b = this.base, P = this.p;
    if (this.fadeU < 1 || (b && b.loop === THREE.LoopOnce && !b.paused) || P.shake > 0.02 || P.wiggle > 0.02 || this.nudgeT >= 0) return 2;
    if (this.blinkT >= 0 || P.wag > 0.03 || Math.abs(P.jaw - P.jawT) > 0.01) return 1;
    for (const x of this.ear.v) if (x > 0.5 || x < -0.5) return 1;
    for (const k in this.overlays) if (this.overlays[k].isRunning()) return 1;
    return 0;
  }
  setSpeed(ts) { if (this.base) this.base.timeScale = ts; }
  // where the body clip is, in clip seconds; smooth even when the pose itself is held (stop-motion)
  baseTime() {
    if (!this.base) return 0;
    if (!this.hold) return this.base.time;
    return Math.min(this.base.time + Math.min(this.hold.acc, 1 / this.feel.stepFps) * this.base.timeScale * this.mixer.timeScale, this.base.getClip().duration);
  }
  overlay(name) {
    const a = this.overlays[name]; if (!a) return;
    a.reset(); a.setEffectiveWeight(1); a.play();
  }
  // targets for the procedural layer
  lookAt(yaw, pitch, w = 1) { this.look.tYaw = clamp(yaw, -1.2, 1.2); this.look.tPitch = clamp(pitch, -0.6, 0.7); this.look.tW = w; }
  noLook() { this.look.tW = 0; }
  mood({ ears, wag, eyes, lean, tilt, shake, wiggle, press } = {}) {
    if (ears !== undefined) this.t.ears = ears;
    if (wag !== undefined) this.t.wag = wag;
    if (eyes !== undefined) this.t.eyes = eyes;
    if (lean !== undefined) this.t.lean = lean;
    if (tilt !== undefined) this.t.tilt = tilt;
    if (shake !== undefined) this.t.shake = shake;      // head shaking side to side (a toy in her mouth)
    if (wiggle !== undefined) this.t.wiggle = wiggle;   // rear end wiggle
    if (press !== undefined) this.t.press = press;      // leaning into a hand: > 0 toward her left
  }
  blink() { this.blinkT = 0; }
  // the one ear target: an EARS name; a change of expression gives the ears a small kick so they overshoot
  ears(name) {
    const E = this.ear;
    if (name === E.name || !EARS[name]) return;
    E.name = name; E.tgt.set(EARS[name]);
    for (let s = 0; s < 2; s++) { E.v[s * 9] += (Math.random() - 0.3) * 1.6; E.v[s * 9 + 2] += (Math.random() - 0.5) * 1.2; }
  }
  // a quick twitch of one ear (or both)
  flick(side = Math.random() < 0.5 ? 0 : 1, amt = 1) {
    const v = this.ear.v, o = side * 9;
    v[o] -= 3.4 * amt; v[o + 2] += 2.6 * amt; v[o + 6] -= 2.2 * amt;
  }
  nudge() { this.nudgeT = 0; }     // one upward flick of the nose
  updateEars(dt, opts) {
    const E = this.ear, B = this.B, P = this.p, T = this.tmp;
    if (!B.ear_L || !B.ear_R) return;
    // what moves the ears besides her expression: the head's own motion (gait bounce, shakes, landings)
    let ay = 0, ax = 0;
    if (B.head && dt > 0) {
      B.head.getWorldPosition(T.v);
      if (E.has) {
        T.a.copy(T.v).sub(E.hp).divideScalar(dt);                     // head velocity
        E.ha.copy(T.a).sub(E.hv).divideScalar(dt).clampLength(0, 14); // and acceleration
        E.hv.copy(T.a);
        const m = B.head.matrixWorld.elements, il = 1 / (Math.hypot(m[0], m[1], m[2]) || 1);
        ax = (E.ha.x * m[0] + E.ha.y * m[1] + E.ha.z * m[2]) * il; ay = E.ha.y;
        if (T.a.lengthSq() > 25) { ax = 0; ay = 0; }                  // she was moved, not moving (carried across, a new screen)
      }
      E.hp.copy(T.v); E.has = true;
    }
    // idle flicks and twitches
    if (opts.flicks !== false) {
      E.flickT -= dt;
      if (E.flickT <= 0) {
        E.flickT = (2.5 + Math.random() * 6.5) * (E.asleep ? 3 : 1);
        const side = Math.random() < 0.5 ? 0 : 1;
        this.flick(side, E.asleep ? 0.45 : 0.6 + Math.random() * 0.5);
        if (!E.asleep && Math.random() < 0.3) this.flick(1 - side, 0.5);
      }
    }
    // legacy scalar from mood({ears}): > 0 back and out, < 0 perked
    const leg = P.ears, legF = leg > 0 ? -0.62 * leg : -0.36 * leg, legO = leg > 0 ? 0.42 * leg : 0.15 * leg;
    const n = this.hold ? Math.max(1, Math.ceil(dt / 0.022)) : dt > 0.022 ? 2 : 1, h = dt / n;   // long stop-motion steps are cut up, so the springs stay stable
    for (let it = 0; it < n; it++) {
      for (let s = 0; s < 2; s++) {
        const o = s * 9, side = s === 0 ? 1 : -1;
        for (let d = 0; d < 3; d++) {
          // the right ear hears about a change a moment after the left, so they are never quite in step
          const raw = E.tgt[s * 3 + d] + (d === 0 ? legF : d === 1 ? legO : 0);
          E.lag[s * 3 + d] = s === 0 ? raw : damp(E.lag[s * 3 + d], raw, 22, h);
          let tgt = E.lag[s * 3 + d];
          for (let seg = 0; seg < 3; seg++) {
            const i = o + seg * 3 + d, k = EAR_K[s][seg], c = 2 * EAR_Z[s][seg] * Math.sqrt(k);
            let f = k * (tgt - E.x[i]) - c * E.v[i];
            if (d === 0) f -= ay * (2.2 + seg * 2.4);                 // ears lay back as the head comes up, tips most
            else if (d === 1) f += side * ax * (1.2 + seg * 1.6);
            E.v[i] += f * h; E.x[i] += E.v[i] * h;
            if (E.x[i] > 1.5) { E.x[i] = 1.5; E.v[i] = 0; } else if (E.x[i] < -1.5) { E.x[i] = -1.5; E.v[i] = 0; }
            tgt = E.x[i];                                             // the next bone out chases this one
          }
        }
      }
    }
    let al = 0;
    for (let s = 0; s < 2; s++) {
      const o = s * 9, side = s === 0 ? 1 : -1, x = E.x;
      for (let seg = 0; seg < 3; seg++) {
        const b = E.bones[s][seg]; if (!b) continue;
        const i = o + seg * 3, w = EAR_SHARE[seg], wf = x[i] > 0 ? EAR_SHARE_FWD[seg] : w;
        // each bone carries its share of the pose, plus how far it trails the bone before it
        const lf = seg ? (x[i] - x[i - 3]) * 0.55 : 0, lo = seg ? (x[i + 1] - x[i - 2]) * 0.55 : 0;
        const fw = clamp(x[i] * wf + lf, -0.75, 0.5), out = clamp(x[i + 1] * w + lo, -0.3, 0.55), tw = clamp(x[i + 2] * w, -0.4, 0.5);
        T.e.set(fw, side * tw, -side * out, 'YXZ'); T.q.setFromEuler(T.e); b.quaternion.premultiply(T.q);
      }
      al += x[o];
    }
    E.alert = al * 0.5;     // > 0 ears forward: lifts the brows
  }
  update(dt, opts) {
    const H = this.hold, F = this.feel;
    if (H) {
      // stop-motion: between pose steps every bone keeps the held pose (whatever else wrote to it since)
      H.acc += dt;
      if (!H.now && H.acc + 1e-5 < 1 / F.stepFps) { for (const o of H.out) { o.b.position.copy(o.p); o.b.quaternion.copy(o.q); o.b.scale.copy(o.s); } return; }
      dt = Math.min(H.acc, 0.25); H.acc = 0; H.now = false;
      for (const o of H.mix) { o.b.position.copy(o.p); o.b.quaternion.copy(o.q); o.b.scale.copy(o.s); }
    }
    // put back exactly what the mixer wrote last frame: it only rewrites values that changed, so resetting
    // bones to rest here would leave any held pose (or a repeated value) at rest for that frame
    for (const [b, q] of this.rest) { const m = this.mixed.get(b); b.quaternion.copy(m || q); }
    for (const mesh of this.m.meshes) { const inf = mesh.morphTargetInfluences, bi = mesh.userData.blink ?? 0; if (inf && inf.length > bi) inf[bi] = this.mixedMorph.get(mesh) ?? 0; }
    this.updateFade(dt);
    this.mixer.update(dt);
    for (const [b] of this.rest) { let m = this.mixed.get(b); if (!m) { m = new THREE.Quaternion(); this.mixed.set(b, m); } m.copy(b.quaternion); }
    for (const mesh of this.m.meshes) { const inf = mesh.morphTargetInfluences, bi = mesh.userData.blink ?? 0; if (inf && inf.length > bi) this.mixedMorph.set(mesh, inf[bi]); }
    if (H) for (const o of H.mix) { o.p.copy(o.b.position); o.q.copy(o.b.quaternion); o.s.copy(o.b.scale); }
    this.updateBob(dt);
    const L = this.look, P = this.p, T = this.t;
    L.w = damp(L.w, L.tW, 5, dt);
    L.yaw = damp(L.yaw, L.tYaw, 6, dt); L.pitch = damp(L.pitch, L.tPitch, 6, dt);
    for (const k of SLOW) P[k] = damp(P[k], T[k], k === 'eyes' ? 4 : 3, dt);
    for (const k of QUICK) P[k] = damp(P[k], T[k], k === 'press' ? 3.5 : 8, dt);
    const B = this.B;
    const q = this.tmp.q, e = this.tmp.e;
    const addRot = (bone, x, y, z) => {
      if (!bone) return;
      e.set(x, y, z, 'YXZ'); q.setFromEuler(e); bone.quaternion.premultiply(q);
    };
    // body overlays for play: a rear-end wiggle, leaning into a hand, shaking a toy, a nose nudge
    if (P.wiggle > 0.01) {
      P.wigglePh += dt * 21;
      const a = 0.15 * P.wiggle * Math.sin(P.wigglePh), r = 0.05 * P.wiggle * Math.cos(P.wigglePh);
      addRot(B.hips, 0, a, r); addRot(B.spine1, 0, -a * 0.75, -r); addRot(B.spine2, 0, -a * 0.35, 0);
    }
    if (Math.abs(P.press) > 0.01) { addRot(B.spine2, 0, P.press * 0.06, -P.press * 0.07); addRot(B.chest, 0, P.press * 0.08, -P.press * 0.06); }
    let shY = 0, shZ = 0;
    if (P.shake > 0.01) {
      P.shakePh += dt * (20 + 9 * P.shake);
      shY = 0.42 * P.shake * Math.sin(P.shakePh); shZ = 0.2 * P.shake * Math.cos(P.shakePh);
      addRot(B.chest, 0, -shY * 0.2, 0); addRot(B.neck1, 0, shY * 0.3, 0); addRot(B.neck2, 0, shY * 0.3, shZ * 0.4);
    }
    let ndg = 0;
    if (this.nudgeT >= 0) { this.nudgeT += dt; const u = this.nudgeT / 0.42; ndg = u < 1 ? Math.sin(Math.PI * u) ** 2 : 0; if (u >= 1) this.nudgeT = -1; }
    if (ndg) { addRot(B.neck1, ndg * 0.16, 0, 0); addRot(B.neck2, ndg * 0.1, 0, 0); }
    const lw = L.w * (opts.lookScale ?? 1);
    if (lw > 0.001) {
      const yw = L.yaw * lw, pt = L.pitch * lw;
      addRot(B.neck1, pt * 0.25, yw * 0.25, 0);
      addRot(B.neck2, pt * 0.3, yw * 0.3, 0);
      addRot(B.head, pt * 0.45 + P.lean * 0.12 - ndg * 0.5, yw * 0.45 + shY * 0.4, P.tilt * 0.4 + shZ * 0.6 - P.press * 0.2);
    } else if (P.tilt || P.lean || ndg || shY || P.press) addRot(B.head, P.lean * 0.12 - ndg * 0.5, shY * 0.4, P.tilt * 0.4 + shZ * 0.6 - P.press * 0.2);
    // ears: springs chasing the current expression (see EARS)
    this.updateEars(dt, opts);
    // extra tail wag on top of the clip
    if (P.wag > 0.01 && (opts.wagScale ?? 1) > 0) {
      P.wagPh += dt * (6 + 9 * P.wag);
      const a = 0.5 * P.wag * (opts.wagScale ?? 1);
      addRot(B.tail1, 0, a * Math.sin(P.wagPh), 0); addRot(B.tail2, 0, a * 0.6 * Math.sin(P.wagPh - 0.6), 0); addRot(B.tail3, 0, a * 0.4 * Math.sin(P.wagPh - 1.2), 0);
    }
    // jaw (holding the ball)
    P.jaw = damp(P.jaw, P.jawT, 10, dt);
    if (P.jaw > 0.002) addRot(B.jaw, P.jaw, 0, 0);
    // eyelids: blinks + sleepy/content, never less than the clip asks for
    if (this.blinkT < 0 && opts.blinks !== false) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) { this.blinkT = 0; this.nextBlink = 2.2 + Math.random() * 4.5 + (Math.random() < 0.15 ? -2 : 0); }
    }
    let bl = 0;
    const blinkDur = H ? Math.max(0.17, 2.2 / F.stepFps) : 0.17;      // in stop-motion a blink lasts at least two pose steps, so it is never skipped
    if (this.blinkT >= 0) { this.blinkT += dt; const u = this.blinkT / blinkDur; bl = u < 1 ? Math.sin(Math.PI * u) : 0; if (u >= 1) this.blinkT = -1; }
    // eyes lead the head toward what she looks at, with small saccades
    this.sacT -= dt;
    if (this.sacT <= 0) { this.sacT = 0.5 + Math.random() * 2.4; this.sac = [(Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.08]; }
    this.ex = damp(this.ex, L.yaw * lw * 0.38 + this.sac[0], 22, dt); this.ey = damp(this.ey, L.pitch * lw * 0.3 + this.sac[1], 22, dt);
    const ex = Math.max(-0.45, Math.min(0.45, this.ex)), ey = Math.max(-0.3, Math.min(0.3, this.ey));
    addRot(B.eye_L, ey, ex, 0); addRot(B.eye_R, ey, ex, 0);
    // brows lift with attention (ears forward), settle when sleepy
    const browUp = clamp(Math.max(0, -P.ears) * 0.16 + Math.max(0, this.ear.alert) * 0.42, 0, 0.2) - Math.max(0, P.eyes) * 0.05;
    addRot(B.brow_L, -browUp, 0, browUp * 0.3); addRot(B.brow_R, -browUp, 0, -browUp * 0.3);
    // cheeks puff a little when the mouth opens (panting, barking)
    if (B.jaw) { const jo = Math.max(0, 2 * Math.acos(Math.min(1, Math.abs(B.jaw.quaternion.w)))); addRot(B.cheek_L, -jo * 0.25, 0, 0); addRot(B.cheek_R, -jo * 0.25, 0, 0); }
    // secondary motion: ruff, britches, ear tips and tail tip lag behind the body's acceleration
    const sp = this.sp, wp = this.m.root.getWorldPosition(this.tmp.v);
    if (sp.has && dt > 0) {
      const v = sp.now.copy(wp).sub(sp.prev).divideScalar(dt);
      const acc = sp.acc.copy(v).sub(sp.v).divideScalar(dt).clampLength(0, 30); sp.v.copy(v);
      const k = 90, c = 9, n = H ? Math.max(1, Math.ceil(dt / 0.034)) : 1, h = dt / n;
      for (let i = 0; i < n; i++) {
        sp.sv.addScaledVector(sp.s, -k * h).addScaledVector(sp.sv, -c * h).addScaledVector(acc, -0.018 * h * k * 0.1);
        sp.s.addScaledVector(sp.sv, h).clampLength(0, 0.35);
      }
    }
    sp.prev.copy(wp); sp.has = true;
    const sx = sp.s.x, sy = sp.s.y, sz = sp.s.z;
    addRot(B.ruff, sz * 0.8 - sy * 0.4, 0, -sx * 0.6);
    addRot(B.britch_L, sz * 0.9 - sy * 0.6, 0, -sx * 0.5); addRot(B.britch_R, sz * 0.9 - sy * 0.6, 0, -sx * 0.5);
    addRot(B.ear3_L, sz * 0.7 - sy * 0.5, 0, -sx * 0.6); addRot(B.ear3_R, sz * 0.7 - sy * 0.5, 0, -sx * 0.6);
    addRot(B.tail7, sz * 0.8, 0, -sx * 0.8); addRot(B.tail8, sz * 1.0, 0, -sx * 1.0);
    this.sway.set(sx, sy, sz).multiplyScalar(1.5);
    const lid = Math.max(bl, P.eyes);
    for (const mesh of this.m.meshes) {      // every mesh with a Blink morph; a model with none simply doesn't blink
      const inf = mesh.morphTargetInfluences, bi = mesh.userData.blink ?? 0; if (inf && inf.length > bi) inf[bi] = Math.max(inf[bi], lid);
    }
    if (H) for (const o of H.out) { o.p.copy(o.b.position); o.q.copy(o.b.quaternion); o.s.copy(o.b.scale); }
  }
  // bounce: the whole body lifts while paws are off the ground in a gait and comes down on each footfall
  updateBob(dt) {
    const bob = this.bob, root = this.m.root;
    if (!bob.rest) return;
    const g = GAITS[this.baseName] || 0;
    bob.w = damp(bob.w, g, g ? 8 : 12, dt);
    let lift = 0;
    if (bob.w > 0.002) {
      const T = this.tmp, gy = root.getWorldPosition(T.a).y;
      for (let i = 0; i < this.paws.length; i++) lift += Math.max(0, this.paws[i].getWorldPosition(T.v).y - gy - bob.rest[i] - 0.004);
      lift = Math.min(0.06, lift / this.paws.length);
    }
    bob.y = damp(bob.y, this.feel.bounce * 1.7 * lift * bob.w, 26, dt);
    if (bob.y > 1e-5 || root.position.y !== 0) root.position.y = bob.y > 1e-5 ? bob.y : 0;
  }
}
