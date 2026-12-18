// Saki on your desktop: start-up, the overlay, input (pet, pick up, throw), windows she can stand on, and the frame loop.
import * as THREE from 'three';
import { S, MODEL, MODELS, load, save, clamp, wx, wy, Wm, Hm, GLASS, rand, LOG, log, px as pxOf, py as pyOf } from './state.js';
import * as desk from './desk.js';
import { initRenderer, resize, updateCamera, placeLights, placeShadow, loadSaki, renderer, scene, camera, toScreen, updateHair } from './render.js';
import { Anim } from './anim.js';
import { initRagdoll, updateRagdoll, ragActive, R as RAG } from './ragdoll.js';
import * as W from './world.js';
import { initAudio, sfx, setVolume } from './audio.js';
import * as K from './saki.js';
import { initUI, showBar, hideBar, toggleBar, barShown, barMoving, updateBar, bubble, updateBubble, toast, uiHitAt, openSettings, paintSettings, UI } from './ui.js';

const $ = (id) => document.getElementById(id);
// errors seen while running, kept for the diagnostics file so a silent failure on a real PC can be traced
const ERRS = (window.__errs = window.__errs || []);
const noteErr = (where, e) => { try { ERRS.push(where + ': ' + String(e && (e.stack || e.message) || e).slice(0, 400)); if (ERRS.length > 30) ERRS.shift(); } catch (x) {} };
addEventListener('error', (e) => noteErr('error', e.error || e.message));
addEventListener('unhandledrejection', (e) => noteErr('rejection', e.reason));
const saved = load();
S.settings.model = 'classic'; Object.assign(MODEL, MODELS.classic);
S.ppm = S.settings.size / MODEL.height;
const canvas = $('c');
const D = K.D;
let anim = null, model = null, group = null, heldTreat = null;
const PREVIEW_FLOOR = 22;

let modelReadyResolve; const modelReady = new Promise(r => modelReadyResolve = r);
function measure() {
  if (S.mode === 'preview' || S.mode === 'setup') { S.W = innerWidth; S.H = innerHeight - PREVIEW_FLOOR; }
  else { S.W = innerWidth; S.H = innerHeight; }
  if (renderer) { updateView(true); resize(); }
  W.syncFloor();
}
// ---------- the drawn part of the overlay ----------
// Over several screens, Saki's canvas covers only the screen she is on, and the next one too as she nears it,
// so she crosses the bezel in one piece while the rest of the overlay costs nothing to draw.
let viewKey = '', forceDraw = false;
function updateView(force = false) {
  if (S.mode !== 'desktop' || !S.spanned) { if (S.view) { S.view = null; viewKey = ''; if (renderer) { resize(); forceDraw = true; } } return; }
  const rects = desk.screenRects(); if (!rects.length) return;
  const sz = S.settings.size, sx = pxOf(D.x), sy = pyOf(D.y);
  const pts = [[sx, sy - sz * 0.45, sz * 1.7, sz * 1.25]];                 // [x, y, reach x, reach y] in page px
  for (const p of W.props) if (!p.gone && Number.isFinite(p.x)) pts.push([pxOf(p.x), pyOf(p.y || 0), sz * 0.7, sz * 0.7]);
  const cur = new Set(viewKey.split(','));
  const near = (r, k) => pts.some(([x, y, mx, my]) => x + mx * k > r.x && x - mx * k < r.x + r.w && y + my * k > r.y && y - my * k < r.y + r.h);
  let set = rects.filter(r => near(r, 1) || (cur.has(String(r.id)) && near(r, 1.35)));
  if (!set.length) set = [desk.screenAt(sx, sy, rects)];
  const key = set.map(r => String(r.id)).sort().join(',');
  if (key === viewKey && !force) return;
  viewKey = key;
  const x0 = Math.max(0, Math.floor(Math.min(...set.map(r => r.x)))), y0 = Math.max(0, Math.floor(Math.min(...set.map(r => r.y))));
  const x1 = Math.min(S.W, Math.ceil(Math.max(...set.map(r => r.x + r.w)))), y1 = Math.min(S.H, Math.ceil(Math.max(...set.map(r => r.y + r.h))));
  S.view = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  if (renderer) { resize(); forceDraw = true; }
}
// the screen under Saki (in page px), the stretch of floor along it, and the other screens she can walk to
const floorScreens = () => desk.screenRects().filter(r => r.y + r.h >= S.H - 4);
function screenUnderSaki() { const fs = D.surf === 'floor' || !D.surf ? floorScreens() : desk.screenRects(); return desk.screenAt(pxOf(D.x), pyOf(D.y) - 20, fs.length ? fs : undefined); }
function roam() {
  if (!S.spanned) return [0, Wm()];
  const r = desk.screenAt(pxOf(D.x), S.H - 10, floorScreens()) ; return r ? [wx(r.x), wx(r.x + r.w)] : [0, Wm()];
}
function otherScreens() {
  if (!S.spanned) return [];
  const [a, b] = roam();
  return floorScreens().map(r => [wx(r.x), wx(r.x + r.w)]).filter(([c, d]) => Math.abs(c - a) > 0.1)
    .sort((p, q) => Math.min(Math.abs(p[0] - b), Math.abs(p[1] - a)) - Math.min(Math.abs(q[0] - b), Math.abs(q[1] - a)));
}
let underAt = 0;
function trackScreen() {           // which screen she is on: saved for next time, and used for full-screen apps
  if (!S.spanned || S.time - underAt < 0.5) return; underAt = S.time;
  const r = screenUnderSaki(), d = r && desk.displayById(r.id);
  if (d && d.id !== S.display?.id) { S.display = d; log('now on screen', d.label, d.id); }
}
addEventListener('resize', () => { measure(); D.x = clamp(D.x, -0.3, Wm() + 0.3); });

// ---------- boot ----------
async function boot() {
  S.mode = 'loading';
  measure();
  initRenderer(canvas);
  W.initWorld(scene); W.initGlass($('glass'));
  group = new THREE.Group(); scene.add(group);
  detect().catch(e => { console.warn('detect', e); noteErr('detect', e); writeDiagnostics('detect failed'); });      // set up the overlay (click-through) while she loads
  try {
    const { default: b64 } = await import('./model_v1.js');
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    model = await loadSaki(bin.buffer, './furmask.png');
  }
  catch (e) { $('load').textContent = 'Saki could not load on this device.'; console.error(e); noteErr('load', e); writeDiagnostics('load failed'); return; }
  group.add(model.root);
  anim = new Anim(model);
  model.root.updateMatrixWorld(true);
  const mouthLocal = new THREE.Vector3(...MODEL.mouthRest).applyMatrix4(model.bones.jaw.matrixWorld.clone().invert());
  K.attach(anim, model, group, mouthLocal);
  if (initRagdoll(model, group)) {
    RAG.onLand = (impact) => { if (impact > 1.2) sfx.thump(); log('ragdoll landed', impact.toFixed(2)); };
    RAG.onUp = (x, yaw) => K.ragGetUp(x, yaw);
  }
  K.hooks.bubble = bubble; K.hooks.toast = toast; K.hooks.switchDisplay = switchDisplay; K.hooks.roam = roam; K.hooks.otherScreens = otherScreens;
  anim.play('Idle', { fade: 0 });
  D.x = clamp(Wm() * 0.32, 0.4, Wm() - 0.4); D.y = 0; D.z = 0.04; D.yaw = Math.PI / 2 - 0.5;
  updateCamera(D.x, 0, 0, true);
  initUI({ action, trick: doTrick, size: setSize, volume: setVolume, setting: onSetting, hide: () => setHidden(true), escape: cancelTreat });
  try { await renderer.compileAsync(scene, camera); } catch (e) {}
  $('load').remove();
  requestAnimationFrame(frame);
  K.brain();
  window.__saki = { S, K, D, anim, W, model, step, setSize: (px) => setSize(px), render: () => { updateHair(model, S.time, anim.sway); renderer.render(scene, camera); }, toast, action, doTrick, onMove };
  window.__toScreen = (v) => toScreen(v).slice(0, 2);
  window.__ready = true;
  modelReadyResolve();
}

async function detect() {
  const d = await desk.getDesktop();
  S.desk = d;
  writeDiagnostics('boot');                        // first sign of life in the installed app
  const m = await desk.detectMode(d);
  if (m.mode === 'desktop') return enterDesktop(m.perms);
  document.documentElement.classList.add('preview');
  if (m.mode === 'setup') { S.mode = 'setup'; measure(); $('head').hidden = true; modelReady.then(showCard); return; }
  // in a browser or the Claude app: offer to install
  S.mode = 'preview'; measure();
  modelReady.then(() => showBar());
  const btn = $('install');
  const offer = (st) => {
    if (st === 'available' || (st === 'installed' && d?.install?.open)) {
      btn.hidden = false; btn.textContent = st === 'installed' ? 'Open Saki' : 'Install on desktop';
      btn.onclick = () => d.install[st === 'installed' ? 'open' : 'request']().then(r => { if (r === 'installed') offer('installed'); }).catch(() => {});
      $('headSub').textContent = st === 'installed' ? 'Saki is installed. Open her app to let her out on your desktop.' : 'Install her as a desktop app and she\'ll live on top of your windows.';
    } else $('headSub').textContent = window.claude ? 'Open this in the Claude desktop app to install Saki on your desktop. Here she lives in this page.' : 'Saki lives in this page: pet her, feed her, throw her toys, or pick her up.';
  };
  offer(m.install);
}

function showCard() {
  $('card').classList.add('on');
  $('letOut').onclick = async () => {
    initAudio();
    let st = {};
    try { st = await S.desk.permissions.request(desk.PERMS); } catch (e) { $('cardNote').textContent = 'Something stopped the permission prompt. Try again in a moment.'; return; }
    if (st.overlay !== 'granted') {
      $('cardNote').textContent = 'Saki needs "float on top" to live on your desktop. You can allow it from the app\'s Permissions.';
      return;
    }
    $('card').classList.remove('on');
    document.documentElement.classList.remove('preview');
    enterDesktop(st);
  };
}

async function enterDesktop(perms) {
  let r;
  try { r = await desk.applyOverlay(S.desk); } catch (e) { modelReady.then(() => toast('Saki could not float on top: ' + (e.message || e))); return; }
  if (r === 'reloading') return;
  if (r === 'next_open') { document.documentElement.classList.add('preview'); S.mode = 'setup'; measure(); $('cardT').textContent = 'Almost there'; $('card').querySelector('p').textContent = 'Close Saki\'s app and open it again to let her out.'; $('card').classList.add('on'); $('letOut').hidden = true; return; }
  // transparent and click-through first, before anything else can go wrong
  S.mode = 'desktop';
  document.documentElement.classList.remove('preview');
  document.documentElement.classList.add('desk');
  applyScheme();
  $('card').classList.remove('on'); hideBar(true);
  desk.setInteractive(false);
  try { await desk.initDisplays(saved?.display); } catch (e) { console.warn('displays', e); noteErr('displays', e); }
  measure(); placedWA = JSON.stringify(desk.wantedWin());
  desk.setInteractive(false);
  S.canWindows = perms['full-access'] === 'granted';
  try { if (S.canWindows && S.settings.windows) desk.startWindowWatch(onSnap, () => { S.canWindows = false; }); } catch (e) {}
  try { setupTray(); } catch (e) { noteErr('tray', e); }
  try { setupShortcut(); } catch (e) { noteErr('shortcut', e); }
  setInterval(checkDisplays, 4000);
  setTimeout(() => writeDiagnostics('start'), 1500); setTimeout(() => writeDiagnostics('running 10 s'), 10000);
  log('desktop mode', 'size', innerWidth, innerHeight, devicePixelRatio, 'display', S.display?.id);
  await modelReady;
  setIcons();
  showBar();                                    // her action bar: docked at the top (or where you last moved it)
  // she trots in from the side of the screen
  // on the screen she was on last time; over several screens she trots in from beside it
  const home = S.spanned && S.display ? desk.dispCss(S.display) : null;
  const hx = home && home.y + home.h >= S.H - 4 ? wx(home.x) : 0, hw = home && home.y + home.h >= S.H - 4 ? wx(home.w) : Wm();
  D.surf = 'floor'; D.x = hx - 0.32; D.z = 0.05; D.y = 0; D.yaw = Math.PI / 2 - 0.12;
  updateView(true);
  updateCamera(hx + 0.2, 0, 0, true);
  const away = saved?.at ? (Date.now() - saved.at) / 1000 : 0;      // seconds since she was last on your screen
  K.interrupt(async () => { await K.moveTo(hx + hw * rand(0.25, 0.45), { gait: 'trot', z: 0.01 }); if (away > D.awayAfter) return K.greet(); await K.posture('sit'); D.lookMode = 'you'; await K.wait(2); D.lookMode = 'auto'; }, 'arrive');
  if (!saved || !saved.settings?.barSeen) { S.settings.barSeen = true; setTimeout(() => toast('Her action bar stays at the top. Drag its dotted handle to move it; set its opacity in Settings.', 7000), 2500); }
}

// A page whose light/dark scheme differs from the window around it gets painted on an opaque backdrop.
// Default to light; the tray menu can switch it while we find what this computer's Claude window uses.
const SCHEMES = { light: 'only light', dark: 'only dark', auto: 'light dark' };
function applyScheme() {
  const v = SCHEMES[S.settings.scheme || 'light'] || 'only light';
  document.documentElement.style.colorScheme = v;
  document.body.style.colorScheme = v;
}
// a small report of what the app sees, saved to Downloads, so problems can be diagnosed without guessing
async function writeDiagnostics(tag = 'start') {
  const d = S.desk; if (!d?.fs) return;
  const r = document.documentElement, cs = getComputedStyle(r), bs = getComputedStyle(document.body);
  let opts = null, perms = null, gl = null;
  try { opts = await d.window.getOptions(); } catch (e) { opts = String(e.message || e); }
  try { perms = await d.permissions.state(); } catch (e) { perms = String(e.message || e); }
  try { const c = renderer.getContext(); gl = c.getContextAttributes(); const x = c.getExtension('WEBGL_debug_renderer_info'); if (x) gl.renderer = c.getParameter(x.UNMASKED_RENDERER_WEBGL); } catch (e) {}
  const info = {
    tag, at: new Date().toString(), build: 'saki-span-1', model: S.settings.model, mode: S.mode, errors: ERRS.slice(),
    href: location.href, referrer: document.referrer, ancestors: [...(location.ancestorOrigins || [])],
    inIframe: window.top !== window, dataTheme: r.getAttribute('data-theme'), schemeSetting: S.settings.scheme || 'light',
    colorScheme: cs.colorScheme, prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
    htmlBg: cs.backgroundColor + ' ' + cs.backgroundImage, bodyBg: bs.backgroundColor + ' ' + bs.backgroundImage,
    windowOptions: opts, permissions: perms, glAttributes: gl,
    size: [innerWidth, innerHeight, devicePixelRatio], displays: S.displays.map(x => ({ id: x.id, label: x.label, bounds: x.bounds, workArea: x.workArea, scale: x.scaleFactor })),
    display: S.display?.id, canWindows: S.canWindows, spanned: !!S.spanned, win: S.win, view: S.view,
  };
  try { await d.fs.writeFile('~/Downloads/saki-diagnostics.txt', JSON.stringify(info, null, 2), 'utf8'); } catch (e) { console.warn('diag', e); }
}

let placedWA = '';
async function checkDisplays() {
  if (D.carried || replacing) return;
  await desk.refreshDisplays();
  if (!S.display) return;
  const wa = JSON.stringify(desk.wantedWin());
  if (!placedWA) { placedWA = wa; return; }
  if (wa !== placedWA) { placedWA = wa; log('displays changed', wa); await replaceWindow(); }
}
// screens were added, removed or rearranged (or the screens setting changed): cover them again, keeping
// Saki where she is on her screen
let replacing = false;
async function replaceWindow(prefer) {
  replacing = true;
  try {
    const old = S.win ? { ...S.win } : null, oz = S.win ? S.W / S.win.width : 1;
    const keep = prefer || S.display;
    for (const p of W.props.slice()) if (p !== D.holding) W.remove(p);
    await desk.placeWindow(keep && S.displays.find(d => d.id === keep.id));
    placedWA = JSON.stringify(desk.wantedWin());
    measure();
    if (old && S.win) D.x += (old.x - S.win.x) * oz / S.ppm;
    W.winRects.clear(); W.syncFloor();
    if (!D.carried) { D.surf = 'floor'; D.y = 0; D.air = false; D.jump = null; D.moveTarget = null; }
    if (D.x < 0 || D.x > Wm()) D.x = Wm() * 0.4;
    D.x = clamp(D.x, 0.3, Wm() - 0.3);
    updateView(true); updateCamera(D.x, 0, 0, true);
    save(true);
  } finally { replacing = false; }
}
async function switchDisplay(nb, side) {
  for (const p of W.props.slice()) if (p !== D.holding) W.remove(p);
  await desk.placeOnDisplay(nb);
  placedWA = '';
  measure();
  W.winRects.clear(); S.surfaces = [W.floor, ...W.ledges];
  D.x = side > 0 ? -0.34 : Wm() + 0.34; D.y = 0; D.surf = 'floor';
  updateCamera(D.x, 0, 0, true);
  save(true);
  return true;
}

async function dropOn(nb, X, Y, vx, vy) {
  const g = D.grab;
  await switchDisplay(nb, X < nb.workArea.x + nb.workArea.width / 2 ? 1 : -1);
  const z = S.W / S.win.width;
  D.carried = true; D.grab = g;
  D.x = clamp(wx((X - S.win.x) * z) - (g?.dx || 0), 0.3, Wm() - 0.3); D.y = Math.max(0, wy((Y - S.win.y) * z) - (g?.dy || 0.3));
  updateView(true); updateCamera(D.x, 0, 0, true);
  K.grabEnd(vx / S.ppm, -vy / S.ppm);
}

// ---------- your windows ----------
function onSnap(snap) {
  const { moved } = W.ingestWindows(snap);
  if (D.surf && D.surf !== 'floor' && !D.air && !D.carried) {
    const h = Number(String(D.surf).split(':')[0]);
    const mv = moved.get(h);
    if (mv) { const dx = mv.dx / S.ppm; D.x += dx; if (D.moveTarget) D.moveTarget.x += dx; if (D.jump) { D.jump.xa += dx; D.jump.xb += dx; } }
    const cur = W.surfaceById(D.surf);
    if (!cur || D.x < cur.x0 - 0.08 || D.x > cur.x1 + 0.08) {
      const seg = S.surfaces.find(s => s.hwnd === h && D.x >= s.x0 - 0.06 && D.x <= s.x1 + 0.06);
      if (seg) D.surf = seg.id; else if (!D.jump) fallOff();
    }
  }
  for (const p of W.props) {
    if (!p.surf || p.surf === 'floor' || p.held) continue;
    const mv = moved.get(Number(String(p.surf).split(':')[0]));
    if (mv) { p.x += mv.dx / S.ppm; p.y -= mv.dy / S.ppm; }
    if (!W.surfaceById(p.surf)) { p.surf = null; p.rest = false; }
  }
  // step aside for a full-screen app only when it has been in front for two snapshots, and never right after you touched her
  fsCount = W.fullscreenHere ? fsCount + 1 : 0;
  const recentTouch = performance.now() - S.lastTouch < 4000;
  const fs = S.settings.fullscreenHide && fsCount >= 2 && !recentTouch;
  const hide = S.userHidden || fs;
  if (hide !== S.hidden) { log(hide ? 'hiding' : 'showing', S.userHidden ? 'user' : 'fullscreen', W.fullscreenWin); setHiddenState(hide); }
}
let fsCount = 0;
// event log -> Downloads/saki-log.txt
setInterval(() => {
  if (!LOG.dirty || !S.desk?.fs || S.mode !== 'desktop') return;
  LOG.dirty = false;
  S.desk.fs.writeFile('~/Downloads/saki-log.txt', LOG.join('\n') + '\n', 'utf8').catch(() => {});
}, 3000);
addEventListener('focus', () => log('window focus'));
addEventListener('blur', () => log('window blur'));
document.addEventListener('visibilitychange', () => log('visibility', document.visibilityState));
canvas.addEventListener('webglcontextlost', () => log('webgl context LOST'));
canvas.addEventListener('webglcontextrestored', () => log('webgl context restored'));
function fallOff() {
  const wasAsleep = K.isAsleep();
  D.air = true; D.vx = 0; D.vy = 0; D.surf = null; D.moveTarget = null; D.turnTarget = null;
  D.posture = 'air'; anim.play('Fall', { fade: 0.15 });
  K.interrupt(async () => {
    await K.until(() => !D.air && D.posture === 'stand');
    if (wasAsleep || Math.random() < 0.5) { sfx.huff(); await K.once('Shake off', 'stand'); }
    anim.overlay('Ears up');
  }, 'fall');
}

// ---------- input ----------
const M = S.mouse;
let drag = null, hist = [], lastClick = 0, hoverSince = 0, overSaki = false, lastRegion = null;
function velocity() {
  if (hist.length < 2) return [0, 0];
  const a = hist[0], b = hist[hist.length - 1], dt = Math.max(1, b[0] - a[0]) / 1000;
  return [(b[1] - a[1]) / dt, (b[2] - a[2]) / dt];
}
const pv = new THREE.Vector3();
// which end of the rope a press at (x, y) takes hold of: the nearer one, or the loose one when she has the other; -1 for a miss
function ropeAt(p, x, y) {
  let best = 18, bi = -1;
  for (let i = 0; i < p.n; i++) {
    if (p.mouth >= 0 && Math.abs(i - p.mouth) < 4) continue;        // not the part in and around her mouth: that press is for her
    const [sx, sy] = toScreen(pv.set(p.pts[i * 2], p.pts[i * 2 + 1], p.z0 + (p.z1 - p.z0) * i / (p.n - 1)));
    const d = Math.hypot(sx - x, sy - y); if (d < best) { best = d; bi = i; }
  }
  if (bi < 0) return -1;
  return p.mouth >= 0 ? W.ropeFreeEnd(p) : bi < p.n / 2 ? 0 : p.n - 1;
}
function propAt(x, y) {
  for (const p of W.props) {
    if (p.gone || p.held === 'saki') continue;
    if (p.type === 'rope') { const i = ropeAt(p, x, y); if (i >= 0) { p.grab = i; return p; } continue; }
    if (p.type === 'food' || p.type === 'water') {            // a bowl: anywhere on it
      const [sx, sy] = toScreen(pv.set(p.x, p.y + 0.025, p.z));
      const k = 2000 / S.ppm / Math.max(0.2, 2000 / S.ppm - p.z);
      if (Math.abs(sx - x) < p.r * S.ppm * k + 10 && Math.abs(sy - y) < 0.05 * S.ppm * k + 12) return p;
      continue;
    }
    if (p.type !== 'ball' && p.type !== 'squeaker') continue;
    const [sx, sy] = toScreen(p.obj.getWorldPosition(pv));
    const k = 2000 / S.ppm / Math.max(0.2, 2000 / S.ppm - p.z);
    if (Math.hypot(sx - x, sy - y) < p.r * S.ppm * k + 12) return p;
  }
  return null;
}
addEventListener('pointermove', (e) => onMove(e.clientX, e.clientY));
function onMove(x, y) {
  const now = performance.now();
  const dist = M.x < 0 ? 0 : Math.hypot(x - M.x, y - M.y);
  M.x = x; M.y = y; M.inside = true; M.lastMove = S.time;
  K.userActive();
  hist.push([now, x, y]); while (hist.length > 2 && now - hist[0][0] > 110) hist.shift();
  [M.vx, M.vy] = velocity();
  if (heldTreat) { const tc = $('treatCursor'); tc.style.left = x + 'px'; tc.style.top = y + 'px'; heldTreat.x = wx(x); heldTreat.y = wy(y); }
  if (drag) {
    if (drag.kind === 'pending' && Math.hypot(x - drag.x0, y - drag.y0) > 7) { drag.kind = 'saki'; K.grabStart(drag.region); hideBar(); setCursor('grabbing'); }
    if (drag.kind === 'bowl') { const p = drag.prop; p.x = clamp(wx(x) - drag.dx, p.r, Wm() - p.r); p.y = Math.max(0, wy(y) - drag.dy); }
    if (drag.kind === 'ball') { drag.prop.x = clamp(wx(x), drag.prop.r, Wm() - drag.prop.r); drag.prop.y = Math.max(drag.prop.r, wy(y)); drag.prop.z = 0; }
    if (drag.kind === 'rope') {
      const p = drag.prop;
      if (p.hand < 0 || p.gone) { drag = null; setCursor(''); return; }
      p.pinH.x = clamp(wx(x), 0.01, Wm() - 0.01); p.pinH.y = Math.max(0.01, wy(y));
    }
    if (drag.kind === 'toy') {      // a press squeaks it; moving off with the button down carries it
      const p = drag.prop;
      if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) > 7 && p.held !== 'saki') { drag.moved = true; p.held = 'user'; p.rest = false; p.z = 0; }
      if (drag.moved && (p.held !== 'user' || p.gone)) { drag = null; setCursor(''); return; }      // she took it out of your hand
      if (drag.moved) { p.x = clamp(wx(x), p.r, Wm() - p.r); p.y = Math.max(p.r, wy(y)); p.z = 0; }
    }
    desk.setInteractive(true);
    return;
  }
  const region = K.hitTest(x, y);
  const prop = propAt(x, y);
  const ui = uiHitAt(x, y) || barMoving();
  desk.setInteractive(!!(region || prop || ui || heldTreat || UI.settingsOpen));
  overSaki = !!region;
  if (region) {
    S.lastTouch = now;
    K.rub(dist, region);
    if (!hoverSince) { hoverSince = now; log('hover on', region); }
    if (region !== lastRegion) lastRegion = region;
  } else hoverSince = 0;
  setCursor(heldTreat ? 'treat' : region ? 'pet' : prop ? 'grab' : '');
}
function setCursor(c) {
  const h = document.documentElement;
  h.classList.toggle('cursor-pet', c === 'pet'); h.classList.toggle('cursor-grab', c === 'grab');
  h.classList.toggle('cursor-grabbing', c === 'grabbing'); h.classList.toggle('cursor-treat', c === 'treat');
  $('treatCursor').style.display = c === 'treat' ? 'block' : 'none';
}
addEventListener('pointerleave', () => { M.inside = false; hoverSince = 0; });
document.addEventListener('mouseleave', () => { M.inside = false; });
addEventListener('pointerdown', (e) => { S.lastTouch = performance.now(); log('press', e.button, Math.round(e.clientX), Math.round(e.clientY), K.hitTest(e.clientX, e.clientY) || (uiHitAt(e.clientX, e.clientY) ? 'ui' : 'nothing')); }, true);
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  initAudio();
  const x = e.clientX, y = e.clientY;
  if (heldTreat) { treatClick(x, y); return; }
  const prop = propAt(x, y);
  if (prop) {
    if (prop.type === 'rope') {
      if (prop.snake) K.snakeSqueak(prop, 'user');
      drag = { kind: 'rope', prop }; prop.hand = prop.grab; prop.grabT = 0.18; prop.rest = false;
      prop.pinH.x = clamp(wx(x), 0.01, Wm() - 0.01); prop.pinH.y = Math.max(0.01, wy(y));
      K.ropeGrabbed(prop);
    } else if (prop.type === 'squeaker') {
      drag = { kind: 'toy', prop, x0: x, y0: y, moved: false };
      K.squeakToy(prop, 'user');
    } else if (prop.type === 'food' || prop.type === 'water') {
      // pick up a bowl to put it somewhere else
      drag = { kind: 'bowl', prop, dx: wx(x) - prop.x, dy: wy(y) - prop.y, x0: x, y0: y };
      prop.held = 'user'; prop.vy = 0; K.bowlLifted(prop);
    } else { drag = { kind: 'ball', prop }; prop.held = 'user'; prop.rest = false; prop.z = 0; }
    try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
    setCursor('grabbing'); return;
  }
  const region = K.hitTest(x, y);
  if (region) { drag = { kind: 'pending', x0: x, y0: y, region }; M.down = true; try { canvas.setPointerCapture(e.pointerId); } catch (er) {} }
});
// if Windows cancels the press (focus change, capture lost), finish the drag instead of leaving her stuck to the cursor
const endDrag = (e) => { if (drag) { log('drag ended by', e.type); hist = []; window.dispatchEvent(new PointerEvent('pointerup', { button: 0, clientX: M.x, clientY: M.y })); } };
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);
addEventListener('blur', (e) => { if (drag) endDrag(e); });
addEventListener('pointerup', (e) => {
  if (e.button !== 0 || !drag) return;
  const d = drag; drag = null; M.down = false;
  const [vx, vy] = velocity();
  if (d.kind === 'pending') {
    const now = performance.now();
    if (now - lastClick < 380) { K.interrupt(K.callHer, 'call'); lastClick = 0; }
    else { K.boop(); lastClick = now; }
  } else if (d.kind === 'saki') {
    // one screen at a time (screens with different scaling): let go over another screen and she moves there
    if (S.mode === 'desktop' && !S.spanned && S.settings.monitors === 'all' && S.win && (e.clientX < 0 || e.clientY < 0 || e.clientX > S.W || e.clientY > S.H)) {
      const z = S.W / S.win.width, X = S.win.x + e.clientX / z, Y = S.win.y + e.clientY / z;
      const nb = S.displays.find(o => o.id !== S.display?.id && X >= o.workArea.x && X < o.workArea.x + o.workArea.width && Y >= o.workArea.y && Y < o.workArea.y + o.workArea.height);
      if (nb) { dropOn(nb, X, Y, vx, vy); return; }
    }
    K.grabEnd(vx / S.ppm, -vy / S.ppm);
  } else if (d.kind === 'bowl') {
    const p = d.prop;
    // set it down on whatever is under it (the floor, or a window top); it settles there and moves with that window
    p.held = null; p.vy = 0; p.surf = W.surfaceAt(p.x, p.y + 0.01).id; p.z = clamp(p.z, -0.05, 0.25);
    sfx.bounce(0.4); save(true);
    K.bowlPlaced(p);
  } else if (d.kind === 'ball') {
    const p = d.prop;
    p.held = null; p.rest = false;
    p.vx = clamp(vx / S.ppm, -7, 7); p.vy = clamp(-vy / S.ppm, -6, 9);
    K.ballThrown(p);
  } else if (d.kind === 'rope') {
    const p = d.prop, i = p.hand;
    if (i >= 0 && !p.gone) { p.hand = -1; p.vel[i * 2] = clamp(vx / S.ppm, -5, 5); p.vel[i * 2 + 1] = clamp(-vy / S.ppm, -5, 6); D.lastInteract = S.time; }
  } else if (d.kind === 'toy') {
    const p = d.prop;
    if (d.moved && p.held === 'user' && !p.gone) {
      p.held = null; p.rest = false;
      p.vx = clamp(vx / S.ppm, -6, 6); p.vy = clamp(-vy / S.ppm, -5, 7.5);
      K.toyThrown(p);
    }
  }
  setCursor('');
  onMove(e.clientX, e.clientY);
});
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!K.hitTest(e.clientX, e.clientY) && S.mode === 'desktop') return;
  initAudio();
  const items = [
    { label: 'Pet her', click: () => action('pet') }, { label: 'Feed her', click: () => action('food') }, { label: 'Fresh water', click: () => action('water') },
    { label: 'Give a treat', click: () => action('treat') }, { label: 'Play ball', click: () => action('ball') },
    { label: 'Tug rope', click: () => action('rope') }, { label: 'Squeaky toy', click: () => action('squeaker') }, { label: 'Squeaky snake', click: () => action('snake') }, { type: 'separator' },
    { label: 'Tricks', submenu: [['Sit', 'sit'], ['Down', 'down'], ['Shake paw', 'paw'], ['Roll over', 'roll'], ['Sit pretty', 'beg'], ['Spin', 'spin'], ['Play bow', 'bow'], ['Speak', 'speak'], ['Bang!', 'dead'], ['Belly rubs', 'belly']].map(([l, t]) => ({ label: l, click: () => doTrick(t) })) },
    { label: 'Nap time', click: () => action('nap') }, { type: 'separator' }, { label: 'Settings…', click: () => openSettings() },
  ];
  if (S.desk?.Menu?.popup) S.desk.Menu.popup(items).catch(() => showBar('user'));
  else showBar('user');
});

// ---------- actions ----------
function nearSpot(offset = 0.45) {
  const s = W.surfaceById(D.surf) || W.floor;
  const side = D.x < Wm() / 2 ? 1 : -1;
  const x = s.floor ? clamp(D.x + side * offset, 0.3, Wm() - 0.3) : clamp(D.x + side * offset, s.x0 + 0.12, s.x1 - 0.12);
  return { x, y: s.y, z: s.floor ? -0.05 : 0, surf: s.id };
}
function action(act) {
  initAudio();
  D.lastInteract = S.time;
  if (act === 'pet') {
    toast('Move your mouse back and forth over her to pet her. Try her head, her back, and her belly when she rolls over.', 5200);
    K.interrupt(async () => { await K.comeToGlass(undefined, 'sit'); await K.wait(10); }, 'petcall');
  } else if (act === 'food' || act === 'water') {
    let b = W.find(act);
    if (b) { if (act === 'food') W.setKibble(b, 1); else W.setWater(b, 1); }
    else { const sp = nearSpot(); b = W.spawn(act, sp.x, sp.y, sp.z, { surf: sp.surf }); }
    act === 'food' ? sfx.pour() : sfx.splash();
    anim.overlay('Ears up');
    K.interrupt(() => act === 'food' ? K.goEat(b) : K.goDrink(b), act === 'food' ? 'eat' : 'drink');
  } else if (act === 'treat') {
    if (heldTreat) return;
    heldTreat = W.spawn('treat', wx(M.x > 0 ? M.x : S.W / 2), wy(M.y > 0 ? M.y : S.H / 2), 0, { held: 'user' });
    heldTreat.obj.visible = false;
    setCursor('treat'); desk.setInteractive(true);
    toast('Hold it out to her. Click near her nose to give it, or anywhere else to drop it.', 4500);
    const t = heldTreat;
    K.interrupt(() => K.begForTreat(t), 'treat');
    setTimeout(() => { if (heldTreat === t) cancelTreat(); }, 30000);
  } else if (act === 'ball') {
    let b = W.find('ball');
    if (b && b.held === 'saki') { toast('She has the ball. Wait for her to bring it to you.'); return; }
    const x = clamp(M.x > 0 ? wx(M.x) : Wm() / 2, 0.3, Wm() - 0.3);
    if (!b) b = W.spawn('ball', x, Hm() * 0.55, 0);
    b.x = x; b.y = Math.min(Hm() - 0.1, Math.max(b.y, D.y + 0.8)); b.vx = rand(-1.2, 1.2); b.vy = 0.5; b.rest = false; b.held = null; b.z = 0;
    sfx.pop(); K.ballThrown(b);
  } else if (act === 'rope' || act === 'squeaker' || act === 'snake') {
    let t = W.find(act);
    if (t && D.holding === t) { toast(act === 'rope' ? 'She has the rope. Take hold of the loose end and pull.' : act === 'snake' ? 'She has her snake. Grab its tail and pull, or wait for her to bring it.' : 'She has her squeaky toy. Wait for her to bring it to you.'); return; }
    if (t && (t.held === 'user' || t.hand >= 0)) return;
    const x = clamp(M.x > 0 ? wx(M.x) : Wm() / 2, 0.45, Wm() - 0.45), y = Math.min(Hm() - 0.1, D.y + 0.75);
    if (!t) t = act === 'snake' ? W.spawn('rope', x, y, 0, { snake: true }) : W.spawn(act, x, y, 0);
    else if (act === 'rope' || act === 'snake') W.layRope(t, x, y, 0);
    if (act === 'snake') { t.rest = false; sfx.pop(); K.toyDropped(t); K.snakeSqueak(t, 'drop', 0.5); toast('Her squeaky snake. Click it to squeak it, grab it to play tug, or toss it for her.', 4800); return; }
    if (act === 'squeaker') { t.x = x; t.y = y; t.z = 0; t.vx = rand(-0.5, 0.5); t.vy = 0.3; }
    t.rest = false;
    sfx.pop(); K.toyDropped(t);
    toast(act === 'rope' ? 'Take hold of one end of the rope and pull. Saki will take the other.' : 'Click the toy to squeak it. Drag it away to tease her, or let go to throw it.', 4800);
  } else if (act === 'call') K.interrupt(K.callHer, 'call');
  else if (act === 'nap') K.interrupt(K.napNow, 'nap');
}
function treatClick(x, y) {
  const t = heldTreat; if (!t) return;
  const [hx, hy] = K.headScreen();
  if (Math.hypot(x - hx, y - (hy + 60)) < 150 && ['beg', 'sit', 'pawask', 'stand', 'glass'].includes(D.posture)) {
    t.given = true; W.remove(t); sfx.pop();
    S.needs.hunger = clamp(S.needs.hunger + 0.04, 0, 1); S.needs.affection = clamp(S.needs.affection + 0.1, 0, 1);
  } else { t.held = null; t.obj.visible = true; t.vx = 0; t.vy = 0; t.rest = false; }
  heldTreat = null; setCursor('');
}
function cancelTreat() { if (heldTreat) { const t = heldTreat; heldTreat = null; t.held = null; t.obj.visible = true; t.rest = false; setCursor(''); } }
function doTrick(t) { initAudio(); K.interrupt(t === 'belly' ? K.showBelly : () => K.trick(t), t === 'belly' ? 'belly' : 'trick'); }
function setSize(px) {
  const old = S.ppm;
  S.settings.size = px; S.ppm = px / MODEL.height;
  const k = old / S.ppm;
  D.x *= k; D.z = Math.min(D.z, GLASS() - 0.02);
  for (const p of W.props) { p.x *= k; p.y *= k; }
  W.syncFloor(); updateCamera(D.x, D.y, 0, true); save(true);
}
function onSetting(key) {
  if (key === 'windows') {
    if (!S.settings.windows) { desk.stopWindowWatch(); S.surfaces = [W.floor]; if (D.surf !== 'floor' && !D.air) fallOff(); }
    else if (S.canWindows) desk.startWindowWatch(onSnap, () => { S.canWindows = false; });
  }
  if (key === 'monitors' && S.mode === 'desktop') {
    const m = S.settings.monitors;
    const target = m === 'all' ? S.display : m === 'primary' ? desk.primaryDisplay() : S.displays.find(d => String(d.id) === m);
    if (target) replaceWindow(target);
  }
  if (key === 'fullscreenHide') { const hide = S.userHidden || (S.settings.fullscreenHide && W.fullscreenHere); if (hide !== S.hidden) setHiddenState(hide); }
}
function setHidden(h) {
  S.userHidden = h; setHiddenState(h || (S.settings.fullscreenHide && W.fullscreenHere));
  if (h) toast(S.mode === 'desktop' ? 'Saki is resting. Use her tray icon or Alt+Shift+S to bring her back.' : 'Saki is resting.', 4500);
  setupTray();
}
function setHiddenState(h) {
  S.hidden = h;
  log('setHiddenState', h, S.userHidden);
  canvas.style.visibility = h ? 'hidden' : 'visible';
  if (h) { hideBar(true); desk.setInteractive(false); } else showBar();
}

// ---------- tray, shortcut, icons ----------
function pawIcon(size, bg = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), s = size / 32;
  if (bg) { g.fillStyle = '#d9894a'; g.beginPath(); g.roundRect(0, 0, size, size, size * 0.24); g.fill(); }
  g.fillStyle = bg ? '#fff4e6' : '#e08a46';
  g.beginPath(); g.ellipse(16 * s, 20 * s, 7 * s, 6 * s, 0, 0, 7); g.fill();
  for (const [x, y, r] of [[8, 12.5, 2.9], [13, 8.5, 3], [19, 8.5, 3], [24, 12.5, 2.9]]) { g.beginPath(); g.ellipse(x * s, y * s, r * s, r * 1.25 * s, 0, 0, 7); g.fill(); }
  return c;
}
async function setupTray() {
  if (S.mode !== 'desktop') return;
  const items = [
    { label: barShown() ? 'Hide action bar' : 'Show action bar', click: () => { toggleBar(); setupTray(); } },
    { label: 'Call Saki', click: () => { setHidden(false); action('call'); } },
    { type: 'separator' },
    { label: 'Feed her', click: () => action('food') }, { label: 'Fresh water', click: () => action('water') },
    { label: 'Play ball', click: () => action('ball') }, { label: 'Tug rope', click: () => action('rope') }, { label: 'Squeaky toy', click: () => action('squeaker') }, { label: 'Squeaky snake', click: () => action('snake') },
    { label: 'Nap time', click: () => action('nap') },
    { type: 'separator' },
    { label: 'Sound', type: 'checkbox', checked: !S.settings.muted, click: () => { S.settings.muted = !S.settings.muted; if (!S.settings.muted && S.settings.volume === 0) S.settings.volume = 0.6; setVolume(); save(true); setupTray(); } },
    { label: 'Hide Saki', type: 'checkbox', checked: S.userHidden, click: () => setHidden(!S.userHidden) },
    { label: 'Gray background fix', submenu: [['A (light)', 'light'], ['B (dark)', 'dark'], ['C (follow Windows)', 'auto']].map(([l, v]) => ({
      label: l, type: 'radio', checked: (S.settings.scheme || 'light') === v,
      click: () => { S.settings.scheme = v; applyScheme(); save(true); setupTray(); setTimeout(() => writeDiagnostics('switched to ' + v), 300); } })) },
    { label: 'Settings…', click: () => { setHidden(false); openSettings(); desk.setInteractive(true); } },
  ];
  await desk.setupTray(items, pawIcon(32).toDataURL('image/png'));
}
async function setupShortcut() {
  await desk.setupShortcut('Alt+Shift+S', () => {
    if (S.userHidden) { setHidden(false); return; }
    toggleBar(); setupTray();
  });
}
function setIcons() {
  const dock = S.desk?.app?.dock; if (!dock) return;
  // the app icon is always Saki v1's face, whichever Saki is on your screen
  import('./icon.js').then(m => dock.setIcon(m.default)).catch((e) => { noteErr('icon', e); dock.setIcon(pawIcon(256).toDataURL('image/png')).catch(() => {}); });
}

// ---------- frame loop ----------
let last = performance.now(), renderAcc = 0, glassAcc = 0, wasHidden = false;
function toysMoving() { for (const p of W.props) if ((p.type === 'rope' || p.type === 'squeaker') && (!p.rest || p.squash > 0)) return true; return false; }
function targetFps() {
  if (drag || D.carried || D.air || D.jump || heldTreat || toysMoving()) return 60;
  if (D.posture === 'move' || overSaki || S.time - D.lastRub < 1) return 60;
  if (K.isAsleep()) return 24;
  return S.settings.quality === 'high' ? 45 : 30;
}
// a prop hit something: the ball thuds, the squeaky toy lets out a little squeak, and an ear turns to it
function onBounce(p, v) {
  if (p.type === 'squeaker') { if (v > 1.1) K.squeakToy(p, 'bounce', 0.6); return; }
  if (v > 0.35) { sfx.bounce(v); if (v > 1) K.heard(p.x); }
}
const ragMouse = new THREE.Vector3();
function spreadFor(p) { return p === 'sleep' || p === 'belly' ? 1.35 : p === 'lie' || p === 'nap' ? 1.2 : 1; }
function step(dt) {
  S.time += dt;
  K.updateBody(dt);
  anim.update(dt, { lookScale: 1, wagScale: ['belly', 'sleep', 'nap', 'air'].includes(D.posture) ? 0 : 1 });
  if (ragActive()) { ragMouse.set(wx(M.x), wy(M.y), 0); updateRagdoll(dt, D, ragMouse, W.surfaceAt); }
  W.updateProps(dt, onBounce);
  const under = (D.carried || D.air) ? W.surfaceAt(D.x, D.y + 0.01) : (W.surfaceById(D.surf) || W.floor);
  const sy = under.y;
  const nearGlass = clamp(D.z / GLASS(), 0, 1);
  updateView(); trackScreen();
  updateCamera(D.x, Math.min(sy, Hm() - 0.7) - 0.24 * nearGlass, dt);
  placeLights(D.x, sy, D.z);
  placeShadow(D.x, sy, D.z, spreadFor(D.posture), D.y - sy);
}
function frame(now) {
  requestAnimationFrame(frame);
  if (window.__stop) return;
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  step(dt);
  renderAcc += dt;
  if (S.hidden) { if (!wasHidden) { renderer.clear(); wasHidden = true; } }
  else if (forceDraw || renderAcc >= 1 / targetFps() - 0.003) { renderAcc = 0; updateHair(model, S.time, anim.sway); renderer.render(scene, camera); wasHidden = false; }
  glassAcc += dt;
  if (glassAcc > 1 / 15 || forceDraw) { glassAcc = 0; W.drawGlass(); }
  forceDraw = false;
  updateBar();
  if (document.getElementById('bubble').classList.contains('on')) { const [hx, hy] = K.headScreen(); updateBubble(hx, hy); }
}

boot();
