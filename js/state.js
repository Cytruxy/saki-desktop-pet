// Shared state for Saki's desktop life.
import { MODEL_LIST, DEFAULT_MODEL, modelById } from './models.js';

const KEY = 'saki-desktop-v1';
// Models come from the registry (js/models.js, written by kit/register.py). MODELS: their constants by id.
export const MODELS = Object.fromEntries(MODEL_LIST.map(m => [m.id, m.consts]));
// The model in use, read from the saved settings here because the brain copies its speeds as its module loads.
// A saved model that is no longer in the registry falls back to Saki v1.
const savedModel = () => { try { return (JSON.parse(localStorage.getItem(KEY) || 'null') || {}).settings?.model; } catch (e) { return null; } };
export const ACTIVE = modelById(savedModel());
const FEEL = { label: '', timeScale: 1, blend: 1, stepFps: 0, bounce: 0, energy: 1, ...(ACTIVE.anim || {}) };
const scaled = (o, k) => Object.fromEntries(Object.entries(o).map(([g, v]) => [g, v * k]));
// MODEL: the active model's constants. Ground speeds follow the clip speed (anim.timeScale) so her feet don't slide.
// MODEL.anim is its runtime feel; MODEL.anim.energy says how lively the brain should be.
export const MODEL = { ...ACTIVE.consts, speeds: scaled(ACTIVE.consts.speeds, FEEL.timeScale), id: ACTIVE.id, anim: FEEL, look: ACTIVE.look };
// constants newer models carry and Saki v1 doesn't: estimated from her size and walk
if (!(MODEL.speeds.crawl > 0)) MODEL.speeds.crawl = MODEL.speeds.walk * 0.6;
if (!(MODEL.crawlHeight > 0)) MODEL.crawlHeight = MODEL.height * 0.84;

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
  model: DEFAULT_MODEL, // a model id from js/models.js (classic = Saki v1)
  toySounds: true,      // squeaks from the squeaky toy and her soft play growls (still follow volume, mute and the bark setting)
  attention: 'sometimes', // how often she paws at the glass for attention: off | rare | sometimes
  ragdoll: true,        // when picked up she hangs and swings; let go or thrown, she tumbles, lies a moment and gets up
  crawl: true,          // crawl under low windows and slip behind windows that stand on the floor (off: she walks past in front of them)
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

// ---------- saved state ----------
const VERSION = 2;
const num = (a, b) => (v, d) => { const n = typeof v === 'string' && v.trim() ? +v : v; return typeof n === 'number' && Number.isFinite(n) ? clamp(n, a, b) : d; };
const oneOf = (...list) => (v, d) => list.includes(v) ? v : d;
const flag = (v, d) => typeof v === 'boolean' ? v : d;
const RULES = {
  size: num(120, 380), volume: num(0, 1), barOpacity: num(0.2, 1),
  barks: oneOf('off', 'rare', 'sometimes'), attention: oneOf('off', 'rare', 'sometimes'), quality: oneOf('high', 'balanced'),
  scheme: oneOf('light', 'dark', 'auto'), hair: oneOf('on', 'off'),
  monitors: (v, d) => (typeof v === 'string' && v) || Number.isFinite(v) ? v : d,
  barPos: (v) => v && Number.isFinite(v.fx) && Number.isFinite(v.fy) ? v : null,
};
// known settings that make no sense go back to their defaults; keys this list doesn't know (newer features) are kept as they are
export function cleanSettings(o) {
  const out = o && typeof o === 'object' && !Array.isArray(o) ? { ...o } : {};
  for (const k of Object.keys(out)) {
    if (!(k in DEFAULTS) || k === 'model') continue;
    out[k] = (RULES[k] || (typeof DEFAULTS[k] === 'boolean' ? flag : (v) => v))(out[k], DEFAULTS[k]);
  }
  delete out.modelPick;                        // from older builds
  return out;
}
// bring what an older build saved up to date, one version at a time
function migrate(s) {
  if (!(s.v >= 2)) { s.props = Array.isArray(s.props) ? s.props : []; s.v = 2; }        // 2: bowls and toys are saved
  return s;
}
export function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    let s = JSON.parse(raw || 'null');
    if (!s) return null;
    if (typeof s !== 'object' || Array.isArray(s)) throw new Error('not a saved state');
    s = migrate(s);
    Object.assign(S.settings, cleanSettings(s.settings));
    S.settings.model = ACTIVE.id;                // a saved model that is gone: back to Saki v1
    for (const [k, v] of Object.entries(s.stats || {})) if (Number.isFinite(v)) S.stats[k] = v;
    if (s.needs) {
      for (const k of Object.keys(S.needs)) S.needs[k] = num(0, 1)(s.needs[k], S.needs[k]);
      // time away: gentle needs drift, never below a soft floor
      const hrs = clamp((Date.now() - (Number.isFinite(s.at) ? s.at : Date.now())) / 3.6e6, 0, 12);
      decayNeeds(hrs * 3600, true);
      S.needs.energy = clamp(S.needs.energy + hrs * 0.4, 0, 1);   // she rested while you were away
    }
    waiting = cleanProps(s.props);
    return s;
  } catch (e) {
    try { if (raw) localStorage.setItem(KEY + '-broken', raw); } catch (x) {}      // kept aside, so starting fresh loses nothing for good
    return null;
  }
}
let saveT = 0;
export function save(force) {
  const now = Date.now();
  if (!force && now - saveT < 5000) return;
  saveT = now;
  try { localStorage.setItem(KEY, JSON.stringify({ v: VERSION, settings: S.settings, needs: S.needs, stats: S.stats, at: now, display: S.display?.id, props: packProps() })); } catch (e) {}
}
// Bowls and toys: what lies about is saved with where it is across the overlay, and put back on the floor at the next start.
const KEPT = ['food', 'water', 'bed', 'ball', 'squeaker', 'rope', 'snake'];
let kept = null, waiting = [];                 // the live list of props (world.js); saved ones not put back yet
export function keepProps(list) { kept = list; }
const kind = (p) => p.type === 'rope' && p.snake ? 'snake' : p.type;
function packProps() {
  const out = [];
  for (const p of kept || []) {
    const t = kind(p); if (p.gone || !KEPT.includes(t) || out.some(q => q.type === t)) continue;
    const x = p.pts ? p.pts[0] : p.x;
    if (Number.isFinite(x)) out.push({ type: t, fx: +clamp(x / Wm(), 0, 1).toFixed(4), ...(t === 'food' || t === 'water' ? { amount: +(+p.amount || 0).toFixed(2) } : {}) });
  }
  for (const q of waiting) if (!out.some(o => o.type === q.type)) out.push(q);
  return out;
}
function cleanProps(list) {
  const out = [];
  for (const q of Array.isArray(list) ? list : []) if (q && KEPT.includes(q.type) && Number.isFinite(q.fx) && !out.some(o => o.type === q.type)) out.push({ type: q.type, fx: clamp(q.fx, 0, 1), ...(q.amount !== undefined ? { amount: num(0, 1)(q.amount, 1) } : {}) });
  return out;
}
// put the saved things back; call once, when she is loaded and the overlay has its size. W: world.js
export function restoreProps(W) {
  const list = waiting; waiting = [];
  for (const q of list) {
    if (W.find(q.type)) continue;
    const bowl = q.type === 'food' || q.type === 'water' || q.type === 'bed', m = Math.min(bowl ? 0.15 : 0.3, Wm() / 2);
    const x = clamp(q.fx * Wm(), m, Wm() - m), y = bowl ? 0 : 0.04;
    const p = W.spawn(q.type === 'snake' ? 'rope' : q.type, x, y, bowl ? -0.05 : 0, { surf: 'floor', ...(q.type === 'snake' ? { snake: true } : {}) });
    if (q.type === 'food') W.setKibble(p, q.amount ?? 1); else if (q.type === 'water') W.setWater(p, q.amount ?? 1);
  }
  return list.length;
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
