// Renderer: transparent full-screen canvas, an off-axis "fish tank" camera whose glass plane maps 1:1 to
// screen pixels, warm lighting, soft contact shadows, and Saki with shell fur (eyelids included).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { S, Wm, Hm, EYE_D, damp, LIFT_PX } from './state.js';
import { growStrands, updateStrands } from './strands.js';

export let renderer, scene, camera;
const eye = new THREE.Vector3(1, 0.4, 4);
export const EYE_H = 0.42;            // eye height above the surface Saki stands on
let key, fill, rim, hemi, shadowPlane, blob, lightTarget;

export function initRenderer(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!window.__test });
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
  key.shadow.mapSize.set(1024, 1024);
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
  resize();
}

// the part of the overlay that is drawn: the screen(s) around Saki when the overlay covers several screens
export const view = () => S.view || { x: 0, y: 0, w: S.W, h: S.H };
export function resize() {
  const dpr = Math.min(devicePixelRatio || 1, S.settings.quality === 'high' ? 1.75 : 1.25);
  const v = view();
  renderer.setPixelRatio(dpr);
  renderer.setSize(Math.max(1, Math.round(v.w)), Math.max(1, Math.round(v.h)), false);
  for (const c of [renderer.domElement, document.getElementById('glass')]) {
    if (!c) continue;
    Object.assign(c.style, { left: Math.round(v.x) + 'px', top: Math.round(v.y) + 'px', width: Math.round(v.w) + 'px', height: Math.round(v.h) + 'px', right: 'auto', bottom: 'auto' });
  }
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
  // an off-axis frustum through the drawn part of the overlay (the whole overlay unless it spans several screens)
  const v = view(), n = 0.05, f = D + 6;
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
  const v = view();
  return [v.x + (_v.x + 1) / 2 * v.w, v.y + (1 - _v.y) / 2 * v.h, _v.z];
}

export function placeLights(x, y, z) {
  lightTarget.position.set(x, y + 0.12, z);
  key.position.set(x - 0.9, y + 1.9, z + 1.4);
  fill.position.set(x + 1.6, y + 0.5, z + 1.2);
  rim.position.set(x + 0.6, y + 1.2, z - 1.6);
}
export function placeShadow(x, y, z, spread = 1, height = 0) {
  shadowPlane.position.set(x, y + 0.001, z);
  const k = Math.max(0.25, 1 - height * 1.6);
  blob.position.set(x, y + 0.002, z);
  blob.scale.set(0.5 * spread * (0.6 + 0.4 * k), 0.36 * spread * (0.6 + 0.4 * k), 1);
  blob.material.opacity = 0.5 * k;
  shadowPlane.material.opacity = 0.26 * k;
}
export function setShadowsVisible(v) { shadowPlane.visible = v; blob.visible = v; }

// ---------- fur ----------
const FUR_LEN = 0.042;
// coat look: undercoat length factor / cap (m) and how many long hairs (multiplier)
export const FUR_STYLE = () => ({ shell: 1.0, shellMax: 0.06, strands: 0, ...(globalThis.__sakiFur || {}) });
export function furMaterial(base, h, maskTex, groom = false, tip = false) {
  const m = base.clone(); m.userData.groom = groom; m.userData.tip = groom && tip;
  m.normalMap = null;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uH = { value: h }; sh.uniforms.uLen = { value: FUR_LEN }; sh.uniforms.uMask = { value: maskTex }; sh.uniforms.uDense = { value: groom ? 1 : 0 }; sh.uniforms.uShellK = { value: FUR_STYLE().shell }; sh.uniforms.uShellMax = { value: FUR_STYLE().shellMax };
    sh.vertexShader = (m.userData.groom ? '#define HAS_GROOM\nattribute vec4 _groom; varying float vWisp;\n' : '') + (m.userData.tip ? '#define HAS_TIP\nattribute vec4 _tipc; varying vec4 vTip;\n' : '') + 'uniform float uH; uniform float uLen; uniform float uShellK; uniform float uShellMax; uniform sampler2D uMask; attribute vec3 _furdir; varying float vMask; varying vec3 vFurPos; varying vec3 vFurDir;\n' + sh.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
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
  m.customProgramCacheKey = () => m.userData.groom ? (m.userData.tip ? 'sakiFurGT' : 'sakiFurG') : 'sakiFur1';   // one program shared by every shell; height is a uniform
  return m;
}
const FUR_FRAG_HEAD = `uniform float uH; uniform float uDense; varying float vMask; varying vec3 vFurPos; varying vec3 vFurDir;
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
       float sid; float d = strand(q, sid);${wisp}
       float rad = mix(mix(0.66, 0.13, pow(uH, 0.85)), mix(0.9, 0.42, pow(uH, 0.9)), uDense) * (0.8 + 0.35 * sid);
       float fw = fwidth(d) + 1e-4;
       float cov = smoothstep(rad + fw, rad - fw, d);
       float far = clamp(fwidth(q.x) + fwidth(q.y) + fwidth(q.z) - 0.6, 0.0, 1.0);
       float a = mix(cov, clamp(rad * rad * 2.6, 0.0, 1.0), far);
       if (${cut}a < 0.5) discard;
       diffuseColor.a = a;
       diffuseColor.rgb *= mix(0.52, 1.1, pow(uH, 0.7)) * (0.9 + 0.2 * sid);${tipc}`;

// short fur on the eyelids, combed down toward the lash line, so a closed eye looks like fur, not a patch
export function lidFurMaterial(base, h, hd = false) {
  const m = base.clone();
  // HD lids rest hidden just under the brow skin, so their fur only grows as the blink morph comes on
  const grow = hd ? ' * 0.45 * clamp(morphTargetInfluences[0] * 2.5, 0.0, 1.0)' : ' * 0.32 * clamp(morphTargetInfluences[0] * 2.0 - 0.2, 0.0, 1.0)';   // lid fur only grows as the eye closes (no fringe on an open eye)
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uH = { value: h }; sh.uniforms.uDense = { value: 0 };
    sh.vertexShader = 'uniform float uH; varying float vMask; varying vec3 vFurPos; varying vec3 vFurDir;\n' + sh.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>
       vMask = 1.0; vFurPos = transformed; vFurDir = vec3(0.0, -1.0, 0.35);   // the closed shape, so the fur pattern isn't stretched by the blink
       vec3 fdir = normalize((skinMatrix * vec4(0.0, -1.0, 0.35, 0.0)).xyz + 1e-6);
       transformed += (normalize(objectNormal) * uH * 0.0035 + fdir * pow(uH, 1.2) * 0.005)${grow};`);
    sh.fragmentShader = FUR_FRAG_HEAD + sh.fragmentShader.replace('#include <map_fragment>', FUR_FRAG_BODY(''));
  };
  m.customProgramCacheKey = () => hd ? 'sakiLidFurHD' : 'sakiLidFur1';
  return m;
}

export async function loadSaki(glb, maskUrl) {
  const maskTex = await new THREE.TextureLoader().loadAsync(maskUrl);
  maskTex.flipY = false;
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  const root = gltf.scene;
  let body = null, lids = null, tongue = null; const eyes = [];
  root.traverse(o => {
    if (!o.isSkinnedMesh) return;
    o.castShadow = true; o.frustumCulled = false;
    if (o.material.name === 'Saki_fur') body = o;
    else if (o.material.name === 'Saki_eyelids') lids = o;
    else if (o.material.name === 'Saki_eyes') { eyes.push(o); o.castShadow = false; }
    else tongue = o;
  });
  const hd = !!body.geometry.attributes._groom;
  const shells = [];
  const N = hd ? (S.settings.quality === 'high' ? 32 : 18) : (S.settings.quality === 'high' ? 28 : 16);
  for (let i = 1; i <= N; i++) {
    const s = new THREE.SkinnedMesh(body.geometry, furMaterial(body.material, i / N, maskTex, hd, !!body.geometry.attributes._tipc));
    s.bind(body.skeleton, body.bindMatrix); s.frustumCulled = false; s.renderOrder = i; s.castShadow = i % 7 === 0;
    s.morphTargetInfluences = body.morphTargetInfluences;
    body.parent.add(s); shells.push(s);
  }
  if (lids) {
    lids.material.roughness = 0.95;
    for (let i = 1; i <= 6; i++) {
      const s = new THREE.SkinnedMesh(lids.geometry, lidFurMaterial(lids.material, i / 6, hd));
      s.bind(lids.skeleton, lids.bindMatrix); s.frustumCulled = false; s.renderOrder = 40 + i;
      s.morphTargetInfluences = lids.morphTargetInfluences;   // same array: blinks drive the fur too
      lids.parent.add(s); shells.push(s);
    }
  }
  const bones = {};
  body.skeleton.bones.forEach(b => bones[b.name] = b);
  let strands = null;
  if (hd && S.settings.hair !== 'off' && FUR_STYLE().strands > 0.02) {
    root.updateMatrixWorld(true);
    const count = Math.round((S.settings.quality === 'high' ? 360000 : 170000) * FUR_STYLE().strands);
    strands = await growStrands(body, { count, width: 0.00052, seed: 11, tipDark: 0.18 });
  }
  return { gltf, root, body, lids, tongue, eyes, shells, strands, bones, clips: gltf.animations, meshes: [body, lids, tongue, ...eyes.filter(e => e.morphTargetInfluences && e.morphTargetInfluences.length)].filter(Boolean) };   // eyes with a Blink morph (Generic shiba) blink with the lids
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
  shadowPlane.visible = true; blob.visible = true;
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

// per frame: keep the hair lit like the rest of the scene
export function updateHair(model, t, sway) {
  if (model && model.strands) updateStrands(model.strands, camera, renderer, { dirs: [key, fill, rim], hemi }, t, sway);
}
