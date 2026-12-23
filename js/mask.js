// Saki is drawn over every window, so to look as if she is under or behind one, the part of her canvas that the
// window covers is cut out while she is there (a hole in the canvas' clip path). Nothing else changes.
import { S } from './state.js';

let rects = [], key = '';
// list: rectangles in page px ({ x0, y0, x1, y1 }) that hide her; an empty list shows all of her again
export function setMask(list) {
  const v = S.view || { x: 0, y: 0, w: S.W, h: S.H };
  const k = list.length ? list.map(r => `${Math.round(r.x0)},${Math.round(r.y0)},${Math.round(r.x1)},${Math.round(r.y1)}`).join(';') + `|${v.x},${v.y},${v.w},${v.h}` : '';
  if (k === key) return;
  key = k; rects = list.map(r => ({ ...r }));
  const c = document.getElementById('c'); if (!c) return;
  if (!list.length) { c.style.clipPath = ''; return; }
  const box = c.getBoundingClientRect(), W = box.width, H = box.height;
  // the whole canvas, then each window as a hole (even-odd); holes are kept from overlapping so none cancels another
  let d = `M0 0H${W}V${H}H0Z`, right = -Infinity;
  for (const r of rects.slice().sort((a, b) => a.x0 - b.x0)) {
    const x0 = Math.max(0, r.x0 - box.left, right), x1 = Math.min(W, r.x1 - box.left), y0 = Math.max(0, r.y0 - box.top), y1 = Math.min(H, r.y1 - box.top);
    if (x1 - x0 < 1 || y1 - y0 < 1) continue;
    d += `M${x0.toFixed(1)} ${y0.toFixed(1)}H${x1.toFixed(1)}V${y1.toFixed(1)}H${x0.toFixed(1)}Z`; right = x1;
  }
  c.style.clipPath = `path(evenodd, "${d}")`;
}
// is this point of the page hidden by the mask? (she cannot be petted through a window)
export const masked = (x, y) => rects.some(r => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
export const maskOn = () => rects.length > 0;
