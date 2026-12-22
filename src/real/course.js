import * as THREE from 'three';
import { model, color, texture } from './assets.js';
import { snowCap } from './snowsurface.js';
import { groundY, groundNormal, PISTE_HALF, CHUNK_LEN, NUM_CHUNKS } from '../terrain.js';

const rand = (a, b) => a + Math.random() * (b - a);
const UP = new THREE.Vector3(0, 1, 0);

export async function scanned(path, stem, { names, roughness = 1, cap = 0, tint = 0xffffff, normal = 1.2 } = {}) {
  const [gltf, map, normalMap, roughnessMap] = await Promise.all([model(`prop/${path}.glb`), color(`prop/${stem}_c.webp`, { flip: false }), texture(`prop/${stem}_n.webp`, { flip: false }), texture(`prop/${stem}_r.webp`, { flip: false })]);
  const material = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap, roughness, color: tint, normalScale: new THREE.Vector2(normal, normal) });
  if (cap) snowCap(material, cap, 'cap' + stem);
  const out = {};
  gltf.scene.traverse((o) => { if (o.isMesh && (!names || names.includes(o.name))) out[o.name] = o.geometry; });
  return { material, geometry: out };
}

function flagTexture(primary, dark) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = primary; g.fillRect(0, 0, 256, 512);
  g.fillStyle = dark; g.fillRect(0, 392, 256, 120);
  g.fillStyle = 'rgba(255,255,255,.93)';
  g.save(); g.translate(158, 366); g.rotate(-Math.PI / 2); g.font = '800 84px "Helvetica Neue",Arial'; g.fillText('RIDGELINE', 0, 0, 340); g.restore();
  g.font = '700 58px Arial'; g.textAlign = 'center'; g.fillText('GS', 128, 472);
  // Weave and wind creases
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`; g.fillRect(Math.random() * 256, Math.random() * 512, 2, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Shaped snow kicker: height above the slope in its own frame (z grows uphill). */
const KICK = { len: 5.6, half: 2.3, h: 0.95 };
export function kickerHeight(dx, dz) {          // lip at dz = 0, run-in towards +z
  if (dz > KICK.len || dz < -0.9 || Math.abs(dx) > KICK.half + 1.2) return 0;
  const t = 1 - Math.max(0, dz) / KICK.len, side = THREE.MathUtils.smoothstep(KICK.half + 1.0 - Math.abs(dx), 0, 1.1);
  const back = dz < 0 ? THREE.MathUtils.smoothstep(dz, -0.9, 0) : 1;
  return KICK.h * t * t * (1.6 - 0.6 * t) * side * back;
}
function kickerGeometry(x0, z0) {
  const g = new THREE.PlaneGeometry(KICK.half * 2 + 2.6, KICK.len + 1.6, 40, 48).rotateX(-Math.PI / 2).translate(0, 0, KICK.len / 2 - 0.3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), h = kickerHeight(x, z);
    p.setXYZ(i, x + x0, groundY(x + x0, z + z0) + h - (h < 0.004 ? 0.05 : 0) + (h > 0.05 ? Math.sin(x * 7 + z * 3) * 0.008 : 0), z + z0);
  }
  g.computeVertexNormals();
  return g;
}

/** Everything placed on or beside the run. Items keep the shape the game loop expects. */
export class Course {
  constructor(scene, grove, rig, snow) {
    Object.assign(this, { scene, grove, rig, snow });
    this.items = [];
    this.forest = [];
    this.group = new THREE.Group();
    scene.add(this.group);
  }

  async load() {
    const moss = await scanned('rock_moss_set_01', 'rock_moss_set_01', { cap: 1, tint: 0xb9bcc4 });
    this.rocks = Object.values(moss.geometry); this.rockMat = this.rig.material(moss.material);
    const std = (c, r, m = 0) => this.rig.material(new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }));
    this.poleMat = std(0xd24413, 0.5); this.dark = std(0x17191d, 0.7); this.steel = std(0x8d949b, 0.42, 0.85); this.bamboo = std(0xc8a050, 0.75);
    this.flagMats = [['#c43a14', '#15181d'], ['#1d4f9c', '#15181d']].map(([a, b]) => this.rig.material(new THREE.MeshStandardMaterial({ map: flagTexture(a, b), side: THREE.DoubleSide, roughness: 0.85 })));
    this.blueLine = std(0x2c62b8, 0.8);
    this.gatePole = new THREE.CylinderGeometry(0.0145, 0.0165, 1.95, 12).translate(0, 0.975, 0);
    this.panel = new THREE.PlaneGeometry(0.75, 0.5, 12, 6).translate(0, 1.42, 0);
    this.stake = new THREE.CylinderGeometry(0.013, 0.016, 2.1, 8).translate(0, 1.05, 0);
    this.disc = new THREE.CylinderGeometry(0.11, 0.11, 0.012, 24).rotateX(Math.PI / 2).translate(0, 1.95, 0);
    this.crystal = this._crystal();
    this._lift();
    return this;
  }

  _crystal() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'); g.translate(64, 64); g.strokeStyle = '#fff'; g.lineCap = 'round';
    for (let i = 0; i < 6; i++) { g.rotate(Math.PI / 3); g.lineWidth = 3.4; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -52); g.stroke(); g.lineWidth = 2.3; for (const [y, l] of [[-18, 9], [-30, 13], [-42, 8]]) { g.beginPath(); g.moveTo(-l, y - l * 0.7); g.lineTo(0, y); g.lineTo(l, y - l * 0.7); g.stroke(); } }
    const t = new THREE.CanvasTexture(c);
    return new THREE.SpriteMaterial({ map: t, color: new THREE.Color(5, 6.2, 8), transparent: true, depthWrite: false, toneMapped: false, fog: false });
  }

  // A fixed-grip chair running up the left side of the piste.
  _lift() {
    const L = this.lift = { x: -(PISTE_HALF + 12.5), gap: 90, towers: [], chairs: [] };
    const tower = new THREE.Group(), put = (g, m, p = tower) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; p.add(o); return o; };
    put(new THREE.CylinderGeometry(0.21, 0.31, 13.5, 24).translate(0, 5.6, 0), this.steel);
    put(new THREE.CylinderGeometry(0.52, 0.55, 0.9, 24).translate(0, 0.0, 0), this.dark);
    put(new THREE.BoxGeometry(5.0, 0.26, 0.24).translate(0, 12.1, 0), this.steel);
    for (const s of [-1, 1]) {
      put(new THREE.BoxGeometry(0.10, 0.16, 2.5).translate(s * 2.3, 11.86, 0), this.dark);
      for (let i = 0; i < 6; i++) put(new THREE.CylinderGeometry(0.17, 0.17, 0.07, 20).rotateZ(Math.PI / 2).translate(s * 2.3 + 0.07 * s, 11.72, -1.05 + i * 0.42), this.dark);
    }
    for (let i = 0; i < 26; i++) put(new THREE.BoxGeometry(0.34, 0.025, 0.03).translate(0, 0.8 + i * 0.42, 0.32), this.dark);
    for (let i = 0; i < 9; i++) { const t = tower.clone(); this.group.add(t); L.towers.push(t); }
    const chair = new THREE.Group();
    const bar = (path, r) => put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path.map((q) => new THREE.Vector3(...q))), 20, r, 8), this.steel, chair);
    bar([[0, 0, 0], [0.22, -0.5, 0], [0.24, -1.6, 0], [0.02, -2.15, 0]], 0.026); bar([[-1.0, -2.15, 0.12], [1.0, -2.15, 0.12]], 0.022); bar([[-1.0, -2.15, 0.12], [-1.0, -2.75, 0.10], [-1.0, -2.78, -0.42]], 0.02); bar([[1.0, -2.15, 0.12], [1.0, -2.75, 0.10], [1.0, -2.78, -0.42]], 0.02);
    put(new THREE.BoxGeometry(1.9, 0.07, 0.48).translate(0, -2.74, -0.16), this.dark, chair); put(new THREE.BoxGeometry(1.9, 0.46, 0.06).rotateX(-0.15).translate(0, -2.42, 0.13), this.dark, chair);
    for (let i = 0; i < 26; i++) { const c = chair.clone(); if (i % 2) c.rotation.y = Math.PI; this.group.add(c); L.chairs.push(c); }
    const n = 9 * 20;
    L.cable = [-1, 1].map(() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3)); const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x16181b })); m.frustumCulled = false; this.group.add(m); return m; });
    L.first = null;
  }
  _cableY(z) {
    const { x, gap } = this.lift, a = Math.floor(z / gap) * gap, t = (z - a) / gap;
    return THREE.MathUtils.lerp(groundY(x, a), groundY(x, a + gap), t) + 11.6 - 2.6 * 4 * t * (1 - t) * 0.42;
  }
  animateLift(z, time) {
    const L = this.lift, first = Math.floor((z + 60) / L.gap);
    if (first !== L.first) {
      L.first = first;
      L.towers.forEach((t, i) => { const q = (first - i) * L.gap; t.position.set(L.x, groundY(L.x, q), q); });
      L.cable.forEach((c, s) => {
        const p = c.geometry.attributes.position, N = p.count / 2, z0 = first * L.gap;
        for (let i = 0; i < N; i++) for (let k = 0; k < 2; k++) { const q = z0 - (i + k) * L.gap * 8 / N; p.setXYZ(i * 2 + k, L.x + (s ? 2.3 : -2.3), this._cableY(q), q); }
        p.needsUpdate = true;
      });
    }
    const span = 26 / 2 * 27;
    L.chairs.forEach((c, i) => {
      const up = i % 2, q0 = (i >> 1) * 27 + (up ? 1 : -1) * time * 2.3, base = z - span + 70;
      const q = base + (((q0 - base) % span) + span) % span;
      c.position.set(L.x + (up ? 2.3 : -2.3), this._cableY(q), q); c.rotation.x = Math.sin(time * 0.9 + i) * 0.03;
    });
  }

  reset() {
    for (const it of this.items) this._drop(it);
    this.items.length = 0;
    this.forest.forEach((f) => f.ids.forEach((id) => this.grove.remove(id)));
    this.forest = [];
    this.nextGate = -72; this.nextStake = 40; this.gateN = 0;
    for (let i = 0; i < NUM_CHUNKS; i++) this._wood(60 - i * CHUNK_LEN);
    this.populate(40, -60, 0, true);
  }
  _drop(it) {
    if (it.tree) this.grove.remove(it.tree);
    if (it.obj) { this.group.remove(it.obj); if (it.own) it.obj.geometry?.dispose(); }
  }

  _wood(z0) {
    const ids = [], n = 215;
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1, u = Math.random() ** 1.5, x = side * (PISTE_HALF + 7 + u * 135), z = z0 - Math.random() * CHUNK_LEN;
      if (side < 0 && Math.abs(x - this.lift.x) < 6) continue;
      // Stands and glades instead of an even sprinkle.
      const stand = Math.sin(x * 0.053 + z * 0.021) + Math.sin(z * 0.047 - x * 0.031 + 2) + Math.random() * 1.5;
      if (stand < 0.0) continue;
      const tall = Math.random() < 0.18, kind = tall ? 2 : Math.random() < 0.55 ? 0 : 1, h = tall ? rand(13, 20) : 3.4 + Math.random() ** 1.4 * 11.5;
      ids.push(this.grove.add(kind, x, groundY(x, z) - 0.28, z, h, undefined, rand(0.9, 1.15)));
    }
    this.forest.push({ z0, ids });
  }

  _mesh(geo, mat, x, z, scale, { sink = 0, align = 0.6, spin = Math.random() * 6.28, squash = 1 } = {}) {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    o.scale.set(scale, scale * squash, scale);
    o.position.set(x, groundY(x, z) - sink, z);
    o.quaternion.setFromUnitVectors(UP, groundNormal(x, z).lerp(UP, 1 - align).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(UP, spin));
    this.group.add(o);
    return o;
  }

  populate(zTop, zBottom, difficulty, launch = false) {
    const len = zTop - zBottom;
    for (; this.nextStake > zBottom; this.nextStake -= 22) {
      if (this.nextStake > zTop) continue;
      for (const s of [-1, 1]) {
        const x = s * (PISTE_HALF + 2.2), z = this.nextStake, g = new THREE.Group();
        const a = new THREE.Mesh(this.stake, this.bamboo), b = new THREE.Mesh(this.disc, s < 0 ? this.poleMat : this.flagMats[1]);
        a.castShadow = b.castShadow = true; g.add(a, b);
        g.position.set(x, groundY(x, z) - 0.25, z); g.rotation.set(rand(-0.06, 0.06), 0, rand(-0.07, 0.07));
        this.group.add(g); this.items.push({ obj: g, x, z, r: 0, kind: 'deco', h: 0 });
      }
    }
    for (let i = 0; i < 3; i++) {
      const s = Math.random() < 0.5 ? -1 : 1, x = s * rand(PISTE_HALF + 9, 75), z = rand(zBottom, zTop), k = rand(1.5, 3.2);
      if (s < 0 && Math.abs(x - this.lift.x) < 9) continue;
      this.items.push({ obj: this._mesh(this.rocks[(Math.random() * this.rocks.length) | 0], this.rockMat, x, z, k, { sink: 0.3 * k, align: 0.4, squash: rand(0.9, 1.5) }), x, z, r: 1.15 * k, kind: 'crash', h: 1.5 * k });
    }
    if (launch) return;

    const count = Math.floor(len / 30 * (1.1 + difficulty * 2.5));
    for (let i = 0; i < count; i++) {
      const x = rand(-PISTE_HALF - 3, PISTE_HALF + 3), z = rand(zBottom, zTop - 8), roll = Math.random();
      if (roll < 0.42) {
        const h = rand(3.0, 6.2), kind = Math.random() < 0.5 ? 0 : 1;
        this.items.push({ tree: this.grove.add(kind, x, groundY(x, z) - 0.25, z, h), x, z, r: 0.12 * h, kind: 'crash', h: h * 0.8 });
      } else if (roll < 0.76) {
        const k = rand(0.65, 1.35);
        this.items.push({ obj: this._mesh(this.rocks[(Math.random() * this.rocks.length) | 0], this.rockMat, x, z, k, { sink: 0.18 * k }), x, z, r: 1.05 * k, kind: 'crash', h: 1.15 * k });
      } else {
        const o = new THREE.Mesh(kickerGeometry(x, z), this.snow); o.receiveShadow = o.castShadow = true; this.group.add(o);
        const line = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([-2, -1, 0, 1, 2].map((q) => new THREE.Vector3(x + q, groundY(x + q, z + 0.12) + kickerHeight(q, 0.12) + 0.004, z + 0.12))), 16, 0.022, 5), this.blueLine);
        o.add(line);
        this.items.push({ obj: o, own: true, x, z, r: 2.2, kind: 'ramp', h: 0 });
      }
    }

    for (; this.nextGate > zBottom; this.nextGate -= rand(140, 220)) {
      if (this.nextGate > zTop) continue;
      const cx = rand(-14, 14), z = this.nextGate, half = 5.2, mat = this.flagMats[this.gateN++ % 2];
      for (const side of [-1, 1]) {
        const g = new THREE.Group();
        for (const o of [-0.36, 0.36]) { const p = new THREE.Mesh(this.gatePole, this.poleMat); p.position.x = o; p.castShadow = true; g.add(p); }
        const f = new THREE.Mesh(this.panel.clone(), mat); f.castShadow = f.receiveShadow = true; g.add(f);
        const x = cx + side * half; g.position.set(x, groundY(x, z) - 0.12, z); g.rotation.y = -side * 0.2; g.userData.flag = f;
        this.group.add(g); this.items.push({ obj: g, x, z, r: 0.35, kind: 'gatepole', h: 1 });
      }
      this.items.push({ obj: null, x: cx, z, r: half, kind: 'gate', passed: false });
    }

    const n = 4 + ((Math.random() * 3) | 0), x0 = rand(-16, 16), zz = rand(zBottom + 25, zTop - 10), bend = rand(-5, 5);
    for (let j = 0; j < n; j++) {
      const z = zz - j * 5, x = x0 + Math.sin(j * 0.6) * bend, o = new THREE.Sprite(this.crystal);
      o.scale.setScalar(0.55); o.position.set(x, groundY(x, z) + 1.05, z); this.group.add(o);
      this.items.push({ obj: o, x, z, r: 1.6, kind: 'flake', h: 3, spin: Math.random() * 6 });
    }
  }

  take(i) { this._drop(this.items[i]); this.items.splice(i, 1); }

  update(z, time, wind = 1) {
    for (let i = this.items.length - 1; i >= 0; i--) if (this.items[i].z > z + 45) this.take(i);
    const back = this.forest[0];
    if (back && back.z0 - CHUNK_LEN > z + 60) { back.ids.forEach((id) => this.grove.remove(id)); this.forest.shift(); this._wood(this.forest.at(-1).z0 - CHUNK_LEN); }
    for (const it of this.items) {
      if (it.z < z - 140) continue;
      if (it.kind === 'flake') it.obj.material.rotation = time * 0.5;
      const f = it.obj?.userData.flag;
      if (f) {
        const p = f.geometry.attributes.position;
        for (let i = 0; i < p.count; i++) { const x = p.getX(i), edge = 1 - (x / 0.375) ** 2; p.setZ(i, edge * (0.035 + 0.03 * Math.sin(time * 9 * wind + p.getY(i) * 9 + it.x) + 0.015 * Math.sin(time * 21 + x * 14)) * wind); }
        p.needsUpdate = true; f.geometry.computeVertexNormals();
      }
    }
    this.animateLift(z, time);
  }

  /** Extra height under the board from a kicker, or 0. */
  lift0(x, z) {
    let h = 0;
    for (const it of this.items) if (it.kind === 'ramp' && Math.abs(it.z - z) < 7) h = Math.max(h, kickerHeight(x - it.x, z - it.z));
    return h;
  }
}
