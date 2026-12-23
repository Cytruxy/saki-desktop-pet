// The practice window. In a browser there are no real windows for Saki to climb on or crawl under, so the page
// gets one of its own: drag it by its title bar and she treats it like any window on your desktop.
import { S, clamp, LIFT_PX } from './state.js';
import * as W from './world.js';

let el = null, drag = null, onChange = null;
const P = { fx: 0.74, up: 0.8, gap: 0.3, moved: false, x: 0, y: 0, w: 0, h: 0 };   // fx: centre as a share of the page width; up / gap: metres from the floor to its top and bottom edge
const CSS = `
#demoWin { position: fixed; z-index: 0; box-sizing: border-box; background: var(--surface, #111111); color: var(--text, #ededed); border: 1px solid var(--border, #2e2e2e); border-radius: 4px; overflow: hidden; font: 12px/1.45 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif; pointer-events: none }
#demoWin b { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 10px; background: var(--raised, #1a1a1a); border-bottom: 1px solid var(--border, #2e2e2e); font-weight: 600; letter-spacing: .01em }
#demoWin b i { width: 10px; height: 10px; border-radius: 2px; border: 1px solid var(--muted, #8a8a8a); flex: none }
#demoWin p { margin: 10px 12px; color: var(--muted, #8a8a8a) }
html.desk #demoWin { display: none }`;

function floorY() { return S.H - LIFT_PX; }
function layout() {
  if (!el) return;
  const ppm = S.ppm;
  P.w = clamp(S.W * 0.3, 260, 440);
  if (!P.moved) {
    // one leap up from the floor to its top, and a gap under it lower than she stands
    P.h = Math.max(120, (P.up - P.gap) * ppm);
    P.x = clamp(S.W * P.fx - P.w / 2, 8, S.W - P.w - 8);
    P.y = Math.max(64, floorY() - P.up * ppm);
    P.h = Math.min(P.h, floorY() - P.gap * ppm - P.y);
  }
  P.x = clamp(P.x, 40 - P.w, S.W - 40); P.y = clamp(P.y, 40, floorY() - 30);
  Object.assign(el.style, { left: P.x + 'px', top: P.y + 'px', width: P.w + 'px', height: Math.max(60, P.h) + 'px' });
  const r = W.setDemoWindows([{ h: 9001, x0: P.x, y0: P.y, x1: P.x + P.w, y1: P.y + Math.max(60, P.h), title: 'Practice window' }]);
  if (onChange && r) onChange(r);
}
// changed: called with what moved, the way a snapshot of real windows is (main.js keeps her on it, or lets her drop)
export function initDemo(changed) {
  if (el || S.mode === 'desktop') return;
  onChange = changed;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  el = document.createElement('div'); el.id = 'demoWin'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<b><i></i>Practice window</b><p>Drag me by this bar. Saki jumps on top of me, and crawls under me when the gap is low.</p>';
  document.body.insertBefore(el, document.getElementById('c'));
  addEventListener('resize', () => setTimeout(layout, 0));
  layout();
}
export function removeDemo() { if (el) { el.remove(); el = null; W.setDemoWindows([]); } }
export const relayoutDemo = () => layout();
// the title bar is the handle
export function demoHandleAt(x, y) { return !!el && x >= P.x && x <= P.x + P.w && y >= P.y && y <= P.y + 30; }
export function demoDragStart(x, y) { drag = { dx: x - P.x, dy: y - P.y }; P.moved = true; }
export function demoDragMove(x, y) { if (!drag) return; P.x = x - drag.dx; P.y = y - drag.dy; layout(); }
export function demoDragEnd() { drag = null; }
