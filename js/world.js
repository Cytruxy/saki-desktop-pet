// The tank: the floor (top of the taskbar), window tops Saki can stand on, props, and paw prints on the glass.
import * as THREE from 'three';
import { S, MODEL, LIFT_PX, wx, wy, Wm, Hm, clamp, rand, damp, log } from './state.js';
import { makeMapper, screenRects } from './desk.js';

export const floor = { id: 'floor', hwnd: 0, y: 0, x0: 0, x1: 10, floor: true };
S.surfaces = [floor];
export const winRects = new Map();           // hwnd -> {x0,y0,x1,y1} in CSS px (last snapshot)
export let fullscreenHere = false;
export let fullscreenWin = null;
export let front = null;                     // the app window you are working in: { h, x0, y0, x1, y1 } in page px
export const events = [];                    // what just changed among the windows, for her to notice: { x, y } in page px
let lastFg = null;
const SKIP_CLASS = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'NotifyIconOverflowWindow',
  'Windows.UI.Core.CoreWindow', 'TopLevelWindowForOverflowXamlIsland', 'XamlExplorerHostIslandWindow', 'ForegroundStaging', 'MultitaskingViewFrame']);

// With the overlay over several screens the floor is the bottom of the screens that reach the overlay's bottom,
// and a screen that ends higher up (one stacked above another) gets a ledge along its bottom edge to stand on.
export let ledges = [];
export function syncFloor() {
  floor.x0 = 0; floor.x1 = Wm(); floor.y = 0;
  ledges = [];
  if (S.mode === 'desktop' && S.spanned && S.win) {
    let lo = Infinity, hi = -Infinity;
    for (const r of screenRects()) {
      const bottom = r.y + r.h;
      if (bottom >= S.H - 4) { lo = Math.min(lo, r.x); hi = Math.max(hi, r.x + r.w); }
      else if (r.w > 0.6 * S.ppm) ledges.push({ id: `scr${r.id}:0`, hwnd: -1, y: (S.H - bottom) / S.ppm, x0: wx(r.x) + 0.02, x1: wx(r.x + r.w) - 0.02, title: r.label || 'screen', screen: true });
    }
    if (hi > lo) { floor.x0 = wx(lo); floor.x1 = wx(hi); }
  }
  S.surfaces = [floor, ...ledges, ...(S.surfaces || []).filter(s => !s.floor && !s.screen)];
}

// Low windows she crawls under and windows standing on the floor she can slip behind (see findZones).
// Each: { kind: 'crawl' | 'hide', surf, hwnd, x0, x1 (m), gap (m), rect (page px: what hides her while she is there) }
export let zones = [];
export let fullscreenDisp = null;            // the screen whose front window is a full-screen app, whichever screen that is
let demo = [];                               // practice windows in the browser preview, page px: { h, x0, y0, x1, y1, title }
export const demoWindows = () => demo;
export function setDemoWindows(list) { demo = list || []; return S.mode !== 'desktop' ? build(demo.map(w => ({ fl: 0, cls: 'demo', ...w }))) : null; }

export function ingestWindows(snap) {
  if (!S.display) return { moved: new Map() };
  const map = makeMapper(snap);
  const wins = [];
  fullscreenHere = false; fullscreenWin = null; fullscreenDisp = null;
  const fgNew = snap.fg !== lastFg;
  if (fgNew) {
    lastFg = snap.fg;
    const f = snap.wins.find(w => w[0] === snap.fg);
    log('foreground', f ? [f[0], f[7], f[5], ...map.toCss(f[1], f[2]).map(Math.round), ...map.toCss(f[3], f[4]).map(Math.round)] : snap.fg);
  }
  for (const w of snap.wins) {
    const [h, L, T, R, B, fl, title, cls] = w;
    if (fl & 1) continue;
    if (SKIP_CLASS.has(cls) || (fl & 128)) continue;                       // (128: the mouse goes right through it, an on-screen display or a dimmer)
    const [x0, y0] = map.toCss(L, T), [x1, y1] = map.toCss(R, B, L + 2, T + 2);
    const coversUs = Math.abs(x0) < 12 && Math.abs(y0) < 12 && Math.abs(x1 - S.W) < 12 && Math.abs(y1 - S.H) < 12;
    // right after you press on Saki, the window in front that covers this screen is ours: remember it
    // (only an always-on-top or see-through window: a maximised app under her is not her overlay)
    if ((fl & 32) && (fl & (8 | 64)) && !(fl & 2) && coversUs && performance.now() - S.lastTouch < 2500 && S.ownHwnd !== h) { S.ownHwnd = h; log('learned own window', h, cls, fl); }
    // our own overlay (and anything sized exactly like it, always on top)
    if (h === S.ownHwnd || ((fl & 8) && coversUs) || ((fl & 8) && title === document.title)) continue;
    // a full-screen app (game, video) in front: not a maximized window, not a topmost overlay
    if ((fl & 32) && !(fl & 2) && !(fl & 8) && !(fl & 64)) {   // not maximized, not topmost, not a layered (see-through) window
      const mon = map.monOf(L + 2, T + 2);
      if (mon && L <= mon.m.L && T <= mon.m.T && R >= mon.m.R && B >= mon.m.B) {
        fullscreenDisp = mon.d.id;
        if (mon.d.id === S.display.id) { fullscreenHere = true; fullscreenWin = [h, cls, fl, Math.round(x0), Math.round(y0), Math.round(x1), Math.round(y1)]; }
      }
    }
    // a see-through window stretched over a whole screen is an overlay, not something to stand on or hide behind
    if ((fl & 64) && !(fl & 2) && !(fl & 32)) { const mon = map.monOf(L + 2, T + 2); if (mon && L <= mon.m.L && T <= mon.m.T && R >= mon.m.R && B >= mon.m.B) continue; }
    wins.push({ h, x0, y0, x1, y1, fl, title, cls });
  }
  const f = wins.find(w => w.h === snap.fg && w.title && !(w.fl & 4));
  if (snap.fg !== S.ownHwnd) front = f ? { h: f.h, x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1 } : null;
  if (f && (fgNew || !winRects.has(f.h)) && winRects.size) events.push({ x: (f.x0 + f.x1) / 2, y: f.y0 + 20 });
  if (events.length > 4) events.shift();
  return build(wins);
}
// windows (front to back, page px) -> the ledges on their top edges, and the zones under and behind them
function build(wins) {
  const moved = new Map();
  const segs = [];
  const minW = 0.3 * S.ppm, headroom = MODEL.height * 1.03 * S.ppm;      // room for all of her, standing, between the edge and the top of the screen
  const rects = screenRects();
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    const prev = winRects.get(w.h);
    if (prev && (prev.x0 !== w.x0 || prev.y0 !== w.y0)) moved.set(w.h, { dx: w.x0 - prev.x0, dy: w.y0 - prev.y0 });
    if (!w.title || (w.fl & 4) || (w.fl & 2)) continue;
    const y = w.y0;
    // only where she would be on a screen standing there: the edge itself, and the room over it for her body
    // (a window at the very top of a screen with no screen above it would have her standing out of sight)
    let iv = onScreen(onScreen([[w.x0 + 6, w.x1 - 6]], y + 24, rects), y - headroom, rects);
    for (let j = 0; j < i && iv.length; j++) {
      const o = wins[j];
      if (o.y0 <= y + 1 && o.y1 >= y - 1) iv = subtract(iv, o.x0, o.x1);
    }
    // something hangs right above the edge, too low even to crawl under
    for (let j = 0; j < wins.length && iv.length; j++) {
      const o = wins[j]; if (j === i || (o.fl & 2)) continue;
      const lowGap = (S.settings.crawl === false ? 0.15 : CRAWL_MIN) * S.ppm;
      if (o.y1 > y - lowGap && o.y0 < y && o.y1 < y - 1 && (j < i || o.y1 <= y)) iv = subtract(iv, o.x0 + 30, o.x1 - 30);
    }
    iv.forEach(([a, b], k) => { if (b - a >= minW) segs.push({ id: `${w.h}:${k}`, hwnd: w.h, y: wy(y), x0: wx(a), x1: wx(b), title: w.title }); });
  }
  winRects.clear();
  for (const w of wins) winRects.set(w.h, { x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 });
  syncFloor();
  S.surfaces = S.settings.windows ? [floor, ...ledges, ...segs] : [floor, ...ledges];
  zones = S.settings.windows && S.settings.crawl !== false ? findZones(wins, S.surfaces) : [];
  return { moved };
}
// Nothing is known about the windows any more (the watcher stopped, or "windows" was switched off): no window ledges,
// nothing to crawl under, and no full-screen app to step aside for (unless the watcher is still telling us: keepFs).
export function noWindows(keepFs = false) {
  if (!keepFs) { fullscreenHere = false; fullscreenWin = null; fullscreenDisp = null; }
  winRects.clear(); zones = [];
  syncFloor(); S.surfaces = [floor, ...ledges];
}
export const CRAWL_MIN = 0.12;               // a gap lower than this is too tight even on her belly
// For each surface: windows whose lower edge hangs lower than she stands (she crawls under), and, on the floor,
// windows that stand on it (she can slip behind one and come out the other side).
function findZones(wins, surfs) {
  const out = [], ppm = S.ppm, low = MODEL.height * 1.05 * ppm, tight = CRAWL_MIN * ppm;
  for (const s of surfs) {
    const sy = S.H - LIFT_PX - s.y * ppm, a = s.x0 * ppm, b = s.x1 * ppm;      // the surface in page px
    for (let i = 0; i < wins.length; i++) {
      const w = wins[i];
      if (w.h === s.hwnd || (w.fl & 2) || (w.fl & 4) || !w.title) continue;    // its own window; a maximised window is the backdrop
      if (w.x1 <= a + 4 || w.x0 >= b - 4 || w.y0 > sy - low) continue;
      const gap = sy - w.y1;
      const kind = gap >= tight && gap < low ? 'crawl' : (s.floor || s.screen) && gap < tight && w.y0 < sy - 0.6 * ppm ? 'hide' : null;
      if (!kind) continue;
      // the part of it that shows there: not behind a window in front of it
      const yl = kind === 'crawl' ? w.y1 - 2 : sy - 4;
      let iv = [[Math.max(a, w.x0), Math.min(b, w.x1)]];
      for (let j = 0; j < i && iv.length; j++) { const o = wins[j]; if (o.y0 < yl && o.y1 > yl) iv = subtract(iv, o.x0, o.x1); }
      for (const [p, q] of iv) {
        if (q - p < (kind === 'crawl' ? 0.1 : 0.5) * ppm) continue;
        // to slip behind it she needs the whole window, edge to edge, and not so wide that she is gone for long
        if (kind === 'hide' && (q - p > 2 * ppm || p > w.x0 + 2 || q < w.x1 - 2)) continue;
        out.push({ kind, surf: s.id, hwnd: w.h, x0: wx(p), x1: wx(q), gap: Math.max(0, gap) / ppm, rect: { x0: w.x0, y0: w.y0, x1: w.x1, y1: kind === 'crawl' ? w.y1 : Math.max(w.y1, sy + 60) } });
      }
    }
  }
  return out;
}
export function zoneAt(surfId, x, kind = 'crawl', m = 0) { for (const z of zones) if (z.kind === kind && z.surf === surfId && x >= z.x0 - m && x <= z.x1 + m) return z; return null; }
// the parts of the stretches iv ([a, b] in page px) where a point at height y is on some screen
function onScreen(iv, y, rects) {
  const out = [];
  for (const [a, b] of iv) for (const r of rects) {
    if (y < r.y || y >= r.y + r.h) continue;
    const p = Math.max(a, r.x), q = Math.min(b, r.x + r.w);
    if (q > p) out.push([p, q]);
  }
  out.sort((m, n) => m[0] - n[0]);
  const merged = [];
  for (const v of out) { const l = merged[merged.length - 1]; if (l && v[0] <= l[1] + 1) l[1] = Math.max(l[1], v[1]); else merged.push(v); }
  return merged;
}
function subtract(iv, a, b) {
  const out = [];
  for (const [p, q] of iv) {
    if (b <= p || a >= q) { out.push([p, q]); continue; }
    if (a > p) out.push([p, a]);
    if (b < q) out.push([b, q]);
  }
  return out;
}
export function surfaceById(id) { return S.surfaces.find(s => s.id === id); }
export function surfaceAt(x, maxY = Infinity, margin = 0.02) {
  // highest surface under x that is at or below maxY
  let best = floor;
  for (const s of S.surfaces) if (!s.floor && x >= s.x0 - margin && x <= s.x1 + margin && s.y <= maxY + 1e-6 && s.y > best.y) best = s;
  return best;
}

// ---------- props ----------
export const props = [];
let scene3 = null;
export function initWorld(scene) { scene3 = scene; }

function tennisTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#cfe33c'; g.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,200' : '120,140,20'},${Math.random() * 0.25})`; g.fillRect(Math.random() * 256, Math.random() * 128, 1.5, 1.5); }
  g.strokeStyle = '#f4f6ea'; g.lineWidth = 6; g.lineCap = 'round';
  for (const off of [0, Math.PI]) {
    g.beginPath();
    for (let i = 0; i <= 128; i++) { const lam = i / 128 * Math.PI * 2; const phi = 0.62 * Math.sin(2 * lam + off); const X = lam / (Math.PI * 2) * 256, Y = 64 - phi / (Math.PI / 2) * 64; i ? g.lineTo(X, Y) : g.moveTo(X, Y); }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function bowlMesh(color) {
  const pts = [[0, 0], [0.078, 0], [0.09, 0.008], [0.094, 0.04], [0.09, 0.046], [0.08, 0.045], [0.071, 0.014], [0, 0.012]].map(p => new THREE.Vector2(p[0], p[1]));
  const g = new THREE.LatheGeometry(pts, 48);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.05 }));
  m.castShadow = true;
  const inner = new THREE.Mesh(new THREE.CircleGeometry(0.07, 40), new THREE.MeshStandardMaterial({ color: 0xf1ebe0, roughness: 0.4 }));
  inner.rotation.x = -Math.PI / 2; inner.position.y = 0.0125; m.add(inner);
  return m;
}
// her bed: an oval cushion with a padded rim that is open at the front. Its top gives under her: she lies BED.top up.
export const BED = { rx: 0.4, rz: 0.24, top: 0.022 };
function bedMesh() {
  const g = new THREE.Group(), shell = new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.95 }), pad = new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 1 });
  const add = (geo, mat, y = 0) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.castShadow = m.receiveShadow = true; g.add(m); return m; };
  const oval = (pts) => { const q = new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), 56); q.scale(BED.rx, 1, BED.rz); q.computeVertexNormals(); return q; };
  add(oval([[0, 0], [0.97, 0], [1, 0.008], [0.99, 0.02], [0.93, 0.024]]), shell);
  add(oval([[0.93, 0.02], [0.86, 0.031], [0.6, 0.03], [0.3, 0.027], [0, 0.026]]), pad);
  // the rim: round the back and both ends, thinner toward the opening
  const N = 60, K = 12, a0 = -0.62, a1 = Math.PI + 0.62, pos = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N, a = a0 + (a1 - a0) * u, r = 0.012 + 0.03 * Math.min(1, Math.sin(Math.PI * u) * 1.6) ** 0.7 * (i === 0 || i === N ? 0 : 1);
    const cx = Math.cos(a) * (BED.rx - 0.03), cz = -Math.sin(a) * (BED.rz - 0.03), nx = Math.cos(a), nz = -Math.sin(a);
    for (let k = 0; k <= K; k++) { const t = k / K * Math.PI * 2; pos.push(cx + nx * r * Math.cos(t), 0.018 + r * (0.75 + Math.sin(t)), cz + nz * r * Math.cos(t)); }
    if (i < N) for (let k = 0; k < K; k++) { const p = i * (K + 1) + k, q = p + K + 1; idx.push(p, p + 1, q, q, p + 1, q + 1); }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  shell.side = THREE.DoubleSide; add(geo, shell);
  return g;
}
// a tug rope: a short chain of points (see stepRope) skinned by one small tube, with a knot near each end
export const ROPE = { n: 14, len: 0.5, r: 0.0105, sides: 6, stretch: 0.2 };
// the squeaky snake: a longer, fatter plush body on the same rope physics (she tugs, carries and shakes it the same way)
export const SNAKE = { n: 18, len: 0.68, r: 0.0165 };
function ropeTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const cols = ['#efe2c6', '#3f7fbf', '#efe2c6', '#d4553e'];
  for (let i = -8; i < 16; i++) { g.fillStyle = cols[(i + 8) % 4]; g.beginPath(); g.moveTo(i * 8, 0); g.lineTo(i * 8 + 8, 0); g.lineTo(i * 8 + 8 + 64, 64); g.lineTo(i * 8 + 64, 64); g.fill(); }
  for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,250,235' : '60,40,25'},${Math.random() * 0.16})`; g.fillRect(Math.random() * 64, Math.random() * 64, 2, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function snakeTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#4caf50'; g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#f2d34f'; g.fillRect(0, 24, 128, 16);                              // a yellow belly stripe
  g.fillStyle = '#2e7d32';
  for (let i = 0; i < 8; i++) { const x = i * 16 + 8; g.beginPath(); g.moveTo(x, 50); g.lineTo(x + 7, 57); g.lineTo(x, 64); g.lineTo(x - 7, 57); g.fill(); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 7, 7); g.lineTo(x, 14); g.lineTo(x - 7, 7); g.fill(); }
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,240' : '20,50,20'},${Math.random() * 0.12})`; g.fillRect(Math.random() * 128, Math.random() * 64, 2, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function snakeHead(mat) {
  const g = new THREE.Group();
  const sph = new THREE.SphereGeometry(1, 20, 14);
  const add = (m, x, y, z, sx, sy, sz) => { const o = new THREE.Mesh(sph, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.castShadow = true; g.add(o); return o; };
  const eye = new THREE.MeshStandardMaterial({ color: 0xfafaf5, roughness: 0.4 }), pupil = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.3 }), red = new THREE.MeshStandardMaterial({ color: 0xd8302a, roughness: 0.8 });
  add(mat, 0.012, 0, 0, 0.034, 0.024, 0.027);                                         // the head, a little flattened, along +x
  for (const z of [-1, 1]) { add(eye, 0.022, 0.014, z * 0.013, 0.0085, 0.0085, 0.0085); add(pupil, 0.029, 0.016, z * 0.0155, 0.004, 0.0045, 0.004); }
  const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.002, 0.006), red); tongue.position.set(0.054, -0.006, 0); g.add(tongue);
  for (const z of [-1, 1]) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.002, 0.004), red); f.position.set(0.071, -0.006, z * 0.003); f.rotation.y = z * 0.5; g.add(f); }
  return g;
}
function ropeMesh(p) {
  const n = p.n, rings = 2 * n - 1, sides = p.snake ? 10 : ROPE.sides, per = sides + 1;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(rings * per * 3), nrm = new Float32Array(rings * per * 3), uv = new Float32Array(rings * per * 2), idx = [];
  for (let j = 0; j < rings; j++) for (let k = 0; k < per; k++) {
    uv[(j * per + k) * 2] = j / (rings - 1) * (p.snake ? 4 : 9); uv[(j * per + k) * 2 + 1] = k / sides;
    if (j < rings - 1 && k < sides) { const a = j * per + k, b = a + per; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const mat = new THREE.MeshStandardMaterial({ map: p.snake ? snakeTexture() : ropeTexture(), roughness: p.snake ? 0.85 : 0.95 });
  const tube = new THREE.Mesh(geo, mat); tube.castShadow = true; tube.frustumCulled = false;
  if (p.snake) {
    const head = snakeHead(new THREE.MeshStandardMaterial({ color: 0x4caf50, roughness: 0.85 }));
    const tip = new THREE.Mesh(new THREE.SphereGeometry(p.r * 0.38, 10, 8), mat); tip.castShadow = true;
    p.knots = [head, tip];
  } else {
    const kg = new THREE.SphereGeometry(0.019, 12, 8);
    p.knots = [new THREE.Mesh(kg, mat), new THREE.Mesh(kg, mat)];
    for (const k of p.knots) { k.castShadow = true; k.scale.set(1, 0.82, 1); }
  }
  p.tube = tube; p.ring = new Float32Array(rings * 3);
  return tube;
}
export function layRope(p, x, y, z) {
  const n = p.n, seg = p.len / (n - 1);
  for (let i = 0; i < n; i++) { p.pts[i * 2] = x + (i - (n - 1) / 2) * seg; p.pts[i * 2 + 1] = y; }
  p.old.set(p.pts); p.vel.fill(0); p.z0 = p.z1 = z; p.x = p.cx = x; p.y = p.cy = y; p.z = z; p.rest = false; p.still = 0;
}
// a plush squeaky toy
function squeakerMesh(p) {
  const body = new THREE.MeshStandardMaterial({ color: 0x35b3a4, roughness: 0.8 }), pale = new THREE.MeshStandardMaterial({ color: 0xf6ead2, roughness: 0.85 }), dark = new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: 0.5 });
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = true; g.add(m); return m; };
  const sph = new THREE.SphereGeometry(1, 20, 14);
  add(sph, body, 0, 0, 0, 0.036, 0.029, 0.03);
  add(sph, pale, 0.017, -0.004, 0, 0.022, 0.02, 0.024);
  add(sph, dark, 0.038, -0.002, 0, 0.0042, 0.0038, 0.0042);
  for (const sz of [-1, 1]) { add(sph, body, 0.012, 0.026, sz * 0.015, 0.0085, 0.0085, 0.006); add(sph, dark, 0.03, 0.007, sz * 0.012, 0.0028, 0.0032, 0.0028); add(sph, pale, -0.004, -0.026, sz * 0.014, 0.009, 0.005, 0.007); }
  return g;
}
export function spawn(type, x, y, z, extra = {}) {
  const p = { type, x, y, z, vx: 0, vy: 0, rest: false, held: null, born: S.time, amount: 1, gone: false, ...extra };
  const grp = new THREE.Group();
  if (type === 'ball') {
    p.r = 0.034;
    const m = new THREE.Mesh(new THREE.SphereGeometry(p.r, 32, 18), new THREE.MeshStandardMaterial({ map: tennisTexture(), roughness: 0.9 }));
    m.castShadow = true; grp.add(m); p.spin = m;
  } else if (type === 'food' || type === 'water') {
    p.r = 0.095;
    grp.add(bowlMesh(type === 'food' ? 0xc0503a : 0x3d78b0));
    if (type === 'food') {
      const N = 70; const geo = new THREE.DodecahedronGeometry(0.0095, 0);
      const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.85 }), N);
      const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), Sc = new THREE.Vector3();
      for (let i = 0; i < N; i++) {
        const a = Math.random() * Math.PI * 2, rr = Math.sqrt(Math.random()) * 0.06, h = 0.018 + (1 - rr / 0.06) * 0.022 * Math.random() + (i / N) * 0.014;
        V.set(Math.cos(a) * rr, h, Math.sin(a) * rr); Q.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, 0)); Sc.setScalar(0.8 + Math.random() * 0.5);
        inst.setMatrixAt(i, M.compose(V, Q, Sc));
        inst.setColorAt(i, new THREE.Color().setHSL(0.07 + Math.random() * 0.02, 0.5, 0.26 + Math.random() * 0.1));
      }
      inst.castShadow = true; grp.add(inst); p.kibble = inst; p.kibbleN = N;
    } else {
      const w = new THREE.Mesh(new THREE.CircleGeometry(0.072, 40), new THREE.MeshStandardMaterial({ color: 0x8fc3e6, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.82 }));
      w.rotation.x = -Math.PI / 2; w.position.y = 0.036; grp.add(w); p.water = w;
    }
  } else if (type === 'bed') {
    p.r = BED.rx; grp.add(bedMesh());
  } else if (type === 'treat') {
    p.r = 0.022;
    const mat = new THREE.MeshStandardMaterial({ color: 0xc98d4f, roughness: 0.85 });
    const shaft = new THREE.Mesh(new THREE.CapsuleGeometry(0.0075, 0.03, 4, 10), mat); shaft.rotation.z = Math.PI / 2; grp.add(shaft);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const k = new THREE.Mesh(new THREE.SphereGeometry(0.0095, 12, 8), mat); k.position.set(sx * 0.02, 0, sz * 0.007); grp.add(k); }
    grp.traverse(o => { if (o.isMesh) o.castShadow = true; });
    p.spin = grp;
  } else if (type === 'squeaker') {
    p.r = 0.029; p.squash = 0;
    p.spin = squeakerMesh(p); grp.add(p.spin);
  } else if (type === 'rope') {
    p.snake = !!extra.snake;
    const K = p.snake ? SNAKE : ROPE;
    p.r = K.r; p.n = K.n; p.len = K.len; p.squash = 0;
    p.pts = new Float32Array(p.n * 2); p.old = new Float32Array(p.n * 2); p.vel = new Float32Array(p.n * 2);
    p.mouth = -1; p.hand = -1;                    // which point is in her mouth / under your cursor (-1: none)
    p.pinM = { x: 0, y: 0, z: 0 }; p.pinH = { x: 0, y: 0 }; p.pin = null;   // pin: fills pinM with where her mouth is, each step
    p.ext = -1; p.over = 0; p.give = 0; p.still = 0; p.grabT = 0;   // ext: metres stretched past its length between the pins (< 0: slack)
    layRope(p, x, y, z);
    grp.add(ropeMesh(p), ...p.knots);
    skinRope(p);
    p.obj = grp; scene3.add(grp); props.push(p);  // rope points are in world space: the group stays at the origin
    return p;
  }
  p.obj = grp; grp.position.set(x, y, z); scene3.add(grp);
  props.push(p);
  return p;
}
export function remove(p) {
  p.gone = true; p.obj.parent?.remove(p.obj); const i = props.indexOf(p); if (i >= 0) props.splice(i, 1);
  // give its geometry, materials and textures back to the graphics card
  p.obj.traverse(o => { if (!o.isMesh) return; o.geometry?.dispose(); for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); } if (o.isInstancedMesh) o.dispose(); });
}
// One screen at a time: what lies about on a screen stays there while she is on another one, and is back when she is
const stowed = new Map();
export function stow(id, keep) {
  const list = [];
  for (const p of props.slice()) {
    if (p === keep || p.gone) continue;
    if (p.type === 'treat' || p.held) { remove(p); continue; }
    props.splice(props.indexOf(p), 1); p.obj.parent?.remove(p.obj); list.push(p);
  }
  if (id != null) { for (const p of stowed.get(id) || []) if (!list.includes(p)) list.push(p); stowed.set(id, list); }
}
export function unstow(id) {
  const list = stowed.get(id) || []; stowed.delete(id);
  for (const p of list) {
    if (find(p.type === 'rope' && p.snake ? 'snake' : p.type)) { remove(p); continue; }      // she brought one along, or you put a new one down
    const r = p.r || 0.05; p.x = clamp(p.x, r, Wm() - r); p.surf = null; p.rest = false; p.ground = false; p.vx = 0; p.vy = 0;
    scene3.add(p.obj); props.push(p);
  }
}
export const stowedOn = (id, type) => (stowed.get(id) || []).find(p => p.type === type && !p.gone) || null;
export function find(type) { return type === 'snake' ? props.find(p => p.type === 'rope' && p.snake && !p.gone) : type === 'rope' ? props.find(p => p.type === 'rope' && !p.snake && !p.gone) : props.find(p => p.type === type && !p.gone); }

export function setKibble(p, amount) {
  p.amount = clamp(amount, 0, 1);
  if (p.kibble) p.kibble.count = Math.round(p.kibbleN * p.amount);
}
export function setWater(p, amount) {
  p.amount = clamp(amount, 0, 1);
  if (p.water) { p.water.position.y = 0.015 + 0.021 * p.amount; p.water.scale.setScalar(0.85 + 0.15 * p.amount); p.water.visible = p.amount > 0.02; }
}

// simple 2-D physics on the glass plane for the ball and dropped treats
export function updateProps(dt, onBounce) {
  const G = 8.5;
  for (const p of props) {
    if (p.gone) continue;
    if (p.type === 'rope') { stepRope(p, dt); if (p.snake && p.rest && p.squash > 0) skinRope(p); continue; }
    if (p.type === 'squeaker') {
      if (p.squash > 0) { p.squash = Math.max(0, p.squash - dt * 4.5); const q = Math.sin(Math.PI * Math.min(1, p.squash)); p.spin.scale.set(1 + 0.2 * q, 1 - 0.4 * q, 1 + 0.2 * q); }
      if (!p.held && Math.abs(p.z) > 0.03) p.z = damp(p.z, 0, 4, dt);        // dropped up at the glass, it tumbles back to where you can see and reach it
      if (p.held !== 'saki') { const z = p.spin.rotation.z; p.spin.rotation.z = p.rest || p.held ? damp(z - Math.round(z / (2 * Math.PI)) * 2 * Math.PI, 0, 9, dt) : z - p.vx * dt * 7; p.spin.rotation.y = damp(p.spin.rotation.y, p.vx < -0.05 ? Math.PI : p.vx > 0.05 ? 0 : p.spin.rotation.y, 8, dt); }
    }
    if (p.held === 'saki') continue;
    if (p.held === 'user') { p.obj.position.set(p.x, p.y, p.z); continue; }
    if (p.type === 'food' || p.type === 'water' || p.type === 'bed') {
      // bowls stay put; if their window vanished, drop to whatever is below
      const s = surfaceAt(p.x, p.y + 0.01);
      if (s.y < p.y - 0.005) { p.vy -= G * dt; p.y = Math.max(s.y, p.y + p.vy * dt); if (p.y === s.y) { onBounce?.(p, -p.vy); p.vy = 0; p.surf = s.id; } }
      else p.vy = 0;
      if (p.grow < 1) { p.grow = Math.min(1, p.grow + dt / 0.2); p.obj.scale.setScalar(0.3 + 0.7 * p.grow * (2 - p.grow)); }      // a new bowl comes in over a moment
      p.obj.position.set(p.x, p.y, p.z);
      continue;
    }
    if (p.z !== 0 && !p.rest) p.z += (0 - p.z) * Math.min(1, dt * 1.5);
    const prevY = p.y, r = p.r;
    // ground: it lies or rolls on something. rest: it has stopped there as well.
    if (p.ground || p.rest) { const s = surfaceAt(p.x, p.y - r + 0.004); if (p.y - r > s.y + 0.003) { p.ground = p.rest = false; } else { p.ground = true; p.vy = 0; } }
    if (!p.ground) p.vy -= G * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.x < r) { p.x = r; p.vx = Math.abs(p.vx) * 0.6; onBounce?.(p, Math.abs(p.vx)); }
    if (p.x > Wm() - r) { p.x = Wm() - r; p.vx = -Math.abs(p.vx) * 0.6; onBounce?.(p, Math.abs(p.vx)); }
    if (p.y > Hm() - r) { p.y = Hm() - r; p.vy = -Math.abs(p.vy) * 0.4; }
    // land on the highest surface we fell through
    const s = surfaceAt(p.x, prevY - r + 0.002);
    if (p.y - r <= s.y) {
      if (p.vy < -0.3) { onBounce?.(p, -p.vy); p.vy = -p.vy * (p.type === 'ball' ? 0.6 : p.type === 'squeaker' ? 0.32 : 0.2); p.vx *= 0.85; p.y = s.y + r; p.rest = p.ground = false; }
      else {
        p.y = s.y + r; p.vy = 0; p.ground = true; p.surf = s.id; p.vx *= Math.exp(-(p.type === 'ball' ? 1.4 : 6) * dt);
        if (Math.abs(p.vx) < 0.05) p.vx = damp(p.vx, 0, 12, dt);
        p.rest = Math.abs(p.vx) < 0.05; if (Math.abs(p.vx) < 0.004) p.vx = 0;
      }
    }
    p.obj.position.set(p.x, p.y - (p.type === 'treat' ? r - 0.009 : 0), p.z);
    if (p.spin && p.type === 'ball') p.spin.rotation.z -= p.vx / r * dt;
  }
}

// ---------- the rope ----------
// Position-based rope on the glass plane: gravity, the surfaces under it, and up to two pins: the point in
// Saki's mouth and the point under your cursor. p.ext says how far the two pins have stretched it.
const pinned = (p, i) => i === p.mouth || i === p.hand;
export function ropeEnd(p, i, out) { out.x = p.pts[i * 2]; out.y = p.pts[i * 2 + 1]; out.z = i < p.n / 2 ? p.z0 : p.z1; return out; }
// the end of the rope that nobody holds (the far end from her mouth or from your hand); -1 when both are taken
export function ropeFreeEnd(p) {
  if (p.mouth >= 0 && p.hand >= 0) return -1;
  if (p.mouth >= 0) return p.mouth < p.n / 2 ? p.n - 1 : 0;
  if (p.hand >= 0) return p.hand < p.n / 2 ? p.n - 1 : 0;
  return -1;
}
function stepRope(p, dt) {
  const n = p.n, P = p.pts, O = p.old, V = p.vel, r = p.r, seg = p.len / (n - 1);
  if (p.x !== p.cx || p.y !== p.cy) {            // carried along by its window, or rescaled: move every point
    const dx = p.x - p.cx, dy = p.y - p.cy;
    for (let i = 0; i < n; i++) { P[i * 2] += dx; P[i * 2 + 1] += dy; }
    p.cx = p.x; p.cy = p.y; p.rest = false;
  }
  const held = p.mouth >= 0 || p.hand >= 0;
  p.held = p.hand >= 0 ? 'user' : null;
  if (p.rest && !held) return;
  p.rest = false;
  if (dt <= 0) return;
  if (p.mouth >= 0 && p.pin) p.pin(p.pinM);
  // your end is pinned to the cursor, less what she has just yanked through your fingers (give), and never
  // further from her mouth than the rope can stretch: past that it slides through your hand (over)
  let hx = p.pinH.x, hy = p.pinH.y; p.over = 0;
  if (p.hand >= 0 && p.mouth >= 0) {
    const L = Math.abs(p.mouth - p.hand) * seg, dx = hx - p.pinM.x, dy = hy - p.pinM.y, d = Math.hypot(dx, dy) || 1e-6, max = L * (1 + ROPE.stretch);
    let dd = Math.max(0, d - p.give);
    if (dd > max) { p.over = dd - max; dd = max; }
    hx = p.pinM.x + dx / d * dd; hy = p.pinM.y + dy / d * dd;
    p.ext = dd - L;
  } else p.ext = -1;
  if (p.hand >= 0 && p.grabT > 0) {      // just picked up: the end comes to your cursor over a moment instead of snapping
    p.grabT -= dt; const k = Math.min(1, dt * 22);
    hx = P[p.hand * 2] + (hx - P[p.hand * 2]) * k; hy = P[p.hand * 2 + 1] + (hy - P[p.hand * 2 + 1]) * k;
  }
  // a pin that is suddenly far away (she changed screens, a long hitch): lay the rope down at the pin
  if (p.mouth >= 0 && Math.hypot(P[p.mouth * 2] - p.pinM.x, P[p.mouth * 2 + 1] - p.pinM.y) > p.len * 2.5 && p.hand < 0) { layRope(p, p.pinM.x, p.pinM.y, p.pinM.z); }
  // a rope pulled tight between the two pins hangs straight: its own weight stops mattering as the slack runs out
  const h = Math.min(dt, 0.034), G = 8.5 * (1 - 0.94 * clamp((p.ext + 0.03) / 0.04, 0, 1)), W = Wm(), H = Hm();
  O.set(P);
  for (let i = 0; i < n; i++) {
    if (pinned(p, i)) continue;
    V[i * 2 + 1] -= G * h;
    P[i * 2] += V[i * 2] * h; P[i * 2 + 1] += V[i * 2 + 1] * h;
  }
  if (p.mouth >= 0) { P[p.mouth * 2] = p.pinM.x; P[p.mouth * 2 + 1] = p.pinM.y; }
  if (p.hand >= 0) { P[p.hand * 2] = hx; P[p.hand * 2 + 1] = hy; }
  for (let it = 0; it < 24; it++) {
    for (let j = 0; j < n - 1; j++) {
      const i = it & 1 ? n - 2 - j : j, a = i * 2, b = a + 2;      // sweep one way, then the other: a taut rope comes out straight
      const dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], d = Math.hypot(dx, dy) || 1e-6;
      const wa = pinned(p, i) ? 0 : 1, wb = pinned(p, i + 1) ? 0 : 1; if (wa + wb === 0) continue;
      const k = (d - seg) / d / (wa + wb);
      P[a] += dx * k * wa; P[a + 1] += dy * k * wa; P[b] -= dx * k * wb; P[b + 1] -= dy * k * wb;
    }
  }
  let fast = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    if (!pinned(p, i)) {
      if (P[a] < r) P[a] = r; else if (P[a] > W - r) P[a] = W - r;
      if (P[a + 1] > H - r) P[a + 1] = H - r;
      const s = surfaceAt(P[a], O[a + 1] - r + 0.004);
      let grounded = false;
      if (P[a + 1] - r < s.y) { P[a + 1] = s.y + r; grounded = true; }
      V[a] = (P[a] - O[a]) / h; V[a + 1] = (P[a + 1] - O[a + 1]) / h;
      const drag = Math.exp(-(grounded ? 9 : 1.1) * h); V[a] *= drag; V[a + 1] *= grounded ? 0.5 : drag;
      const sp = V[a] * V[a] + V[a + 1] * V[a + 1];
      if (sp > 36) { const k = 6 / Math.sqrt(sp); V[a] *= k; V[a + 1] *= k; }
      if (sp > fast) fast = sp;
    } else { V[a] = 0; V[a + 1] = 0; }
    cx += P[a]; cy += P[a + 1];
  }
  p.cx = p.x = cx / n; p.cy = p.y = cy / n;
  // z: the mouth end sits at her mouth, the hand end on the glass plane; a dropped rope slides back to the walking line
  const zm = p.mouth >= 0 ? p.pinM.z : null, zh = p.hand >= 0 ? 0 : null;
  const lowM = p.mouth >= 0 && p.mouth < n / 2, lowH = p.hand >= 0 && p.hand < n / 2;
  const t0 = lowM ? zm : lowH ? zh : (zm ?? zh ?? 0), t1 = (p.mouth >= 0 && !lowM) ? zm : (p.hand >= 0 && !lowH) ? zh : (zm ?? zh ?? 0);
  const zr = held ? 10 : 4;
  p.z0 = damp(p.z0, t0, zr, h); p.z1 = damp(p.z1, t1, zr, h); p.z = (p.z0 + p.z1) / 2;
  if (!held && fast < 0.0009 && Math.abs(p.z) < 0.03) { p.still += dt; if (p.still > 0.5) { p.rest = true; p.surf = surfaceAt(p.x, p.y + 0.02).id; V.fill(0); } } else p.still = 0;
  skinRope(p);
}
function skinRope(p) {
  const n = p.n, P = p.pts, R = p.ring, rings = 2 * n - 1, sides = p.snake ? 10 : ROPE.sides, per = sides + 1;
  for (let j = 0; j < rings; j++) {
    const i = j >> 1, z = p.z0 + (p.z1 - p.z0) * (j / (rings - 1));
    if (j & 1) {   // a smooth point between two rope points
      const a = Math.max(0, i - 1) * 2, b = i * 2, c = (i + 1) * 2, d = Math.min(n - 1, i + 2) * 2;
      R[j * 3] = (-P[a] + 9 * P[b] + 9 * P[c] - P[d]) / 16; R[j * 3 + 1] = (-P[a + 1] + 9 * P[b + 1] + 9 * P[c + 1] - P[d + 1]) / 16;
    } else { R[j * 3] = P[i * 2]; R[j * 3 + 1] = P[i * 2 + 1]; }
    R[j * 3 + 2] = z;
  }
  const pos = p.tube.geometry.attributes.position.array, nrm = p.tube.geometry.attributes.normal.array;
  for (let j = 0; j < rings; j++) {
    const a = Math.max(0, j - 1) * 3, b = Math.min(rings - 1, j + 1) * 3;
    let tx = R[b] - R[a], ty = R[b + 1] - R[a + 1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    // rope: frayed ends; snake: full behind the head, tapering to a thin tail, plumped by a squeeze
    const u = j / (rings - 1);
    const rad = p.snake ? p.r * (0.72 + 0.4 * Math.sin(Math.PI * Math.min(1, u * 3.2 + 0.25)) * (1 - u) + 0.28 * (1 - u)) * (1 + 0.25 * (p.squash || 0) * (1 - u)) * (u > 0.93 ? 1 - (u - 0.93) * 8 : 1)
                       : p.r * (j < 2 || j > rings - 3 ? 1.5 : 1);
    for (let k = 0; k < per; k++) {
      const th = k / sides * Math.PI * 2, c = Math.cos(th), s = Math.sin(th), o = (j * per + k) * 3;
      const nx = -ty * c, ny = tx * c, nz = s;
      nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
      pos[o] = R[j * 3] + nx * rad; pos[o + 1] = R[j * 3 + 1] + ny * rad; pos[o + 2] = R[j * 3 + 2] + nz * rad;
    }
  }
  p.tube.geometry.attributes.position.needsUpdate = true; p.tube.geometry.attributes.normal.needsUpdate = true;
  if (p.snake) {
    // the head sits on the first point, facing away along the body; the tail tip closes the last point
    const dx = P[0] - P[2], dy = P[1] - P[3], a = Math.atan2(dy, dx);
    p.knots[0].position.set(P[0], P[1], p.z0); p.knots[0].rotation.set(0, 0, a);
    const s = 1 + 0.18 * (p.squash || 0); p.knots[0].scale.set(s, 1 / Math.sqrt(s), s);
    p.knots[1].position.set(P[(n - 1) * 2], P[(n - 1) * 2 + 1], p.z1);
    if (p.squash > 0) p.squash = Math.max(0, p.squash - 0.06);
  } else { p.knots[0].position.set(P[2], P[3], p.z0 + (p.z1 - p.z0) / (n - 1)); p.knots[1].position.set(P[(n - 2) * 2], P[(n - 2) * 2 + 1], p.z1 - (p.z1 - p.z0) / (n - 1)); }
}

// ---------- paw prints on the glass ----------
const prints = [];
let gctx = null, gcan = null, glassOn = true;
export function initGlass(canvas) { gcan = canvas; gctx = canvas.getContext('2d'); }
export function stampPaw(x, y, scale = 1, nose = false) {
  prints.push({ x, y, s: scale, t: performance.now(), rot: rand(-0.3, 0.3), nose });
  if (prints.length > 24) prints.shift();
}
export function drawGlass() {
  if (!gctx) return false;
  const now = performance.now();
  for (let i = prints.length - 1; i >= 0; i--) if (now - prints[i].t > 9000) prints.splice(i, 1);
  if (!prints.length) { if (glassOn) { glassOn = false; gcan.style.display = 'none'; gcan.width = gcan.height = 1; } return false; }
  // the canvas is only as big as the prints on it, on a 64 px grid
  const dpr = Math.min(devicePixelRatio || 1, 2);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of prints) { const r = 26 * p.s; x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); }
  x0 = Math.floor(x0 / 64) * 64; y0 = Math.floor(y0 / 64) * 64;
  const v = { x: x0, y: y0, w: Math.max(64, Math.ceil((x1 - x0) / 64) * 64), h: Math.max(64, Math.ceil((y1 - y0) / 64) * 64) };
  const st = gcan.style, L = v.x + 'px', T = v.y + 'px', W = v.w + 'px', H = v.h + 'px';
  if (!glassOn) { glassOn = true; st.display = 'block'; }
  if (st.left !== L || st.top !== T || st.width !== W || st.height !== H) { st.left = L; st.top = T; st.width = W; st.height = H; st.right = st.bottom = 'auto'; }
  if (gcan.width !== Math.round(v.w * dpr) || gcan.height !== Math.round(v.h * dpr)) { gcan.width = Math.round(v.w * dpr); gcan.height = Math.round(v.h * dpr); }
  gctx.setTransform(dpr, 0, 0, dpr, -v.x * dpr, -v.y * dpr);
  gctx.clearRect(v.x, v.y, v.w, v.h);
  for (let i = prints.length - 1; i >= 0; i--) {
    const p = prints[i], age = (now - p.t) / 1000;
    if (age > 9) { prints.splice(i, 1); continue; }
    const a = 0.2 * Math.min(1, age * 6) * (1 - age / 9);
    gctx.save(); gctx.translate(p.x, p.y); gctx.rotate(p.rot); gctx.scale(p.s, p.s);
    gctx.fillStyle = `rgba(235,240,245,${a})`; gctx.shadowColor = `rgba(255,255,255,${a})`; gctx.shadowBlur = 6;
    if (p.nose) { gctx.beginPath(); gctx.ellipse(0, 0, 9, 6, 0, 0, 7); gctx.fill(); }
    else {
      gctx.beginPath(); gctx.ellipse(0, 6, 9, 7.5, 0, 0, 7); gctx.fill();
      for (const [dx, dy, r] of [[-9, -5, 3.6], [-3.5, -10, 3.8], [3.5, -10, 3.8], [9, -5, 3.6]]) { gctx.beginPath(); gctx.ellipse(dx, dy, r, r * 1.25, dx * 0.04, 0, 7); gctx.fill(); }
    }
    gctx.restore();
  }
  return prints.length > 0;
}
