import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const { PI, sin, cos, abs, sqrt, max, min } = Math;
const std = (color, roughness, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
const phys = (o) => new THREE.MeshPhysicalMaterial(o);

const mats = {
  shell: phys({ color: 0x1b1d22, roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.3 }),
  accent: phys({ color: 0xb8431a, roughness: 0.4, clearcoat: 0.4, clearcoatRoughness: 0.3 }),
  steel: std(0x9aa0a6, 0.32, 1), dark: std(0x17181b, 0.62), rubber: std(0x0d0e10, 0.9), white: std(0xd8d9d6, 0.5),
  alloy: phys({ color: 0x24272c, roughness: 0.3, metalness: 0.8, clearcoat: 0.6, clearcoatRoughness: 0.2 }),
};

function add(parent, geo, mat) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
function box(w, h, d, x, y, z, r = 0.004, rx = 0) { return new RoundedBoxGeometry(w, h, d, 3, min(r, w / 2.1, h / 2.1, d / 2.1)).rotateX(rx).translate(x, y, z); }
function rod(x0, y0, z0, x1, y1, z1, r0, r1 = r0, n = 14) {
  const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1), d = b.clone().sub(a);
  return new THREE.CylinderGeometry(r1, r0, d.length(), n).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())).translate(...a.add(b).multiplyScalar(0.5).toArray());
}
const merge = (list) => mergeGeometries(list.map((g) => { const h = g.index ? g.toNonIndexed() : g; for (const k in h.attributes) if (!['position', 'normal', 'uv'].includes(k)) h.deleteAttribute(k); return h; }));

/** Superellipse sections along z: [z, halfWidth, bottom, top, roundness]. */
function hull(rows, n = 28) {
  const pos = [], uv = [], idx = [];
  rows.forEach(([z, w, y0, y1, e = 0.6], j) => {
    for (let i = 0; i <= n; i++) {
      const a = i / n * PI * 2, c = cos(a), s = sin(a);
      pos.push(Math.sign(c) * abs(c) ** e * w, (y0 + y1) / 2 + Math.sign(s) * abs(s) ** e * (y1 - y0) / 2, z);
      uv.push(i / n, j / (rows.length - 1));
      if (j && i) { const b = j * (n + 1) + i, p = b - n - 1; idx.push(p - 1, p, b, p - 1, b, b - 1); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  for (const [j, s] of [[0, 1], [rows.length - 1, -1]]) {      // close both ends
    const c = pos.length / 3, b = j * (n + 1); pos.push(0, (rows[j][2] + rows[j][3]) / 2, rows[j][0] - s * 0.002); uv.push(0.5, 0.5);
    for (let i = 0; i < n; i++) idx.push(...(s > 0 ? [c, b + i + 1, b + i] : [c, b + i, b + i + 1]));
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A pressed plank with sidecut, camber and rocker: top, base and sidewalls. */
function plank(L, half, lift, thick, N = 72, concave = 0) {
  const pos = [], uv = [], idx = [[], []], K = 6;
  const ring = (z) => {
    const w = max(half(z), 0.0015), y = lift(z), out = [];
    for (let k = 0; k <= K; k++) { const u = k / K * 2 - 1; out.push([u * w, y + thick + concave * u * u * u * u, z, k / K]); }
    for (let k = K; k >= 0; k--) { const u = k / K * 2 - 1; out.push([u * w * 0.985, y + concave * u * u * u * u, z, k / K]); }
    return out;
  };
  const M = 2 * (K + 1);
  for (let j = 0; j <= N; j++) {
    const t = j / N, z = -L / 2 + L * (t < 0.5 ? 0.5 * (2 * t) ** 1.35 : 1 - 0.5 * (2 - 2 * t) ** 1.35);
    ring(z).forEach(([x, y, zz, u]) => { pos.push(x, y, zz); uv.push(u, 1 - t); });
    if (j) for (let k = 0; k < M; k++) {
      const a = (j - 1) * M + k, b = (j - 1) * M + (k + 1) % M, c = a + M, d = b + M;
      idx[k < K ? 0 : 1].push(a, c, b, b, c, d);
    }
  }
  const mk = (ix) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(ix);
    const f = g.toNonIndexed(); f.computeVertexNormals();
    // Smooth across the length but keep the edge crisp.
    const g2 = g.clone(); g2.computeVertexNormals(); return g2;
  };
  return idx.map(mk);
}

const rnd = (seed) => () => (seed = seed * 16807 % 2147483647) / 2147483647;

function deckArt(kind) {
  const W = kind === 'ski' ? 256 : 512, H = kind === 'ski' ? 4096 : 2560;
  const c = document.createElement('canvas'), r = document.createElement('canvas');
  c.width = r.width = W; c.height = r.height = H;
  const g = c.getContext('2d'), k = r.getContext('2d'), R = rnd(kind.length * 991 + 7);
  if (kind === 'ski') {
    const f = g.createLinearGradient(0, 0, 0, H);
    [[0, '#c9501f'], [0.16, '#9c3413'], [0.30, '#1c1d21'], [0.72, '#17181b'], [0.90, '#26282d'], [1, '#c9501f']].forEach(([a, b]) => f.addColorStop(a, b));
    g.fillStyle = f; g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.5; g.fillStyle = '#e9dfcf';
    for (let i = 0; i < 5; i++) { g.beginPath(); const y = 760 + i * 66; g.moveTo(0, y); g.lineTo(W, y - 150); g.lineTo(W, y - 150 + 30 - i * 5); g.lineTo(0, y + 30 - i * 5); g.fill(); }
    g.globalAlpha = 1; g.save(); g.translate(170, 1560); g.rotate(-PI / 2); g.fillStyle = '#efeae0'; g.font = '700 118px "Helvetica Neue",Arial'; g.fillText('RIDGELINE', 0, 0); g.font = '500 44px Arial'; g.fillStyle = '#c9501f'; g.fillText('172 / R17', 4, 62); g.restore();
    g.save(); g.translate(86, 2900); g.rotate(PI / 2); g.fillStyle = '#d8d3c8'; g.font = '700 92px "Helvetica Neue",Arial'; g.fillText('ALL MOUNTAIN', 0, 0); g.restore();
  } else if (kind === 'board') {
    g.fillStyle = '#cfc3aa'; g.fillRect(0, 0, W, H);
    // Topographic contours printed over warm paper.
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      const u = x / W * 3.1, v = y / W * 3.1;
      const h = sin(u * 1.7 + sin(v * 1.3) * 1.4) + sin(v * 1.9 - u * 0.8 + cos(u * 1.1) * 1.2) * 0.8 + sin(u * 3.7 + v * 2.9) * 0.22;
      const q = abs((h * 4.2 % 1 + 1) % 1 - 0.5);
      if (q > 0.43) { g.fillStyle = h > 0.7 ? '#a8452a' : '#23474a'; g.fillRect(x, y, 2, 2); } else if (h > 1.05) { g.fillStyle = '#bf5a34'; g.fillRect(x, y, 2, 2); } else if (h < -0.85) { g.fillStyle = '#2f5f62'; g.fillRect(x, y, 2, 2); }
    }
    g.save(); g.translate(W / 2, H / 2); g.rotate(-PI / 2); g.textAlign = 'center'; g.fillStyle = '#17191c'; g.font = '800 150px "Helvetica Neue",Arial'; g.fillText('RIDGELINE', 0, 52); g.restore();
  } else {
    // Longboard grip: coarse mineral tape with traffic wear under the feet.
    const im = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const y = (i / W | 0) / H, foot = Math.exp(-(((y - 0.24) / 0.09) ** 2)) + Math.exp(-(((y - 0.75) / 0.09) ** 2));
      const s = R(), v = 17 + s * 15 + foot * (14 + R() * 16) + (s > 0.985 ? 70 : 0);
      im.data.set([v * 1.02, v, v * 0.97, 255], i * 4);
    }
    g.putImageData(im, 0, 0);
  }
  k.fillStyle = kind === 'skate' ? '#f2f2f2' : '#4a4a4a'; k.fillRect(0, 0, W, H);
  if (kind !== 'skate') {
    // Edge knocks, scratches, and packed snow that never quite melts off.
    for (let i = 0; i < (kind === 'ski' ? 260 : 90); i++) { const x = R() * W, y = R() * H, l = 20 + R() * 130, a = (R() - 0.5) * 0.7 + PI / 2; for (const [q, s] of [[g, `rgba(235,235,235,${0.05 + R() * 0.16})`], [k, 'rgba(190,190,190,.5)']]) { q.strokeStyle = s; q.lineWidth = 0.6 + R() * 1.3; q.beginPath(); q.moveTo(x, y); q.lineTo(x + cos(a) * l, y + sin(a) * l); q.stroke(); } }
    for (let i = 0; i < (kind === 'ski' ? 1500 : 420); i++) { const t = R(), y = (R() < 0.55 ? 0.62 + 0.38 * t : t * 0.5) * H, x = R() * W, s = (2 + R() * 13) * (0.4 + t); const a = 0.05 + R() * 0.3; for (const [q, st] of [[g, `rgba(238,243,250,${a})`], [k, `rgba(235,235,235,${a + 0.2})`]]) { q.fillStyle = st; q.beginPath(); q.ellipse(x, y, s, s * (0.6 + R()), R() * 3, 0, 7); q.fill(); } }
  }
  const map = new THREE.CanvasTexture(c), rough = new THREE.CanvasTexture(r);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = rough.anisotropy = 8;
  return { map, roughnessMap: rough };
}

function skiBoot() {
  const g = new THREE.Group();
  const foot = hull([
    [-0.176, 0.012, 0.028, 0.050, 0.8], [-0.172, 0.034, 0.018, 0.066, 0.7], [-0.155, 0.046, 0.012, 0.084], [-0.12, 0.053, 0.010, 0.096], [-0.08, 0.055, 0.010, 0.110],
    [-0.04, 0.052, 0.010, 0.132], [0, 0.049, 0.010, 0.155], [0.04, 0.047, 0.010, 0.170], [0.08, 0.045, 0.010, 0.168], [0.105, 0.040, 0.012, 0.155], [0.118, 0.026, 0.016, 0.135, 0.7], [0.121, 0.010, 0.03, 0.12, 0.8],
  ]);
  add(g, foot, mats.shell);
  add(g, merge([box(0.066, 0.020, 0.055, 0, 0.010, -0.160), box(0.068, 0.022, 0.24, 0, 0.011, -0.03), box(0.066, 0.024, 0.05, 0, 0.012, 0.105)]), mats.rubber);
  const buckles = [];
  for (const [y, z, w, t] of [[0.105, -0.088, 0.060, 0.32], [0.133, -0.044, 0.056, 0.62]]) {
    buckles.push(box(w * 1.95, 0.008, 0.020, 0, y, z, 0.003, t), box(0.018, 0.012, 0.030, w * 0.92, y - 0.020, z, 0.004, t));
  }
  add(g, merge(buckles), mats.steel);
  const cuff = new THREE.Group();
  cuff.position.set(0, 0.105, 0.012);
  const sleeve = new THREE.LatheGeometry([[0.047, -0.01], [0.053, 0.02], [0.056, 0.07], [0.058, 0.12], [0.060, 0.155], [0.055, 0.160]].map(([x, y]) => new THREE.Vector2(x, y)), 28).scale(1, 1, 1.18);
  add(cuff, sleeve, mats.shell);
  add(cuff, merge([box(0.10, 0.010, 0.022, 0, 0.055, -0.060, 0.003), box(0.104, 0.010, 0.022, 0, 0.105, -0.064, 0.003), box(0.11, 0.030, 0.012, 0, 0.142, -0.066, 0.004)]), mats.steel);
  g.add(cuff);
  g.userData.cuff = cuff;
  return g;
}

export function makeSkiPair() {
  const L = 1.72, H = L / 2, end = (d, r, w) => (d >= r ? w : w * sqrt(max(0, 1 - (1 - d / r) ** 2)));
  const half = (z) => { const u = z / H; return end(z + H, 0.13, end(H - z, 0.045, 0.0365 + (u < 0 ? 0.027 : 0.020) * u * u)); };
  const lift = (z) => { const a = max(0, 1 - (z + H) / 0.30), b = max(0, 1 - (H - z) / 0.12); return a * a * 0.088 + b * b * 0.018; };
  const [top, base] = plank(L, half, lift, 0.0125);
  const art = deckArt('ski');
  const sheet = phys({ ...art, roughness: 1, clearcoat: 0.5, clearcoatRoughness: 0.35 });
  const edge = std(0x55585c, 0.35, 0.75);
  const binding = [
    merge([box(0.062, 0.011, 0.20, 0, 0.018, -0.17), box(0.062, 0.011, 0.20, 0, 0.018, 0.16)]),
    merge([box(0.072, 0.030, 0.060, 0, 0.038, -0.205, 0.012), box(0.090, 0.013, 0.030, 0, 0.060, -0.182, 0.005), box(0.066, 0.040, 0.070, 0, 0.042, 0.165, 0.012), box(0.040, 0.052, 0.045, 0, 0.070, 0.170, 0.012, -0.35), box(0.030, 0.012, 0.075, 0, 0.098, 0.215, 0.005, -0.45)]),
    merge([rod(-0.050, 0.026, 0.09, -0.056, 0.010, 0.13, 0.004), rod(0.050, 0.026, 0.09, 0.056, 0.010, 0.13, 0.004), box(0.050, 0.004, 0.02, 0, 0.056, -0.21)]),
  ];
  return [0, 1].map(() => {
    const g = new THREE.Group();
    add(g, top, sheet); add(g, base, edge);
    add(g, binding[0], mats.dark); add(g, binding[1], mats.accent); add(g, binding[2], mats.steel);
    const boot = skiBoot();
    boot.position.set(0, 0.044, 0);
    g.add(boot);
    g.userData.boot = boot;
    g.userData.cuff = boot.userData.cuff;
    return g;
  });
}

export function makePoles() {
  const L = 1.12;
  const shaft = merge([rod(0, 0.05, 0, 0, -L + 0.10, 0, 0.0082, 0.0055)]);
  const grip = merge([new THREE.CapsuleGeometry(0.0155, 0.085, 6, 14).translate(0, 0, 0), new THREE.CylinderGeometry(0.021, 0.0165, 0.018, 16).translate(0, 0.060, 0), new THREE.TorusGeometry(0.0165, 0.003, 6, 16).rotateX(PI / 2).translate(0, -0.055, 0)]);
  const basket = merge([new THREE.TorusGeometry(0.043, 0.0045, 6, 24).rotateX(PI / 2).translate(0, -L + 0.095, 0), ...[0, 1, 2].map((i) => new THREE.BoxGeometry(0.084, 0.003, 0.007).rotateY(i * PI / 3).translate(0, -L + 0.097, 0))]);
  const tip = new THREE.ConeGeometry(0.005, 0.06, 10).rotateX(PI).translate(0, -L + 0.03, 0);
  const strap = new THREE.TorusGeometry(0.052, 0.0035, 5, 24, PI * 1.6).scale(0.7, 1, 1).rotateY(PI / 2).translate(0, 0.012, 0.018);
  return [0, 1].map(() => {
    const g = new THREE.Group();
    add(g, shaft, mats.alloy); add(g, grip, mats.rubber); add(g, basket, mats.dark); add(g, tip, mats.steel); add(g, strap, mats.dark);
    return g;
  });
}

function softBoot() {
  const g = new THREE.Group();
  const upper = std(0x2a2723, 0.86), sole = std(0xb9b2a4, 0.8);
  add(g, hull([
    [-0.172, 0.014, 0.034, 0.055, 0.8], [-0.166, 0.038, 0.026, 0.078, 0.8], [-0.14, 0.052, 0.024, 0.098, 0.75], [-0.10, 0.057, 0.024, 0.112, 0.75], [-0.06, 0.056, 0.024, 0.132, 0.75],
    [-0.02, 0.054, 0.024, 0.165, 0.75], [0.02, 0.053, 0.024, 0.200, 0.8], [0.06, 0.052, 0.024, 0.215, 0.85], [0.095, 0.047, 0.026, 0.205, 0.85], [0.115, 0.032, 0.03, 0.19, 0.85], [0.121, 0.012, 0.045, 0.17, 0.85],
  ]), upper);
  add(g, hull([[-0.178, 0.02, 0.0, 0.03], [-0.165, 0.044, 0, 0.033], [-0.10, 0.059, 0, 0.034], [0, 0.054, 0, 0.034], [0.09, 0.052, 0, 0.036], [0.122, 0.03, 0, 0.036]]), sole);
  add(g, merge([...Array(5)].map((_, i) => rod(-0.032, 0.104 + i * 0.020, -0.092 + i * 0.020, 0.032, 0.108 + i * 0.020, -0.090 + i * 0.020, 0.0022))), mats.white);
  return g;
}

export function makeBoard() {
  const g = new THREE.Group(), L = 1.54, H = L / 2;
  const end = (d, r, w) => (d >= r ? w : w * sqrt(max(0, 1 - (1 - d / r) ** 2)));
  const half = (z) => { const u = z / H; return end(z + H, 0.21, end(H - z, 0.20, 0.124 + 0.024 * u * u)); };
  const lift = (z) => { const a = max(0, 1 - (z + H) / 0.30), b = max(0, 1 - (H - z) / 0.27); return a * a * 0.062 + b * b * 0.052; };
  const [top, base] = plank(L, half, lift, 0.011, 84);
  add(g, top, phys({ ...deckArt('board'), roughness: 1, clearcoat: 0.45, clearcoatRoughness: 0.35 }));
  add(g, base, std(0x3a3d42, 0.4, 0.6));
  for (const [z, a] of [[-0.265, -1.27], [0.265, -1.69]]) {
    const b = new THREE.Group();
    b.position.set(0, 0.011, z); b.rotation.y = a;
    const strap = (y, zz, w, t, x) => { const s = new THREE.TorusGeometry(w, 0.0085, 8, 26, PI).scale(1, x, 2.6); return s.rotateX(t).translate(0, y, zz); };
    add(b, merge([box(0.125, 0.014, 0.245, 0, 0.007, 0.0, 0.006), box(0.012, 0.055, 0.20, -0.068, 0.036, 0.02, 0.005), box(0.012, 0.055, 0.20, 0.068, 0.036, 0.02, 0.005), box(0.115, 0.050, 0.012, 0, 0.036, 0.126, 0.006), hull([[-0.066, 0.034, -0.007, 0.007], [-0.045, 0.044, -0.007, 0.007], [0.03, 0.040, -0.006, 0.006], [0.066, 0.030, -0.005, 0.005], [0.074, 0.018, -0.003, 0.003]]).rotateX(-1.40).translate(0, 0.122, 0.140)]), mats.dark);
    add(b, merge([strap(0.082, -0.022, 0.066, -0.55, 1.35), strap(0.046, -0.120, 0.060, -0.30, 1.05)]), mats.rubber);
    add(b, merge([box(0.016, 0.034, 0.030, 0.070, 0.095, -0.030, 0.004), box(0.016, 0.028, 0.026, 0.064, 0.062, -0.122, 0.004)]), mats.steel);
    const boot = softBoot(); boot.position.set(0, 0.012, 0); b.add(boot);
    g.add(b);
  }
  return g;
}

/** Drop-through downhill longboard. The deck tips on its trucks and steers them. */
export function makeLongboard() {
  const g = new THREE.Group(), deck = new THREE.Group();
  g.add(deck);
  const L = 1.02, H = L / 2;
  const half = (z) => {
    const u = abs(z) / H, tip = u > 0.93 ? sqrt(max(0, 1 - ((u - 0.93) / 0.07) ** 2)) : 1;
    const neck = THREE.MathUtils.smoothstep(u, 0.66, 0.74);
    return tip * THREE.MathUtils.lerp(0.118 + 0.006 * cos(u * 4), 0.062, neck) + (u > 0.93 ? 0 : 0);
  };
  const [top, base] = plank(L, half, () => 0, 0.012, 96, 0.008);
  const grip = deckArt('skate');
  add(deck, top.translate(0, 0.108, 0), std(0xffffff, 1, 0, { map: grip.map }));
  const wood = document.createElement('canvas'); wood.width = 256; wood.height = 1024;
  const w = wood.getContext('2d'), R = rnd(77);
  w.fillStyle = '#a9763f'; w.fillRect(0, 0, 256, 1024);
  for (let i = 0; i < 700; i++) { w.strokeStyle = `rgba(${70 + R() * 60},${35 + R() * 35},15,${0.05 + R() * 0.16})`; w.lineWidth = 0.5 + R() * 2.2; const x = R() * 256; w.beginPath(); w.moveTo(x, 0); w.bezierCurveTo(x + R() * 14 - 7, 340, x + R() * 14 - 7, 680, x + R() * 10 - 5, 1024); w.stroke(); }
  const wt = new THREE.CanvasTexture(wood); wt.colorSpace = THREE.SRGBColorSpace;
  add(deck, base.translate(0, 0.108, 0), phys({ map: wt, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.25 }));

  const urethane = phys({ color: 0xc8571e, roughness: 0.38, transmission: 0, sheen: 0.6, sheenColor: new THREE.Color(0.9, 0.35, 0.1), sheenRoughness: 0.4 });
  const tyre = new THREE.LatheGeometry([[0.0125, -0.024], [0.027, -0.024], [0.0325, -0.021], [0.0350, -0.014], [0.0352, 0], [0.0350, 0.014], [0.0325, 0.021], [0.027, 0.024], [0.0125, 0.024]].map(([x, y]) => new THREE.Vector2(x, y)), 40).rotateZ(PI / 2);
  const core = merge([new THREE.CylinderGeometry(0.0125, 0.0125, 0.034, 20).rotateZ(PI / 2), new THREE.TorusGeometry(0.009, 0.0025, 8, 20).rotateY(PI / 2).translate(0.017, 0, 0), new THREE.TorusGeometry(0.009, 0.0025, 8, 20).rotateY(PI / 2).translate(-0.017, 0, 0)]);
  const wheels = [], trucks = [];
  for (const s of [-1, 1]) {
    const mount = s * 0.415;
    add(deck, merge([box(0.054, 0.006, 0.082, 0, 0.123, mount, 0.002), ...[-1, 1].flatMap((x) => [-1, 1].map((z) => new THREE.CylinderGeometry(0.0042, 0.0042, 0.004, 8).translate(x * 0.0205, 0.127, mount + z * 0.031))), rod(0, 0.118, mount - s * 0.02, 0, 0.062, mount - s * 0.006, 0.008, 0.008)]), mats.alloy);
    const t = new THREE.Group();
    t.position.set(0, 0.035, mount);
    add(t, merge([hull([[-0.014, 0.05, -0.008, 0.012], [0, 0.056, -0.012, 0.018], [0.014, 0.05, -0.008, 0.012]]), rod(-0.128, 0, 0, 0.128, 0, 0, 0.0042), rod(0, 0.012, 0, 0, 0.045, -s * 0.028, 0.012, 0.009)]), mats.steel);
    add(t, new THREE.CylinderGeometry(0.0125, 0.014, 0.024, 18).translate(0, 0.042, s * 0.006), std(0xa03018, 0.6));
    for (const x of [-1, 1]) {
      const wheel = new THREE.Group(); wheel.position.x = x * 0.100;
      add(wheel, tyre, urethane); add(wheel, core, mats.white);
      t.add(wheel); wheels.push(wheel);
    }
    g.add(t); trucks.push([t, s]);
  }
  g.userData.lean = (roll, travel) => {
    deck.rotation.z = roll;
    deck.position.set(sin(roll) * 0.05, 0, 0);
    for (const [t, s] of trucks) t.rotation.y = s * roll * -0.75;
    for (const x of wheels) x.rotation.x = -travel / 0.035 % (PI * 2);
  };
  return g;
}
