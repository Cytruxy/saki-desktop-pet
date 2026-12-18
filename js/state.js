// Shared state for Saki's desktop life.
export const MODELS = {
  hd: { height: 0.3901, speeds: { walk: 0.152, trot: 0.543, run: 1.265 }, glassRear: 0.0137, glassSit: 0.2346,
        eatNose: [0.0, 0.038, 0.163], drinkNose: [0.0, 0.039, 0.148], mouthRest: [0.0, 0.2808, 0.2927] },
  generic: { height: 0.387, speeds: { walk: 0.152, trot: 0.543, run: 1.265 }, glassRear: 0.02, glassSit: 0.1993,
        eatNose: [0.0, 0.055, 0.203], drinkNose: [0.0, 0.053, 0.188], mouthRest: [0.0, 0.2992, 0.2893] },
  sketchfab: { height: 0.3325, speeds: { walk: 0.152, trot: 0.543, run: 1.265 }, glassRear: -0.0193, glassSit: 0.1988,
        eatNose: [0.0, 0.044, 0.079], drinkNose: [0.0, 0.051, 0.066], mouthRest: [0.0, 0.2467, 0.2313] },
  classic: { height: 0.456, speeds: { walk: 0.152, trot: 0.543, run: 1.265 }, glassRear: 0.0054, glassSit: 0.2086,
        eatNose: [0, 0.062, 0.185], drinkNose: [0, 0.063, 0.17], mouthRest: [0, 0.2976, 0.2707] },
};
export const MODEL = { ...MODELS.hd };     // set from settings.model at boot (main.js)

export const DEFAULTS = {
  size: 210,            // standing height on screen in px
  volume: 0.6,
  muted: false,
  barks: 'rare',        // off | rare | sometimes
  windows: true,        // walk and nap on windows
  follow: true,         // watch and chase the mouse
  glass: true,          // come up to the glass
  monitors: 'all',      // all | primary | <display id>
  fullscreenHide: true, // step aside for full-screen apps
  quality: 'high',      // high | balanced
  scheme: 'light',
  otherSounds: false,
  model: 'classic',          // hd (Saki HD, made from her photos) | classic (Saki v1, the first model)
  modelPick: 2,         // bumped when the default model changes, so a saved choice from an older build is reset once
  toySounds: true,      // squeaks from the squeaky toy and her soft play growls (still follow volume, mute and the bark setting)
  attention: 'sometimes', // how often she paws at the glass for attention: off | rare | sometimes
  ragdoll: true,        // when picked up she hangs and swings; let go or thrown, she tumbles, lies a moment and gets up
  barOpacity: 0.9,      // action bar opacity (0.2 to 1); it goes fully solid while the mouse is on it
  barPos: null,         // where the action bar sits: { fx, fy } as fractions of the free space (null = top centre)
  hair: 'on',   // panting, eating, sighs... (barks are separate)      // page colour scheme in the overlay: light | dark | auto
};

export const S = {
  mode: 'preview',      // preview (in a page) | setup (app window, no permission yet) | desktop (overlay)
  desk: null,           // the desktop capability, when installed
  canWindows: false,
  W: innerWidth, H: innerHeight,   // overlay size, CSS px
  ppm: 460,             // screen px per metre (set from size)
  settings: { ...DEFAULTS },
  needs: { hunger: 0.8, thirst: 0.8, energy: 0.9, affection: 0.7, fun: 0.7 },
  stats: { pets: 0, meals: 0, throws: 0, tricks: 0, since: Date.now() },
  time: 0,              // seconds since start
  surfaces: [],         // floor + window tops (see world.js)
  mouse: { x: -1, y: -1, inside: false, lastMove: 0, vx: 0, vy: 0, down: false },
  hidden: false,        // stepped aside (full-screen app) or hidden by the user
  userHidden: false,
  ownHwnd: null,        // our overlay window, learned when you click her
  lastTouch: -1e9,      // performance.now() of the last press on Saki or her UI
  display: null,        // current overlay display
  displays: [],
};

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
export const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

// world <-> screen on the glass plane (z = 0). World origin: bottom-left of the overlay; y up, metres.
export const wx = (px) => px / S.ppm;
export const LIFT_PX = 6;   // the floor sits this far above the bottom edge of the screen
export const wy = (py) => (S.H - LIFT_PX - py) / S.ppm;
export const px = (x) => x * S.ppm;
export const py = (y) => S.H - LIFT_PX - y * S.ppm;
export const Wm = () => S.W / S.ppm;
export const Hm = () => (S.H - LIFT_PX) / S.ppm;
// viewer distance and the glass plane, in metres (constant in screen pixels)
export const EYE_D = () => 2000 / S.ppm;
export const GLASS = () => 0.4 * EYE_D();

const KEY = 'saki-desktop-v1';
export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!s) return null;
    Object.assign(S.settings, s.settings || {});
    S.settings.model = 'classic';   // switch everyone to Saki HD once; the settings switch still goes back to v1
    Object.assign(S.stats, s.stats || {});
    if (s.needs) {
      Object.assign(S.needs, s.needs);
      // time away: gentle needs drift, never below a soft floor
      const hrs = clamp((Date.now() - (s.at || Date.now())) / 3.6e6, 0, 12);
      decayNeeds(hrs * 3600, true);
      S.needs.energy = clamp(S.needs.energy + hrs * 0.4, 0, 1);   // she rested while you were away
    }
    return s;
  } catch (e) { return null; }
}
let saveT = 0;
export function save(force) {
  const now = Date.now();
  if (!force && now - saveT < 5000) return;
  saveT = now;
  try { localStorage.setItem(KEY, JSON.stringify({ settings: S.settings, needs: S.needs, stats: S.stats, at: now, display: S.display?.id })); } catch (e) {}
}
// needs: 1 = content, 0 = wants it a lot. Rates per hour.
export function decayNeeds(sec, away) {
  const h = sec / 3600, n = S.needs;
  n.hunger = clamp(n.hunger - 0.2 * h, 0.08, 1);
  n.thirst = clamp(n.thirst - 0.3 * h, 0.08, 1);
  n.affection = clamp(n.affection - (away ? 0.3 : 1.1) * h, 0.1, 1);
  n.fun = clamp(n.fun - (away ? 0.2 : 0.7) * h, 0.1, 1);
}

// a small rolling event log the desktop app saves to Downloads, for diagnosing problems on a real PC
export const LOG = [];
export function log(...a) {
  const line = new Date().toTimeString().slice(0, 8) + ' ' + a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
  LOG.push(line); if (LOG.length > 300) LOG.shift(); LOG.dirty = true;
}
