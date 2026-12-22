import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';

/** One sun, three shadow cascades. Every lit material in the scene must be adopted. */
export class SunRig {
  constructor(scene, camera, { far = 170, size = 2048, margin = 160 } = {}) {
    this.csm = new CSM({ parent: scene, camera, cascades: 3, maxFar: far, mode: 'custom', customSplitsCallback: (n, near, f, out) => { out.push(0.055, 0.24, 1); }, shadowMapSize: size, lightDirection: new THREE.Vector3(0, -1, 0), lightIntensity: 1, lightMargin: margin, shadowBias: -0.00005 });
    this.csm.fade = true;
    this.csm.lights.forEach((l, i) => { l.shadow.normalBias = [0.012, 0.03, 0.09][i]; l.shadow.radius = [2.2, 1.6, 1.2][i]; });
    this.seen = new WeakSet();
    this.view = '';
    this.camera = camera;
  }
  material(m) {
    if (this.seen.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return m;
    this.seen.add(m);
    // CSM assigns onBeforeCompile outright: keep whatever patch was there.
    const before = Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile') ? m.onBeforeCompile : null;
    this.csm.setupMaterial(m);
    if (before) {
      const csm = m.onBeforeCompile;
      m.onBeforeCompile = function (shader, renderer) { csm.call(m, shader, renderer); before.call(m, shader, renderer); };
    }
    return m;
  }
  adopt(root) {
    root.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => this.material(m)); });
    return root;
  }
  sun(direction, color) {
    this.csm.lightDirection.copy(direction).negate().normalize();
    const peak = Math.max(color.r, color.g, color.b, 1e-4);
    for (const l of this.csm.lights) { l.color.setRGB(color.r / peak, color.g / peak, color.b / peak); l.intensity = peak; }
  }
  shadows(on) { this.csm.lights.forEach((l) => { l.castShadow = on; }); }
  update() {
    const c = this.camera, key = c.fov.toFixed(1) + c.aspect.toFixed(3);
    if (key !== this.view) { this.view = key; this.csm.updateFrustums(); }
    this.csm.update();
  }
}
