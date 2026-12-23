// Renderer: transparent full-screen canvas, an off-axis "fish tank" camera whose glass plane maps 1:1 to
// screen pixels, warm lighting, soft contact shadows, and Saki with shell fur (eyelids included).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { S, EYE_D, damp, clamp, LIFT_PX, keepProps, px as pxOf, py as pyOf } from './state.js';
import { props } from './world.js';
import { growStrands, updateStrands } from './strands.js';

export let renderer, scene, camera;
const eye = new THREE.Vector3(1, 0.4, 4);
export const EYE_H = 0.42;            // eye height above the surface Saki stands on
let key, fill, rim, hemi, shadowPlane, blob, lightTarget;

export function initRenderer(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: S.settings.quality === 'high' ? 'default' : 'low-power', preserveDrawingBuffer: !!window.__test });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(30, 1, 0.05, 40);
  camera.matrixAutoUpdate = true;
  hemi = new THREE.HemisphereLight(0xfff3e6, 0x6e5a4a, 1.15); scene.add(hemi);
  lightTarget = new THREE.Object3D(); scene.add(lightTarget);
  key = new THREE.DirectionalLight(0xfff8f0, 2.35); key.castShadow = true; key.target = lightTarget;
  key.shadow.mapSize.set(512, 512); renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;      // refreshed in updateHair
  Object.assign(key.shadow.camera, { left: -0.75, right: 0.75, top: 0.75, bottom: -0.75, near: 0.1, far: 6 });
  key.shadow.bias = -0.0006; key.shadow.normalBias = 0.01; key.shadow.radius = 5;
  scene.add(key);
  fill = new THREE.DirectionalLight(0xffeedd, 0.55); fill.target = lightTarget; scene.add(fill);
  rim = new THREE.DirectionalLight(0xffdcb4, 1.1); rim.target = lightTarget; scene.add(rim);
  shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.5), new THREE.ShadowMaterial({ opacity: 0.26 }));
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.receiveShadow = true; shadowPlane.renderOrder = -2;
  scene.add(shadowPlane);
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); const gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  gr.addColorStop(0, 'rgba(40,28,20,0.55)'); gr.addColorStop(0.55, 'rgba(40,28,20,0.22)'); gr.addColorStop(1, 'rgba(40,28,20,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const bt = new THREE.CanvasTexture(c); bt.colorSpace = THREE.SRGBColorSpace;
  blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: bt, transparent: true, depthWrite: false, opacity: 0.55 }));
  blob.rotation.x = -Math.PI / 2; blob.renderOrder = -1; scene.add(blob);
  keepProps(props);                    // her bowls and toys are saved with the rest (state.js)
  resize();
}

// the part of the overlay that is drawn: the screen(s) around Saki when the overlay covers several screens
export const view = () => S.view || { x: 0, y: 0, w: S.W, h: S.H };
// Inside that part only a box around Saki and her things is really rendered. The canvas element keeps covering the
// whole view (so clicks and window masks work as before) and object-view-box puts the small picture in its place.
const STEP = 128;                                      // box edges sit on this grid: whole device px at any scaling
const TIGHT = typeof CSS !== 'undefined' && CSS.supports('object-view-box', 'inset(0px)');
const box = { x: 0, y: 0, w: 1, h: 1, full: true };    // page px
const want = { x0: 0, y0: 0, x1: 0, y1: 0 };
let shrinkAt = -1, sized = '', placed = '';
const pixelRatio = () => Math.min(devicePixelRatio || 1, S.settings.quality === 'high' ? 1.75 : 1.25);
export function resize() {
  const v = view();
  for (const c of [renderer.domElement, document.getElementById('glass')]) {
    if (!c) continue;
    Object.assign(c.style, { left: Math.round(v.x) + 'px', top: Math.round(v.y) + 'px', width: Math.round(v.w) + 'px', height: Math.round(v.h) + 'px', right: 'auto', bottom: 'auto' });
  }
  setBox(v.x, v.y, Math.max(1, Math.round(v.w)), Math.max(1, Math.round(v.h)), true);
}
function setBox(x, y, w, h, full) {
  const v = view(), k = pixelRatio();
  box.x = x; box.y = y; box.w = w; box.h = h; box.full = full;
  const size = w + 'x' + h + '@' + k;
  if (size !== sized) { sized = size; renderer.setPixelRatio(k); renderer.setSize(w, h, false); }
  const l = (x - v.x) * k, t = (y - v.y) * k, W = Math.floor(w * k), H = Math.floor(h * k);
  const pos = full ? '' : `inset(${-t}px ${W + l - v.w * k}px ${H + t - v.h * k}px ${-l}px)`;
  if (pos !== placed) { placed = pos; renderer.domElement.style.objectViewBox = pos; }
}
const add = (x, y, rx, ry) => { want.x0 = Math.min(want.x0, x - rx); want.x1 = Math.max(want.x1, x + rx); want.y0 = Math.min(want.y0, y - ry); want.y1 = Math.max(want.y1, y + ry); };
const _b = new THREE.Vector3();
// page px of a world point, and how much nearer than the glass plane it is drawn
function pagePoint(x, y, z) {
  const D = eye.z, k = D / Math.max(0.05, D - z);
  _b.set(pxOf(eye.x + (x - eye.x) * k), pyOf(eye.y + (y - eye.y) * k), k);
  return _b;
}
// before each picture: a box that holds Saki, her shadow and her things; grows at once, shrinks after 2 s
function fitBox(model) {
  if (!TIGHT || !model || !model.body) return;
  const v = view();
  want.x0 = want.y0 = Infinity; want.x1 = want.y1 = -Infinity;
  model.root.updateWorldMatrix(true, true);
  for (const b of model.body.skeleton.bones) {
    const e = b.matrixWorld.elements, p = pagePoint(e[12], e[13], e[14]), r = 0.2 * S.ppm * p.z;
    add(p.x, p.y, r, r);
  }
  const sh = 0.55 * S.ppm;                                       // the ground under her; the light throws her shadow to the right
  let p = pagePoint(ground.x, ground.y, ground.z); add(p.x, p.y, sh, 0.12 * S.ppm);
  if (ground.h > 0.05) add(p.x + Math.min(0.95, 0.47 * ground.h) * S.ppm, p.y, sh, 0.12 * S.ppm);
  for (const q of props) {
    if (q.gone || !q.obj || !q.obj.visible) continue;
    if (q.pts) {
      const r = 0.09 * S.ppm;
      for (let i = 0; i < q.n; i++) { p = pagePoint(q.pts[i * 2], q.pts[i * 2 + 1], Math.max(q.z0 || 0, q.z1 || 0)); add(p.x, p.y, r * p.z, r * p.z); }
    } else {
      q.obj.getWorldPosition(_v); p = pagePoint(_v.x, _v.y, _v.z);
      const r = ((q.r || 0.05) + 0.1) * S.ppm * p.z; add(p.x, p.y, r, r);
    }
  }
  if (!Number.isFinite(want.x0 + want.x1 + want.y0 + want.y1)) { if (!box.full) resize(); return; }
  const g = (a) => Math.floor(a / STEP) * STEP, up = (a) => Math.ceil(a / STEP) * STEP;
  const mx = Math.max(STEP, up(v.w)), my = Math.max(STEP, up(v.h));
  const x0 = clamp(g(want.x0 - v.x), 0, mx - STEP), y0 = clamp(g(want.y0 - v.y), 0, my - STEP);
  const x1 = clamp(up(want.x1 - v.x), x0 + STEP, mx), y1 = clamp(up(want.y1 - v.y), y0 + STEP, my);
  const w = x1 - x0, h = y1 - y0;
  if (w * h > 0.8 * v.w * v.h) { if (!box.full) resize(); return; }
  let bw = w, bh = h;
  if (!box.full) {                                               // kept at its size while it moves with her, so it isn't rebuilt all the time
    const loose = w + STEP < box.w || h + STEP < box.h;
    if (!loose) shrinkAt = -1; else if (shrinkAt < 0) shrinkAt = S.time + 2;
    if (!loose || S.time < shrinkAt) { bw = Math.max(w, box.w); bh = Math.max(h, box.h); } else shrinkAt = -1;
  }
  const inX = !box.full && bw === box.w && x0 + v.x >= box.x && x1 + v.x <= box.x + bw, inY = !box.full && bh === box.h && y0 + v.y >= box.y && y1 + v.y <= box.y + bh;
  setBox(inX ? box.x : v.x + clamp(x0, 0, Math.max(0, mx - bw)), inY ? box.y : v.y + clamp(y0, 0, Math.max(0, my - bh)), bw, bh, false);
  project();
}

// off-axis projection: the z = 0 plane covers the overlay exactly; the eye follows Saki
export function updateCamera(fx, fy, dt, snap) {
  const D = EYE_D();
  const tx = fx, ty = fy + EYE_H;
  if (snap) { eye.x = tx; eye.y = ty; } else { eye.x = damp(eye.x, tx, 1.6, dt); eye.y = damp(eye.y, ty, 2.2, dt); }
  eye.z = D;
  camera.position.copy(eye);
  camera.quaternion.identity();
  camera.updateMatrixWorld(true);
  project();
}
// an off-axis frustum through the box that is drawn
function project() {
  const D = eye.z, v = box, n = 0.05, f = D + 6;
  const L = v.x / S.ppm, R = (v.x + v.w) / S.ppm;
  const T = (S.H - LIFT_PX - v.y) / S.ppm, B = (S.H - LIFT_PX - v.y - v.h) / S.ppm;
  camera.projectionMatrix.makePerspective((L - eye.x) * n / D, (R - eye.x) * n / D, (T - eye.y) * n / D, (B - eye.y) * n / D, n, f);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
export function eyePos() { return eye; }

// project a world point to overlay CSS px
const _v = new THREE.Vector3();
export function toScreen(p) {
  _v.copy(p).project(camera);
  const v = box;
  return [v.x + (_v.x + 1) / 2 * v.w, v.y + (1 - _v.y) / 2 * v.h, _v.z];
}

export function placeLights(x, y, z) {
  lightTarget.position.set(x, y + 0.12, z);
  key.position.set(x - 0.9, y + 1.9, z + 1.4);
  fill.position.set(x + 1.6, y + 0.5, z + 1.2);
  rim.position.set(x + 0.6, y + 1.2, z - 1.6);
}
const ground = { x: 0, y: 0, z: 0, h: 0 };
export function placeShadow(x, y, z, spread = 1, height = 0) {
  ground.x = x; ground.y = y; ground.z = z; ground.h = Math.max(0, height) || 0;
  shadowPlane.position.set(x, y + 0.001, z);
  const k = Math.max(0.25, 1 - height * 1.6);
  blob.position.set(x, y + 0.002, z);
  blob.scale.set(0.5 * spread * (0.6 + 0.4 * k), 0.36 * spread * (0.6 + 0.4 * k), 1);
  blob.material.opacity = 0.5 * k;
  shadowPlane.material.opacity = 0.26 * k;
}
export function setShadowsVisible(v) { shadowPlane.visible = v && shadowsOn; blob.visible = v && shadowsOn; }   // a look can switch them off (hologram)

// ---------- fur ----------
const FUR_LEN = 0.042;
// coat look: undercoat length factor / cap (m) and how many long hairs (multiplier)
export const FUR_STYLE = () => ({ shell: 1.0, shellMax: 0.06, strands: 0, ...(globalThis.__sakiFur || {}) });
// All shells are one instanced draw: instance 0 is the outermost, so the ones under it are mostly rejected by depth.
// n: { N, top } uniforms, shared and live: how many shells a full coat has, and the outermost one drawn.
// len: scale on the fur length (look.fur). The base material's look edits (emissive, clay) carry over to the shells.
export function furMaterial(base, n, maskTex, groom = false, tip = false, len = 1) {
  const m = base.clone(); m.userData.groom = groom; m.userData.tip = groom && tip;
  m.normalMap = null;
  const patch = base._lookPatch, pkey = base._lookKey || '';
  m.onBeforeCompile = (sh) => {
    if (patch) patch(sh);
    sh.uniforms.uN = n.N; sh.uniforms.uTop = n.top; sh.uniforms.uLen = { value: FUR_LEN * len }; sh.uniforms.uMask = { value: maskTex }; sh.uniforms.uDense = { value: groom ? 1 : 0 }; sh.uniforms.uShellK = { value: FUR_STYLE().shell * len }; sh.uniforms.uShellMax = { value: FUR_STYLE().shellMax * Math.max(1, len) };
    sh.vertexShader = (m.userData.groom ? '#define HAS_GROOM\nattribute vec4 _groom; varying float vWisp;\n' : '') + (m.userData.tip ? '#define HAS_TIP\nattribute vec4 _tipc; varying vec4 vTip;\n' : '') + 'uniform float uN; uniform float uTop; varying float vH; uniform float uLen; uniform float uShellK; uniform float uShellMax; uniform sampler2D uMask; attribute vec3 _furdir; varying float vMask; varying vec3 vFurPos; varying vec3 vFurDir;\n' + sh.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
       float uH = (uTop - float(gl_InstanceID)) / uN; vH = uH;
#ifdef HAS_GROOM
       float fm = _groom.w; vMask = fm; vFurPos = position; vFurDir = _furdir;
       float gl = clamp(_groom.x * 0.06 * uShellK, 0.0015, uShellMax);
       vWisp = clamp((_groom.z - 0.55) * 2.5, 0.0, 1.0);
#ifdef HAS_TIP
       vTip = _tipc;
#endif
#else
       float fm = texture2D(uMask, uv).r; vMask = fm; vFurPos = position; vFurDir = _furdir;
       float gl = uLen * fm;
#endif
       vec3 fdir = normalize((skinMatrix * vec4(_furdir, 0.0)).xyz + 1e-6);
       vec3 nrm = normalize(objectNormal);
       float L = gl;
       transformed += nrm * uH * L * 0.6 + fdir * pow(uH, 1.25) * L * 0.9;
       transformed.y -= uH * uH * L * 0.22;`);
    sh.fragmentShader = (groom ? 'varying float vWisp;\n' : '') + (m.userData.tip ? 'varying vec4 vTip;\n' : '') + FUR_FRAG_HEAD + sh.fragmentShader.replace('#include <map_fragment>', FUR_FRAG_BODY(groom ? 'vMask < 0.45 || ' : 'vMask < 0.03 || ', groom ? FUR_WISP : '', m.userData.tip ? FUR_TIP : ''));
  };
  m.customProgramCacheKey = () => (m.userData.groom ? (m.userData.tip ? 'sakiFurGT' : 'sakiFurG') : 'sakiFur1') + 'i' + pkey;   // one program for every shell; height comes from the instance number
  return m;
}
const FUR_FRAG_HEAD = `varying float vH; uniform float uDense; varying float vMask; varying vec3 vFurPos; varying vec3 vFurDir;
float hh(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
vec3 hh3(vec3 p){ return fract(sin(vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)))) * 43758.5453); }
float strand(vec3 p, out float id){
  vec3 b = floor(p - 0.5); float best = 9.0; id = 0.0;
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) for (int k = 0; k < 2; k++) {
    vec3 c = b + vec3(float(i), float(j), float(k));
    vec3 o = c + 0.15 + 0.7 * hh3(c);
    float d = length(p - o);
    if (d < best) { best = d; id = hh(c + 3.1); }
  }
  return best;
}
`;
// long hair (the tail plume): each lock of hair ends at its own height, so the outline is wispy instead of a smooth shell
const FUR_WISP = `
       float lenf = 1.0;
       if (vWisp > 0.0) { float lk = hh(floor(vFurPos * 85.0) + 7.3); lenf = mix(1.0, 0.46 + 0.36 * lk + 0.18 * sid, vWisp); if (uH > lenf) discard; }`;
// hair that pales toward its tips (cream fringe on ginger): tip colour is sRGB in the attribute, alpha = how much
const FUR_TIP = `
       diffuseColor.rgb = mix(diffuseColor.rgb, pow(vTip.rgb, vec3(2.2)) * (0.92 + 0.16 * sid), vTip.a * smoothstep(0.3, 0.95, uH / lenf));`;
const FUR_FRAG_BODY = (cut, wisp = '', tipc = '') => `#include <map_fragment>
       vec3 fd = normalize(vFurDir + 1e-5);
       vec3 q = vFurPos * 640.0;
       q -= fd * dot(q, fd) * 0.74;
       float uH = vH;
       float far = clamp(fwidth(q.x) + fwidth(q.y) + fwidth(q.z) - 0.6, 0.0, 1.0);
       float rk = mix(mix(0.66, 0.13, pow(uH, 0.85)), mix(0.9, 0.42, pow(uH, 0.9)), uDense);
       if (${cut}mix(1.0, rk * rk * 3.4385, far) < 0.5) discard;      // no hair can show here: skip the costly part (3.4385 = 2.6 * 1.15^2)
       float sid; float d = strand(q, sid);${wisp}
       float rad = rk * (0.8 + 0.35 * sid);
       float fw = fwidth(d) + 1e-4;
       float cov = smoothstep(rad + fw, rad - fw, d);
       float a = mix(cov, clamp(rad * rad * 2.6, 0.0, 1.0), far);
       if (a < 0.5) discard;
       diffuseColor.a = a;
       diffuseColor.rgb *= mix(0.52, 1.1, pow(uH, 0.7)) * (0.9 + 0.2 * sid);${tipc}`;

// short fur on the eyelids, combed down toward the lash line, so a closed eye looks like fur, not a patch
// tucked: the lids rest hidden just under the brow skin (look.lids = 'tucked'); idx: the Blink morph; len: length scale
export function lidFurMaterial(base, count, tucked = false, idx = 0, len = 1) {
  const m = base.clone();
  const patch = base._lookPatch, pkey = base._lookKey || '';
  // tucked lids rest hidden just under the brow skin, so their fur only grows as the blink morph comes on
  const grow = (tucked ? ` * 0.45 * clamp(morphTargetInfluences[${idx}] * 2.5, 0.0, 1.0)` : ` * 0.32 * clamp(morphTargetInfluences[${idx}] * 2.0 - 0.2, 0.0, 1.0)`) + (len === 1 ? '' : ` * ${len.toFixed(3)}`);   // lid fur only grows as the eye closes (no fringe on an open eye)
  m.onBeforeCompile = (sh) => {
    if (patch) patch(sh);
    sh.uniforms.uDense = { value: 0 };
    sh.vertexShader = 'varying float vH; varying float vMask; varying vec3 vFurPos; varying vec3 vFurDir;\n' + sh.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
       float uH = float(gl_InstanceID + 1) / ${count.toFixed(1)}; vH = uH;      // inner to outer: with the eye open they all lie on the lid
       vMask = 1.0; vFurPos = transformed; vFurDir = vec3(0.0, -1.0, 0.35);   // the closed shape, so the fur pattern isn't stretched by the blink
       vec3 fdir = normalize((skinMatrix * vec4(0.0, -1.0, 0.35, 0.0)).xyz + 1e-6);
       transformed += (normalize(objectNormal) * uH * 0.0035 + fdir * pow(uH, 1.2) * 0.005)${grow};`);
    sh.fragmentShader = FUR_FRAG_HEAD + sh.fragmentShader.replace('#include <map_fragment>', FUR_FRAG_BODY(''));
  };
  m.customProgramCacheKey = () => (tucked ? 'sakiLidFurHDi' : 'sakiLidFur1i') + idx + '_' + len + pkey;
  return m;
}

// ---------- looks ----------
// How a model is drawn: the "look" block of its registry entry (kit/INTERFACE.md). The defaults draw Saki v1.
export const LOOK = { shading: 'standard', fur: 1, furMask: null, shells: 0, lidFur: null, lids: 'open', outline: 0, outlineColor: '#1a1208',
  rough: null, metal: null, toonSteps: 3, emissive: 0, wire: false, wireColor: null, opacity: 0.85, tint: null, shadow: true };
const SHADINGS = ['standard', 'flat', 'toon', 'clay', 'holo'];
export function normLook(look) {
  const L = { ...LOOK, ...(look || {}) };
  if (!SHADINGS.includes(L.shading)) L.shading = 'standard';
  for (const k of ['fur', 'outline', 'emissive']) L[k] = Math.max(0, +L[k] || 0);
  L.toonSteps = Math.max(2, Math.min(8, Math.round(+L.toonSteps || 3)));
  L.opacity = Math.max(0.2, Math.min(1, +L.opacity || 0.85));
  return L;
}
const colorOr = (hex, fallback) => { try { return new THREE.Color(hex || fallback); } catch (e) { return new THREE.Color(fallback); } };
function toonRamp(n) {
  const d = new Uint8Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(255 * (0.4 + 0.6 * i / (n - 1)));
  const t = new THREE.DataTexture(d, n, 1, THREE.RedFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}
// a small studio to reflect, for metal looks only (soft warm sky, dark floor, one bright lamp)
let envTex = null;
function studioEnv() {
  if (envTex) return envTex;
  const sc = new THREE.Scene(), geo = new THREE.SphereGeometry(5, 24, 12), p = geo.attributes.position, cols = [];
  const top = new THREE.Color(0xb9aea2), mid = new THREE.Color(0x6f655c), bot = new THREE.Color(0x2a221c), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 5; c.copy(mid).lerp(y > 0 ? top : bot, Math.abs(y)); cols.push(c.r, c.g, c.b); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  sc.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const lamp = new THREE.Mesh(new THREE.PlaneGeometry(3, 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 6.6, 6), side: THREE.DoubleSide }));
  lamp.position.set(-2, 3.2, 2.5); lamp.lookAt(0, 0, 0); sc.add(lamp);
  const pm = new THREE.PMREMGenerator(renderer); envTex = pm.fromScene(sc, 0.03).texture; pm.dispose();
  return envTex;
}
// shader edits a look adds to a lit material (own-colour glow, hand-made clay surface)
const CLAY_NOISE = `varying vec3 vClayP;
float clayH(vec3 p){ return fract(sin(dot(p, vec3(91.7, 157.3, 43.1))) * 43758.5453); }
float clayN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(clayH(i), clayH(i + vec3(1,0,0)), f.x), mix(clayH(i + vec3(0,1,0)), clayH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(clayH(i + vec3(0,0,1)), clayH(i + vec3(1,0,1)), f.x), mix(clayH(i + vec3(0,1,1)), clayH(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;
function lookPatch(L) {
  const emis = L.shading !== 'holo' ? L.emissive : 0, clay = L.shading === 'clay';
  if (!emis && !clay) return null;
  const fn = (sh) => {
    if (emis) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * ${emis.toFixed(3)};`);
    if (clay) {
      sh.vertexShader = 'varying vec3 vClayP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vClayP = position;');
      sh.fragmentShader = CLAY_NOISE + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  vec3 cq = vClayP * 38.0;
  normal = normalize(normal + (vec3(clayN(cq), clayN(cq + 17.3), clayN(cq + 41.7)) - 0.5) * 0.3 + (vec3(clayN(cq * 4.1), clayN(cq * 4.1 + 9.1), clayN(cq * 4.1 + 23.7)) - 0.5) * 0.07);`);
    }
  };
  return { fn, key: 'e' + emis + (clay ? 'c' : '') };
}
// hologram: her own colours as light, brighter at grazing angles, with slow scan lines; see-through
function holoMaterial(src, L, part, U) {
  const m = new THREE.MeshStandardMaterial({ color: src.color ? src.color.clone() : 0xffffff, map: src.map || null, transparent: true });
  m.vertexColors = !!src.vertexColors; m.toneMapped = false; m.name = src.name;
  if (L.tint) m.color.multiply(colorOr(L.tint, '#ffffff'));
  const k = (L.emissive || 1.2) * (part === 'eyes' ? 1.5 : 1), a = part === 'eyes' ? 1 : L.opacity;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uHoloT = U.time;
    sh.vertexShader = 'varying float vHoloY;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vHoloY = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = 'uniform float uHoloT; varying float vHoloY;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', `
  float hF = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 1.5);
  float hS = 0.84 + 0.16 * sin(vHoloY * 560.0 - uHoloT * 4.0);
  float hK = 0.97 + 0.03 * sin(uHoloT * 23.0);
  outgoingLight = ${part === 'eyes' ? 'mix(diffuseColor.rgb, vec3(0.80, 0.95, 1.0), 0.72)' : 'diffuseColor.rgb'} * (0.55 + 1.4 * hF) * hS * hK * ${k.toFixed(3)};
  diffuseColor.a = clamp(${a.toFixed(3)} * (0.42 + 0.8 * hF) * hS, 0.0, 1.0);
  #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'sakiHolo' + part + k + '_' + a;
  return m;
}
// the material a part is drawn with: body | lids | eyes | mouth. With the default look this is the GLB's own material.
function styled(src, L, part, U, cache) {
  if (cache.has(src)) return cache.get(src);
  let m = src;
  const bodyLike = part === 'body' || part === 'lids', sh = L.shading;
  if (sh === 'holo') m = holoMaterial(src, L, part, U);
  else {
    if (sh === 'toon') {
      m = new THREE.MeshToonMaterial({ color: src.color.clone(), map: src.map || null, gradientMap: toonRamp(L.toonSteps), side: src.side, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest });
      if (src.emissive) { m.emissive.copy(src.emissive); m.emissiveMap = src.emissiveMap || null; m.emissiveIntensity = src.emissiveIntensity ?? 1; }
      m.vertexColors = !!src.vertexColors; m.name = src.name;
    } else if (sh === 'clay') {
      m = new THREE.MeshPhysicalMaterial({ color: src.color.clone(), map: src.map || null, side: src.side, roughness: part === 'eyes' ? 0.25 : 0.7, metalness: 0,
        sheen: part === 'eyes' ? 0 : 0.45, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xfff1e2), clearcoat: part === 'eyes' ? 0.6 : 0 });
      if (src.emissive) { m.emissive.copy(src.emissive); m.emissiveMap = src.emissiveMap || null; m.emissiveIntensity = src.emissiveIntensity ?? 1; }
      m.vertexColors = !!src.vertexColors; m.name = src.name;
    } else if (sh === 'flat') { m.flatShading = true; m.normalMap = null; m.needsUpdate = true; }
    if (bodyLike) {
      if (L.rough != null && 'roughness' in m) m.roughness = +L.rough;
      if (L.metal != null && 'metalness' in m) { m.metalness = +L.metal; if (m.metalness > 0.05) { m.envMap = studioEnv(); m.envMapIntensity = 0.7; } }
      if (L.tint) m.color.multiply(colorOr(L.tint, '#ffffff'));
    }
    const p = part === 'eyes' ? null : lookPatch(L);
    if (p) { m._lookPatch = p.fn; m._lookKey = p.key; m.onBeforeCompile = p.fn; m.customProgramCacheKey = () => 'sakiLook' + sh + p.key; }
  }
  cache.set(src, m);
  return m;
}
// vertex normals averaged over vertices that share a spot, so an outline hull doesn't split along hard edges
function hullNormals(geo) {
  if (geo.attributes._onrm) return;
  const P = geo.attributes.position, Nn = geo.attributes.normal, n = P.count, out = new Float32Array(n * 3), sums = new Map(), keys = new Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.round(P.getX(i) * 2e4) + ',' + Math.round(P.getY(i) * 2e4) + ',' + Math.round(P.getZ(i) * 2e4); keys[i] = k;
    let s = sums.get(k); if (!s) { s = [0, 0, 0]; sums.set(k, s); }
    if (Nn) { s[0] += Nn.getX(i); s[1] += Nn.getY(i); s[2] += Nn.getZ(i); }
  }
  for (let i = 0; i < n; i++) { const s = sums.get(keys[i]), l = Math.hypot(s[0], s[1], s[2]) || 1; out[i * 3] = s[0] / l; out[i * 3 + 1] = s[1] / l; out[i * 3 + 2] = s[2] / l; }
  geo.setAttribute('_onrm', new THREE.BufferAttribute(out, 3));
}
// a mesh drawn again with another material, on the same skeleton and morphs (outline hull, wireframe, depth pass)
function twin(mesh, mat, order) {
  const t = mesh.isSkinnedMesh ? new THREE.SkinnedMesh(mesh.geometry, mat) : new THREE.Mesh(mesh.geometry, mat);
  if (mesh.isSkinnedMesh) t.bind(mesh.skeleton, mesh.bindMatrix);
  t.position.copy(mesh.position); t.quaternion.copy(mesh.quaternion); t.scale.copy(mesh.scale);
  if (mesh.morphTargetInfluences) { t.morphTargetInfluences = mesh.morphTargetInfluences; t.morphTargetDictionary = mesh.morphTargetDictionary; }
  t.frustumCulled = false; t.castShadow = false; t.renderOrder = order;
  mesh.parent.add(t);
  return t;
}
function outlineMaterial(L) {
  const m = new THREE.MeshBasicMaterial({ color: colorOr(L.outlineColor, '#1a1208'), side: THREE.BackSide, toneMapped: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uThick = { value: L.outline };
    sh.vertexShader = 'uniform float uThick; attribute vec3 _onrm;\n' + sh.vertexShader.replace('#include <skinning_vertex>', `#include <skinning_vertex>
  #ifdef USE_SKINNING
    transformed += normalize((skinMatrix * vec4(_onrm, 0.0)).xyz + 1e-6) * uThick;
  #else
    transformed += normalize(_onrm + 1e-6) * uThick;
  #endif`);
  };
  m.customProgramCacheKey = () => 'sakiOutline';
  return m;
}
// which morph target closes the eyes on a mesh: the one named Blink, or the only one; -1 = none
function blinkIndex(o) {
  const inf = o && o.morphTargetInfluences; if (!inf || !inf.length) return -1;
  const d = o.morphTargetDictionary;
  if (d && d.Blink !== undefined) return d.Blink;
  return d && Object.keys(d).some(k => !/^\d+$/.test(k)) ? -1 : 0;
}
let shadowsOn = true;
// a skinned mesh drawn n times in one call, on the same skeleton and morphs (fur shells)
function shellMesh(src, mat, n, order) {
  const g = new THREE.InstancedBufferGeometry(), o = src.geometry;
  g.index = o.index; g.attributes = o.attributes; g.morphAttributes = o.morphAttributes; g.morphTargetsRelative = o.morphTargetsRelative;
  g.boundingSphere = o.boundingSphere; g.boundingBox = o.boundingBox; g.instanceCount = n;
  const s = new THREE.SkinnedMesh(g, mat);
  s.bind(src.skeleton, src.bindMatrix); s.frustumCulled = false; s.castShadow = false; s.renderOrder = order;
  s.morphTargetInfluences = src.morphTargetInfluences; s.morphTargetDictionary = src.morphTargetDictionary;   // same array: blinks drive the fur too
  src.parent.add(s);
  return s;
}

// base64 model file -> bytes
export function decodeModel(b64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64).buffer;
  const s = atob(b64), n = s.length, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}
// glb: the model file (bytes, or its base64 text); maskUrl: a fur-length mask read through the UVs (Saki v1), or null; look: see LOOK above.
// Only the body is required. Eyes, eyelids, mouth, fur attributes and the Blink morph are all optional.
export async function loadSaki(glb, maskUrl, look) {
  const L = normLook(look);
  if (typeof glb === 'string') glb = decodeModel(glb);
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  const root = gltf.scene;
  let body = null, lids = null, tongue = null; const eyes = [], mouth = [], all = [];
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.frustumCulled = false; all.push(o);
    const name = o.material.name || '';
    if (name === 'Saki_fur' && o.isSkinnedMesh && !body) body = o;
    else if (name === 'Saki_eyelids' && !lids) lids = o;
    else if (name === 'Saki_eyes') { eyes.push(o); o.castShadow = false; }
    else mouth.push(o);
  });
  if (!body) {                     // no mesh named as the contract asks: the biggest skinned mesh is the body
    body = all.filter(o => o.isSkinnedMesh).sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count)[0];
    if (!body) throw new Error('model has no skinned body mesh');
    for (const list of [eyes, mouth]) { const i = list.indexOf(body); if (i >= 0) list.splice(i, 1); }
    if (lids === body) lids = null;
  }
  tongue = mouth.find(o => /tongue/i.test(o.material.name || '')) || mouth[mouth.length - 1] || null;
  const U = { time: { value: 0 } }, cache = new Map();
  const srcBody = body.material;
  body.material = styled(srcBody, L, 'body', U, cache);
  if (lids) lids.material = styled(lids.material, L, 'lids', U, cache);
  for (const o of eyes) o.material = styled(o.material, L, 'eyes', U, cache);
  for (const o of mouth) o.material = styled(o.material, L, 'mouth', U, cache);
  const holo = L.shading === 'holo';
  // fur shells: need a combing direction per vertex (_FURDIR); _GROOM adds per-vertex length, else a mask image or an even coat
  const A = body.geometry.attributes;
  const groom = !!A._groom, furOn = L.fur > 0 && !!A._furdir && !holo;
  const shells = []; let coat = null;
  if (furOn) {
    let maskTex = null;
    if (!groom) {
      try { if (maskUrl) { maskTex = await new THREE.TextureLoader().loadAsync(maskUrl); maskTex.flipY = false; } } catch (e) { maskTex = null; }
      if (!maskTex) { maskTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); maskTex.needsUpdate = true; }
    }
    const fixed = L.shells > 0 ? Math.round(L.shells) : 0, N = fixed || shellCount(groom);
    coat = { fixed, full: N, cur: N, groom, N: { value: N }, top: { value: N }, mesh: null };
    coat.mesh = shellMesh(body, furMaterial(body.material, coat, maskTex, groom, !!A._tipc, L.fur), N, -1);      // before the body: skin under fur is then skipped
    shells.push(coat.mesh);
  }
  if (lids) {
    if ('roughness' in lids.material && !holo) lids.material.roughness = 0.95;
    const bi = blinkIndex(lids), lf = L.lidFur == null ? (furOn ? 1 : 0) : +L.lidFur;
    if (bi >= 0 && lf > 0 && !holo && lids.isSkinnedMesh) shells.push(shellMesh(lids, lidFurMaterial(lids.material, 6, L.lids === 'tucked', bi, lf), 6, 41));
  }
  // extras: outline hull, wireframe, and for a hologram a depth pass so only her near side shows
  const extras = {};
  if (L.outline > 0) { hullNormals(body.geometry); extras.outline = twin(body, outlineMaterial(L), 0); }
  if (holo) {
    extras.depth = twin(body, new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }), -1);
    for (const o of [lids, ...eyes, ...mouth]) if (o) o.renderOrder = 1;
  }
  if (L.wire) {
    const wm = new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: holo ? 0.95 : 0.8, toneMapped: false, depthWrite: false });
    if (L.wireColor) wm.color.copy(colorOr(L.wireColor, '#ffffff'));
    else if (holo) { wm.color.copy(body.material.color).multiplyScalar(1.7 * (L.emissive || 1.2)); wm.map = srcBody.map || null; wm.vertexColors = !!srcBody.vertexColors; }
    else wm.color.copy(colorOr(L.outlineColor, '#1a1208'));
    if (!holo) { body.material.polygonOffset = true; body.material.polygonOffsetFactor = 1; body.material.polygonOffsetUnits = 2; }
    extras.wire = twin(body, wm, 60);
  }
  // shadow casters: her body, and parts big enough to change its outline (eyelids, eyes and tongue are not)
  for (const o of all) if (o !== body) { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); if (o === lids || o === tongue && /tongue/i.test(o.material.name || '') || o.geometry.boundingSphere.radius < 0.06) o.castShadow = false; }
  shadowsOn = L.shadow !== false;
  if (!shadowsOn) root.traverse(o => { o.castShadow = false; });
  setShadowsVisible(true);
  const bones = {};
  body.skeleton.bones.forEach(b => bones[b.name] = b);
  // the brain and the face layer ask for these by name: a rig without them gets a stand-in that just rides along
  const standIn = (name, parent) => { if (!bones[name]) { const b = new THREE.Bone(); b.name = name; (parent || body.skeleton.bones[0] || root).add(b); bones[name] = b; } return bones[name]; };
  standIn('head', bones.neck2 || bones.neck1 || bones.chest); standIn('jaw', bones.head);
  let strands = null;
  if (groom && furOn && S.settings.hair !== 'off' && FUR_STYLE().strands > 0.02) {
    root.updateMatrixWorld(true);
    const count = Math.round((S.settings.quality === 'high' ? 360000 : 170000) * FUR_STYLE().strands);
    strands = await growStrands(body, { count, width: 0.00052, seed: 11, tipDark: 0.18 });
  }
  // meshes that blink: each carries its Blink morph index in userData.blink (the body's shells share its morphs)
  const meshes = [body, lids, ...mouth, ...eyes].filter(o => { if (!o) return false; const i = blinkIndex(o); o.userData.blink = i; return i >= 0; });
  return { gltf, root, body, lids, tongue, mouth, eyes, shells, coat, strands, bones, clips: gltf.animations, meshes, look: L, extras, tick: (t) => { U.time.value = t; } };
}

// a portrait of her face for the app and tray icons, rendered with the live model
// The app icon: her face, centred, from just in front of her and a little to the side, whichever way she faces.
export function renderPortrait(group, size = 256, bones = {}, fix = null) {
  const rt = new THREE.WebGLRenderTarget(size, size, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  const cam = new THREE.PerspectiveCamera(24, 1, 0.05, 10);
  group.updateMatrixWorld(true);
  const p = new THREE.Vector3(); group.getWorldPosition(p);
  const yaw = group.rotation.y || 0;
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  let face;
  if (bones.eye_L && bones.eye_R) {
    const a = bones.eye_L.getWorldPosition(new THREE.Vector3()), b = bones.eye_R.getWorldPosition(new THREE.Vector3());
    face = a.add(b).multiplyScalar(0.5);
    if (bones.head) {                                   // her real facing: from the head bone out between the eyes
      const h = bones.head.getWorldPosition(new THREE.Vector3());
      const f = face.clone().sub(h); f.y = 0;
      if (f.lengthSq() > 1e-6) fwd.copy(f.normalize());
    }
    face.addScaledVector(fwd, 0.012); face.y -= 0.004;   // the middle of the face: ears above, muzzle below and ahead
  } else face = new THREE.Vector3(p.x, p.y + 0.31, p.z).addScaledVector(fwd, 0.16);
  // look at her face from in front, turned a little toward you for a three-quarter view
  const side = new THREE.Vector3(fwd.z, 0, -fwd.x);
  if (side.z < 0) side.negate();
  const dir = fwd.clone().multiplyScalar(0.9).addScaledVector(side, 0.38).normalize();
  // frame the whole head (ear tips, eyes, nose, chin) in the middle of the icon: aim, measure where those points
  // land, then move the aim and the distance so the head sits centred and fills about three quarters of it
  const pts = [];
  for (const n of ['ear3_L', 'ear3_R', 'ear_L', 'ear_R', 'eye_L', 'eye_R', 'jaw']) if (bones[n]) pts.push(bones[n].getWorldPosition(new THREE.Vector3()));
  pts.push(face.clone().addScaledVector(fwd, 0.065).add(new THREE.Vector3(0, -0.022, 0)));     // nose tip
  pts.push(face.clone().addScaledVector(fwd, 0.02).add(new THREE.Vector3(0, -0.06, 0)));       // chin and cheeks
  const aim = face.clone(); let dist = 0.52;
  if (fix) { aim.y += fix.dy || 0; aim.addScaledVector(fwd, fix.df || 0); dist = fix.dist || dist; }
  const right = new THREE.Vector3(), up = new THREE.Vector3(), q = new THREE.Vector3();
  for (let it = 0; it < (fix ? 0 : 4); it++) {
    cam.position.copy(aim).addScaledVector(dir, dist); cam.position.y += dist * 0.1;
    cam.lookAt(aim); cam.updateMatrixWorld(true);
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (const v of pts) { q.copy(v).project(cam); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, ext = Math.max(x1 - x0, y1 - y0) / 2;
    const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.position.distanceTo(aim);
    right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
    aim.addScaledVector(right, cx * half).addScaledVector(up, cy * half);
    dist = THREE.MathUtils.clamp(dist * ext / 0.72, 0.3, 1.2);
  }
  cam.position.copy(aim).addScaledVector(dir, dist); cam.position.y += dist * 0.1;
  cam.lookAt(aim);
  if (fix?.dr) { cam.updateMatrixWorld(true); right.setFromMatrixColumn(cam.matrixWorld, 0); aim.addScaledVector(right, fix.dr); cam.position.addScaledVector(right, fix.dr); cam.lookAt(aim); }
  const prevT = renderer.getRenderTarget(), prevC = renderer.getClearAlpha();
  shadowPlane.visible = false; blob.visible = false;
  const buf = new Uint8Array(size * size * 4);
  const shot = () => { renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, size, size, buf); };
  shot();
  // centre on her face itself: the dark of her eyes and nose, found in the picture, goes to the middle
  for (let pass = 0; pass < 2; pass++) {
    let sx = 0, sy = 0, n = 0;
    for (let y = Math.round(size * 0.12); y < size * 0.88; y++) for (let x = Math.round(size * 0.12); x < size * 0.88; x++) {
      const i = (y * size + x) * 4;
      if (buf[i + 3] > 200 && buf[i] + buf[i + 1] + buf[i + 2] < 120) { sx += x; sy += y; n++; }
    }
    if (n < size * size * 0.002) break;
    const fx = sx / n - size / 2, fy = (size - 1 - sy / n) - size * 0.53;      // rows come bottom-up
    if (Math.abs(fx) < size * 0.01 && Math.abs(fy) < size * 0.01) break;
    const mpp = 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.position.distanceTo(aim) / size;
    cam.updateMatrixWorld(true);
    right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
    const d = right.clone().multiplyScalar(fx * mpp).addScaledVector(up, -fy * mpp);
    aim.add(d); cam.position.add(d); cam.lookAt(aim);
    shot();
  }
  renderer.setRenderTarget(prevT); renderer.setClearColor(0x000000, prevC);
  setShadowsVisible(true);
  rt.dispose();
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) img.data.set(buf.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
  const tmp = document.createElement('canvas'); tmp.width = tmp.height = size; tmp.getContext('2d').putImageData(img, 0, 0);
  const r = size * 0.22;
  g.beginPath(); g.roundRect(0, 0, size, size, r); g.closePath();
  const bg = g.createLinearGradient(0, 0, 0, size); bg.addColorStop(0, '#f6c98f'); bg.addColorStop(1, '#d9894a');
  g.fillStyle = bg; g.fill();
  g.save(); g.clip(); g.drawImage(tmp, 0, 0); g.restore();
  return c;
}

// ---------- level of detail ----------
const lod = { x: 0, y: 0, t: -1, speed: 0, asleep: false, slow: false, shadowT: -1 };
// Shells that add nothing are never drawn. Seen from afar hairs are thinner than a pixel and only the lower shells still
// show any (see "far" in FUR_FRAG_BODY), so the ones above are skipped with no change to the picture. Beyond that the
// whole coat gets fewer shells when she is small, running, asleep away from the mouse, or this computer can't keep up.
const shellCount = (groom) => { const high = S.settings.quality === 'high'; return groom ? (high ? 32 : 18) : (high ? 28 : 16); };
function updateCoat(c, x, y, z) {
  c.full = c.fixed || shellCount(c.groom);                        // follows the "Fur detail" setting at once
  const near = eye.z / Math.max(0.05, eye.z - z), dens = S.ppm * near * pixelRatio();        // device px per metre of dog
  let k = clamp(dens / 420, 0.5, 1);
  if (lod.speed > 0.9) k *= 0.75;
  else if (lod.asleep && Math.hypot(S.mouse.x - pxOf(x), S.mouse.y - pyOf(y)) > 3 * S.settings.size) k *= 0.8;
  if (lod.slow) k *= 0.7;
  const goal = Math.max(8, Math.round(c.full * Math.max(0.45, k)));
  if (goal !== c.cur) c.cur += goal > c.cur ? 1 : -1;            // one shell per picture, so the change is never a jump
  let top = c.cur;
  if (!c.groom) {
    const far = clamp(1.26 * 0.85 * 640 / dens - 0.6, 0, 1);     // the least "far" any part of her can have, with a margin
    if (far > 0.5) {
      const rk = Math.sqrt((1 - 0.5 / far) / 3.4385), h = rk < 0.66 ? Math.pow((0.66 - rk) / 0.53, 1 / 0.85) : 0;
      top = clamp(Math.ceil(h * c.cur), 1, c.cur);
    }
  }
  c.N.value = c.cur; c.top.value = top; c.mesh.geometry.instanceCount = top;
}

// Frame pacing for the main loop. st: { hidden, active (anything moving or touched), asleep, lively (anim.lively) }.
// Every picture is a whole number of screen refreshes apart, so the motion stays even. Returns { draw, steps, dt }:
// run step(dt) `steps` times, then draw if `draw`.
const pace = { last: -1, prev: -1, n: 0, iv: 16.7, ring: new Float32Array(40), sorted: new Float32Array(40), i: 0, slowT: 0, okT: 0, drawn: 0, t0: 0, fps: 0, p95: 0, mean: 0 };
const plan = { draw: false, steps: 0, dt: 0 };
export function framePolicy(now, st) {
  const P = pace;
  if (P.last < 0 || now < P.last) { P.last = P.prev = P.t0 = now - 16; }
  const gap = now - P.prev; P.prev = now; P.n++;
  if (gap > 0 && gap < 600) {
    P.ring[P.i++] = gap;
    if (P.i === P.ring.length) {
      P.i = 0; P.sorted.set(P.ring); P.sorted.sort();
      let sum = 0; for (const g of P.ring) sum += g;
      P.iv = P.sorted[8]; P.mean = sum / P.ring.length; P.p95 = P.sorted[37];
      // over budget for about 2 s while she moves: a lighter coat; back to full after a good 20 s
      if (st.active && P.mean > 22) { P.slowT += sum; P.okT = 0; } else { P.slowT = 0; P.okT += sum; }
      if (P.slowT > 2000) lod.slow = true; else if (P.okT > 20000) lod.slow = false;
    }
  }
  if (now - P.t0 > 2000) { P.fps = P.drawn * 1000 / (now - P.t0); P.drawn = 0; P.t0 = now; }
  lod.asleep = !!st.asleep;
  const since = now - P.last;
  plan.draw = false; plan.steps = 0; plan.dt = 0;
  if (st.hidden) {                                               // paused: a small step twice a second keeps the bookkeeping alive
    if (since >= 500) { plan.steps = 1; plan.dt = 0.05; P.last = now; P.n = 0; }
    return plan;
  }
  const fps = st.active || st.lively > 1 ? 60 : st.asleep ? (st.lively ? 30 : 10) : 30;
  if (P.n < Math.max(1, Math.round(1000 / fps / P.iv)) && since < 1000 / fps) return plan;
  P.n = 0; P.last = now; P.drawn++;
  const t = Math.min(0.15, Math.max(0, since / 1000));
  plan.draw = true; plan.steps = Math.max(1, Math.ceil(t / 0.05 - 1e-6)); plan.dt = t / plan.steps;
  return plan;
}
// how she runs on this computer, for the diagnostics file
export function perfStats() {
  const r = (v) => +v.toFixed(1), c = renderer && renderer.domElement;
  return { fps: r(pace.fps), refreshMs: r(pace.iv), meanMs: r(pace.mean), p95Ms: r(pace.p95), slow: lod.slow, canvas: c ? [c.width, c.height] : null, box: { ...box },
    dpr: devicePixelRatio, calls: renderer?.info.render.calls, triangles: renderer?.info.render.triangles };
}

// before each picture: the drawn box, the coat, the shadow, and hair lit like the rest of the scene
const _p = new THREE.Vector3();
export function updateHair(model, t, sway) {
  if (!model) return;
  if (model.tick) model.tick(t);            // looks that move by themselves (hologram scan lines)
  fitBox(model);
  _p.setFromMatrixPosition(model.root.matrixWorld);
  if (t > lod.t) { const v = Math.hypot(_p.x - lod.x, _p.y - lod.y) / (t - lod.t); lod.speed = damp(lod.speed, v < 12 ? v : 0, 6, Math.min(0.2, t - lod.t)); }
  if (t !== lod.t) { lod.x = _p.x; lod.y = _p.y; lod.t = t; }
  if (model.coat) updateCoat(model.coat, _p.x, _p.y, _p.z);
  // the shadow map: every second picture at 60 fps, every picture when slower
  if (t - lod.shadowT > 0.025 || t <= lod.shadowT) { renderer.shadowMap.needsUpdate = true; lod.shadowT = t; }
  if (model.strands) updateStrands(model.strands, camera, renderer, { dirs: [key, fill, rim], hemi }, t, sway);
}
