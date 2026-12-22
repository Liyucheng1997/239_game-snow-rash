import * as THREE from 'three';
import { Sky, Alps } from './sky.js';
import { SunRig } from './light.js';
import { TreeKind, Grove } from './trees.js';
import { Roadside } from './roadside.js';
import { weatherUniforms } from './roadsurface.js';
import { Spray, Precip } from './particles.js';
import { Longboarder } from './riders.js';
import { resetSkate, skate } from '../skating.js';
import { EDGE, curvature, landY, place, roadHeading, roadNormal } from '../roadpath.js';

const C = (r, g, b) => new THREE.Color(r, g, b), V = THREE.Vector3;
const { damp, clamp, lerp, smoothstep, smootherstep } = THREE.MathUtils;
const dir = (bearing, el) => { const a = THREE.MathUtils.degToRad(bearing), e = THREE.MathUtils.degToRad(el); return new V(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); };

// Direct and ambient light come from the photographs; the rest is meteorology.
const WEATHER = {
  sunny: {
    name: '晴', sky: 'cumulus', gain: 1, sun: dir(58, 47.9), sunE: C(5.9, 5.75, 5.2), amb: C(0.42, 0.49, 0.68), ground: C(0.24, 0.24, 0.17), fog: C(0.42, 0.55, 0.78), glow: C(0.42, 0.34, 0.22),
    air: [0.0006, 0.003], haze: 0.000036, exposure: 0.86, wet: 0, rain: 0, wind: 0.6, night: 0, stars: 0, disc: 0.3, mist: 0, bolt: 0, tint: [1, 1, 0.99],
  },
  evening: {
    name: '傍晚', sky: 'golden', gain: 1, sun: dir(38, 12.9), sunE: C(4.9, 3.3, 1.75), amb: C(0.23, 0.25, 0.33), ground: C(0.10, 0.085, 0.06), fog: C(0.42, 0.36, 0.36), glow: C(1.5, 0.85, 0.38),
    air: [0.0013, 0.004], haze: 0.00007, exposure: 1.35, wet: 0, rain: 0, wind: 0.5, night: 0.25, stars: 0, disc: 0.4, mist: 0.2, bolt: 0, tint: [1, 1, 1],
  },
  rain: {
    name: '雨', sky: 'overcast', gain: 0.62, sun: dir(50, 32), sunE: C(0.30, 0.31, 0.33), amb: C(0.72, 0.77, 0.86), ground: C(0.12, 0.13, 0.11), fog: C(0.46, 0.51, 0.57), glow: C(0.04, 0.04, 0.04),
    air: [0.0052, 0.002], haze: 0.00026, exposure: 1.42, wet: 1, rain: 0.62, wind: 1.1, night: 0.15, stars: 0, disc: 0, mist: 0.6, bolt: 0, tint: [1, 1, 0.99],
  },
  thunder: {
    name: '雷雨', sky: 'storm', gain: 0.24, sun: dir(45, 36), sunE: C(0.10, 0.11, 0.13), amb: C(0.27, 0.29, 0.34), ground: C(0.05, 0.05, 0.05), fog: C(0.18, 0.20, 0.235), glow: C(0.02, 0.02, 0.02),
    air: [0.0085, 0.002], haze: 0.00036, exposure: 2.35, wet: 1, rain: 1, wind: 2.2, night: 0.75, stars: 0, disc: 0, mist: 0.7, bolt: 1, tint: [0.99, 1, 1.01],
  },
  fog: {
    name: '浓雾', sky: 'mist', gain: 0.6, sun: dir(30, 40), sunE: C(0.32, 0.32, 0.31), amb: C(0.66, 0.70, 0.78), ground: C(0.20, 0.21, 0.19), fog: C(0.60, 0.625, 0.65), glow: C(0.22, 0.21, 0.19),
    air: [0.024, 0.006], haze: 0.0016, exposure: 1.10, wet: 0.42, rain: 0, wind: 0.2, night: 0.3, stars: 0, disc: 0, mist: 1, bolt: 0, tint: [1, 1, 1],
  },
  night: {
    name: '雨后夜晚', sky: 'dusk', gain: 0.012, cast: [0.40, 0.66, 1.15], sun: dir(-35, 36), sunE: C(0.050, 0.062, 0.090), amb: C(0.016, 0.020, 0.032), ground: C(0.004, 0.004, 0.005), fog: C(0.0055, 0.0070, 0.0115), glow: C(0.004, 0.005, 0.007),
    air: [0.0042, 0.004], haze: 0.00012, exposure: 7.4, wet: 0.92, rain: 0, wind: 0.5, night: 1, stars: 0.035, disc: 0.02, mist: 0.5, bolt: 0, tint: [1.01, 1, 0.985],
  },
};
export const ROAD_WEATHER = Object.keys(WEATHER);
const WHITE = [1, 1, 1];
const CHANGE = 9;             // seconds for one front to replace another
const HOLD = 70;              // weather moves on by itself

class Blend {
  constructor(w) { this.set(w); }
  set(w) { for (const k in w) this[k] = w[k].clone ? w[k].clone() : Array.isArray(w[k]) ? w[k].slice() : w[k]; }
  mix(a, b, t) {
    for (const k in a) {
      const x = a[k], y = b[k];
      if (typeof x === 'number') this[k] = lerp(x, y, t);
      else if (x.isColor) this[k].lerpColors(x, y, t);
      else if (x.isVector3) this[k].lerpVectors(x, y, t).normalize();
      else if (Array.isArray(x) && Array.isArray(y)) this[k] = x.map((v, i) => lerp(v, y[i], t));
    }
    // Exposure belongs to a camera, so blend it in stops.
    this.exposure = Math.exp(lerp(Math.log(a.exposure), Math.log(b.exposure), t));
  }
}

export class RoadWorld {
  constructor(renderer, camera, audio) {
    Object.assign(this, { renderer, camera, audio });
    this.scene = new THREE.Scene();
    this.sky = new Sky(renderer, this.scene);
    this.rig = new SunRig(this.scene, camera, { far: 150, margin: 120 });
    this.u = weatherUniforms();
    this.time = 0; this.now = 'sunny'; this.next = null; this.t = 0; this.hold = 0; this.wet = 0; this.flash = 0; this.flashQ = []; this.boltIn = 3;
    this.w = new Blend(WEATHER.sunny);
    this.items = []; this.home = -18;
    this._n = new V(); this._t = new V(); this._v = new V();
  }

  get label() { return WEATHER[this.next ?? this.now].name; }
  nextWeather() { this.go(ROAD_WEATHER[(ROAD_WEATHER.indexOf(this.next ?? this.now) + 1) % ROAD_WEATHER.length]); }
  go(key, instant = false) {
    if (instant) { this.now = key; this.next = null; this.t = 0; this.hold = 0; this.wet = WEATHER[key].wet; this.w.set(WEATHER[key]); this._light(true); return; }
    // Already mid-change: settle on whichever side is closer and leave from there.
    if (this.next && this.t > 0.5) this.now = this.next;
    this.t = 0; this.hold = 0;
    this.next = key === this.now ? null : key;
    if (!this.next) { this.w.set(WEATHER[this.now]); this._light(true); }
  }

  async load() {
    this.alps = new Alps(this.renderer, this.sky, { file: 'eiger', turn: Math.atan2(-0.42, -0.907), at: [771, 441], drop: 190, snowline: 2650, treeline: 1950, winter: 0, inner: 330, rim: 0 });
    const kinds = [new TreeKind(), new TreeKind(), new TreeKind(), new TreeKind()];
    this.rider = new Longboarder(this.scene);
    const r = this.renderer;
    await Promise.all([
      this.sky.load('cumulus', 'golden', 'overcast', 'storm', 'mist', 'dusk'), this.alps.load(), this.rider.load(),
      kinds[0].load(r, 'firA', { tint: 0.72 }), kinds[1].load(r, 'firB', { tint: 0.66 }), kinds[2].load(r, 'firC', { tint: 0.52 }), kinds[3].load(r, 'leaf', { tint: 0.95 }),
    ]);
    this.scene.add(this.alps.group);
    this.grove = new Grove(this.scene, kinds, this.rig, { cards: 200, far: 900 });
    this.side = await new Roadside(this.scene, this.grove, this.rig, this.u).load();
    this.rig.adopt(this.rider.root);
    this.spray = new Spray(this.scene, 2400);
    this.spray.floor = (x, z) => landY(x, z);
    this.spray.uniforms.uAlbedo.value.setRGB(0.72, 0.75, 0.80);
    this.rain = new Precip(this.scene, { count: 16000, width: 0.0011, shutter: 0.017, box: [24, 14, 24] });
    // Lamp pool: the nearest standards get real lights, and the rider carries one.
    this.pool = [0, 1, 2, 3].map(() => { const l = new THREE.SpotLight(0xffc88a, 0, 34, 1.12, 0.85, 1.7); this.scene.add(l, l.target); return l; });
    this.torch = new THREE.SpotLight(0xeaf2ff, 0, 60, 0.46, 0.7, 1.5);
    this.scene.add(this.torch, this.torch.target);
    this.go('sunny', true);
    this.idle();
    return this;
  }

  idle() {
    this.clearItems();
    this.rider.reset();
    const p = place(this.home, 0.9);
    this.anchor = new V(p.x, landY(p.x, p.z), p.z);
    this.side.update(this.home, true);
    this.spray.clear();
  }

  start(G) {
    this.clearItems();
    this.side.update(this.home, true);
    const p = place(this.home, 0.9);
    G.pos.set(p.x, 0, p.z);
    resetSkate(G, this.home);
    G.speed = 1.5;
    this.rider.reset();
    this.spray.clear();
    this.nextItem = this.home - 85; this.combo = 0;
    this.yaw = G.heading; this.roll = 0; this.lag = 0; this.y = undefined;
    this.camera.fov = 58;
  }

  // ---------------- things on the road ----------------
  clearItems() { for (const it of this.items) this.scene.remove(it.obj); this.items = []; }
  _spawn(z, d, obj, item) {
    const p = place(z, d);
    obj.position.set(p.x, landY(p.x, p.z), p.z);
    this.scene.add(obj);
    this.items.push({ obj, z, d, x: p.x, zz: p.z, ...item });
  }
  populate(z) {
    const S = this.side;
    while (this.nextItem > z - 260) {
      const at = this.nextItem, hard = Math.min(1, -at / 3500), r = Math.random();
      if (r < 0.46) {           // slalom gate between two cones
        const c = (Math.random() * 2 - 1) * 2.0, half = 0.85;
        for (const s of [-1, 1]) this._spawn(at, c + s * half, S.makeCone(), { kind: 'cone', r: 0.16 });
        this._spawn(at, c, new THREE.Object3D(), { kind: 'gate', r: half - 0.1 });
      } else if (r < 0.74) {    // rockfall below the cut
        const n = 2 + (Math.random() * (2 + hard * 3) | 0), mid = -3.0 + Math.random() * (1.5 + hard * 3);
        for (let i = 0; i < n; i++) {
          const s = 0.07 + Math.random() ** 2 * 0.17, m = new THREE.Mesh(S.rocks[(Math.random() * S.rocks.length) | 0], S.rockMat);
          m.scale.setScalar(s); m.rotation.set(Math.random(), Math.random() * 6, Math.random()); m.castShadow = m.receiveShadow = true;
          this._spawn(at - Math.random() * 3, mid + (Math.random() * 2 - 1) * 0.8, m, { kind: 'rock', r: s * 0.95, h: s * 0.9 });
        }
      } else {                  // roadworks: a block, with cones tapering up to it
        const side = Math.random() < 0.5 ? -1 : 1, b = new THREE.Mesh(S.barrier, S.barrierMat);
        b.castShadow = b.receiveShadow = true; b.rotation.y = roadHeading(at);
        this._spawn(at, side * 2.75, b, { kind: 'block', r: 0.75, h: 0.8 });
        for (let i = 1; i < 5; i++) this._spawn(at + i * 3.2, side * (2.1 + i * 0.36), S.makeCone(), { kind: 'cone', r: 0.16 });
      }
      this.nextItem -= lerp(46, 27, hard) + Math.random() * 24;
    }
    for (let i = this.items.length - 1; i >= 0; i--) if (this.items[i].z > z + 14) { this.scene.remove(this.items[i].obj); this.items.splice(i, 1); }
  }

  // ---------------- light and weather ----------------
  _light(force) {
    const { w, sky, u } = this, A = WEATHER[this.now], B = WEATHER[this.next ?? this.now], air = sky.air;
    air.sun.copy(w.sun); air.fog.copy(w.fog); air.glow.copy(w.glow); air.mist = w.mist;
    air.params.set(w.air[0], w.air[1], air.params.z, 5);
    sky.uniforms.uDisc.value.copy(w.sunE).multiplyScalar(w.disc);
    sky.uniforms.uGround.value.copy(w.ground);
    sky.uniforms.uStars.value = w.stars;
    sky.show(A.sky, B.sky, smoothstep(this.t, 0, 1), w.sun, A.gain, B.gain);
    sky.uniforms.uTintA.value.setRGB(...(A.cast ?? WHITE)); sky.uniforms.uTintB.value.setRGB(...(B.cast ?? WHITE));
    this.rig.sun(w.sun, w.sunE);
    this.alps.uniforms.uHaze.value = w.haze;
    this.alps.uniforms.uVeil.value = w.air[0] * 230;      // continue the depth fog where the slabs end
    if (force || this.time - (this.lit ?? -9) > 0.35) {
      this.lit = this.time;
      sky.capture();
      this.alps.relight(w.sunE, w.amb);
    } else { this.alps.uniforms.uSunE.value.copy(w.sunE); this.alps.uniforms.uAmb.value.copy(w.amb); }
    this.spray.light(w.sun, w.sunE, w.amb);
    const r = this.rain.uniforms;
    r.uCol.value.copy(w.amb).multiplyScalar(1.5); r.uSun.value.copy(w.sun); r.uGlow.value.copy(w.sunE).multiplyScalar(0.3);
    this.side.night(smoothstep(w.night, 0.2, 0.9));
    this.side.gust.value = w.wind;
    u.uNight.value = w.night;
  }

  _weather(dt, playing) {
    const w = this.w;
    if (this.next) {
      this.t = Math.min(1, this.t + dt / CHANGE);
      w.mix(WEATHER[this.now], WEATHER[this.next], smootherstep(this.t, 0, 1));
      if (this.t >= 1) { this.now = this.next; this.next = null; this.t = 0; w.set(WEATHER[this.now]); this._light(true); } else this._light(false);
    } else if (playing && (this.hold += dt) > HOLD) this.nextWeather();
    // Asphalt wets in seconds and dries over a minute.
    this.wet = w.wet > this.wet ? Math.min(w.wet, this.wet + dt * 0.16) : Math.max(w.wet, this.wet - dt * 0.05);
    this.u.uWet.value = this.wet; this.u.uRain.value = w.rain; this.u.uClock.value = (this.u.uClock.value + dt) % 1000;
    this.rain.amount = w.rain; this.rain.uniforms.uAlpha.value = 0.30;
    // Lightning: a couple of return strokes; thunder follows the flash.
    if (w.bolt > 0.6) {
      this.boltIn -= dt;
      if (this.boltIn <= 0) {
        const far = Math.random();
        this.boltIn = 5 + Math.random() * 11;
        this.flashQ = [[0, 1 - 0.5 * far], [0.09, 0.45], [0.17, 0.8 - 0.4 * far]].map(([t, k]) => ({ t, k }));
        if (playing) this.audio.thunder(0.4 + far * 2.4, 1 - far * 0.6);
      }
    }
    this.flash = 0;
    for (const f of this.flashQ) { f.t -= dt; if (f.t <= 0) { this.flash += f.k; f.k *= Math.exp(-dt * 16); } }
    this.flashQ = this.flashQ.filter((f) => f.k > 0.01);
  }

  _lamps(eye) {
    const k = smoothstep(this.w.night, 0.2, 0.9), list = this.side.lamps.filter((l) => l.z < eye.z + 14).sort((a, b) => b.z - a.z);
    this.pool.forEach((l, i) => {
      const at = list[i];
      l.intensity = at ? 125 * k * k : 0;
      if (at) { l.position.copy(at); l.target.position.set(at.x, at.y - 8, at.z); }
    });
    const root = this.rider.root;
    this.torch.intensity = 48 * smoothstep(this.w.night, 0.35, 0.9);
    this.torch.position.set(0.05, 1.35, -0.25).applyQuaternion(root.quaternion).add(root.position);
    this.torch.target.position.set(0, -0.9, -14).applyQuaternion(root.quaternion).add(root.position);
  }

  // ---------------- frame ----------------
  frame(G, dt, input, { previewYaw, viewMode, menuCamera, state }) {
    this.time += dt;
    const { rider, camera } = this, out = {}, menu = state === 'menu';
    let anchor, roadZ;
    if (menu) {
      anchor = this.anchor; roadZ = this.home;
      const yaw = 1.55 + previewYaw + 0.16 * Math.sin(this.time * 0.42) + 0.97;
      rider.root.position.copy(anchor); rider.root.rotation.y = yaw;
      rider.update({ dt, heading: yaw, normal: roadNormal(roadZ, this._n), speed01: 0.1, steer: 0.10 + Math.sin(this.time * 0.8) * 0.06, brake: 0, tuck: false, air: false, slip: 0, push: 0 });
      menuCamera(anchor.x, anchor.y, anchor.z);
      rider.human.headVisible(true);
    } else {
      if (state === 'playing') Object.assign(out, this._play(G, dt, input));
      if (state === 'crashed') this._fall(G, dt);
      anchor = G.pos; roadZ = G.roadZ;
      this._camera(G, dt, viewMode, state === 'crashed');
      this.populate(roadZ);
    }
    this._weather(dt, state === 'playing');
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.sky.follow(camera);
    this.sky.air.params.z = anchor.y - 4;
    this.alps.follow(camera);
    this.side.update(roadZ);
    this.rig.update();
    this.grove.update(camera, this.time, 0.35 * this.w.wind);
    this._lamps(anchor);
    this.rain.update(camera, this._v.set(-2.0 * this.w.wind + Math.sin(this.time * 0.7) * 0.6, -9.2, 0.6 * this.w.wind), dt);
    this.spray.wind.set(-0.7 * this.w.wind, 0, 0.2);
    this.spray.update(dt);
    const cloth = rider.human.uniforms.uWet, raining = this.w.rain > 0.1;
    cloth.value = damp(cloth.value, raining ? 0.85 : 0, raining ? 0.12 : 0.04, dt);
    this._film(menu, G);
    return out;
  }

  _film(menu, G) {
    const p = this.pipeline, w = this.w;
    if (!p) return;
    p.set('uExposure', w.exposure);
    p.set('uFlash', this.flash * 1.1);
    p.set('uDrops', menu ? 0 : clamp(w.rain * 0.8, 0, 0.8) * (0.4 + 0.6 * Math.min(1, (G.speed ?? 0) / 16)));
    p.film.uniforms.get('uTint').value.set(...w.tint);
    p.bloom.intensity = 0.42 + 0.5 * w.night;
    p.bloom.luminanceMaterial.threshold = 2.6 / w.exposure;
    p.history(this.u, 2.6 / w.exposure);
  }

  _play(G, dt, input) {
    const out = {}, steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps, { rider, audio } = this, before = G.roadZ;
    for (let i = 0; i < steps && !G.crash; i++) {
      if (skate(G, input, h, this.wet)) audio.pop();
      if (G.impact) {
        rider.land(G.impact);
        audio.clack(G.impact);
        if (G.airTime > 0.38) { const b = Math.round(G.airTime * 90); G.score += b; out.toast = [`起跳 +${b}`, '#ffffff']; }
      }
    }
    const v01 = Math.min(1, G.speed / 24);
    G.score += (Math.abs(G.edge) > 0.45 && G.speed > 7 ? G.speed * 0.9 : 0) * dt;
    this._touch(G, dt, before, out);
    if (G.crash) { out.crash = true; rider.fall = null; }

    rider.root.position.copy(G.pos);
    rider.root.rotation.y = G.heading;
    if (!G.crash) rider.update({
      steer: G.grounded ? G.edge : G.steerCur, brake: G.brake > 0.3 && G.speed > 0.6, tuck: input.tuck, air: !G.grounded, speed01: v01,
      normal: roadNormal(G.roadZ, this._n), slip: G.slip, landing: G.landing, heading: G.heading, dt, push: G.pushing,
    });
    this._wheels(G, dt, v01);
    G.maxKmh = Math.max(G.maxKmh, G.speed * 3.6);
    audio.road({
      speed: G.speed, grounded: G.grounded, wet: this.wet, rain: this.w.rain, slide: G.brake * Math.min(1, G.speed / 6) + Math.abs(G.edge) * v01 * 0.35,
      scrape: G.scrape, verge: Math.abs(G.off) > EDGE, wind: this.w.wind,
    });
    return out;
  }

  /** Cones fly, gates score, rocks and concrete do not move. */
  _touch(G, dt, before, out) {
    const height = G.pos.y - landY(G.pos.x, G.pos.z), { audio } = this;
    for (const it of this.items) {
      if (it.kind === 'gate') {
        if (it.done || before <= it.z || G.roadZ > it.z) continue;
        it.done = true;
        if (Math.abs(it.d - G.off) < it.r) {
          const b = 50 + 10 * Math.min(9, this.combo++);
          G.score += b; out.toast = [`穿桩 +${b}`, '#ffffff']; audio.gateChime();
        } else this.combo = 0;
        continue;
      }
      if (it.fly) {
        const o = it.obj;
        it.fly.y -= 9.8 * dt; o.position.addScaledVector(it.fly, dt); o.rotation.x += it.spin * dt; o.rotation.z += it.spin * 0.7 * dt;
        const y = landY(o.position.x, o.position.z) + 0.1;
        if (o.position.y < y) { o.position.y = y; it.fly.y *= -0.35; it.fly.multiplyScalar(0.6); it.spin *= 0.6; }
        continue;
      }
      const d = Math.hypot(it.x - G.pos.x, it.zz - G.pos.z);
      if (it.kind === 'cone' && d < it.r + 0.28 && height < 0.55) {
        it.fly = new V(-Math.sin(G.heading) * G.speed * 0.8 + (Math.random() - 0.5) * 2, 1.6 + G.speed * 0.06, -Math.cos(G.heading) * G.speed * 0.8);
        it.spin = 7 + Math.random() * 6; G.speed *= 0.95; this.combo = 0; audio.knock();
      } else if ((it.kind === 'block' || (it.kind === 'rock' && it.r > 0.075)) && d < it.r + 0.20 && height < it.h) G.crash = it.kind;
    }
  }

  _wheels(G, dt, v01) {
    if (!G.grounded) return;
    const { spray } = this, at = this._t.copy(G.pos), v = this._v, fx = -Math.sin(G.heading), fz = -Math.cos(G.heading);
    if (this.wet > 0.25 && G.speed > 2.5) {
      const rate = (60 + 620 * v01) * this.wet * (1 + 2.2 * G.brake), k = Math.floor(rate * dt + Math.random()), s = G.brake > 0.3 ? 0.65 : 0.22;
      at.x -= fx * 0.42; at.z -= fz * 0.42; at.y += 0.05;
      spray.emit(at, v.set(fx * G.speed * s, 0.9 + v01 * 1.3, fz * G.speed * s), k, { spread: 0.5 + v01 * 0.9, size: 0.045 + 0.05 * v01, life: 0.42, alpha: 0.085, jitter: 0.16 });
      spray.emit(at, v.set(fx * G.speed * (s + 0.15), 1.4 + v01 * 1.6, fz * G.speed * (s + 0.15)), k, { spread: 0.8, size: 0.004, life: 0.5, alpha: 0.55, kind: 1, jitter: 0.18 });
    } else if (G.brake > 0.5 && G.speed > 5 && Math.random() < dt * 40) spray.emit(at, v.set(fx * G.speed * 0.5, 0.25, fz * G.speed * 0.5), 1, { spread: 0.3, size: 0.10, life: 0.9, alpha: 0.10, jitter: 0.25 });
    if (Math.abs(G.off) > EDGE && G.speed > 2) spray.emit(at, v.set(fx * G.speed * 0.4, 1.1, fz * G.speed * 0.4), Math.ceil(dt * 90), { spread: 0.8, size: 0.05, life: 0.6, alpha: 0.18, jitter: 0.2 });
  }

  _fall(G, dt) {
    G.crashT += dt;
    G.speed = Math.max(0, G.speed - (5 + G.speed * 0.9) * dt);
    if (G.crash === 'rail' || G.crash === 'block') G.speed = Math.min(G.speed, 2.5);
    G.pos.x -= Math.sin(G.heading) * G.speed * dt; G.pos.z -= Math.cos(G.heading) * G.speed * dt;
    G.heading += (roadHeading(G.roadZ) - G.heading) * Math.min(1, dt * 5);
    G.pos.y = Math.max(landY(G.pos.x, G.pos.z), G.pos.y - 5 * dt);
    this.rider.root.position.copy(G.pos);
    this.rider.tumble(Math.min(1.4, G.crashT), dt);
    this.rider.human.uniforms.uFrost.value = 0;
    this.audio.road({ speed: 0, grounded: true, wet: this.wet, rain: this.w.rain, slide: 0, scrape: 0, verge: false, wind: this.w.wind });
  }

  _camera(G, dt, viewMode, crashed) {
    const { camera, rider } = this, v = Math.min(1, G.speed / 24), t = this.time, look = this._l ??= new V(), eye = this._e ??= new V();
    const first = viewMode === 2 && !crashed, low = viewMode === 1;
    // Aim a little into the bend, the way a following car would.
    const want = G.heading + clamp(curvature(G.roadZ - 5 - G.speed * 0.35) * (5 + G.speed * 0.45), -0.35, 0.35);
    this.yaw = damp(this.yaw, want, 5.4, dt);
    this.lag = damp(this.lag, G.edge, 3, dt);
    rider.human.headVisible(!first);
    if (first) {
      rider.root.updateMatrixWorld(true);
      const H = rider.human;
      eye.copy(H.eye).applyQuaternion(H.D.Head).add(H.P.Head); H.group.localToWorld(eye);
      camera.position.copy(eye);
      camera.lookAt(look.set(eye.x - Math.sin(this.yaw), eye.y - 0.30, eye.z - Math.cos(this.yaw)));
      camera.rotateZ(G.edge * (0.06 + 0.16 * v));
      camera.fov = damp(camera.fov, 78 + v * 12, 5, dt);
      return;
    }
    const back = crashed ? 3.6 + Math.min(1, G.crashT) * 1.6 : (low ? 2.5 : 3.35) + 0.75 * v - 0.25 * G.tuck;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), sx = -fz, sz = fx, buzz = G.grounded && !crashed ? v * 0.0042 : 0;
    const x = G.pos.x - fx * back + sx * this.lag * 0.30, z = G.pos.z - fz * back + sz * this.lag * 0.30;
    const ground = landY(x, z), air = G.pos.y - landY(G.pos.x, G.pos.z);
    this.y = damp(this.y ?? ground, ground, 12, dt);
    camera.position.set(x, Math.max(ground + 0.3, this.y + (low ? 0.48 : 1.52) + 0.12 * v - air * 0.2 - 0.12 * G.tuck) + buzz * (Math.sin(t * 71) + Math.sin(t * 113) * 0.6), z);
    look.set(G.pos.x + fx * 1.7 - sx * this.lag * 0.35, G.pos.y - air * 0.35 + (low ? 0.72 : 0.80) - 0.16 * G.tuck, G.pos.z + fz * 1.7 - sz * this.lag * 0.35);
    camera.lookAt(look);
    camera.rotateX(buzz * 0.12 * Math.sin(t * 97));
    this.roll = damp(this.roll, crashed ? 0 : G.edge * (0.02 + v * 0.05), 4, dt);
    camera.rotateZ(this.roll);
    camera.fov = damp(camera.fov, 50 + v * 17 + G.tuck * 4, 4, dt);
  }
}
