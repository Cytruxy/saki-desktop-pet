// Saki on your desktop: start-up, the overlay, input (pet, pick up, throw), windows she can stand on, and the frame loop.
import * as THREE from 'three';
import { S, MODEL, ACTIVE, load, save, clamp, wx, wy, Wm, Hm, GLASS, rand, LOG, log, px as pxOf, py as pyOf, restoreProps, decayNeeds } from './state.js';
import * as desk from './desk.js';
import { initRenderer, resize, updateCamera, placeLights, placeShadow, loadSaki, renderer, scene, camera, toScreen, updateHair, framePolicy, perfStats } from './render.js';
import { Anim } from './anim.js';
import { initRagdoll, updateRagdoll, ragActive, R as RAG } from './ragdoll.js';
import * as W from './world.js';
import { initAudio, sfx, setVolume } from './audio.js';
import * as K from './saki.js';
import * as Cmd from './commands.js';
import { setMask } from './mask.js';
import * as Demo from './demo.js';
import { initUI, showBar, hideBar, toggleBar, barShown, barMoving, updateBar, bubble, updateBubble, toast, uiHitAt, openSettings, paintSettings, UI } from './ui.js';

const $ = (id) => document.getElementById(id);
// errors seen while running, kept for the diagnostics file so a silent failure on a real PC can be traced
const ERRS = (window.__errs = window.__errs || []);
let diagT = 0;
// (an error also goes into the log, and the diagnostics file is written again a few seconds later: the useful ones come late)
const noteErr = (where, e) => { try { const line = where + ': ' + String(e && (e.stack || e.message) || e).slice(0, 400); ERRS.push(line); if (ERRS.length > 30) ERRS.shift(); log('ERROR', line.slice(0, 200)); flushLog(); clearTimeout(diagT); diagT = setTimeout(() => writeDiagnostics('after an error'), 5000); } catch (x) {} };
addEventListener('error', (e) => noteErr('error', e.error || e.message));
addEventListener('unhandledrejection', (e) => noteErr('rejection', e.reason));
const saved = load();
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
  // her things stay inside the page when it gets narrower
  for (const p of W.props) if (!p.held) { const r = p.r || 0.05, x = clamp(p.x, W.floor.x0 + r, Math.max(W.floor.x0 + r, W.floor.x1 - r)); if (x !== p.x) p.x = x; }
}
// ---------- the drawn part of the overlay ----------
// Over several screens, Saki's canvas covers only the screen she is on, and the next one too as she nears it,
// so she crosses the bezel in one piece while the rest of the overlay costs nothing to draw.
let viewKey = '', forceDraw = false;
function updateView(force = false) {
  if (S.mode !== 'desktop' || !S.spanned) { if (S.view) { S.view = null; viewKey = ''; if (renderer) { resize(); forceDraw = true; } } return; }
  const rects = desk.screenRects(); if (!rects.length) return;
  const sz = S.settings.size, sx = pxOf(D.x), sy = pyOf(D.y);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;               // (the safety net in saki.js puts her right first)
  const pts = [[sx, sy - sz * 0.45, sz * 1.7, sz * 1.25]];                 // [x, y, reach x, reach y] in page px
  for (const p of W.props) if (!p.gone && Number.isFinite(p.x)) pts.push([pxOf(p.x), pyOf(p.y || 0), sz * 0.7, sz * 0.7]);
  const cur = new Set(viewKey.split(','));
  const near = (r, k, P = pts) => P.some(([x, y, mx, my]) => x + mx * k > r.x && x - mx * k < r.x + r.w && y + my * k > r.y && y - my * k < r.y + r.h);
  let set = rects.filter(r => near(r, 1) || (cur.has(String(r.id)) && near(r, 1.35)));
  // never a canvas bigger than the graphics card can hold: then the screens around her come first (a toy left far away waits undrawn)
  if (viewTooBig(set)) set = rects.filter(r => near(r, 1, pts.slice(0, 1)) || (cur.has(String(r.id)) && near(r, 1.35, pts.slice(0, 1))));
  if (!set.length || viewTooBig(set)) set = [desk.screenAt(sx, sy, rects)].filter(Boolean);
  if (!set.length) return;
  const key = set.map(r => String(r.id)).sort().join(',');
  if (key === viewKey && !force) return;
  viewKey = key;
  const x0 = Math.max(0, Math.floor(Math.min(...set.map(r => r.x)))), y0 = Math.max(0, Math.floor(Math.min(...set.map(r => r.y))));
  const x1 = Math.min(S.W, Math.ceil(Math.max(...set.map(r => r.x + r.w)))), y1 = Math.min(S.H, Math.ceil(Math.max(...set.map(r => r.y + r.h))));
  S.view = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  if (renderer) { resize(); forceDraw = true; }
}
function viewTooBig(set) {
  if (!set.length || !renderer) return false;
  const k = Math.min(devicePixelRatio || 1, S.settings.quality === 'high' ? 1.75 : 1.25), lim = renderer.capabilities?.maxTextureSize || 8192;
  const w = (Math.max(...set.map(r => r.x + r.w)) - Math.min(...set.map(r => r.x))) * k, h = (Math.max(...set.map(r => r.y + r.h)) - Math.min(...set.map(r => r.y))) * k;
  return w > lim || h > lim || w * h > 26e6;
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
    const { default: b64 } = await ACTIVE.load();      // the model picked in Settings, from the registry (js/models.js)
    model = await loadSaki(b64, ACTIVE.look.furMask || null, ACTIVE.look);
  }
  catch (e) {
    console.error(e); noteErr('load', e);
    if (ACTIVE.id !== 'classic') { S.settings.model = 'classic'; save(true); location.reload(); return; }   // a model that won't load: back to Saki v1
    $('load').textContent = 'Saki could not load on this device.'; writeDiagnostics('load failed'); return;
  }
  group.add(model.root);
  anim = new Anim(model);
  model.root.updateMatrixWorld(true);
  const mouthLocal = new THREE.Vector3(...MODEL.mouthRest).applyMatrix4(model.bones.jaw.matrixWorld.clone().invert());
  K.attach(anim, model, group, mouthLocal); Cmd.initCommands();
  if (initRagdoll(model, group)) {
    RAG.onLand = (impact) => { if (impact > 1.2) sfx.thump(); K.landed(impact); log('ragdoll landed', impact.toFixed(2)); };
    RAG.onUp = (x, yaw) => K.ragGetUp(x, yaw);
  }
  K.hooks.error = noteErr; K.hooks.bubble = bubble; K.hooks.toast = toast; K.hooks.switchDisplay = switchDisplay; K.hooks.roam = roam; K.hooks.otherScreens = otherScreens;
  anim.play('Idle', { fade: 0 });
  D.x = clamp(Wm() * 0.32, 0.4, Wm() - 0.4); D.y = 0; D.z = 0.04; D.yaw = Math.PI / 2 - 0.5;
  updateCamera(D.x, 0, 0, true);
  initUI({ action, trick: doTrick, size: setSize, volume: setVolume, setting: onSetting, hide: () => setHidden(true), escape: cancelTreat });
  // the "Crawl under and hide behind windows" switch (kept here: it only concerns the windows code)
  const sc = $('sCrawl'); if (sc) { sc.checked = S.settings.crawl !== false; sc.onchange = () => { S.settings.crawl = sc.checked; save(true); onSetting('crawl'); }; }
  try { await renderer.compileAsync(scene, camera); } catch (e) {}
  $('load').remove();
  requestAnimationFrame(frame);
  K.brain();
  window.__saki = { S, K, D, anim, W, model, step, perf: perfStats, pace: framePolicy, busy, onSnap, setSize: (px) => setSize(px), render: () => { updateHair(model, S.time, anim.sway); renderer.render(scene, camera); }, toast, action, doTrick, onMove };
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
  modelReady.then(() => { restoreProps(W); showBar(); if (S.settings.demo !== false) Demo.initDemo(afterWindows); });      // the practice window to jump on and crawl under
  const btn = $('install');
  const offer = (st) => {
    if (st === 'available' || (st === 'installed' && d?.install?.open)) {
      btn.hidden = false; btn.textContent = st === 'installed' ? 'Open Saki' : 'Install on desktop';
      btn.onclick = () => d.install[st === 'installed' ? 'open' : 'request']().then(r => { if (r === 'installed') offer('installed'); }).catch(() => {});
      $('headSub').textContent = st === 'installed' ? 'Saki is installed. Open her app to let her out on your desktop.' : 'Install her as a desktop app and she\'ll live on top of your windows.';
    } else $('headSub').textContent = 'Open this in the Claude desktop app to install Saki on your desktop. Here she lives in this page.';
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
  // (the watcher runs with "windows" off too: it is also what sees a full-screen app come and go)
  try { if (S.canWindows) desk.startWindowWatch(onSnap, watchFailed); } catch (e) {}
  setInterval(checkWatcher, 1500);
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
  restoreProps(W);                              // her bowls and toys, where they were last time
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
    windowOptions: opts, permissions: perms, glAttributes: gl, perf: perfStats(),
    size: [innerWidth, innerHeight, devicePixelRatio], displays: S.displays.map(x => ({ id: x.id, label: x.label, bounds: x.bounds, workArea: x.workArea, scale: x.scaleFactor })),
    display: S.display?.id, canWindows: S.canWindows, spanned: !!S.spanned, win: S.win, view: S.view,
    // where she is, what she can stand on, and every time the safety net had to bring her back
    saki: { x: D.x, y: D.y, z: D.z, surf: D.surf, posture: D.posture, doing: K.activityName(), air: !!D.air, jump: !!D.jump, under: !!D.under, hidden: !!S.hidden },
    surfaces: (S.surfaces || []).slice(0, 24).map(s => [s.id, +s.y.toFixed(2), +s.x0.toFixed(2), +s.x1.toFixed(2)]), zones: W.zones.slice(0, 12).map(z => [z.kind, z.surf, +z.x0.toFixed(2), +z.x1.toFixed(2), +z.gap.toFixed(2)]),
    recoveries: K.recoveries.slice(),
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
    await desk.placeWindow(keep && S.displays.find(d => d.id === keep.id));
    placedWA = JSON.stringify(desk.wantedWin());
    measure();
    // she and her things stay where they were on their screen
    if (old && S.win) { const dx = (old.x - S.win.x) * oz / S.ppm; D.x += dx; for (const p of W.props) if (p !== D.holding) p.x += dx; }
    for (const p of W.props) { if (p === D.holding || p.held) continue; const r = p.r || 0.05; p.x = clamp(p.x, r, Wm() - r); if (p.surf && p.surf !== 'floor') { p.surf = null; p.rest = false; } }
    W.winRects.clear(); W.syncFloor();
    if (!D.carried) { D.surf = 'floor'; D.y = 0; D.air = false; D.jump = null; D.moveTarget = null; }
    if (D.x < 0 || D.x > Wm()) D.x = Wm() * 0.4;
    D.x = clamp(D.x, 0.3, Wm() - 0.3);
    updateView(true); updateCamera(D.x, 0, 0, true);
    save(true);
  } finally { replacing = false; }
}
async function switchDisplay(nb, side) {
  W.stow(S.display?.id, D.holding);          // what lies about stays on that screen: it is there again when she comes back
  replacing = true;                          // the screens check (every 4 s) must not move the overlay in the middle of this
  const from = S.display, w0 = innerWidth, h0 = innerHeight;
  try {
    await desk.placeOnDisplay(nb);
    // a screen of another size or scaling: the page takes a moment to take its new size, and she must be placed by that one
    const a = from?.workArea, b = nb.workArea;
    if (a && (a.width !== b.width || a.height !== b.height || (from.scaleFactor || 1) !== (nb.scaleFactor || 1)))
      for (let i = 0; i < 16 && innerWidth === w0 && innerHeight === h0; i++) await new Promise(r => setTimeout(r, 50));
  } finally { replacing = false; }
  placedWA = '';
  measure();
  W.unstow(nb.id);
  W.winRects.clear(); S.surfaces = [W.floor, ...W.ledges];
  // she comes in just outside the facing edge of the new screen; the windows there arrive with the next snapshot
  D.x = side > 0 ? -K.OFF : Wm() + K.OFF; D.y = 0; D.surf = 'floor'; D.air = false; D.jump = null;
  log('now on screen', nb.label, nb.id, 'coming in from the', side > 0 ? 'left' : 'right');
  updateCamera(D.x, 0, 0, true);
  forceDraw = true;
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
let snapAt = 0, showUntil = 0, leaveAt = 0;
function onSnap(snap) {
  snapAt = performance.now();
  if (Number.isFinite(snap.idle)) K.ownerInput(snap.idle / 1000);      // seconds since any key or mouse input (only the time, never what was typed)
  afterWindows(W.ingestWindows(snap));
  fsCount = W.fullscreenHere ? fsCount + 1 : 0;
  // (the helper only reports changes: look again a moment later instead of waiting for its next line)
  if (fsCount === 1) { fsSince = performance.now(); setTimeout(() => { if (W.fullscreenHere) fsStep(); }, 420); }
  fsStep();
}
let fsSince = 0;
function fsStep() {
  // step aside for a full-screen app only when it has been in front for two snapshots, never right after you touched
  // her, and not for a while after you asked for her (tray, shortcut)
  const recentTouch = performance.now() - S.lastTouch < 4000 || performance.now() < showUntil;
  let fs = S.settings.fullscreenHide && W.fullscreenHere && (fsCount >= 2 || performance.now() - fsSince > 380) && !recentTouch;
  // with another screen free she trots over there instead of vanishing; she only hides when there is nowhere to go
  if (fs && !S.hidden && !S.userHidden) {
    if (!leaveAt && K.stepAside()) { leaveAt = performance.now(); log('full-screen app here: moving to another screen', W.fullscreenWin); }
    if (leaveAt && performance.now() - leaveAt < 7000) fs = false;
  }
  if (!W.fullscreenHere) leaveAt = 0;
  const hide = S.userHidden || fs;
  if (hide !== S.hidden) { log(hide ? 'hiding' : 'showing', S.userHidden ? 'user' : 'fullscreen', W.fullscreenWin); setHiddenState(hide); }
}
// The window watcher is the only thing that says a full-screen app has gone. If it stops (the helper died, hangs or
// was refused) she must not stay stepped aside for ever: forget what it last said and bring her back.
function windowsUnknown(why) {
  const wasFs = W.fullscreenHere || fsCount > 0;
  W.noWindows(false); fsCount = 0;
  if (wasFs || (S.hidden && !S.userHidden)) { log('window watcher', why, ': showing her again'); setHiddenState(S.userHidden); }
}
function watchFailed(e) { S.canWindows = false; log('window watcher failed', String(e?.message || e || '')); windowsUnknown('failed'); }
function checkWatcher() { if (S.mode === 'desktop' && S.canWindows && snapAt && performance.now() - snapAt > 3500 && (W.fullscreenHere || fsCount > 0 || (S.hidden && !S.userHidden))) windowsUnknown('silent for ' + Math.round((performance.now() - snapAt) / 1000) + ' s'); }
// the windows have changed (a snapshot from the desktop, or the practice window in the browser was dragged):
// carry her and her things along with the window they are on, or let them drop if it is gone
function afterWindows({ moved }) {
  // in the middle of a leap: the window she is leaping to moves with her aim; if it has gone, or has moved out from
  // under where she will come down, she never lands on thin air: she falls from where she is (saki.js)
  const j = D.jump;
  if (j && j.par && j.surf !== 'floor' && !String(j.surf).startsWith('scr')) {
    const mv = moved.get(Number(String(j.surf).split(':')[0]));
    if (mv) { j.xb += mv.dx / S.ppm; j.yb -= mv.dy / S.ppm; }
    const to = W.surfaceById(j.surf) || S.surfaces.find(s => s.hwnd === Number(String(j.surf).split(':')[0]) && j.xb >= s.x0 && j.xb <= s.x1);
    if (!to || Math.abs(to.y - j.yb) > 0.12 || j.xb < to.x0 - 0.02 || j.xb > to.x1 + 0.02) K.dropJump(); else { j.surf = to.id; j.yb = to.y; }
  }
  if (D.surf && D.surf !== 'floor' && !D.air && !D.carried) {
    const h = Number(String(D.surf).split(':')[0]);
    const mv = moved.get(h);
    if (mv && !(D.jump && D.jump.t0 != null)) { const dx = mv.dx / S.ppm; K.ride(dx, -mv.dy / S.ppm); D.x += dx; if (D.moveTarget) D.moveTarget.x += dx; if (D.jump) { D.jump.xa += dx; if (!D.jump.par) D.jump.xb += dx; } }
    const cur = W.surfaceById(D.surf);
    if (!cur || D.x < cur.x0 - 0.08 || D.x > cur.x1 + 0.08) {
      const seg = S.surfaces.find(s => s.hwnd === h && D.x >= s.x0 - 0.06 && D.x <= s.x1 + 0.06);
      if (seg) D.surf = seg.id; else if (!D.jump) fallOff(); else if (D.jump.par && D.jump.t0 == null) { K.dropJump(); fallOff(); }
    }
  }
  for (const p of W.props) {
    if (!p.surf || p.surf === 'floor' || p.held) continue;
    const mv = moved.get(Number(String(p.surf).split(':')[0]));
    if (mv) { p.x += mv.dx / S.ppm; p.y -= mv.dy / S.ppm; }
    if (!W.surfaceById(p.surf)) { p.surf = null; p.rest = false; }
  }
}
let fsCount = 0;
// event log -> Downloads/saki-log.txt
function flushLog() {
  if (!LOG.dirty || !S.desk?.fs || S.mode !== 'desktop') return;
  LOG.dirty = false;
  S.desk.fs.writeFile('~/Downloads/saki-log.txt', LOG.join('\n') + '\n', 'utf8').catch(() => {});
}
setInterval(flushLog, 30000);          // (an error is written at once: see noteErr)
// once a minute: where she is, what she is doing and how well she runs; the diagnostics file every ten minutes
let beats = 0;
setInterval(() => {
  if (S.mode !== 'desktop' || !anim) return;
  const p = perfStats(), r = (v) => Number.isFinite(v) ? +v.toFixed(2) : String(v);
  log('beat', K.activityName(), D.posture, r(D.x), r(D.y), r(D.z), D.surf, S.hidden ? 'hidden' : '', 'fps', p.fps, 'p95', p.p95Ms);
  if (++beats % 10 === 0) writeDiagnostics('running');
}, 60000);
addEventListener('pagehide', () => { try { save(true); flushLog(); desk.stopWindowWatch(); } catch (e) {} });      // no helper is left running behind a reload
addEventListener('focus', () => log('window focus'));
addEventListener('blur', () => log('window blur'));
document.addEventListener('visibilitychange', () => log('visibility', document.visibilityState));
// The picture itself can be lost (a graphics driver restart, a screen on another graphics card): she is drawn again
// as soon as it is back, and if it has not come back after a few seconds the page starts again (once, not in a loop).
let glLostAt = 0;
canvas.addEventListener('webglcontextlost', () => {
  log('webgl context LOST'); glLostAt = performance.now();
  setTimeout(() => {
    if (!glLostAt) return;
    let last = 0; try { last = +sessionStorage.getItem('saki-gl-reload') || 0; } catch (e) {}
    if (Date.now() - last < 60000) return;
    try { sessionStorage.setItem('saki-gl-reload', String(Date.now())); } catch (e) {}
    log('webgl context still lost: starting again'); save(true); location.reload();
  }, 6000);
});
canvas.addEventListener('webglcontextrestored', () => { log('webgl context restored'); glLostAt = 0; forceDraw = true; });
const fallOff = () => K.fallOff();

// ---------- input ----------
const M = S.mouse;
let drag = null, hist = [], lastClick = 0, overSaki = false;
// how fast the hand is moving right now, px/s: only what it did in the last tenth of a second counts, so a toy (or
// Saki) held still before you let go just drops
function velocity() {
  const now = performance.now();
  while (hist.length > 2 && now - hist[0][0] > 110) hist.shift();
  if (hist.length < 2 || now - hist[hist.length - 1][0] > 80 || now - hist[0][0] > 260) return [0, 0];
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
  if (S.hidden) return null;                  // out of sight, her things take no clicks from the app underneath
  for (const p of W.props) {
    if (p.gone || p.held === 'saki') continue;
    if (p.type === 'rope') { const i = ropeAt(p, x, y); if (i >= 0) { p.grab = i; return p; } continue; }
    if (p.type === 'food' || p.type === 'water') {            // a bowl: anywhere on it
      const [sx, sy] = toScreen(pv.set(p.x, p.y + 0.025, p.z));
      const k = 2000 / S.ppm / Math.max(0.2, 2000 / S.ppm - p.z);
      if (Math.abs(sx - x) < p.r * S.ppm * k + 10 && Math.abs(sy - y) < 0.05 * S.ppm * k + 12) return p;
      continue;
    }
    if (p.type === 'bed') {                                     // her bed: anywhere on it that she does not cover
      const [sx, sy] = toScreen(pv.set(p.x, p.y + 0.03, p.z));
      if (Math.abs(sx - x) < p.r * S.ppm + 6 && Math.abs(sy - y) < 0.06 * S.ppm + 8 && !K.hitTest(x, y)) return p;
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
    if (drag.kind === 'demo') { Demo.demoDragMove(x, y); return; }
    if (drag.kind === 'bowl') { const p = drag.prop; p.x = clamp(wx(x) - drag.dx, p.r, Wm() - p.r); p.y = Math.max(0, wy(y) - drag.dy); }
    if (drag.kind === 'ball' && (drag.prop.held !== 'user' || drag.prop.gone)) { drag = null; setCursor(''); return; }      // she took it out of your hand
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
  const region = hitCheck(x, y);
  if (region) { S.lastTouch = now; K.rub(dist, region); }
}
// what is under the mouse: decides whether the overlay takes the click or lets it through. Run on every mouse move, and a
// few times a second while the mouse is still, because she and her things move out from under it.
let hitAt = 0;
function hitCheck(x, y) {
  hitAt = performance.now();
  const region = K.hitTest(x, y);
  const prop = propAt(x, y);
  const ui = uiHitAt(x, y) || barMoving();
  desk.setInteractive(!!(region || prop || ui || heldTreat || UI.settingsOpen));
  overSaki = !!region;
  setCursor(heldTreat ? 'treat' : region ? 'pet' : prop || Demo.demoHandleAt(x, y) ? 'grab' : '');
  return region;
}
function setCursor(c) {
  const h = document.documentElement;
  h.classList.toggle('cursor-pet', c === 'pet'); h.classList.toggle('cursor-grab', c === 'grab');
  h.classList.toggle('cursor-grabbing', c === 'grabbing'); h.classList.toggle('cursor-treat', c === 'treat');
  $('treatCursor').style.display = c === 'treat' ? 'block' : 'none';
}
addEventListener('pointerleave', () => { M.inside = false; });
document.addEventListener('mouseleave', () => { M.inside = false; });
addEventListener('keydown', () => { if (S.mode === 'preview') K.ownerInput(0); });      // you are typing (on the desktop the windows helper tells her)
addEventListener('pointerdown', (e) => { S.lastTouch = performance.now(); log('press', e.button, Math.round(e.clientX), Math.round(e.clientY), K.hitTest(e.clientX, e.clientY) || (uiHitAt(e.clientX, e.clientY) ? 'ui' : 'nothing')); }, true);
// the practice window can be picked up while she is under it too (her canvas has a hole over it then, so the press lands on the page)
addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || drag || e.target === canvas || uiHitAt(e.clientX, e.clientY) || !Demo.demoHandleAt(e.clientX, e.clientY)) return;
  drag = { kind: 'demo' }; Demo.demoDragStart(e.clientX, e.clientY); setCursor('grabbing');
});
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
    } else if (prop.type === 'food' || prop.type === 'water' || prop.type === 'bed') {
      // pick up a bowl to put it somewhere else
      drag = { kind: 'bowl', prop, dx: wx(x) - prop.x, dy: wy(y) - prop.y, x0: x, y0: y };
      prop.held = 'user'; prop.vy = 0; K.bowlLifted(prop);
    } else { drag = { kind: 'ball', prop }; prop.held = 'user'; prop.rest = false; prop.z = 0; K.ballHeld(prop); }
    try { canvas.setPointerCapture(e.pointerId); } catch (er) {}
    setCursor('grabbing'); return;
  }
  const region = K.hitTest(x, y);
  if (region) { drag = { kind: 'pending', x0: x, y0: y, region }; M.down = true; try { canvas.setPointerCapture(e.pointerId); } catch (er) {} }
  else if (Demo.demoHandleAt(x, y)) { drag = { kind: 'demo' }; Demo.demoDragStart(x, y); try { canvas.setPointerCapture(e.pointerId); } catch (er) {} setCursor('grabbing'); }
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
  if (d.kind === 'demo') Demo.demoDragEnd();
  else if (d.kind === 'pending') {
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
    if (p.y - W.surfaceAt(p.x, p.y + 0.01).y < 0.01) sfx.bounce(0.4);      // (from higher up it clinks when it lands: onBounce)
    save(true);
    K.bowlPlaced(p);
  } else if (d.kind === 'ball') {
    const p = d.prop;
    if (p.held !== 'user' || p.gone) { setCursor(''); return; }
    p.held = null; p.rest = false; p.ground = false;
    p.vx = clamp(vx / S.ppm, -7, 7); p.vy = clamp(-vy / S.ppm, -6, 9);
    K.ballThrown(p);
  } else if (d.kind === 'rope') {
    const p = d.prop, i = p.hand;
    if (i >= 0 && !p.gone) { p.hand = -1; p.vel[i * 2] = clamp(vx / S.ppm, -5, 5); p.vel[i * 2 + 1] = clamp(-vy / S.ppm, -5, 6); D.lastInteract = S.time; }
  } else if (d.kind === 'toy') {
    const p = d.prop;
    if (d.moved && p.held === 'user' && !p.gone) {
      p.held = null; p.rest = false; p.ground = false;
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
    { label: 'Commands', submenu: Cmd.menuItems(doTrick) },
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
  if (act !== 'nap') K.ack();                     // she answers the click at once: ears, eyes and tail, before any walking
  if (act === 'pet') {
    toast('Move your mouse back and forth over her to pet her. Try her head, her back, and her belly when she rolls over.', 5200);
    K.interrupt(async () => { await K.comeToGlass(undefined, 'sit'); await K.wait(10); }, 'petcall');
  } else if (act === 'food' || act === 'water') {
    let b = W.find(act);
    if (b) { if (act === 'food') W.setKibble(b, 1); else W.setWater(b, 1); }
    else { const sp = nearSpot(); b = W.spawn(act, sp.x, sp.y + 0.22, sp.z, { surf: sp.surf, grow: 0 }); }
    act === 'food' ? sfx.pour() : sfx.splash();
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
    b.x = x; b.y = Math.min(Hm() - 0.1, Math.max(b.y, D.y + 0.8)); b.vx = rand(-1.2, 1.2); b.vy = 0.5; b.rest = false; b.ground = false; b.held = null; b.z = 0;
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
  if (t.given) K.gotTreat();
  heldTreat = null; setCursor('');
}
function cancelTreat() { if (heldTreat) { const t = heldTreat; heldTreat = null; t.held = null; t.obj.visible = true; t.rest = false; setCursor(''); } }
function doTrick(t) { initAudio(); Cmd.run(t); }
function setSize(px) {
  const old = S.ppm;
  S.settings.size = px; S.ppm = px / MODEL.height;
  const k = old / S.ppm;
  D.x *= k; D.z = Math.min(D.z, GLASS() - 0.02);
  for (const p of W.props) { p.x *= k; p.y *= k; }
  W.syncFloor(); Demo.relayoutDemo(); updateCamera(D.x, D.y, 0, true); save(true);
}
function onSetting(key) {
  if (key === 'crawl' && S.mode !== 'desktop') Demo.relayoutDemo();        // (on the desktop the next window snapshot picks it up)
  if (key === 'windows') {
    if (!S.settings.windows) { W.noWindows(true); if (D.surf !== 'floor' && !D.air && !W.surfaceById(D.surf)) fallOff(); }
    else if (S.canWindows) desk.startWindowWatch(onSnap, watchFailed);
  }
  if (key === 'monitors' && S.mode === 'desktop') {
    const m = S.settings.monitors;
    const target = m === 'all' ? S.display : m === 'primary' ? desk.primaryDisplay() : S.displays.find(d => String(d.id) === m);
    if (target) replaceWindow(target);
  }
  if (key === 'fullscreenHide') { const hide = S.userHidden || (S.settings.fullscreenHide && W.fullscreenHere); if (hide !== S.hidden) setHiddenState(hide); }
}
function setHidden(h) {
  if (!h) showUntil = performance.now() + 15000;        // you asked for her: she comes out even over a full-screen app, for a while
  S.userHidden = h; setHiddenState(h || (S.settings.fullscreenHide && W.fullscreenHere && performance.now() > showUntil));
  if (h) toast(S.mode === 'desktop' ? 'Saki is resting. Use her tray icon or Alt+Shift+S to bring her back.' : 'Saki is resting.', 4500);
  setupTray();
}
function setHiddenState(h) {
  S.hidden = h;
  log('setHiddenState', h, S.userHidden);
  canvas.style.visibility = h ? 'hidden' : 'visible';
  const gl = $('glass'); if (gl) gl.style.visibility = h ? 'hidden' : 'visible';      // her paw prints go with her
  if (h) { cancelTreat(); hideBar(true); desk.setInteractive(false); setCursor(''); K.park(); } else { showBar(); forceDraw = true; }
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
let glassAcc = 0, wasHidden = false, wallAt = Date.now();
function toysMoving() { for (const p of W.props) if (p.held !== 'saki' && (p.type === 'food' || p.type === 'water' || p.type === 'bed' ? p.vy : !p.rest || p.squash > 0)) return true; return false; }
// full frame rate: she or something of hers is moving, or your hand is on her
function busy() {
  return !!(drag || D.carried || D.air || D.jump || D.rag || heldTreat || D.posture === 'move' || S.time - D.lastRub < 1 || (overSaki && S.time - M.lastMove < 1.5) || K.riding() || barMoving() || toysMoving());
}
// a prop hit something: the ball thuds, the squeaky toy lets out a little squeak, and an ear turns to it
function onBounce(p, v) {
  if (p.type === 'food' || p.type === 'water') { if (v > 0.2) sfx.bounce(Math.min(0.8, 0.3 + v * 0.2)); return; }
  if (p.type === 'squeaker') { if (v > 1.1) K.squeakToy(p, 'bounce', 0.6); return; }
  if (v > 0.35) { sfx.bounce(v); if (v > 1) K.heard(p.x); }
}
const ragMouse = new THREE.Vector3();
function spreadFor(p) { return p === 'sleep' || p === 'belly' || p === 'dead' ? 1.35 : p === 'lie' || p === 'nap' ? 1.2 : 1; }
function step(dt) {
  S.time += dt;
  K.updateBody(dt);
  anim.update(dt, { lookScale: 1, wagScale: ['belly', 'sleep', 'nap', 'air'].includes(D.posture) ? 0 : 1 });
  K.postAnim(dt);
  if (ragActive()) { ragMouse.set(wx(M.x), wy(M.y), 0); updateRagdoll(dt, D, ragMouse, W.surfaceAt); }
  W.updateProps(dt, onBounce);
  K.watchdog(dt);                                   // never lost: a broken position, under the floor, out of sight (saki.js)
  setMask(S.hidden ? [] : K.maskRects());           // the window she is under or behind hides that part of her
  const under = (D.carried || D.air) ? W.surfaceAt(D.x, D.y + 0.01) : (W.surfaceById(D.surf) || W.floor);
  const sy = Number.isFinite(under.y) ? under.y : 0;
  const nearGlass = clamp(D.z / GLASS(), 0, 1);
  updateView(); trackScreen();
  // a camera that was ever handed a broken number stays broken (it eases from its last place): start it again
  const camBad = !Number.isFinite(camera.position.x + camera.position.y);
  updateCamera(D.x, Math.min(sy, Hm() - 0.7) - 0.24 * nearGlass, dt, camBad);
  placeLights(D.x, sy, D.z);
  placeShadow(D.x, sy, D.z, spreadFor(D.posture), D.y - sy);
}
function frame(now) {
  requestAnimationFrame(frame);
  if (window.__stop) return;
  // the computer slept (or the page was frozen) for a while: time went by for her too
  const wall = Date.now(), gap = (wall - wallAt) / 1000; wallAt = wall;
  if (gap > 60) { decayNeeds(Math.min(gap, 12 * 3600), true); S.needs.energy = clamp(S.needs.energy + gap / 3600 * 0.4, 0, 1); log('back after', Math.round(gap), 's'); }
  const fp = framePolicy(now, { hidden: S.hidden, active: busy(), asleep: K.isAsleep(), lively: Math.max(anim.lively, K.fidget()) });
  if (!fp.steps && !forceDraw) return;
  for (let i = 0; i < fp.steps; i++) step(fp.dt);
  if (!drag && !S.hidden && M.x >= 0 && M.inside && performance.now() - hitAt > 150) hitCheck(M.x, M.y);
  if (S.hidden) { if (!wasHidden) { renderer.clear(); wasHidden = true; } }
  else if (forceDraw || fp.draw) { updateHair(model, S.time, anim.sway); renderer.render(scene, camera); wasHidden = false; }
  glassAcc += fp.steps * fp.dt;
  if (glassAcc > 1 / 15 || forceDraw) { glassAcc = 0; W.drawGlass(); }
  forceDraw = false;
  updateBar();
  if (document.getElementById('bubble').classList.contains('on')) { const [hx, hy] = K.headScreen(); updateBubble(hx, hy); }
}

boot();
