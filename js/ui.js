// Action bar, commands, settings, thought bubbles and toasts.
import { S, save, MODEL } from './state.js';
import { MODEL_LIST } from './models.js';
import { screenRects, screenAt } from './desk.js';
import { COMMANDS, GROUPS, holding, hasBed } from './commands.js';

const $ = (id) => document.getElementById(id);
const bar = $('bar'), commands = $('commands'), toys = $('toys'), settings = $('settings'), bubbleEl = $('bubble'), toastEl = $('toast');
export const UI = { barMode: 'off', barUntil: 0, pinned: false, handlers: {}, userHidden: false, moving: null };

// line icons, drawn once in index.html
const icon = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const ICONS = { heart: 'heart', food: 'bowl', water: 'drop', ball: 'ball', rope: 'rope', toy: 'squeak' };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

export function initUI(handlers) {
  UI.handlers = handlers;
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'commands') { paintCommands(); togglePop(commands, 620); return; }
    if (act === 'toys') { togglePop(toys, 356); return; }
    closeTricks();
    if (act === 'settings') { openSettings(); return; }
    handlers.action?.(act);
    UI.barUntil = performance.now() + 4000;
  });
  buildCommands();
  commands.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cmd]'); if (!b) return;
    handlers.trick?.(b.dataset.cmd);
    if (b.dataset.cmd === 'praise') { paintCommands(); return; }        // praise and release can follow each other: the menu stays for praise
    closeTricks();
  });
  toys.addEventListener('click', (e) => {
    const b = e.target.closest('[data-toy]'); if (!b) return;
    closeTricks(); handlers.action?.(b.dataset.toy);
    UI.barUntil = performance.now() + 4000;
  });
  // settings controls
  const st = S.settings;
  $('sSize').oninput = (e) => { handlers.size?.(+e.target.value); paintSettings(); };
  $('sVol').oninput = (e) => { st.volume = +e.target.value; st.muted = st.volume === 0; handlers.volume?.(); paintSettings(); save(true); };
  $('sBark').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; st.barks = b.dataset.v; paintSettings(); save(true); };
  $('sAtt').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; st.attention = b.dataset.v; paintSettings(); save(true); };
  $('sQual').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; if (st.quality !== b.dataset.v) { st.quality = b.dataset.v; save(true); } paintSettings(); };
  for (const [id, key] of [['sWin', 'windows'], ['sFollow', 'follow'], ['sGlass', 'glass'], ['sFull', 'fullscreenHide'], ['sOther', 'otherSounds'], ['sToy', 'toySounds'], ['sRag', 'ragdoll']]) {
    $(id).onchange = (e) => { st[key] = e.target.checked; save(true); handlers.setting?.(key); };
  }
  $('sMon').onchange = (e) => { st.monitors = e.target.value; save(true); handlers.setting?.('monitors'); };
  initModelPicker();
  $('sHair').onchange = (e) => { st.hair = e.target.checked ? 'on' : 'off'; save(true); setTimeout(() => location.reload(), 250); };
  $('sBarOp').oninput = (e) => { st.barOpacity = +e.target.value; applyBarOpacity(); paintSettings(); save(true); };
  $('sBarReset').onclick = () => { st.barPos = null; save(true); toast('The action bar is back at the top.', 2600, 'check'); };
  initBarMove();
  applyBarOpacity();
  $('sClose').onclick = $('sX').onclick = closeSettings;
  settings.addEventListener('input', (e) => { if (e.target.type === 'range') fillRange(e.target); });
  settings.addEventListener('keydown', keepTab);
  initMenus(); initNeedTips(); initRipple();
  $('sHide').onclick = () => { closeSettings(); handlers.hide?.(); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSettings(); closeTricks(true); handlers.escape?.(); } });
}
// The commands menu, built from the list in commands.js: each group is a column, the extras and OK / Good girl are lines under them.
function buildCommands() {
  const btn = (c, cls = '') => `<button class="chip ${cls}" data-cmd="${c.id}" aria-description="${c.hint}">${c.label}</button>`;
  const of = (g) => COMMANDS.filter(c => c.group === g);
  commands.innerHTML = GROUPS.slice(0, 5).map(g => `<div class="grp" role="group" aria-label="${g}"><h4>${g}</h4>${of(g).map(c => btn(c)).join('')}</div>`).join('')
    + `<div class="line" role="group" aria-label="More"><h4>More</h4>${of('More').map(c => btn(c)).join('')}</div>`
    + `<div class="line" role="group" aria-label="Release and praise">${btn({ id: 'ok', label: 'OK / Free', hint: 'Releases her from what she is holding.' }, 'go pri')}${btn({ id: 'praise', label: 'Good girl', hint: 'Praise. It counts toward her streak.' }, 'go')}</div>`;
  // what each one does: a tooltip under the menu, in line with the item under the mouse (after a moment) or in focus
  const tip = $('cmdTip'); let t = 0;
  const hide = () => { clearTimeout(t); tip.classList.remove('on'); };
  const show = (b, ms) => {
    clearTimeout(t); if (!b) return hide();
    t = setTimeout(() => {
      if (!commands.classList.contains('on')) return;
      tip.textContent = b.getAttribute('aria-description');
      const r = b.getBoundingClientRect(), m = commands.getBoundingClientRect(), a = barArea(), w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.round(Math.max(a.x + 8, Math.min(r.left + r.width / 2 - w / 2, a.x + a.w - w - 8))) + 'px';
      tip.style.top = Math.round(m.bottom + 6 + h < a.y + a.h ? m.bottom + 6 : Math.max(a.y + 4, m.top - 6 - h)) + 'px';      // outside the menu, so it covers no other item
      tip.classList.add('on');
    }, ms);
  };
  commands.addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') show(e.target.closest('[data-cmd]'), tip.classList.contains('on') ? 60 : 350); });
  commands.addEventListener('pointerleave', hide); commands.addEventListener('focusout', hide); commands.addEventListener('scroll', hide);
  commands.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) show(e.target.closest('[data-cmd]'), 350); });
}
// a dot marks the command she is holding
function paintCommands() {
  const now = holding();
  for (const b of commands.querySelectorAll('[data-cmd]')) { if (b.dataset.cmd === now) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
  commands.querySelector('[data-cmd=bedaway]').disabled = !hasBed();
}
// the nearest item in the direction of an arrow key
function nearest(items, from, key) {
  const c = (b) => { const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const [x, y] = c(from), v = key === 'ArrowUp' || key === 'ArrowDown', s = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  let best = null, bd = Infinity, wrap = null, wd = Infinity;
  for (const b of items) {
    if (b === from) continue;
    const [bx, by] = c(b), along = (v ? by - y : bx - x) * s, across = Math.abs(v ? bx - x : by - y);
    if (!v && across > 14) continue;                               // left and right stay in the row
    const d = Math.round(along / 12) * 1000 + across;              // the next row first, then the item closest in it
    if (along > 4 && d < bd) { bd = d; best = b; }
    if (along < -4 && d < wd) { wd = d; wrap = b; }                 // round to the far side
  }
  return best || wrap || from;
}
// the two flyouts above the bar: Commands and Toys (one open at a time)
function togglePop(pop, w) {
  const on = !pop.classList.contains('on');
  closeTricks();
  pop.classList.toggle('on', on); bar.querySelector(`[data-act=${pop.id}]`).setAttribute('aria-expanded', on);
  if (on) {
    const r = bar.getBoundingClientRect(), b = bar.querySelector(`[data-act=${pop.id}]`).getBoundingClientRect();
    w = pop.offsetWidth || w;
    const a = barArea(), h = pop.offsetHeight;
    const left = Math.max(a.x + 8, Math.min((pop === commands ? r.left + r.width / 2 : b.left + b.width / 2) - w / 2, a.x + a.w - w - 8));
    pop.style.left = Math.round(left) + 'px';
    // over the bar when it fits there, else under it; never off the screen
    const over = r.top - a.y, under = a.y + a.h - r.bottom, up = over > h + 14 || over > under;
    pop.classList.toggle('up', up);
    pop.style.top = Math.round(up ? Math.max(a.y + 6, r.top - 6 - h) : Math.max(a.y + 6, Math.min(r.bottom + 6, a.y + a.h - h - 6))) + 'px';
    pop.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }
}
// arrows, Home and End move inside an open menu; Tab leaves it; a press anywhere else closes it
function initMenus() {
  for (const pop of [commands, toys]) {
    for (const b of pop.querySelectorAll('button')) b.setAttribute('role', 'menuitem');
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); closeTricks(true); return; }
      const items = [...pop.querySelectorAll('button:not(:disabled)')], i = items.indexOf(document.activeElement), n = items.length; if (i < 0) return;
      if (pop === commands && e.key.startsWith('Arrow')) { e.preventDefault(); nearest(items, document.activeElement, e.key).focus(); return; }
      const cols = getComputedStyle(pop).gridTemplateColumns.split(' ').length;
      const j = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + cols, ArrowUp: i - cols, Home: 0, End: n - 1 }[e.key];
      if (j === undefined) return;
      e.preventDefault(); items[(j + n) % n].focus();
    });
  }
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest?.('.pop, #bar')) closeTricks(); }, true);
}
export function closeTricks(refocus = false) {
  $('cmdTip').classList.remove('on');
  for (const pop of [commands, toys]) {
    const b = bar.querySelector(`[data-act=${pop.id}]`), open = pop.classList.contains('on');
    pop.classList.remove('on'); b?.setAttribute('aria-expanded', 'false');
    if (open && pop.contains(document.activeElement)) { if (refocus) b?.focus(); else document.activeElement.blur(); }
  }
}
// The model picker: one card per model in the registry (thumbnail, name, how it moves, a line about it).
// Arrow keys, Home and End move between cards; Enter or Space picks one. Picking saves and restarts her.
const PAW = icon('paw');
function initModelPicker() {
  const grid = $('sModel'); if (!grid) return;
  grid.textContent = '';
  for (const m of MODEL_LIST) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mcard'; b.dataset.v = m.id;
    b.title = [m.name, m.blurb, m.credits].filter(Boolean).join(' · ');
    let th;
    if (m.thumb) { th = document.createElement('img'); th.src = m.thumb; th.alt = ''; th.decoding = 'async'; th.draggable = false; }
    else { th = document.createElement('span'); th.innerHTML = PAW; }
    th.className = 'mthumb';
    const tx = document.createElement('span');
    for (const [cls, text] of [['mname', m.name], ['mtag', m.anim?.label], ['mblurb', m.blurb]]) {
      if (!text) continue;
      const s = document.createElement('span'); s.className = cls; s.textContent = text; tx.appendChild(s);
    }
    b.setAttribute('aria-label', `${m.name}. Moves: ${m.anim?.label || 'natural'}. ${m.blurb || ''}`);
    b.append(th, tx); grid.appendChild(b);
  }
  const note = $('sModelNote');
  if (note && MODEL_LIST.length > 1) note.textContent = `${MODEL_LIST.length} looks, each with its own way of moving. Choosing one restarts her.`;
  grid.onclick = (e) => {
    const b = e.target.closest('.mcard'); if (!b || S.settings.model === b.dataset.v) return;
    S.settings.model = b.dataset.v; save(true); paintModels();
    setTimeout(() => location.reload(), 250);
  };
  grid.onkeydown = (e) => {
    const cards = [...grid.children], i = cards.indexOf(document.activeElement); if (i < 0) return;
    const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + cols, ArrowUp: i - cols, Home: 0, End: cards.length - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    const t = cards[Math.max(0, Math.min(cards.length - 1, j))];
    for (const c of cards) c.tabIndex = c === t ? 0 : -1;
    t.focus(); t.scrollIntoView({ block: 'nearest' });
  };
  grid.onscroll = moreBelow;
}
// fade the bottom edge of the picker while there are cards below it
function moreBelow() { const g = $('sModel'); if (g) g.classList.toggle('more', g.scrollHeight - g.scrollTop - g.clientHeight > 6); }
function paintModels(reveal = false) {
  const grid = $('sModel'); if (!grid) return;
  const focusIn = grid.contains(document.activeElement);
  for (const b of grid.children) {
    const on = b.dataset.v === S.settings.model;
    b.setAttribute('aria-pressed', on);
    if (!focusIn) b.tabIndex = on ? 0 : -1;            // one tab stop: the chosen card
    if (on && reveal) grid.scrollTop = Math.max(0, b.offsetTop - grid.offsetTop - (grid.clientHeight - b.offsetHeight) / 2);
  }
  if (!focusIn && ![...grid.children].some(b => b.tabIndex === 0) && grid.firstElementChild) grid.firstElementChild.tabIndex = 0;
  moreBelow();
}
let opener = null, needT = 0;
export function openSettings() {
  if (!UI.settingsOpen) opener = document.activeElement;
  closeTricks(); paintSettings(); settings.classList.add('on'); UI.settingsOpen = true; paintModels(true);
  settings.focus({ preventScroll: true });
  clearInterval(needT); needT = setInterval(paintNeeds, 1000);
}
export function closeSettings() {
  if (!UI.settingsOpen) return;
  settings.classList.remove('on'); UI.settingsOpen = false; clearInterval(needT);
  if (settings.contains(document.activeElement)) { document.activeElement.blur(); if (opener && opener !== document.body) opener.focus?.({ preventScroll: true }); }
  opener = null;
}
// Tab stays inside the open settings
function keepTab(e) {
  if (e.key !== 'Tab') return;
  const f = [...settings.querySelectorAll('button, input, select')].filter(x => !x.disabled && x.tabIndex >= 0);
  const at = document.activeElement, first = f[0], last = f[f.length - 1];
  if (e.shiftKey ? (at === first || at === settings) : at === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
}
const fillRange = (el) => el.style.setProperty('--val', (el.value - el.min) / (el.max - el.min) * 100 + '%');
// her needs (1 = content): meters in Settings, and a word in the bar's tooltips
const need = (k) => Math.max(0, Math.min(1, +S.needs[k] || 0));
function paintNeeds() {
  for (const m of $('sNeeds').children) {
    const v = need(m.dataset.need);
    m.querySelector('b').style.setProperty('--v', v.toFixed(3));
    if (!m.hasAttribute('role')) { m.setAttribute('role', 'meter'); m.setAttribute('aria-label', m.textContent); m.setAttribute('aria-valuemin', 0); m.setAttribute('aria-valuemax', 100); }
    m.setAttribute('aria-valuenow', Math.round(v * 100)); m.title = `${Math.round(v * 100)}%`;
  }
}
const FEELS = {
  food: ['hunger', 'hungry', 'could eat', 'full'], water: ['thirst', 'thirsty', 'could drink', 'not thirsty'], nap: ['energy', 'tired', 'a little tired', 'rested'],
  pet: ['affection', 'misses you', 'would like a cuddle', 'feels loved'], toys: ['fun', 'bored', 'up for a game', 'had fun'],
};
function initNeedTips() {
  const say = (e) => {
    const b = e.target.closest?.('[data-act]'), f = b && FEELS[b.dataset.act]; if (!f) return;
    b.dataset.base ??= b.dataset.tip;
    const v = need(f[0]); b.dataset.tip = `${b.dataset.base} · ${f[v < 0.35 ? 1 : v < 0.7 ? 2 : 3]}`;
  };
  bar.addEventListener('pointerover', say); bar.addEventListener('focusin', say);
}
// a press spreads from the pointer on every plain button
function initRipple() {
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('.btn, #bar button'); if (!b || b.disabled || calm.matches) return;
    const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2;
    const w = document.createElement('span'), c = document.createElement('i'); w.className = 'rip';
    c.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    w.appendChild(c); b.appendChild(w); setTimeout(() => w.remove(), 600);
  });
}
export function paintSettings() {
  const st = S.settings;
  $('sSize').value = st.size; $('sSizeV').textContent = `${st.size} px`;
  $('sVol').value = st.muted ? 0 : st.volume; $('sVolV').textContent = `${Math.round($('sVol').value * 100)}%`;
  for (const b of $('sBark').children) b.setAttribute('aria-pressed', b.dataset.v === st.barks);
  for (const b of $('sQual').children) b.setAttribute('aria-pressed', b.dataset.v === st.quality);
  for (const b of $('sAtt').children) b.setAttribute('aria-pressed', b.dataset.v === (st.attention || 'sometimes'));
  $('sToy').checked = st.toySounds !== false;
  $('sRag').checked = st.ragdoll !== false;
  $('sBarOp').value = barOpacity(); $('sBarOpV').textContent = `${Math.round(barOpacity() * 100)}%`;
  $('sOther').checked = !!st.otherSounds; paintModels(); $('sHair').checked = st.hair !== 'off'; $('sWin').checked = st.windows; $('sFollow').checked = st.follow; $('sGlass').checked = st.glass; $('sFull').checked = st.fullscreenHide;
  $('sWin').disabled = !S.canWindows; $('sWinNote').textContent = S.canWindows ? '' : (S.mode === 'desktop' ? 'Needs the full access permission.' : 'Works in the desktop app.');
  const sel = $('sMon'); sel.innerHTML = '';
  const opts = [['all', 'All screens (she can walk between them)'], ['primary', 'Main screen only']];
  S.displays.forEach((d, i) => opts.push([String(d.id), `Only ${d.label || 'screen ' + (i + 1)} (${d.size.width}×${d.size.height})`]));
  for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
  sel.value = st.monitors; sel.disabled = S.mode !== 'desktop';
  for (const r of settings.querySelectorAll('input[type=range]')) fillRange(r);
  paintNeeds();
  const s = S.stats, days = Math.max(1, Math.round((Date.now() - s.since) / 864e5));
  $('sStats').textContent = `Together ${days} day${days > 1 ? 's' : ''} · ${s.pets} petting sessions · ${s.meals} meals · ${s.throws} throws · ${s.tricks} commands${s.streak > 1 ? ` · streak ${s.streak}${s.bestStreak > s.streak ? ` (best ${s.bestStreak})` : ''}` : ''}`;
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
export function bubble(kind, sec = 3) {
  bubbleEl.innerHTML = icon(ICONS[kind] || 'heart');
  bubbleEl.classList.add('on'); bubbleT = performance.now() + sec * 1000;
}
export function updateBubble(x, y) {
  if (!bubbleEl.classList.contains('on')) return;
  if (performance.now() > bubbleT) { bubbleEl.classList.remove('on'); return; }
  bubbleEl.style.left = Math.round(x + 34) + 'px'; bubbleEl.style.top = Math.round(y - 6) + 'px';
}
let toastT = 0;
// mark: 'info' for a hint, 'check' for something that is done
export function toast(msg, ms = 2600, mark = 'info') {
  toastEl.innerHTML = icon(mark, mark === 'check' ? 'ok' : '') + '<span></span>'; toastEl.lastChild.textContent = msg;
  if (!toastEl.classList.contains('on')) { toastEl.classList.add('pre'); void toastEl.offsetWidth; toastEl.classList.remove('pre'); toastEl.classList.add('on'); }
  clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), Math.max(ms, msg.length * 50));      // long notes stay long enough to read
}
export function uiHitAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return !!el?.closest?.('[data-hit]');
}
