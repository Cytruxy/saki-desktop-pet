// Action bar, tricks, settings, thought bubbles and toasts.
import { S, save, MODEL } from './state.js';
import { screenRects, screenAt } from './desk.js';

const $ = (id) => document.getElementById(id);
const bar = $('bar'), tricks = $('tricks'), toys = $('toys'), settings = $('settings'), bubbleEl = $('bubble'), toastEl = $('toast');
export const UI = { barMode: 'off', barUntil: 0, pinned: false, handlers: {}, userHidden: false, moving: null };

const ICONS = {
  heart: '<svg viewBox="0 0 24 24" fill="#e0675a"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  food: '<svg viewBox="0 0 24 24" fill="none" stroke="#a5563a" stroke-width="1.8" stroke-linejoin="round"><path d="M3 12h18l-1.6 6.2A2.4 2.4 0 0 1 17.1 20H6.9a2.4 2.4 0 0 1-2.3-1.8z" fill="#c0503a" stroke="none"/><circle cx="8" cy="9.5" r="1.4" fill="#8b5a2b" stroke="none"/><circle cx="12" cy="8.5" r="1.4" fill="#8b5a2b" stroke="none"/><circle cx="16" cy="9.5" r="1.4" fill="#8b5a2b" stroke="none"/></svg>',
  water: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.4 6 11a6 6 0 0 1-12 0c0-4.6 6-11 6-11z" fill="#4c95d0"/></svg>',
  ball: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#cfe33c"/><path d="M5.6 5.6c3.3 3.1 3.3 9.7 0 12.8M18.4 5.6c-3.3 3.1-3.3 9.7 0 12.8" fill="none" stroke="#fff" stroke-width="1.6"/></svg>',
  rope: '<svg viewBox="0 0 24 24" stroke-linecap="round"><path d="M6.5 17.5 17.5 6.5" fill="none" stroke="#e9dcc0" stroke-width="4.2"/><path d="m8.2 17.2 1.8-3.2M11.2 14.2l1.8-3.2M14.2 11.2l1.8-3.2" fill="none" stroke="#3f7fbf" stroke-width="1.6"/><circle cx="5.2" cy="18.8" r="3" fill="#d4553e"/><circle cx="18.8" cy="5.2" r="3" fill="#d4553e"/></svg>',
  toy: '<svg viewBox="0 0 24 24"><circle cx="8" cy="7.4" r="2.2" fill="#35b3a4"/><circle cx="14" cy="7.2" r="2.2" fill="#35b3a4"/><ellipse cx="11.5" cy="13.5" rx="8" ry="6.4" fill="#35b3a4"/><ellipse cx="14.5" cy="14.5" rx="4.6" ry="4" fill="#f6ead2"/><circle cx="13.2" cy="12.3" r=".9" fill="#2a2320"/><circle cx="18.2" cy="14.2" r="1" fill="#2a2320"/></svg>',
};

export function initUI(handlers) {
  UI.handlers = handlers;
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'tricks') { togglePop(tricks, 290); return; }
    if (act === 'toys') { togglePop(toys, 356); return; }
    closeTricks();
    if (act === 'settings') { openSettings(); return; }
    handlers.action?.(act);
    UI.barUntil = performance.now() + 4000;
  });
  tricks.addEventListener('click', (e) => {
    const b = e.target.closest('[data-trick]'); if (!b) return;
    closeTricks(); handlers.trick?.(b.dataset.trick);
  });
  toys.addEventListener('click', (e) => {
    const b = e.target.closest('[data-toy]'); if (!b) return;
    closeTricks(); handlers.action?.(b.dataset.toy);
    UI.barUntil = performance.now() + 4000;
  });
  // settings controls
  const st = S.settings;
  $('sSize').oninput = (e) => { handlers.size?.(+e.target.value); paintSettings(); };
  $('sVol').oninput = (e) => { st.volume = +e.target.value; st.muted = st.volume === 0; handlers.volume?.(); save(true); };
  $('sBark').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; st.barks = b.dataset.v; paintSettings(); save(true); };
  $('sAtt').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; st.attention = b.dataset.v; paintSettings(); save(true); };
  $('sQual').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if (st.quality !== b.dataset.v) { st.quality = b.dataset.v; save(true); toast('Fur detail changes the next time Saki starts.'); } paintSettings(); };
  for (const [id, key] of [['sWin', 'windows'], ['sFollow', 'follow'], ['sGlass', 'glass'], ['sFull', 'fullscreenHide'], ['sOther', 'otherSounds'], ['sToy', 'toySounds'], ['sRag', 'ragdoll']]) {
    $(id).onchange = (e) => { st[key] = e.target.checked; save(true); handlers.setting?.(key); };
  }
  $('sMon').onchange = (e) => { st.monitors = e.target.value; save(true); handlers.setting?.('monitors'); };
  if ($('sModel')) $('sModel').onclick = (e) => { const b = e.target.closest('button'); if (!b || st.model === b.dataset.v) return; st.model = b.dataset.v; save(true); paintSettings(); setTimeout(() => location.reload(), 250); };
  $('sHair').onchange = (e) => { st.hair = e.target.checked ? 'on' : 'off'; save(true); setTimeout(() => location.reload(), 250); };
  $('sBarOp').oninput = (e) => { st.barOpacity = +e.target.value; applyBarOpacity(); paintSettings(); save(true); };
  $('sBarReset').onclick = () => { st.barPos = null; save(true); toast('The action bar is back at the top.'); };
  initBarMove();
  applyBarOpacity();
  $('sClose').onclick = closeSettings;
  $('sHide').onclick = () => { closeSettings(); handlers.hide?.(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSettings(); closeTricks(); handlers.escape?.(); } });
}
// the two flyouts above the bar: Tricks and Toys (one open at a time)
function togglePop(pop, w) {
  const on = !pop.classList.contains('on');
  closeTricks();
  pop.classList.toggle('on', on); bar.querySelector(`[data-act=${pop.id}]`).setAttribute('aria-expanded', on);
  if (on) {
    const r = bar.getBoundingClientRect(), b = bar.querySelector(`[data-act=${pop.id}]`).getBoundingClientRect();
    w = pop.offsetWidth || w;
    const a = barArea();
    const left = Math.min(Math.max(a.x + 8, (pop === tricks ? r.left + r.width / 2 : b.left + b.width / 2) - w / 2), a.x + a.w - w - 8);
    pop.style.left = left + 'px';
    const above = r.top - a.y > 200;
    pop.style.top = above ? '' : (r.bottom + 8) + 'px';
    pop.style.bottom = above ? (innerHeight - r.top + 8) + 'px' : '';
  }
}
export function closeTricks() {
  for (const pop of [tricks, toys]) { pop.classList.remove('on'); bar.querySelector(`[data-act=${pop.id}]`)?.setAttribute('aria-expanded', 'false'); }
}
export function openSettings() { closeTricks(); paintSettings(); settings.classList.add('on'); UI.settingsOpen = true; }
export function closeSettings() { settings.classList.remove('on'); UI.settingsOpen = false; }
export function paintSettings() {
  const st = S.settings;
  $('sSize').value = st.size; $('sSizeV').textContent = `${st.size} px tall`;
  $('sVol').value = st.muted ? 0 : st.volume;
  for (const b of $('sBark').children) b.setAttribute('aria-pressed', b.dataset.v === st.barks);
  for (const b of $('sQual').children) b.setAttribute('aria-pressed', b.dataset.v === st.quality);
  for (const b of $('sAtt').children) b.setAttribute('aria-pressed', b.dataset.v === (st.attention || 'sometimes'));
  $('sToy').checked = st.toySounds !== false;
  $('sRag').checked = st.ragdoll !== false;
  $('sBarOp').value = barOpacity(); $('sBarOpV').textContent = `${Math.round(barOpacity() * 100)}%`;
  $('sOther').checked = !!st.otherSounds; if ($('sModel')) for (const b of $('sModel').children) b.setAttribute('aria-pressed', b.dataset.v === (st.model || 'hd')); $('sHair').checked = st.hair !== 'off'; $('sWin').checked = st.windows; $('sFollow').checked = st.follow; $('sGlass').checked = st.glass; $('sFull').checked = st.fullscreenHide;
  $('sWin').disabled = !S.canWindows; $('sWinNote').textContent = S.canWindows ? '' : (S.mode === 'desktop' ? 'Needs the full access permission.' : 'Works in the desktop app.');
  const sel = $('sMon'); sel.innerHTML = '';
  const opts = [['all', 'All screens (she can walk between them)'], ['primary', 'Main screen only']];
  S.displays.forEach((d, i) => opts.push([String(d.id), `Only ${d.label || 'screen ' + (i + 1)} (${d.size.width}×${d.size.height})`]));
  for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
  sel.value = st.monitors; sel.disabled = S.mode !== 'desktop';
  const s = S.stats, days = Math.max(1, Math.round((Date.now() - s.since) / 864e5));
  $('sStats').textContent = `Together ${days} day${days > 1 ? 's' : ''} · ${s.pets} petting sessions · ${s.meals} meals · ${s.throws} throws · ${s.tricks} tricks`;
}

// The action bar stays put: a bar docked at the top of the screen (or wherever you drag it by its handle).
// It no longer follows Saki. Hover and clicks on her don't move it; only the shortcut or tray hides it.
const barOpacity = () => Math.min(1, Math.max(0.2, +S.settings.barOpacity || 0.9));
function applyBarOpacity() { bar.style.setProperty('--barOp', barOpacity()); }
export function showBar(mode = 'dock') {
  if (mode === 'user') UI.userHidden = false;
  if (UI.userHidden) return;
  UI.barMode = 'dock'; UI.pinned = true;
  bar.classList.add('on');
}
// force: hide it even though it is docked (Saki hidden, the shortcut, the tray). Without force it only closes the flyouts.
export function hideBar(force = false, byUser = false) {
  closeTricks();
  if (!force) return;
  if (byUser) UI.userHidden = true;
  UI.pinned = false; UI.barMode = 'off'; bar.classList.remove('on');
}
export function toggleBar() { if (UI.barMode === 'off') showBar('user'); else hideBar(true, true); }
export const barShown = () => UI.barMode !== 'off';
// The bar lives on one screen (the main one unless you drag it to another); its spot is kept as a fraction of
// that screen. Settings, notes and cards open on the same screen.
function barArea(pos = UI.moving?.pos || S.settings.barPos) {
  const rs = screenRects();
  return rs.find(r => pos && r.id === pos.d) || rs.find(r => r.primary) || rs[0];
}
function barRect(a = barArea()) {
  const w = bar.offsetWidth || 470, h = bar.offsetHeight || 52;
  const minY = a.y + (S.mode === 'preview' ? 64 : 8);                 // below the page header in the browser
  const freeW = Math.max(1, a.w - w - 16), freeH = Math.max(1, a.h - h - 8 - (minY - a.y));
  return { a, w, h, minY, freeW, freeH };
}
let homeKey = '';
export function updateBar() {
  const a = barArea();
  const hk = `${Math.round(a.x)},${Math.round(a.y)},${Math.round(a.w)},${Math.round(a.h)}`;
  if (hk !== homeKey) {
    homeKey = hk;
    const st = document.documentElement.style;
    st.setProperty('--hx', Math.round(a.x) + 'px'); st.setProperty('--hy', Math.round(a.y) + 'px');
    st.setProperty('--hw', Math.round(a.w) + 'px'); st.setProperty('--hh', Math.round(a.h) + 'px');
  }
  if (UI.barMode === 'off') return;
  const r = barRect(a), pos = UI.moving?.pos || S.settings.barPos || { fx: 0.5, fy: 0 };
  const x = a.x + 8 + Math.max(0, Math.min(1, pos.fx)) * r.freeW;
  const y = r.minY + Math.max(0, Math.min(1, pos.fy)) * r.freeH;
  bar.style.transform = 'none';
  bar.style.left = Math.round(x) + 'px'; bar.style.top = Math.round(y) + 'px';
  bar.classList.toggle('low', y - a.y < 60);
}
// drag the bar by its handle; the spot is saved as a fraction of the screen so it survives size changes
function initBarMove() {
  const grip = $('barGrip'); if (!grip) return;
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    closeTricks();
    const br = bar.getBoundingClientRect();
    UI.moving = { dx: e.clientX - br.left, dy: e.clientY - br.top, pos: null, id: e.pointerId };
    try { grip.setPointerCapture(e.pointerId); } catch (x) {}
    bar.classList.add('moving');
  });
  grip.addEventListener('pointermove', (e) => {
    const m = UI.moving; if (!m) return;
    const a = screenAt(e.clientX, e.clientY), r = barRect(a);         // it can go to another screen too
    m.pos = { fx: (e.clientX - m.dx - a.x - 8) / r.freeW, fy: (e.clientY - m.dy - r.minY) / r.freeH, d: a.id };
    m.pos.fx = Math.max(0, Math.min(1, m.pos.fx)); m.pos.fy = Math.max(0, Math.min(1, m.pos.fy));
    updateBar();
  });
  const end = (e) => {
    const m = UI.moving; if (!m) return;
    UI.moving = null; bar.classList.remove('moving');
    try { grip.releasePointerCapture(m.id); } catch (x) {}
    if (m.pos) { S.settings.barPos = { fx: +m.pos.fx.toFixed(4), fy: +m.pos.fy.toFixed(4), d: m.pos.d }; save(true); }
    updateBar();
  };
  grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
  grip.addEventListener('dblclick', () => { S.settings.barPos = null; save(true); updateBar(); });
  grip.addEventListener('keydown', (e) => {          // arrow keys nudge it too
    const k = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.04], ArrowDown: [0, 0.04] }[e.key]; if (!k) return;
    e.preventDefault();
    const p = { ...(S.settings.barPos || { fx: 0.5, fy: 0, d: barArea().id }) };
    p.fx = Math.max(0, Math.min(1, p.fx + k[0])); p.fy = Math.max(0, Math.min(1, p.fy + k[1]));
    S.settings.barPos = p; save(true); updateBar();
  });
}
export const barMoving = () => !!UI.moving;

let bubbleT = 0;
export function bubble(icon, sec = 3) {
  bubbleEl.innerHTML = ICONS[icon] || ICONS.heart;
  bubbleEl.classList.add('on'); bubbleT = performance.now() + sec * 1000;
}
export function updateBubble(x, y) {
  if (!bubbleEl.classList.contains('on')) return;
  if (performance.now() > bubbleT) { bubbleEl.classList.remove('on'); return; }
  bubbleEl.style.left = Math.round(x + 34) + 'px'; bubbleEl.style.top = Math.round(y - 6) + 'px';
}
let toastT = 0;
export function toast(msg, ms = 3200) {
  toastEl.textContent = msg; toastEl.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), ms);
}
export function uiHitAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return !!el?.closest?.('[data-hit]');
}
