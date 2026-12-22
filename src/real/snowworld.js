import * as THREE from 'three';
import { Terrain, groundY } from '../terrain.js';
import { Sky, Alps } from './sky.js';
import { SunRig } from './light.js';
import { TreeKind, Grove } from './trees.js';
import { snowMaterial, TrackMap } from './snowsurface.js';
import { Course } from './course.js';
import { Spray, Precip } from './particles.js';
import { Skier, Snowboarder } from './riders.js';

const C = (r, g, b) => new THREE.Color(r, g, b);
const dir = (bearing, el) => { const a = THREE.MathUtils.degToRad(bearing), e = THREE.MathUtils.degToRad(el); return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); };

// Sun and sky irradiance are measured from each panorama.
const WEATHER = {
  clear: {
    name: '晴空', sky: 'alpine', sun: dir(62, 42.9), sunE: C(6.35, 6.1, 5.75), amb: C(0.38, 0.49, 0.68), ground: C(0.95, 1.02, 1.16), fog: C(0.42, 0.60, 0.95), glow: C(0.55, 0.45, 0.30),
    air: [0.00026, 0.0035, 6], haze: 0.000026, exposure: 0.80, snow: 0.05, dust: 1, fresh: 0, wind: 0.8, tint: [1.0, 0.995, 0.985],
  },
  golden: {
    name: '落日', sky: 'golden', sun: dir(48, 12.9), sunE: C(5.0, 3.55, 2.05), amb: C(0.24, 0.27, 0.38), ground: C(0.42, 0.40, 0.46), fog: C(0.44, 0.40, 0.46), glow: C(1.35, 0.85, 0.42),
    air: [0.0006, 0.004, 5], haze: 0.00006, exposure: 1.25, snow: 0.04, dust: 1, fresh: 0, wind: 0.7, tint: [0.985, 1.0, 1.01],
  },
  storm: {
    name: '暴雪', sky: 'storm', sun: dir(40, 34.5), sunE: C(0.55, 0.55, 0.56), amb: C(1.20, 1.23, 1.29), ground: C(1.02, 1.05, 1.09), fog: C(0.92, 0.95, 1.0), glow: C(0.06, 0.06, 0.06),
    air: [0.0085, 0.001, 1], haze: 0.0006, exposure: 0.95, snow: 1, dust: 0, fresh: 1, wind: 2.4, tint: [0.985, 1.0, 1.012],
  },
};
export const SNOW_WEATHER = Object.keys(WEATHER);

export class SnowWorld {
  constructor(renderer, camera) {
    this.renderer = renderer;
    this.camera = camera;
    this.scene = new THREE.Scene();
    this.sky = new Sky(renderer, this.scene);
    this.rig = new SunRig(this.scene, camera);
    this.time = 0;
    this.weather = 'clear';
  }

  async load() {
    this.alps = new Alps(this.renderer, this.sky, { file: 'zermatt', turn: Math.atan2(-0.93, -0.365), drop: 260, snowline: 1500, treeline: 2150, winter: 1 });
    this.tracks = new TrackMap(this.renderer);
    const kinds = [new TreeKind(), new TreeKind(), new TreeKind()];
    const [mat] = await Promise.all([
      snowMaterial(this.tracks), this.sky.load('alpine', 'golden', 'storm'), this.alps.load(),
      kinds[0].load(this.renderer, 'firA', { snow: 1 }), kinds[1].load(this.renderer, 'firB', { snow: 1 }), kinds[2].load(this.renderer, 'firC', { snow: 0.9 }),
      ...(this.riders = { ski: new Skier(this.scene), board: new Snowboarder(this.scene) }, [this.riders.ski.load(), this.riders.board.load()]),
    ]);
    this.scene.add(this.alps.group);
    this.surface = this.rig.material(mat);
    this.terrain = new Terrain(this.scene, mat);
    this.grove = new Grove(this.scene, kinds, this.rig);
    this.course = await new Course(this.scene, this.grove, this.rig, mat).load();
    this.spray = new Spray(this.scene);
    this.spray.floor = (x, z) => groundY(x, z) - 0.03;
    this.flakes = new Precip(this.scene, { count: 14000, width: 0.0075, shutter: 0.009, soft: 1, box: [30, 16, 30] });
    this.dust = new Precip(this.scene, { count: 1600, width: 0.0016, shutter: 0.002, soft: 1, box: [16, 9, 16] });
    for (const r of Object.values(this.riders)) this.rig.adopt(r.root);
    this.course.reset();
    this.setWeather('clear');
    return this;
  }

  get label() { return WEATHER[this.weather].name; }

  setWeather(key) {
    const w = WEATHER[this.weather = key], { air } = this.sky;
    air.sun.copy(w.sun).normalize();
    air.fog.copy(w.fog); air.glow.copy(w.glow); air.density = w.air; air.mist = key === 'storm' ? 1 : 0;
    air.params.set(w.air[0], w.air[1], 0, 6);
    const u = this.sky.uniforms;
    u.uDisc.value.copy(w.sunE).multiplyScalar(key === 'storm' ? 0 : 0.35);
    u.uGround.value.copy(w.ground);
    this.sky.show(w.sky, w.sky, 0, air.sun);
    this.sky.capture();
    this.rig.sun(air.sun, w.sunE);
    this.alps.uniforms.uHaze.value = w.haze;
    this.alps.relight(w.sunE, w.amb);
    const s = this.surface.userData.uniforms;
    s.uSunDir.value.copy(air.sun); s.uSunE.value.copy(w.sunE); s.uFresh.value = w.fresh;
    this.spray.light(air.sun, w.sunE, w.amb);
    this.flakes.uniforms.uCol.value.copy(w.amb).multiplyScalar(key === 'storm' ? 1.55 : 1.4);
    this.flakes.uniforms.uSun.value.copy(air.sun); this.flakes.uniforms.uGlow.value.copy(w.sunE).multiplyScalar(0.35);
    this.flakes.uniforms.uAlpha.value = key === 'storm' ? 0.85 : 0.6; this.flakes.amount = w.snow;
    this.dust.uniforms.uCol.value.copy(w.sunE).multiplyScalar(0.18); this.dust.uniforms.uSun.value.copy(air.sun); this.dust.uniforms.uGlow.value.copy(w.sunE).multiplyScalar(3.2);
    this.dust.uniforms.uAlpha.value = 0.75; this.dust.amount = w.dust;
    this.gust = w.wind;
  }

  film(pipeline) {
    const w = WEATHER[this.weather];
    pipeline.set('uExposure', w.exposure); pipeline.set('uDrops', 0); pipeline.set('uFlash', 0);
    pipeline.film.uniforms.get('uTint').value.set(...w.tint);
    pipeline.bloom.intensity = 0.42;
    pipeline.bloom.luminanceMaterial.threshold = 3.4 / w.exposure;
  }

  reset() {
    this.terrain.reset(); this.course.reset(); this.tracks.clear(); this.spray.clear();
  }

  /** Shared per-frame environment work once the camera is final. */
  update(dt, anchor, frost = 0) {
    this.time += dt;
    const { camera, sky } = this;
    camera.updateMatrixWorld();
    sky.follow(camera);
    sky.air.params.z = anchor.y;
    this.alps.follow(camera);
    this.rig.update();
    this.course.update(anchor.z, this.time, this.gust);
    this.grove.update(camera, this.time, 0.25 * this.gust);
    const wind = this._w ??= new THREE.Vector3();
    wind.set(-1.1 + Math.sin(this.time * 0.31) * 0.8, -1.35, 0.5).multiplyScalar(this.gust); wind.y = -1.0 - 0.5 * this.gust;
    this.flakes.update(camera, wind, dt);
    this.dust.update(camera, wind.multiplyScalar(0.35), dt);
    this.spray.wind.set(-0.6, 0, 0.3).multiplyScalar(this.gust);
    this.spray.update(dt);
    this.surface.userData.uniforms.uTrackZ.value = anchor.z;
    this.tracks.flush(anchor.z);
    for (const r of Object.values(this.riders)) if (r.human.uniforms && !r.fall) r.human.uniforms.uFrost.value = frost;
  }
}
