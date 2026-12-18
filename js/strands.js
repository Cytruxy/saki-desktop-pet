// Strand fur: individual guard hairs grown on the skinned body at load time. Each hair is one instance of a
// short ribbon (a quadratic curve root -> control -> tip, bent the way her coat lies), skinned with the same
// bones as the skin under its root, lit as a hair fibre (Kajiya-Kay with two highlights), and kept about a
// pixel wide so the coat reads as thousands of hairs rather than a surface. Hairs gather into soft locks.
import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

async function texPixels(tex, maxSize = 1024) {
  const img = tex.image; if (!img) return null;
  const w = Math.min(img.width, maxSize), h = Math.min(img.height, maxSize);
  const c = (typeof OffscreenCanvas !== 'undefined') ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  return { w, h, d: g.getImageData(0, 0, w, h).data, flipY: !!tex.flipY };
}
function sample(px, u, v, out) {
  if (!px) { out[0] = out[1] = out[2] = out[3] = 255; return out; }
  let x = Math.min(px.w - 1, Math.max(0, Math.floor(u * px.w)));
  let yv = px.flipY ? 1 - v : v;
  let y = Math.min(px.h - 1, Math.max(0, Math.floor(yv * px.h)));
  const i = (y * px.w + x) * 4; out[0] = px.d[i]; out[1] = px.d[i + 1]; out[2] = px.d[i + 2]; out[3] = px.d[i + 3]; return out;
}

const VERT = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
// position (template): x = t along the hair, y = side (-1 / +1)
attribute vec3 iRoot; attribute vec3 iP1; attribute vec3 iP2; attribute vec3 iN;
attribute vec4 iCol; attribute vec4 iTip; attribute vec4 iParam;     // width, softness, length, ao
uniform vec3 uDown; uniform vec3 uSway; uniform float uPx; uniform float uTime; uniform float uWidth;
varying vec3 vT; varying vec3 vN; varying vec3 vViewPos; varying vec3 vCol; varying float vT01; varying float vCov; varying float vAO;
void main() {
  float t = position.x; float side = position.y; float it = 1.0 - t;
  vec3 P = it * it * iRoot + 2.0 * it * t * iP1 + t * t * iP2;
  vec3 D = 2.0 * it * (iP1 - iRoot) + 2.0 * t * (iP2 - iP1);
  vec3 nr = iN;
#ifdef USE_SKINNING
  mat4 boneMatX = getBoneMatrix( skinIndex.x ); mat4 boneMatY = getBoneMatrix( skinIndex.y );
  mat4 boneMatZ = getBoneMatrix( skinIndex.z ); mat4 boneMatW = getBoneMatrix( skinIndex.w );
  mat4 skinMatrix = skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW;
  skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
  P = (skinMatrix * vec4(P, 1.0)).xyz; D = (skinMatrix * vec4(D, 0.0)).xyz; nr = (skinMatrix * vec4(nr, 0.0)).xyz;
#endif
  float L = iParam.z, soft = iParam.y;
  float bend = soft * t * t;
  float wob = sin(uTime * 1.7 + iCol.a * 40.0) * 0.04 + sin(uTime * 2.9 + iCol.a * 17.0) * 0.025;
  P += (uDown * 0.35 + uSway + vec3(wob, 0.0, wob * 0.6)) * L * bend;
  D += (uDown * 0.35 + uSway) * L * soft * 2.0 * t;
  vec4 mv = modelViewMatrix * vec4(P, 1.0);
  vec3 tV = normalize((modelViewMatrix * vec4(D, 0.0)).xyz + 1e-7);
  vec3 eyeV = normalize(-mv.xyz);
  vec3 sideV = normalize(cross(tV, eyeV) + 1e-7);
  float pix = -mv.z * uPx;
  float w = iParam.x * uWidth * mix(1.0, 0.12, t * t);
  float wd = max(w, pix * 0.85);
  vCov = clamp(w / wd * 1.7, 0.0, 1.0);
  mv.xyz += sideV * side * 0.5 * wd;
  gl_Position = projectionMatrix * mv;
  vT = tV; vN = normalize((modelViewMatrix * vec4(nr, 0.0)).xyz); vViewPos = mv.xyz;
  vCol = pow(mix(iCol.rgb, iTip.rgb, smoothstep(0.35, 1.0, t)), vec3(2.2)) * (0.92 + 0.16 * iTip.a);   // albedo bytes are sRGB
  vT01 = t; vAO = iParam.w;
}`;

const FRAG = /* glsl */`
#include <common>
uniform vec3 uL0, uC0, uL1, uC1, uL2, uC2; uniform vec3 uSky, uGround; uniform vec3 uUpV; uniform float uGloss; uniform float uAmb;
varying vec3 vT; varying vec3 vN; varying vec3 vViewPos; varying vec3 vCol; varying float vT01; varying float vCov; varying float vAO;
float sinTL(vec3 T, vec3 L) { float c = dot(T, L); return sqrt(max(0.0, 1.0 - c * c)); }
vec3 hairLight(vec3 T, vec3 N, vec3 V, vec3 L, vec3 C, vec3 base, float occl) {
  float wrapN = clamp((dot(N, L) + 0.45) / 1.45, 0.0, 1.0);
  float diff = mix(0.35, 1.0, sinTL(T, L)) * wrapN;
  vec3 H = normalize(L + V);
  vec3 T1 = normalize(T + N * 0.22), T2 = normalize(T - N * 0.18);
  float s1 = pow(sinTL(T1, H), 80.0) * 0.10 * uGloss;
  float s2 = pow(sinTL(T2, H), 18.0) * 0.12 * uGloss;
  return C * RECIPROCAL_PI * (base * diff * occl + (s1 + s2 * base * 1.4) * wrapN * occl);
}
void main() {
  vec3 T = normalize(vT); vec3 N = normalize(vN); vec3 V = normalize(-vViewPos);
  float occl = mix(0.55, 1.0, pow(vT01, 0.6)) * mix(0.7, 1.0, vAO);   // soft, low-contrast fur
  vec3 base = vCol;
  vec3 col = hairLight(T, N, V, uL0, uC0, base, occl) + hairLight(T, N, V, uL1, uC1, base, occl) + hairLight(T, N, V, uL2, uC2, base, occl);
  float up = dot(N, uUpV) * 0.5 + 0.5;
  col += base * mix(uGround, uSky, up) * occl * uAmb * RECIPROCAL_PI;
  float a = vCov * (1.0 - smoothstep(0.85, 1.0, vT01) * 0.35);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// groom: (u,v) -> {len, lift, soft, clump} ; color from the albedo texture
export async function growStrands(body, opts = {}) {
  const count = opts.count ?? 90000;
  const seed = opts.seed ?? 7;
  const baseLen = opts.length ?? 0.04;
  const width = opts.width ?? 0.00045;
  const g = body.geometry;
  const pos = g.attributes.position.array, nrm = g.attributes.normal.array, uv = g.attributes.uv ? g.attributes.uv.array : null;
  const fd = g.attributes._furdir ? g.attributes._furdir.array : null;
  const skinned = !!(g.attributes.skinIndex && body.isSkinnedMesh);
  const si = skinned ? g.attributes.skinIndex.array : null, sw = skinned ? g.attributes.skinWeight.array : null;
  const swN = skinned && g.attributes.skinWeight.normalized ? (sw instanceof Uint8Array ? 255 : 65535) : 1;
  const ga = g.attributes._groom ? g.attributes._groom.array : null;
  const gaN = ga && g.attributes._groom.normalized ? 255 : 1;
  const vc = opts.vertexColor && g.attributes.color ? g.attributes.color.array : null;
  const vcs = vc ? g.attributes.color.itemSize : 4, vcN = vc ? (vc instanceof Uint8Array ? 255 : vc instanceof Uint16Array ? 65535 : 1) : 1;
  const idx = g.index.array; const nT = idx.length / 3;
  const albedo = body.material.map ? await texPixels(body.material.map) : null;
  const groomPx = opts.groomTex ? await texPixels(opts.groomTex) : null;
  const maskPx = opts.maskTex ? await texPixels(opts.maskTex) : null;
  // area-weighted triangle CDF
  const cdf = new Float64Array(nT); let acc = 0;
  for (let t = 0; t < nT; t++) {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    acc += 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz); cdf[t] = acc;
  }
  const R = rng(seed);
  const K = opts.segments ?? 6;
  const fRoot = new Float32Array(count * 3), fP1 = new Float32Array(count * 3), fP2 = new Float32Array(count * 3), fN = new Float32Array(count * 3);
  const uCol = new Uint8Array(count * 4), uTip = new Uint8Array(count * 4), fPar = new Float32Array(count * 4);
  const uSI = new Uint16Array(count * 4), fSW = new Float32Array(count * 4);
  const tmp = [0, 0, 0, 0], tmpG = [0, 0, 0, 0];
  const wmap = new Map();
  // clumps: hash hairs into ~clump-sized cells; each cell's first hair is the guide the others lean toward
  const cell = opts.clumpCell ?? 0.012; const guides = new Map();
  let n = 0;
  for (let k = 0; k < count * 3 && n < count; k++) {
    const r = R() * acc; let lo = 0, hi = nT - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < r) lo = m + 1; else hi = m; }
    const t = lo; let b1 = R(), b2 = R(); if (b1 + b2 > 1) { b1 = 1 - b1; b2 = 1 - b2; } const b0 = 1 - b1 - b2;
    const ia = idx[3 * t], ib = idx[3 * t + 1], ic = idx[3 * t + 2];
    const P = [0, 0, 0], Nn = [0, 0, 0], F = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      P[j] = b0 * pos[3 * ia + j] + b1 * pos[3 * ib + j] + b2 * pos[3 * ic + j];
      Nn[j] = b0 * nrm[3 * ia + j] + b1 * nrm[3 * ib + j] + b2 * nrm[3 * ic + j];
      F[j] = fd ? b0 * fd[3 * ia + j] + b1 * fd[3 * ib + j] + b2 * fd[3 * ic + j] : (j === 1 ? -1 : 0);
    }
    let l = Math.hypot(...Nn) || 1; Nn[0] /= l; Nn[1] /= l; Nn[2] /= l;
    const dn = F[0] * Nn[0] + F[1] * Nn[1] + F[2] * Nn[2]; F[0] -= dn * Nn[0]; F[1] -= dn * Nn[1]; F[2] -= dn * Nn[2];
    l = Math.hypot(...F) || 1; F[0] /= l; F[1] /= l; F[2] /= l;
    const U = uv ? b0 * uv[2 * ia] + b1 * uv[2 * ib] + b2 * uv[2 * ic] : 0.5;
    const Vv = uv ? b0 * uv[2 * ia + 1] + b1 * uv[2 * ib + 1] + b2 * uv[2 * ic + 1] : 0.5;
    // groom channels: r = guard-hair length, g = lift (stand-off), b = clumping, a = softness (droop/sway)
    let gr = 1, gl = 0.35, gc = 0.5, gs = 0.5, gL = -1;
    if (ga) {
      const G4 = (j) => b0 * ga[4 * ia + j] + b1 * ga[4 * ib + j] + b2 * ga[4 * ic + j];
      gL = G4(0) / gaN * (gaN > 1 ? 0.06 : 1); gl = G4(1) / gaN; gc = G4(2) / gaN; const dens = G4(3) / gaN;
      if (R() > dens) continue;
      gr = Math.min(1, gL / 0.03); gs = Math.min(1, 0.25 + gL / 0.05);
    } else if (groomPx) { sample(groomPx, U, Vv, tmpG); gr = tmpG[0] / 255; gl = tmpG[1] / 255; gc = tmpG[2] / 255; gs = tmpG[3] / 255; }
    else if (maskPx) { sample(maskPx, U, Vv, tmpG); gr = tmpG[0] / 255; gl = opts.lift ?? 0.3; gc = 0.5; gs = 0.5; }
    else if (opts.lengthAt) { const o = opts.lengthAt(U, Vv, P); gr = o[0]; gl = o[1]; gc = o[2]; gs = o[3]; }
    if (gL < 0) { if (gr < 0.04) continue; if (gr < 0.25 && R() > gr * 4) continue; }
    const L = (gL >= 0 ? gL : baseLen * gr) * (0.72 + 0.56 * R());
    if (L < 0.0015) continue;
    if (vc) {
      for (let j = 0; j < 3; j++) { const c = (b0 * vc[vcs * ia + j] + b1 * vc[vcs * ib + j] + b2 * vc[vcs * ic + j]) / vcN; tmp[j] = 255 * Math.pow(Math.max(c, 0), 1 / 2.2); }
    } else sample(albedo, U, Vv, tmp);
    // hair shape: leaves the skin at the lift angle, then lays along the coat flow (and droops a little)
    const lift = gl * (0.75 + 0.5 * R());
    const d0 = [Nn[0] * lift + F[0] * (1 - lift), Nn[1] * lift + F[1] * (1 - lift), Nn[2] * lift + F[2] * (1 - lift)];
    l = Math.hypot(...d0); d0[0] /= l; d0[1] /= l; d0[2] /= l;
    const lay = 0.55 * (1 - gl);
    const d1 = [F[0] + Nn[0] * (lift * 0.6 - lay * 0.2), F[1] + Nn[1] * (lift * 0.6 - lay * 0.2) - 0.25 * gs, F[2] + Nn[2] * (lift * 0.6 - lay * 0.2)];
    l = Math.hypot(...d1); d1[0] /= l; d1[1] /= l; d1[2] /= l;
    const jit = 0.18;
    for (let j = 0; j < 3; j++) { d1[j] += (R() - 0.5) * jit; }
    let tip = [P[0] + (d0[0] * 0.45 + d1[0] * 0.55) * L, P[1] + (d0[1] * 0.45 + d1[1] * 0.55) * L, P[2] + (d0[2] * 0.45 + d1[2] * 0.55) * L];
    const key = `${Math.floor(P[0] / cell)},${Math.floor(P[1] / cell)},${Math.floor(P[2] / cell)}`;
    const gd = guides.get(key);
    if (!gd) guides.set(key, tip);
    else { const cf = gc * 0.55; tip = [tip[0] + (gd[0] - tip[0]) * cf, tip[1] + (gd[1] - tip[1]) * cf, tip[2] + (gd[2] - tip[2]) * cf]; }
    const p1 = [P[0] + d0[0] * L * 0.5, P[1] + d0[1] * L * 0.5, P[2] + d0[2] * L * 0.5];
    fRoot.set(P, 3 * n); fP1.set(p1, 3 * n); fP2.set(tip, 3 * n); fN.set(Nn, 3 * n);
    const vr = 0.9 + 0.2 * R();
    // banded hairs (color_spec 2): pale buff base, ginger body, brown tip on the red coat; cream hairs stay even
    const red = Math.max(0, Math.min(1, (tmp[0] - tmp[2]) / Math.max(tmp[0], 1) * 1.8 - 0.25));
    const rootMix = 0.28 * red, tipDark = (opts.tipDark ?? 0.32) * red * (0.5 + R());
    uCol[4 * n] = Math.min(255, (tmp[0] * (1 - rootMix) + 222 * rootMix) * vr); uCol[4 * n + 1] = Math.min(255, (tmp[1] * (1 - rootMix) + 182 * rootMix) * vr);
    uCol[4 * n + 2] = Math.min(255, (tmp[2] * (1 - rootMix) + 138 * rootMix) * vr); uCol[4 * n + 3] = R() * 255;
    const tl = opts.tipLighten ?? 0.04;
    uTip[4 * n] = Math.min(255, tmp[0] * vr * (1 - tipDark * 0.45) + (255 - tmp[0]) * tl); uTip[4 * n + 1] = Math.min(255, tmp[1] * vr * (1 - tipDark * 0.55) + (255 - tmp[1]) * tl);
    uTip[4 * n + 2] = Math.min(255, tmp[2] * vr * (1 - tipDark * 0.6) + (255 - tmp[2]) * tl); uTip[4 * n + 3] = R() * 255;
    fPar[4 * n] = width * (0.7 + 0.6 * R()); fPar[4 * n + 1] = gs; fPar[4 * n + 2] = L; fPar[4 * n + 3] = opts.aoAt ? opts.aoAt(U, Vv) : 1;
    // skin: blend the 3 corner vertices' bone weights, keep the strongest four
    wmap.clear();
    if (skinned) for (const [vi, bw] of [[ia, b0], [ib, b1], [ic, b2]]) for (let j = 0; j < 4; j++) {
      const w = sw[4 * vi + j] / swN * bw; if (w <= 0) continue; const bi = si[4 * vi + j]; wmap.set(bi, (wmap.get(bi) || 0) + w);
    }
    const top = [...wmap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); let ws = 0; for (const e of top) ws += e[1]; ws = ws || 1;
    for (let j = 0; j < 4; j++) { uSI[4 * n + j] = top[j] ? top[j][0] : 0; fSW[4 * n + j] = top[j] ? top[j][1] / ws : 0; }
    n++;
  }
  // template ribbon
  const tv = new Float32Array(K * 2 * 3); const ti = [];
  for (let k = 0; k < K; k++) { const t = k / (K - 1); tv.set([t, -1, 0, t, 1, 0], k * 6); if (k < K - 1) { const a = 2 * k; ti.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(tv, 3)); geo.setIndex(ti);
  const IA = (arr, sz, norm = false) => new THREE.InstancedBufferAttribute(arr.subarray(0, n * sz), sz, norm);
  geo.setAttribute('iRoot', IA(fRoot, 3)); geo.setAttribute('iP1', IA(fP1, 3)); geo.setAttribute('iP2', IA(fP2, 3)); geo.setAttribute('iN', IA(fN, 3));
  geo.setAttribute('iCol', IA(uCol, 4, true)); geo.setAttribute('iTip', IA(uTip, 4, true)); geo.setAttribute('iParam', IA(fPar, 4));
  geo.setAttribute('skinIndex', IA(uSI, 4)); geo.setAttribute('skinWeight', IA(fSW, 4));
  geo.instanceCount = n;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    uniforms: {
      uDown: { value: new THREE.Vector3(0, -1, 0) }, uSway: { value: new THREE.Vector3() }, uPx: { value: 0.001 }, uTime: { value: 0 }, uWidth: { value: 1 },
      uL0: { value: new THREE.Vector3(0, 1, 0) }, uC0: { value: new THREE.Color(1, 1, 1) }, uL1: { value: new THREE.Vector3(1, 0, 0) }, uC1: { value: new THREE.Color(0, 0, 0) },
      uL2: { value: new THREE.Vector3(0, 0, 1) }, uC2: { value: new THREE.Color(0, 0, 0) }, uSky: { value: new THREE.Color(1, 1, 1) }, uGround: { value: new THREE.Color(0.4, 0.35, 0.3) },
      uUpV: { value: new THREE.Vector3(0, 1, 0) }, uGloss: { value: 0.42 }, uAmb: { value: 1.0 },
    },
  });
  mat.alphaToCoverage = true; mat.side = THREE.DoubleSide;
  let mesh;
  if (skinned) { mesh = new THREE.SkinnedMesh(geo, mat); mesh.bind(body.skeleton, body.bindMatrix); }
  else { geo.deleteAttribute('skinIndex'); geo.deleteAttribute('skinWeight'); mesh = new THREE.Mesh(geo, mat); mesh.position.copy(body.position); mesh.quaternion.copy(body.quaternion); mesh.scale.copy(body.scale); }
  mesh.frustumCulled = false; mesh.renderOrder = 30;
  mesh.castShadow = false;
  body.parent.add(mesh);
  return { mesh, count: n };
}

// per frame: lights into view space, pixel size, gravity in the mesh's local frame
const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _q = new THREE.Quaternion();
export function updateStrands(st, camera, renderer, lights, t, sway) {
  if (!st) return;
  const u = st.mesh.material.uniforms;
  const vm = camera.matrixWorldInverse;
  const dir = (L, out) => { _v.copy(L.position).sub(L.target.position).normalize().transformDirection(vm); out.copy(_v); };
  const ls = lights.dirs;
  dir(ls[0], u.uL0.value); u.uC0.value.copy(ls[0].color).multiplyScalar(ls[0].intensity);
  dir(ls[1], u.uL1.value); u.uC1.value.copy(ls[1].color).multiplyScalar(ls[1].intensity);
  dir(ls[2], u.uL2.value); u.uC2.value.copy(ls[2].color).multiplyScalar(ls[2].intensity);
  if (lights.hemi) { u.uSky.value.copy(lights.hemi.color).multiplyScalar(lights.hemi.intensity); u.uGround.value.copy(lights.hemi.groundColor).multiplyScalar(lights.hemi.intensity); }
  u.uUpV.value.set(0, 1, 0).transformDirection(vm);
  const h = renderer.getDrawingBufferSize(_v).y;
  u.uPx.value = 2 / (camera.projectionMatrix.elements[5] * h);
  st.mesh.updateWorldMatrix(true, false);
  _q.setFromRotationMatrix(_m.extractRotation(st.mesh.matrixWorld)).invert();
  u.uDown.value.set(0, -1, 0).applyQuaternion(_q);
  if (sway) u.uSway.value.copy(sway).applyQuaternion(_q);
  u.uTime.value = t;
}
