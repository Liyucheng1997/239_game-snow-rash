import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scanned } from './course.js';
import { asphaltMaterial, landMaterial, soak } from './roadsurface.js';
import { EDGE, RAIL, curvature, cutHeight, landY, noise, place, placeWide, roadDX, roadHeading, roadY, bank } from '../roadpath.js';

export const CHUNK = 48;
const AHEAD = 11, BEHIND = 1;
const COLS = [-235, -180, -140, -108, -84, -66, -53, -43, -35, -29, -24.5, -21, -18.5, -16.5, -15, -13.8, -12.7, -11.8, -11, -10.3, -9.7, -9.15, -8.65, -8.2, -7.75, -7.3, -6.9, -6.5, -6.1, -5.75, -5.45, -5.25, -5.0, -4.75, -4.5, -4.25, -4.0, -3.9,
  3.9, 4.15, 4.6, 5.2, 5.9, 6.7, 7.6, 8.6, 9.8, 11.2, 12.9, 15, 17.6, 21, 25, 30, 37, 46, 58, 74, 95, 122, 158, 205, 250];
const rand = (a, b) => a + Math.random() * (b - a);
const V = THREE.Vector3;

function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Chinese road signage, sheeted and slightly dirty.
const grime = (g, w, h) => { for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(40,32,20,${Math.random() * 0.07})`; const x = Math.random() * w, l = Math.random() * h * 0.5; g.fillRect(x, 0, 1 + Math.random() * 2, l); } };
const chevron = () => canvas(192, 256, (g, w, h) => {
  g.fillStyle = '#0d4a9e'; g.fillRect(0, 0, w, h); g.strokeStyle = '#eef2f4'; g.lineWidth = 7; g.strokeRect(9, 9, w - 18, h - 18);
  g.fillStyle = '#f2f5f6'; g.beginPath(); g.moveTo(52, 36); g.lineTo(98, 36); g.lineTo(146, 128); g.lineTo(98, 220); g.lineTo(52, 220); g.lineTo(100, 128); g.fill(); grime(g, w, h);
});
const limit = (n) => canvas(256, 256, (g, w, h) => {
  g.clearRect(0, 0, w, h); g.beginPath(); g.arc(128, 128, 124, 0, 7); g.fillStyle = '#c4141c'; g.fill(); g.beginPath(); g.arc(128, 128, 98, 0, 7); g.fillStyle = '#f0f0ec'; g.fill();
  g.fillStyle = '#141414'; g.font = '700 128px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), 128, 136);
});
const bend = (right) => canvas(256, 224, (g, w, h) => {
  const tri = (k) => { g.beginPath(); g.moveTo(128, 6 + k * 1.9); g.lineTo(250 - k * 1.65, 218 - k); g.lineTo(6 + k * 1.65, 218 - k); g.closePath(); };
  g.lineJoin = 'round'; tri(0); g.fillStyle = '#16140c'; g.fill(); tri(12); g.fillStyle = '#e6b411'; g.fill();
  if (!right) { g.translate(256, 0); g.scale(-1, 1); }
  g.strokeStyle = '#16140c'; g.lineWidth = 17; g.beginPath(); g.moveTo(112, 192); g.lineTo(112, 146); g.quadraticCurveTo(114, 118, 146, 112); g.stroke(); g.fillStyle = '#16140c'; g.beginPath(); g.moveTo(142, 86); g.lineTo(182, 110); g.lineTo(144, 138); g.fill();
});

/** Streams everything that stands still along the road, one 48 m slab at a time. */
export class Roadside {
  constructor(scene, grove, rig, u) {
    Object.assign(this, { scene, grove, rig, u });
    this.chunks = new Map();
    this.arc = new Map([[0, 0]]);
    this.lamps = [];
    this.queue = [];
  }

  async load() {
    const { rig, u } = this;
    const ready = (m, k) => rig.material(soak(m, u, k));
    const [road, land, moss, barrier, pole, fern] = await Promise.all([
      asphaltMaterial(u), landMaterial(u), scanned('rock_moss_set_01', 'rock_moss_set_01', { tint: 0xe2ddd4 }), scanned('concrete_road_barrier', 'concrete_road_barrier'), Promise.all([scanned('modular_electricity_poles', 'modular_electricity_poles'), scanned('modular_electricity_poles', 'modular_electricity_poles_pieces')]),
      scanned('fern_02', 'fern_02'),
    ]);
    this.road = rig.material(road); this.land = rig.material(land);
    this.rocks = Object.values(moss.geometry); this.rockMat = ready(moss.material, 'moss');
    this.barrier = Object.values(barrier.geometry)[0]; this.barrierMat = ready(barrier.material, 'barrier');
    const [pa, pb] = pole; this.poleParts = Object.values(pa.geometry).map((g, i) => [g, i ? ready(pb.material, 'polepcs') : ready(pa.material, 'pole')]);
    const blade = (s, k) => {
      const m = s.material; m.side = THREE.DoubleSide; m.roughness = 1; m.envMapIntensity = 1; m.normalScale.set(0.4, 0.4);
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, { uClock: u.uClock, uWet: u.uWet, uGust: this.gust });
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uClock,uGust; varying float vTip;').replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal=normalize(mix(objectNormal,vec3(0.,1.,0.),.75));')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vTip=clamp(position.y*4.,0.,1.); { vec3 r=instanceMatrix[3].xyz; float k=position.y*position.y*1.6*uGust; transformed.x+=k*(sin(uClock*2.3+r.x*.9+r.z*.6)+.4*sin(uClock*6.7+r.x*3.)); transformed.z+=k*.7*sin(uClock*1.9+r.z); }`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uWet; varying float vTip;').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\ndiffuseColor.rgb*=mix(.55,1.1,vTip)*mix(1.,.72,uWet); roughnessFactor=mix(.9,.5,uWet);');
      };
      m.customProgramCacheKey = () => 'blade' + k;
      return rig.material(m);
    };
    this.gust = { value: 0.6 };
    fern.material.color.setRGB(1.5, 1.7, 1.2);
    const fm = blade(fern, 3), sward = blade({ material: new THREE.MeshStandardMaterial({ vertexColors: true }) }, 1);
    this.ferns = Object.values(fern.geometry).map((g) => [g, fm]);
    this.tufts = [0, 1, 2].map((i) => [this._tuft(i), sward]);

    const std = (c, r, me = 0, o = {}) => ready(new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: me, ...o }), 'p' + c + r);
    const galv = canvas(256, 256, (g) => { g.fillStyle = '#a4a9ad'; g.fillRect(0, 0, 256, 256); for (let i = 0; i < 1500; i++) { const v = 140 + Math.random() * 60 | 0; g.fillStyle = `rgba(${v},${v + 4},${v + 7},.35)`; g.beginPath(); g.ellipse(Math.random() * 256, Math.random() * 256, 3 + Math.random() * 9, 2 + Math.random() * 6, Math.random() * 3, 0, 7); g.fill(); } for (let i = 0; i < 130; i++) { g.fillStyle = `rgba(96,58,30,${Math.random() * 0.20})`; g.fillRect(Math.random() * 256, 0, 1 + Math.random() * 3, Math.random() * 256); } });
    galv.wrapS = galv.wrapT = THREE.RepeatWrapping;
    this.steel = std(0xffffff, 0.48, 0.72, { map: galv, side: THREE.DoubleSide });
    this.post = std(0x8c9296, 0.55, 0.7); this.dark = std(0x26282a, 0.7);
    this.reflect = new THREE.MeshStandardMaterial({ color: 0xc87a10, roughness: 0.4, emissive: 0xff8a10, emissiveIntensity: 0 }); rig.material(this.reflect);
    this.cable = new THREE.LineBasicMaterial({ color: 0x0b0c0d });
    const sign = (map, a = true) => rig.material(new THREE.MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.1, transparent: false, alphaTest: a ? 0.5 : 0, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0 }));
    this.signs = { chev: sign(chevron(), false), l30: sign(limit(30)), l40: sign(limit(40)), bl: sign(bend(false)), br: sign(bend(true)) };
    this.cone = this._cone(); this.coneMat = [std(0xd8430f, 0.62), std(0xe6e6e2, 0.5), std(0x15161a, 0.9)];
    this.lampHead = new THREE.MeshBasicMaterial({ color: 0x222222, toneMapped: false });
    this.glow = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { k: { value: 0 } },
      vertexShader: 'varying vec3 n,v; varying float h; void main(){ h=uv.y; n=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); v=normalize(cameraPosition-w.xyz); gl_Position=projectionMatrix*viewMatrix*w; }',
      fragmentShader: 'varying vec3 n,v; varying float h; uniform float k; void main(){ float f=pow(abs(dot(normalize(n),normalize(v))),2.2); gl_FragColor=vec4(vec3(1.,.80,.52)*k*f*h*h*h,1.); }' });
    this.pylon = this._lamp();
    return this;
  }

  _cone() {
    const lathe = (p) => new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x, y)), 28);
    return [lathe([[0.022, 0.70], [0.026, 0.70], [0.072, 0.44]]), lathe([[0.0725, 0.44], [0.094, 0.325]]), lathe([[0.0945, 0.325], [0.112, 0.225]]), lathe([[0.1125, 0.225], [0.13, 0.13]]), lathe([[0.1305, 0.13], [0.152, 0.03]]), new THREE.BoxGeometry(0.36, 0.03, 0.36).translate(0, 0.015, 0)].map((g, i) => [g, [0, 1, 0, 1, 0, 2][i]]);
  }
  makeCone() { const g = new THREE.Group(); for (const [geo, m] of this.cone) { const o = new THREE.Mesh(geo, this.coneMat[m]); o.castShadow = o.receiveShadow = true; g.add(o); } return g; }

  _lamp() {
    const arm = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 6.3, 0], [-0.15, 6.9, 0], [-0.8, 7.35, 0], [-2.1, 7.5, 0]].map((p) => new V(...p))), 24, 0.045, 10);
    return { steel: mergeGeometries([new THREE.CylinderGeometry(0.055, 0.095, 6.4, 16).translate(0, 3.2, 0).toNonIndexed(), arm.toNonIndexed(), new THREE.CylinderGeometry(0.17, 0.19, 0.4, 16).translate(0, 0.1, 0).toNonIndexed()]), head: new THREE.BoxGeometry(0.62, 0.07, 0.24).rotateZ(-0.06).translate(-2.35, 7.5, 0), lens: new THREE.BoxGeometry(0.46, 0.012, 0.17).rotateZ(-0.06).translate(-2.37, 7.458, 0), cone: new THREE.ConeGeometry(4.2, 7.3, 40, 1, true).translate(-2.4, 3.78, 0) };
  }

  /** A handful of tapering, drooping blades: green at the root, seeded or straw at the tip. */
  _tuft(kind) {
    const P = [], N = [], K = [], I = [], n = [30, 24, 14][kind], tall = [0.24, 0.36, 0.56][kind], reach = [0.24, 0.20, 0.13][kind], up = new V();
    const root = [[0.030, 0.050, 0.012], [0.035, 0.050, 0.014], [0.075, 0.070, 0.026]][kind], tip = [[0.17, 0.25, 0.055], [0.22, 0.27, 0.080], [0.44, 0.36, 0.17]][kind];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * reach, x = Math.cos(a) * r, z = Math.sin(a) * r, b = Math.random() * 6.283, h = tall * rand(0.55, 1.1), w = rand(0.0024, 0.0046) * (kind === 2 ? 0.8 : 1), bow = h * rand(0.15, 0.6), base = P.length / 3, hue = rand(0.75, 1.25);
      for (let j = 0; j <= 3; j++) {
        const t = j / 3, wd = w * (1 - t * t * 0.96), px = x + Math.cos(b) * bow * t * t, pz = z + Math.sin(b) * bow * t * t, y = h * (t - 0.18 * t * t * (bow / h));
        for (const s of [-1, 1]) { P.push(px - Math.sin(b) * wd * s, y, pz + Math.cos(b) * wd * s); up.set(-Math.cos(b) * 0.4, 1, -Math.sin(b) * 0.4).normalize(); N.push(up.x, up.y, up.z); for (let q = 0; q < 3; q++) K.push((root[q] + (tip[q] - root[q]) * t) * hue); }
        if (j) I.push(base + j * 2 - 2, base + j * 2 - 1, base + j * 2, base + j * 2 - 1, base + j * 2 + 1, base + j * 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3)); g.setIndex(I);
    return g;
  }

  /** Arc length at the uphill end of slab k, accumulated on demand. */
  _arc(k) {
    if (this.arc.has(k)) return this.arc.get(k);
    const step = k > 0 ? 1 : -1; let i = 0;
    while (i !== k) { const next = i + step; if (!this.arc.has(next)) { let l = 0; const a = -Math.min(i, next) * CHUNK, n = 48; for (let j = 0; j < n; j++) { const s = roadDX(a - (j + 0.5) * CHUNK / n); l += Math.sqrt(1 + s * s) * CHUNK / n; } this.arc.set(next, this.arc.get(i) + step * l); } i = next; }
    return this.arc.get(k);
  }

  _build(k) {
    const z0 = -k * CHUNK, g = new THREE.Group(), ids = [], lamps = [], own = [], s0 = this._arc(k), tmp = {}, p = {};
    const mesh = (geo, mat, { cast = true, recv = true, keep = false } = {}) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; g.add(m); if (!keep) own.push(geo); return m; };
    // --- asphalt ---
    const N = 64, W = 12, pos = [], nor = [], rd = [], idx = [], arcs = [s0]; const n = new V(), a = new V(), b = new V();
    for (let j = 0; j < N; j++) { const s = roadDX(z0 - (j + 0.5) * CHUNK / N); arcs.push(arcs[j] + Math.sqrt(1 + s * s) * CHUNK / N); }
    for (let j = 0; j <= N; j++) {
      const z = z0 - j * CHUNK / N, h = roadHeading(z), bk = bank(z), slope = Math.sin(Math.atan((roadY(z - 0.1) - roadY(z + 0.1)) / -0.2 / Math.hypot(1, roadDX(z))));
      for (let i = 0; i <= W; i++) {
        const d = (i / W * 2 - 1) * (EDGE + 0.03); place(z, d, p);
        pos.push(p.x, roadY(z) + d * bk - d * d * 0.0011, p.z); rd.push(d, arcs[j] % 4440, h);
        a.set(Math.cos(h), bk - d * 0.0022, -Math.sin(h)); b.set(-Math.sin(h), -slope, -Math.cos(h)); n.crossVectors(a, b).normalize(); nor.push(n.x, n.y, n.z);
        if (i && j) { const c = j * (W + 1) + i, t = c - W - 1; idx.push(t - 1, t, c, t - 1, c, c - 1); }
      }
    }
    const geo = (P, NR, R, I, rs) => { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); q.setAttribute('normal', new THREE.Float32BufferAttribute(NR, 3)); if (R) q.setAttribute('aRoad', new THREE.Float32BufferAttribute(R, rs)); q.setIndex(I); return q; };
    mesh(geo(pos, nor, rd, idx, 3), this.road, { cast: false });

    // --- ground, with one spare row at each end so normals match across slabs ---
    const M = 40, C = COLS.length, H = new Float32Array((M + 3) * C * 3), L = new Float32Array((M + 3) * C * 2);
    for (let j = -1; j <= M + 1; j++) {
      const z = z0 - j * CHUNK / M, s = j < 0 ? arcs[0] - 1.2 : j > M ? arcs[N] + 1.2 : arcs[Math.round(j / M * N)];
      for (let i = 0; i < C; i++) { placeWide(z, COLS[i], p); const q = ((j + 1) * C + i); H[q * 3] = p.x; H[q * 3 + 1] = landY(p.x, p.z) - (Math.abs(COLS[i]) < EDGE ? 0.045 : 0); H[q * 3 + 2] = p.z; L[q * 2] = COLS[i]; L[q * 2 + 1] = s % 4440; }
    }
    const P2 = [], N2 = [], R2 = [], I2 = [], at = (j, i, v) => v.fromArray(H, ((j + 1) * C + Math.max(0, Math.min(C - 1, i))) * 3), v0 = new V(), v1 = new V(), v2 = new V(), v3 = new V();
    for (let j = 0; j <= M; j++) for (let i = 0; i < C; i++) {
      const q = ((j + 1) * C + i); P2.push(H[q * 3], H[q * 3 + 1], H[q * 3 + 2]); R2.push(L[q * 2], L[q * 2 + 1]);
      const l = i === 38 ? i : i - 1, r = i === 37 ? i : i + 1;
      at(j, r, v1).sub(at(j, l, v0)); at(j + 1, i, v3).sub(at(j - 1, i, v2)); v1.cross(v3).normalize(); if (v1.y < 0) v1.negate(); N2.push(v1.x, v1.y, v1.z);
      if (i && j) { const c = j * C + i, t = c - C; I2.push(t - 1, t, c, t - 1, c, c - 1); }
    }
    mesh(geo(P2, N2, R2, I2, 2), this.land);

    // --- W-beam rail ---
    const prof = [[0.0, 0.42], [-0.012, 0.455], [-0.078, 0.485], [-0.078, 0.52], [-0.018, 0.56], [-0.018, 0.60], [-0.078, 0.64], [-0.078, 0.675], [-0.012, 0.705], [0, 0.74]];
    const rp = [], ri = [], ru = [], rows = 40;
    for (let j = 0; j <= rows; j++) { const z = z0 - j * CHUNK / rows, y = this._shoulder(z); prof.forEach(([o, h], i) => { place(z, RAIL + o, p); rp.push(p.x, y + h, p.z); ru.push(j * 0.9, i / 9); if (i && j) { const c = j * 10 + i, t = c - 10; ri.push(t - 1, t, c, t - 1, c, c - 1); } }); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2)); rg.setIndex(ri); rg.computeVertexNormals(); mesh(rg, this.steel);
    const posts = [], eyes = [];
    for (let j = 0; j < 12; j++) {
      const z = z0 - (j + 0.5) * 4, h = roadHeading(z), y = this._shoulder(z); place(z, RAIL + 0.085, p);
      posts.push(new THREE.BoxGeometry(0.075, 1.15, 0.13).rotateY(h).translate(p.x, y + 0.13, p.z)); place(z, RAIL + 0.03, p); posts.push(new THREE.BoxGeometry(0.07, 0.24, 0.08).rotateY(h).translate(p.x, y + 0.58, p.z));
      if (j % 2 === 0) { place(z, RAIL - 0.035, p); eyes.push(new THREE.BoxGeometry(0.05, 0.075, 0.012).rotateY(h + 0.5).translate(p.x, y + 0.58, p.z)); }
    }
    mesh(mergeGeometries(posts), this.post); mesh(mergeGeometries(eyes), this.reflect, { cast: false });

    this._plants(k, z0, g, ids, own);
    this._rocks(k, z0, mesh);
    this._furniture(k, z0, g, mesh, lamps, tmp);
    this.scene.add(g);
    this.chunks.set(k, { g, ids, own, lamps });
  }
  _shoulder(z) { const p = place(z, RAIL); return landY(p.x, p.z); }

  _plants(k, z0, g, ids, own) {
    const p = {}, o = new THREE.Object3D();
    const tree = (d, z, kind, h) => { placeWide(z, d, p); ids.push(this.grove.add(kind, p.x, landY(p.x, p.z) - 0.2, p.z, h, undefined, rand(0.9, 1.2))); };
    for (let i = 0; i < 64; i++) {
      const z = z0 - Math.random() * CHUNK, near = Math.random() < 0.45;
      const top = cutHeight(z) * 0.4 + 7;
      if (i % 2) { const d = -(top + (near ? rand(0, 16) : rand(12, 150))); if (noise(z * 0.03 + 3, d * 0.05) > 0.34) tree(d, z, this._kind(), rand(6, 17)); }
      else { const d = near ? rand(9, 24) : rand(20, 165); if (noise(z * 0.024, d * 0.05 + 9) > 0.40) tree(d, z, this._kind(), rand(6, 16)); }
    }
    // Verge grass: thick by the shoulder, thinning uphill and downhill.
    const all = [...this.tufts, ...this.ferns], sets = all.map(() => []);
    for (let i = 0; i < 2600; i++) {
      const z = z0 - Math.random() * CHUNK, left = Math.random() < 0.42, d = left ? -(EDGE + 1.7 + cutHeight(z) * 0.4 + Math.random() ** 1.6 * 9) : EDGE + 0.62 + Math.random() ** 1.7 * 12;
      const lush = noise(z * 0.21 + 5, d * 0.4); if (lush < 0.24 || (d > 0 && d < EDGE + 1.1 && lush < 0.5)) continue;
      place(z, d, p); const u = Math.random(), t = i % 40 === 0 ? 3 + ((Math.random() * 2) | 0) : u < 0.52 ? 0 : u < 0.86 ? 1 : 2, q = rand(0.7, 1.45) * (0.7 + 0.6 * lush);
      o.position.set(p.x, landY(p.x, p.z) - 0.02, p.z); o.rotation.set(rand(-0.12, 0.12), Math.random() * 6.28, rand(-0.12, 0.12)); o.scale.set(q, q * rand(0.8, 1.35), q); o.updateMatrix(); sets[t].push(o.matrix.clone());
    }
    sets.forEach((list, t) => {
      if (!list.length) return;
      const m = new THREE.InstancedMesh(all[t][0], all[t][1], list.length); list.forEach((x, i) => m.setMatrixAt(i, x)); m.receiveShadow = true; m.computeBoundingSphere(); g.add(m); own.push({ dispose: () => m.dispose() });
    });
  }
  _kind() { const r = Math.random(); return r < 0.34 ? 0 : r < 0.62 ? 1 : r < 0.84 ? 2 : 3; }

  _rocks(k, z0, mesh) {
    const p = {};
    for (let i = 0; i < 16; i++) {
      const z = z0 - Math.random() * CHUNK, left = Math.random() < 0.7, d = left ? -(EDGE + 0.35 + Math.random() * 0.95) : RAIL + rand(1.2, 9), s = left ? 0.04 + Math.random() ** 2 * 0.17 : rand(0.15, 0.8);
      place(z, d, p); const m = mesh(this.rocks[(Math.random() * this.rocks.length) | 0], this.rockMat, { keep: true }); m.scale.setScalar(s); m.position.set(p.x, landY(p.x, p.z) - 0.15 * s, p.z); m.rotation.set(rand(-0.3, 0.3), Math.random() * 6.28, rand(-0.3, 0.3));
    }
  }

  _furniture(k, z0, g, mesh, lamps, p) {
    const stand = (z, d, map, w, h, y, turn = 0) => {
      place(z, d, p); const base = landY(p.x, p.z), yaw = roadHeading(z) + turn;
      const pole = mesh(new THREE.CylinderGeometry(0.032, 0.032, y + h, 12).translate(0, (y + h) / 2 - 0.1, -0.02), this.post); pole.position.set(p.x, base, p.z); pole.rotation.y = yaw;
      const s = mesh(new THREE.PlaneGeometry(w, h), map); s.position.set(p.x, base + y + h / 2, p.z); s.rotation.y = yaw; s.translateZ(0.02);
    };
    // Chevrons on the outside of a tight bend, a warning ahead of it.
    for (let j = 0; j < 4; j++) {
      const z = z0 - (j + 0.5) * CHUNK / 4, c = curvature(z);
      if (Math.abs(c) > 0.0125) { const out = c > 0 ? 1 : -1; place(z, out > 0 ? RAIL + 0.55 : -(EDGE + 0.62), p); const base = landY(p.x, p.z); const s = mesh(new THREE.PlaneGeometry(0.42, 0.56), this.signs.chev); s.position.set(p.x, base + 1.45, p.z); s.rotation.y = roadHeading(z + 9) ; s.scale.x = c > 0 ? -1 : 1; const q = mesh(new THREE.CylinderGeometry(0.028, 0.028, 1.75, 10).translate(0, 0.8, 0), this.post); q.position.set(p.x, base, p.z); q.position.z -= 0.03; }
    }
    if (k % 7 === 2) stand(z0 - 10, RAIL + 0.6, k % 2 ? this.signs.l30 : this.signs.l40, 0.62, 0.62, 1.75);
    const ahead = curvature(z0 - 70);
    if (Math.abs(ahead) > 0.013 && Math.abs(curvature(z0 - 20)) < 0.009) stand(z0 - 26, RAIL + 0.6, ahead > 0 ? this.signs.bl : this.signs.br, 0.82, 0.72, 1.8);
    // Lamp standards and the power line share the valley side.
    {
      const z = z0 - 14; place(z, RAIL + 0.42, p); const base = landY(p.x, p.z), h = roadHeading(z), L = this.pylon;
      const grp = new THREE.Group(); grp.position.set(p.x, base, p.z); grp.rotation.y = h; g.add(grp);
      for (const [geo, m, c] of [[L.steel, this.post, 1], [L.head, this.dark, 1], [L.lens, this.lampHead, 0], [L.cone, this.glow, 0]]) { const o = new THREE.Mesh(geo, m); o.castShadow = !!c; o.renderOrder = c ? 0 : 5; if (m === this.glow) o.userData.glow = 1; grp.add(o); }
      grp.updateMatrixWorld(true); lamps.push(new V(-2.37, 7.4, 0).applyMatrix4(grp.matrixWorld));
    }
    {
      const z = z0 - 36; placeWide(z, 13.5, p); const x = p.x, zz = p.z, y = landY(x, zz) - 0.5, h = roadHeading(z);
      for (const [geo, m] of this.poleParts) { const o = mesh(geo, m, { keep: true }); o.scale.setScalar(1.55); o.position.set(x, y, zz); o.rotation.y = h; }
      const q = placeWide(z - CHUNK, 13.5), y2 = landY(q.x, q.z) - 0.5, h2 = roadHeading(z - CHUNK), line = [];
      for (const off of [-0.8, 0, 0.8]) { const A = new V(x + Math.cos(h) * off, y + 9.35, zz - Math.sin(h) * off), B = new V(q.x + Math.cos(h2) * off, y2 + 9.35, q.z - Math.sin(h2) * off); for (let i = 0; i < 18; i++) for (const t of [i / 18, (i + 1) / 18]) { line.push(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t - 4 * 1.15 * t * (1 - t), A.z + (B.z - A.z) * t); } }
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3)); const l = new THREE.LineSegments(lg, this.cable); g.add(l);
    }
  }

  _drop(k) {
    const c = this.chunks.get(k); if (!c) return;
    c.ids.forEach((id) => this.grove.remove(id)); c.own.forEach((x) => x.dispose()); this.scene.remove(c.g); this.chunks.delete(k);
  }
  clear() { for (const k of [...this.chunks.keys()]) this._drop(k); }

  /** Keep a window of slabs around road position z; at most one new slab per frame once running. */
  update(z, all = false) {
    const k0 = Math.floor(-z / CHUNK);
    for (const k of [...this.chunks.keys()]) if (k < k0 - BEHIND || k > k0 + AHEAD) this._drop(k);
    for (let k = k0 - BEHIND; k <= k0 + AHEAD; k++) if (!this.chunks.has(k)) { this._build(k); if (!all) break; }
    this.lamps.length = 0;
    for (const c of this.chunks.values()) this.lamps.push(...c.lamps);
  }
  night(k) {
    this.lampHead.color.setRGB(0.05 + 34 * k, 0.05 + 25 * k, 0.05 + 15 * k); this.glow.uniforms.k.value = 0; this.reflect.emissiveIntensity = k * 0.5;
    for (const m of Object.values(this.signs)) m.emissiveIntensity = k * 0.10;
  }
}
