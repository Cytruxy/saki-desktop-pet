// The bridge to the Claude desktop app: overlay window, displays, mouse pass-through, tray, shortcut,
// and a small PowerShell helper that reports where your windows are so Saki can walk on them.
import { S, log } from './state.js';

export const OVERLAY_OPTS = { frame: false, transparent: true, alwaysOnTop: true, dragHeight: 0, resizable: false,
  movable: false, minimizable: false, maximizable: false, fullscreenable: false, hasShadow: false };
export const PERMS = ['overlay', 'full-access', 'menu-bar', 'shortcuts'];

export async function getDesktop() {
  try { return await Promise.race([window.claude?.use?.('desktop'), new Promise(r => setTimeout(() => r(null), 90000))]); }
  catch (e) { return null; }
}

// which mode this page runs in
export async function detectMode(d) {
  if (!d?.window || !d?.permissions) return { mode: 'preview', install: await d?.install?.state?.().catch(() => 'unavailable') };
  let st = {};
  try { st = await d.permissions.state(); } catch (e) {}
  if (st.overlay === 'granted') return { mode: 'desktop', perms: st };
  return { mode: 'setup', perms: st };
}

const sameOpts = (a) => a && a.frame === false && a.transparent === true && a.alwaysOnTop === true;
export async function applyOverlay(d) {
  try {
    const cur = await d.window.getOptions();
    if (sameOpts(cur.applied)) return 'ok';
  } catch (e) {}
  const r = await d.window.setOptions(OVERLAY_OPTS);
  if (r.reloading) return 'reloading';
  if (r.applied === 'next_open') return 'next_open';
  return 'ok';
}

// ---------- displays ----------
export async function refreshDisplays() {
  const d = S.desk;
  if (!d?.screen) return;
  try { S.displays = await d.screen.getAllDisplays(); } catch (e) { return; }
  if (!S.displays.length) return;
  const keep = S.display && S.displays.find(x => x.id === S.display.id);
  if (keep) { S.display = keep; return; }
  S.display = chooseDisplay();
}
export function primaryDisplay() {
  return S.displays.find(x => x.bounds.x === 0 && x.bounds.y === 0) || S.displays[0];
}
function chooseDisplay(savedId) {
  const m = S.settings.monitors;
  if (m !== 'all' && m !== 'primary') { const f = S.displays.find(x => String(x.id) === String(m)); if (f) return f; }
  if (m === 'all' && savedId != null) { const f = S.displays.find(x => x.id === savedId); if (f) return f; }
  return primaryDisplay();
}
// what the app says about the overlay window after we ask it to move (only what a log line needs)
const brief = (v) => { try { return v && typeof v === 'object' ? JSON.stringify(v).slice(0, 160) : v; } catch (e) { return String(v); } };
async function askBounds(b) {
  try { const got = await S.desk.window.setBounds(b); log('bounds', b, got == null ? '' : 'app answered ' + brief(got)); return true; }
  catch (e) { console.warn('setBounds', e); log('setBounds failed', String(e?.message || e)); return false; }
}
async function setWin(r) {
  // one pixel short of the screen: Windows treats a focused borderless window that exactly fills a monitor as
  // full-screen and stops blending it with what's behind (it turns blank or gray until another window is clicked)
  const b = { x: r.x, y: r.y, width: r.width, height: r.height - 1 };
  await askBounds(b);
  S.win = b;
  return b;
}
export async function placeOnDisplay(disp) {
  S.display = disp; S.spanned = false;
  await setWin(disp.workArea);
  S.W = innerWidth; S.H = innerHeight;      // page px (the Claude window may be zoomed); main.js measures again
}

// ---------- one window over every screen ----------
// With "All screens" the overlay covers the box around all of your screens, so Saki walks, runs and is carried
// from one screen to the next with nothing in between: the window never moves while she crosses. Only the part
// that is drawn (S.view, around her) changes. Screens with different scaling fall back to one screen at a time.
let spanFailed = false;
export function spanRect() {
  const ds = S.displays || [];
  if (S.settings.monitors !== 'all' || ds.length < 2 || spanFailed) return null;
  const sc = ds[0].scaleFactor || 1;
  if (ds.some(d => Math.abs((d.scaleFactor || 1) - sc) > 0.01)) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const d of ds) { const a = d.workArea; x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + a.width); y1 = Math.max(y1, a.y + a.height); }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// cover every screen if we can; else the one screen she lives on. Returns true when spanning.
export async function placeWindow(prefer) {
  const r = spanRect();
  if (r) {
    // Ask for the big window, then see whether the page really grew. Nothing else changes until we know:
    // S.win and S.spanned keep describing the window as it is, so she is never drawn for a layout that isn't there.
    const b = { x: r.x, y: r.y, width: r.width, height: r.height - 1 };
    const sc = S.displays[0].scaleFactor || 1;
    // page (CSS) px per screen px = scaling / devicePixelRatio (the Claude window may be zoomed in or out)
    const want = () => b.width * sc / (devicePixelRatio || 1);
    S.placing = true;
    let ok = false;
    try {
      await askBounds(b);
      for (let i = 0; i < 20 && !ok; i++) { ok = Math.abs(innerWidth - want()) < Math.max(4, want() * 0.01); if (!ok) await sleep(100); }
    } finally { S.placing = false; }
    if (ok) { S.win = b; S.spanned = true; S.display = prefer || S.display || chooseDisplay(); return true; }
    spanFailed = true; log('span refused: page', innerWidth, 'wanted', Math.round(want()), 'so one screen at a time');
  }
  await placeOnDisplay(prefer || S.display || chooseDisplay());
  return false;
}
export async function initDisplays(savedId) {
  await refreshDisplays();
  if (!S.displays.length) return;
  await placeWindow(chooseDisplay(savedId));
}
export function wantedWin() { return spanRect() || S.display?.workArea || null; }
// a screen's rectangle in page (CSS) px, relative to the overlay
export function dispCss(d) {
  if (!S.win || !S.win.width) return null;
  const z = S.W / S.win.width, a = d.workArea;
  return { id: d.id, x: (a.x - S.win.x) * z, y: (a.y - S.win.y) * z, w: a.width * z, h: a.height * z, primary: d.bounds.x === 0 && d.bounds.y === 0, label: d.label };
}
// the screens inside the overlay, in page px (one rectangle for the whole page outside the desktop)
export function screenRects() {
  if (S.mode === 'desktop' && S.win) {
    if (S.spanned) return S.displays.map(dispCss).filter(Boolean);
    if (S.display) return [{ ...dispCss(S.display), x: 0, y: 0, w: S.W, h: S.H }];
  }
  return [{ id: 0, x: 0, y: 0, w: S.W, h: S.H, primary: true }];
}
export function screenAt(x, y, rects = screenRects()) {
  let best = null, bd = Infinity;
  for (const r of rects) {
    const dx = Math.max(r.x - x, 0, x - (r.x + r.w)), dy = Math.max(r.y - y, 0, y - (r.y + r.h)), d = dx + dy;
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}
export const displayById = (id) => (S.displays || []).find(d => d.id === id);
// the display next to the current one on a side (-1 left, +1 right), if they touch
export function neighbour(side, skipId = null) {
  if (S.settings.monitors !== 'all' || !S.display || S.spanned) return null;
  const b = S.display.bounds;
  let best = null;
  for (const o of S.displays) {
    if (o.id === S.display.id || o.id === skipId) continue;
    const ob = o.bounds;
    const touch = side > 0 ? Math.abs(ob.x - (b.x + b.width)) < 8 : Math.abs(ob.x + ob.width - b.x) < 8;
    const overlap = Math.min(b.y + b.height, ob.y + ob.height) - Math.max(b.y, ob.y);
    if (touch && overlap > 100) best = o;
  }
  return best;
}

// ---------- mouse pass-through ----------
let ignoring = null;
export function setInteractive(on) {
  if (S.mode !== 'desktop') return;
  const want = !on;
  if (ignoring === want) return;
  ignoring = want;
  S.desk.window.setIgnoreMouseEvents(want, { forward: true }).catch((e) => { ignoring = null; log('setIgnoreMouseEvents failed', String(e?.message || e)); });
}
export function isInteractive() { return ignoring === false; }

// ---------- windows helper ----------
// It prints a line only when something changed (and one every 1.5 s as a sign of life), looks more often while a window is
// moving, and ends by itself when nobody reads what it prints. "idle" is how long ago any key or the mouse was last used.
const CS = String.raw`
using System; using System.Text; using System.Runtime.InteropServices;
public static class SakiWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public delegate bool MonProc(IntPtr m, IntPtr dc, IntPtr r, IntPtr d);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int cb; public RECT rcM; public RECT rcW; public int flags; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [StructLayout(LayoutKind.Sequential)] struct LII { public uint cb; public uint t; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII p);
  public static long Idle() { var i = new LII(); i.cb = 8; if (!GetLastInputInfo(ref i)) return -1; return unchecked((uint)Environment.TickCount - i.t); }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonProc f, IntPtr d);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO mi);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  static string Esc(string s) { var b = new StringBuilder(); foreach (char c in s) { if (c == '"' || c == '\\' || c < 32) b.Append(' '); else b.Append(c); } return b.ToString(); }
  public static string Snap() {
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch {}
    var sb = new StringBuilder(); IntPtr fg = GetForegroundWindow(); bool first = true;
    sb.Append("{\"fg\":").Append(fg.ToInt64()).Append(",\"mons\":[");
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (m, dc, rr, d) => {
      var mi = new MONITORINFO(); mi.cb = Marshal.SizeOf(mi); GetMonitorInfo(m, ref mi);
      if (!first) sb.Append(','); first = false;
      sb.Append('[').Append(mi.rcM.L).Append(',').Append(mi.rcM.T).Append(',').Append(mi.rcM.R).Append(',').Append(mi.rcM.B).Append(',')
        .Append(mi.rcW.L).Append(',').Append(mi.rcW.T).Append(',').Append(mi.rcW.R).Append(',').Append(mi.rcW.B).Append(',').Append(mi.flags & 1).Append(']');
      return true; }, IntPtr.Zero);
    sb.Append("],\"wins\":["); first = true;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      int cl = 0; DwmGetWindowAttribute(h, 14, out cl, 4); if (cl != 0) return true;
      RECT r; if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r);
      if (r.R - r.L < 80 || r.B - r.T < 40) return true;
      int ex = GetWindowLong(h, -20);
      var t = new StringBuilder(256); GetWindowText(h, t, 256);
      var c = new StringBuilder(128); GetClassName(h, c, 128);
      int fl = (IsIconic(h) ? 1 : 0) | (IsZoomed(h) ? 2 : 0) | ((ex & 0x80) != 0 ? 4 : 0) | ((ex & 0x8) != 0 ? 8 : 0) | (h == fg ? 32 : 0) | ((ex & 0x80000) != 0 ? 64 : 0) | ((ex & 0x20) != 0 ? 128 : 0);
      if (!first) sb.Append(','); first = false;
      sb.Append('[').Append(h.ToInt64()).Append(',').Append(r.L).Append(',').Append(r.T).Append(',').Append(r.R).Append(',').Append(r.B).Append(',').Append(fl)
        .Append(",\"").Append(Esc(t.ToString())).Append("\",\"").Append(Esc(c.ToString())).Append("\"]");
      return true; }, IntPtr.Zero);
    sb.Append("]}"); return sb.ToString();
  }
}`;
const PS = `$ErrorActionPreference='SilentlyContinue'
Add-Type -TypeDefinition @'
${CS}
'@
$prev = ''; $said = [Diagnostics.Stopwatch]::StartNew(); $moved = [Diagnostics.Stopwatch]::StartNew()
while ($true) {
  $s = [SakiWin]::Snap(); $new = $s -cne $prev
  if ($new) { $moved.Restart() }
  if ($new -or $said.ElapsedMilliseconds -gt 1500) {
    try { [Console]::Out.WriteLine('{"idle":' + [SakiWin]::Idle() + ',' + $s.Substring(1)); [Console]::Out.Flush() } catch { exit }
    $prev = $s; $said.Restart()
  }
  if ($moved.ElapsedMilliseconds -lt 2000) { Start-Sleep -Milliseconds 110 } else { Start-Sleep -Milliseconds 420 }
}`;

function encodePS(str) {
  let bin = '';
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); bin += String.fromCharCode(c & 255, c >> 8); }
  return btoa(bin);
}

let proc = null;
export function startWindowWatch(onSnap, onFail) {
  const d = S.desk;
  if (!d?.childProcess || proc) return;
  let buf = '', got = false;
  try {
    proc = d.childProcess.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePS(PS)]);
  } catch (e) { proc = null; onFail?.(e); return; }
  proc.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      try { const j = JSON.parse(line); if (j.wins) { got = true; onSnap(j); } } catch (e) {}
    }
    if (buf.length > 2e6) buf = '';
  });
  proc.on('error', (e) => { proc = null; onFail?.(e); });
  proc.on('exit', () => { const mine = proc; proc = null; if (!mine) return; if (!got) onFail?.(new Error('helper exited')); else setTimeout(() => startWindowWatch(onSnap, onFail), 3000); });
}
export function stopWindowWatch() { if (proc) { proc.kill().catch(() => {}); proc = null; } }

// physical-pixel rects from the helper -> CSS px relative to the overlay
export function makeMapper(snap) {
  const mons = (snap.mons || []).map(m => ({ L: m[0], T: m[1], R: m[2], B: m[3], wL: m[4], wT: m[5], wR: m[6], wB: m[7], primary: !!m[8] }));
  const disps = S.displays.slice();
  const pairs = [];
  const used = new Set();
  // match by physical size, then by left-to-right order
  const sortedD = disps.slice().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  const sortedM = mons.slice().sort((a, b) => a.L - b.L || a.T - b.T);
  for (const d of sortedD) {
    const w = Math.round(d.bounds.width * d.scaleFactor), h = Math.round(d.bounds.height * d.scaleFactor);
    let m = sortedM.find(m => !used.has(m) && Math.abs(m.R - m.L - w) <= 3 && Math.abs(m.B - m.T - h) <= 3);
    if (!m) m = sortedM.find(m => !used.has(m));
    if (m) { used.add(m); pairs.push({ d, m }); }
  }
  const wa = S.win ? { x: S.win.x, y: S.win.y, width: S.win.width } : S.display?.workArea || { x: 0, y: 0, width: S.W, height: S.H };
  // the Claude window may zoom the page: page CSS px per screen DIP
  const zoom = wa.width ? S.W / wa.width : 1;
  // (rx, ry): a point inside the window used to pick its monitor, so right/bottom edges map with the same monitor
  // the monitor a point is on; a point off every monitor (a window hanging past an edge) counts for the nearest one
  const near = (X, Y) => { let best = pairs[0], bd = Infinity; for (const p of pairs) { const d = Math.max(p.m.L - X, 0, X - p.m.R) + Math.max(p.m.T - Y, 0, Y - p.m.B); if (d < bd) { bd = d; best = p; } } return best; };
  const toCss = (X, Y, rx = X, ry = Y) => {
    let p = pairs.find(p => rx >= p.m.L && rx < p.m.R && ry >= p.m.T && ry < p.m.B) || near(rx, ry);
    if (!p) return [(X - wa.x) * zoom, (Y - wa.y) * zoom];
    const s = p.d.scaleFactor || 1;
    return [(p.d.bounds.x + (X - p.m.L) / s - wa.x) * zoom, (p.d.bounds.y + (Y - p.m.T) / s - wa.y) * zoom];
  };
  const monOf = (X, Y) => pairs.find(p => X >= p.m.L && X < p.m.R && Y >= p.m.T && Y < p.m.B);
  return { toCss, monOf, pairs };
}

// ---------- tray and shortcut ----------
export async function setupTray(items, icon) {
  const d = S.desk;
  if (!d?.tray) return false;
  try { return await d.tray.set({ icon, iconIsTemplate: false, title: 'Saki', toolTip: 'Saki lives here. Click for her action bar.', menu: items }); }
  catch (e) { return false; }
}
export async function setupShortcut(accel, fn) {
  const d = S.desk;
  if (!d?.globalShortcut) return false;
  try { return await d.globalShortcut.register(accel, fn); } catch (e) { return false; }
}
