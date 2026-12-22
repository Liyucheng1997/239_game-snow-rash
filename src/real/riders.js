import * as THREE from 'three';
import { Human } from './human.js';
import { makeSkiPair, makeBoard, makePoles, makeLongboard } from './gear.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep, smootherstep } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const t1 = new V(), t2 = new V(), t3 = new V(), q1 = new Q(), q2 = new Q(), qa = new Q(), qb = new Q(), qc = new Q(), qf = new Q();

/** lean (about the direction of travel, + = left) · turn (+ = left) · bow (+ = forward) */
const orient = (out, yaw, bow, lean) => out.setFromAxisAngle(Z, lean).multiply(q1.setFromAxisAngle(Y, yaw)).multiply(q2.setFromAxisAngle(X, -bow));

/** Critically-ish damped springs, one per named pose channel. */
class Channels {
  constructor(rates) { this.x = {}; this.v = {}; this.rates = rates; }
  set(target) { Object.assign(this.x, target); for (const k in target) this.v[k] = 0; }
  step(target, dt) {
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (const k in target) {
      const [w, z] = this.rates[k] ?? this.rates._;
      let x = this.x[k] ?? target[k], v = this.v[k] ?? 0;
      for (let i = 0; i < n; i++) { v += (w * w * (target[k] - x) - 2 * z * w * v) * h; x += v * h; }
      this.x[k] = x; this.v[k] = v;
    }
    return this.x;
  }
}

// Cheap band-limited noise for the chatter a real surface feeds into the legs.
const wob = (t, s) => Math.sin(t * 1.0 + s) * 0.5 + Math.sin(t * 2.17 + s * 2.3) * 0.3 + Math.sin(t * 4.31 + s * 5.1) * 0.2;

class Rider {
  constructor(scene, mode) {
    this.mode = mode;
    this.root = new THREE.Group();
    this.tilt = new THREE.Group();
    this.pivot = new THREE.Group();
    this.root.add(this.tilt);
    this.tilt.add(this.pivot);
    this.human = new Human();
    this.pivot.add(this.human.group);
    scene.add(this.root);
    this.time = 0;
    this.ground = 0;
    this.ready = false;
  }

  reset() {
    this.root.rotation.set(0, 0, 0);
    this.tilt.quaternion.identity();
    this.pivot.position.set(0, 0, 0);
    this.pivot.rotation.set(0, 0, 0);
    this.absorb = this.absorbV = 0;
    this.airT = 0;
    this.side = 1;
    if (this.fall?.boots) this.skis.forEach((s, i) => { const b = this.fall.boots[i]; s.add(b); b.position.set(0, 0.044, 0); b.quaternion.identity(); });
    this.fall = null;
    this.travel = 0;
    this.channels.set(this.target({ steer: 0, brake: 0, tuck: 0, air: false, speed01: 0.1, slip: 0, landing: 0 }));
  }

  land(strength = 1) { this.absorbV += 2.6 * strength; }

  update(s) {
    const { dt } = s;
    if (!this.ready) return;
    this.time += dt;
    this.travel += s.speed01 * 38 * dt;
    // Landing: hips keep falling after the feet have stopped.
    this.absorbV += (-95 * this.absorb - 13 * this.absorbV) * dt;
    this.absorb = clamp(this.absorb + this.absorbV * dt, -0.05, 0.34);
    this.airT = s.air ? this.airT + dt : 0;
    if (Math.abs(s.steer) > 0.18) this.side = Math.sign(s.steer);

    if (s.normal && (!s.air || s.landing > 0.1)) {
      t1.copy(s.normal).applyAxisAngle(Y, -s.heading);
      qa.setFromUnitVectors(Y, t1);
      this.tilt.quaternion.slerp(qa, 1 - Math.exp(-(s.air ? 9 : 26) * dt));
    } else {
      qa.setFromAxisAngle(X, -0.12 + Math.sin(this.airT * 2.6) * 0.05);
      this.tilt.quaternion.slerp(qa, 1 - Math.exp(-2.2 * dt));
    }
    const p = this.channels.step(this.target(s), dt);
    this.pose(p, s);
    const u = this.human.uniforms;
    u.uClock.value = this.time % 1000;
    u.uWind.value = lerp(0.1, 1, s.speed01);
  }
}

// ==================================================================
//  Alpine skier
// ==================================================================
export class Skier extends Rider {
  constructor(scene) {
    super(scene, 'ski');
    this.channels = new Channels({ _: [13, 0.95], lean: [15, 0.9], yaw: [14, 0.9], pole: [16, 0.8], hx: [11, 0.75], hy: [11, 0.7], hz: [11, 0.75], h: [12, 0.82], reach: [18, 0.8] });
    this.plant = { L: 0, R: 0 };
    this.plantT = { L: 0, R: 0 };
    this.roll = [0, 0];
    this.last = 0;
  }

  async load() {
    await this.human.load('ski');
    this.skis = makeSkiPair();
    this.poles = makePoles();
    this.skis.forEach((s) => this.pivot.add(s));
    this.poles.forEach((s) => this.pivot.add(s));
    this.ready = true;
    this.reset();
    this.pose(this.channels.x, { dt: 0, speed01: 0, steer: 0 });
    return this;
  }

  target({ steer, brake, tuck, air, speed01: v, slip = 0, landing = 0 }) {
    const a = Math.abs(steer), k = steer * (0.27 + 0.6 * v), stop = brake ? smoothstep(v, 0.06, 0.2) : 0, wedge = brake ? 1 - stop : 0;
    const p = {
      h: 0.805 - 0.035 * v - 0.115 * a * (0.4 + 0.6 * v), lean: k, aft: 0.055 + 0.03 * v, width: 0.15 + 0.03 * v,
      lead: steer * (0.05 + 0.09 * v), yaw: slip,
      hipYaw: -steer * 0.34, hipBow: 0.30 + 0.1 * v, hipLean: k * 0.52,
      chestYaw: -steer * 0.5, chestBow: 0.62 + 0.2 * v + a * 0.08, chestLean: k * 0.16,
      headYaw: steer * 0.38, headBow: 0.10, headLean: k * 0.12,
      hx: 0.365, hy: -0.375, hz: -0.30, spread: a * 0.05, tipx: 0.13, tipy: -0.62, tipz: 0.78, knee: steer * 0.55, wedge: 0, lift: 0, pitch: 0, cross: 0, reach: 0,
    };
    if (tuck && !brake && !air) Object.assign(p, {
      h: 0.60 - 0.03 * a, aft: 0.15, width: 0.145, hipBow: 0.86, chestBow: 1.24, headBow: 0.16, chestLean: k * 0.35, hipLean: k * 0.6, chestYaw: -steer * 0.12, hipYaw: -steer * 0.12,
      hx: 0.115, hy: -0.17, hz: -0.43, spread: 0, tipx: 0.10, tipy: -0.10, tipz: 0.99,
    });
    if (stop) {
      const s = this.side;
      Object.assign(p, {
        yaw: s * 1.12 * stop, lean: s * (0.16 + 0.42 * v), h: 0.66, aft: 0.07, width: 0.17, lead: s * 0.10,
        hipYaw: -s * 0.55, chestYaw: -s * 0.98, headYaw: -s * 1.05, hipLean: s * 0.10, chestLean: -s * 0.08, chestBow: 0.66, hipBow: 0.42, headBow: 0.12, knee: s * 0.7,
        hx: 0.42, hy: -0.30, hz: -0.25, tipx: 0.35, tipy: -0.7, tipz: 0.62,
      });
    }
    if (wedge) Object.assign(p, { wedge: 0.24, width: 0.25, h: 0.74, hipBow: 0.34, chestBow: 0.52, yaw: 0, lean: k * 0.5, lead: 0 });
    if (air) {
      const r = smoothstep(landing, 0, 1), f = 1 - r;
      Object.assign(p, {
        h: lerp(0.615, 0.80, r), lift: 0.12 * f, aft: 0.08, lean: k * 0.25, pitch: 0.13 * f, width: 0.17, yaw: steer * 0.75 * f, lead: 0,
        hipBow: 0.5, chestBow: 0.78, chestYaw: -steer * 0.45 * f, hipYaw: 0, headBow: 0.28, hipLean: 0, chestLean: steer * 0.12 * f,
        hx: 0.50, hy: -0.25, hz: -0.24, tipx: 0.24, tipy: -0.5, tipz: 0.82, cross: steer * 0.22 * f, knee: 0,
      });
    }
    return p;
  }

  update(s) {
    // A new turn starts with a pole touch on the inside.
    const now = Math.abs(s.steer) > 0.2 ? Math.sign(s.steer) : 0;
    if (now && now !== this.last && s.speed01 > 0.1 && !s.air && !s.tuck && !s.brake) this.plantT[now > 0 ? 'L' : 'R'] = 0.55;
    if (now) this.last = now;
    for (const k of ['L', 'R']) {
      this.plantT[k] = Math.max(0, this.plantT[k] - s.dt);
      const x = 1 - this.plantT[k] / 0.55;
      this.plant[k] = this.plantT[k] > 0 ? Math.sin(Math.PI * x) ** 1.4 : 0;
      this.plant[k + 'x'] = x;
    }
    super.update(s);
  }

  pose(p, s) {
    const H = this.human, v = s.speed01 ?? 0, air = s.air ? 1 : 0, calm = 1 - air;
    this.pivot.rotation.y = p.yaw;
    // Unweighting: the body floats up between turns, sinks through the apex.
    const flow = calm * v * 0.05 * (1 - Math.min(1, Math.abs(p.lean) * 2.6));
    const h = p.h + flow - Math.max(0, this.absorb) + 0.006 * Math.sin(this.time * 1.9) * (1 - v);
    const rough = calm * v * 0.011, tr = this.travel * 2.4;
    const hips = t1.set(-Math.sin(p.lean) * h, Math.cos(p.lean) * h + 0.035 + p.lift + rough * 0.3 * wob(tr * 0.7, 1), p.aft + this.absorb * 0.16);
    orient(qa, p.hipYaw, p.hipBow + this.absorb * 0.5, p.hipLean);
    orient(qb, p.chestYaw + 0.012 * wob(tr * 0.4, 4) * v, p.chestBow + this.absorb * 0.8 + 0.012 * Math.sin(this.time * 1.9), p.chestLean + 0.012 * wob(tr * 0.5, 2) * v);
    orient(qc, p.headYaw + 0.02 * wob(this.time * 0.6, 3), p.headBow + this.absorb * 0.2, p.headLean);
    H.torso(hips, qa, qb, qc);

    // Skis on the snow, ankles in the boots, knees between.
    for (const [i, side, sx] of [[0, 'L', -1], [1, 'R', 1]]) {
      const ski = this.skis[i], roll = this.roll[i];
      const bump = rough * wob(tr, i * 9.7);
      ski.position.set(sx * p.width + (air ? 0 : 0), 0.004 + p.lift + bump + 0.052 * Math.abs(Math.sin(roll)), -sx * p.lead * 1);
      ski.rotation.set(p.pitch + bump * 0.4, sx * p.wedge + p.cross * (0.5 + 0.5 * sx), roll, 'YXZ');
      const ankle = t2.set(0, 0.150, 0.012).applyQuaternion(ski.quaternion).add(ski.position);
      const pole = t3.set(-p.knee * (1 + sx * Math.sign(p.lean) * 0.25) - sx * (p.wedge * 1.6 - 0.06), 0, -1);
      H.reach('leg' + side, ankle, pole);
      const knee = H.P[`${side} Calf`], foot = H.P[`${side} Foot`];
      // The boot cuff forces the ski to tip with the shin.
      const want = air ? 0.05 * sx : p.wedge > 0.02 ? sx * p.wedge * 0.8 : clamp(Math.atan2(-(knee.x - foot.x), Math.max(0.05, knee.y - foot.y)) * 1.08, -1.08, 1.08);
      this.roll[i] += (want - roll) * (s.dt ? 1 - Math.exp(-22 * s.dt) : 0.5);
      H.foot(side, ski.quaternion);
      ski.userData.cuff?.quaternion.setFromUnitVectors(Y, t3.copy(knee).sub(foot).applyQuaternion(qf.copy(ski.quaternion).invert()).normalize());
    }

    for (const [i, side, sx] of [[0, 'L', -1], [1, 'R', 1]]) {
      const pl = this.plant[side], early = pl * (1 - (this.plant[side + 'x'] ?? 0));
      const neck = H.P.Neck, inside = Math.max(0, -sx * p.lean);
      H.shoulder(side, 0.05 + pl * 0.05, 0.20 + pl * 0.25);
      orient(qa, p.chestYaw * 0.75, 0, p.chestLean * 0.6 + p.lean * 0.18);
      const hand = t2.set(sx * (p.hx + p.spread - pl * 0.03), p.hy + (this.eyes ? 0.17 : 0) + inside * 0.10 - pl * 0.02 + 0.014 * wob(tr * 0.8, 5 + i * 3) * v, p.hz - (this.eyes ? 0.13 : 0) - pl * 0.15 + early * 0.02).applyQuaternion(qa).add(neck);
      H.reach('arm' + side, hand, t3.set(sx * 0.75, -0.75, 0.5).applyQuaternion(qa));
      const wrist = H.P[`${side} Hand`];
      const tip = t3.set(sx * p.tipx, lerp(p.tipy, -0.96, pl), lerp(p.tipz, -0.30 + 0.9 * (this.plant[side + 'x'] ?? 0), pl));
      // Tips skim the snow, never spear it.
      const room = clamp((wrist.y - 0.05 - p.lift) / 1.06, 0.05, 0.98);
      const flat = Math.hypot(tip.x, tip.z) || 1, dn = Math.min(-tip.y / tip.length(), room), k = Math.sqrt(1 - dn * dn) / flat;
      tip.set(tip.x * k, -dn, tip.z * k);
      const fore = t1.copy(wrist).sub(H.P[`${side} Forearm`]).normalize();
      H.gripRod(side, qa2.copy(tip).negate(), fore);
      H.curl(side, 0.86, 0.8);
      const pole = this.poles[i], grip = H[`hand${side}`].grip;
      pole.position.copy(grip).applyQuaternion(H.D[`${side} Hand`]).add(wrist);
      pole.quaternion.setFromUnitVectors(DOWN, tip);
    }
    H.apply();
  }

  tumble(t, dt) {
    if (!this.fall) {
      tumble(this, t, dt, this.skis);
      // Bindings release: the skis go their own way, the boots stay on.
      this.fall.boots = this.skis.map((s) => { this.pivot.add(s.userData.boot); return s.userData.boot; });
    } else tumble(this, t, dt, this.skis);
    const H = this.human;
    for (const [i, side] of ['L', 'R'].entries()) {
      const foot = H.D[`${side} Foot`], hand = H.D[`${side} Hand`], b = this.fall.boots[i], pole = this.poles[i];
      b.quaternion.copy(foot);
      b.position.set(0, -0.106, -0.012).applyQuaternion(foot).add(H.P[`${side} Foot`]);
      pole.position.copy(H[`hand${side}`].grip).applyQuaternion(hand).add(H.P[`${side} Hand`]);
      const tip = t2.copy(H[`hand${side}`].across).applyQuaternion(hand).negate();
      tip.y = Math.max(tip.y, -Math.max(0, pole.position.y - 0.03) / 1.1); tip.y = Math.min(tip.y, 0.25);
      pole.quaternion.setFromUnitVectors(DOWN, tip.normalize());
    }
  }
}
const qa2 = new V(), DOWN = new V(0, -1, 0);

// A fall: momentum carries the body through one roll, limbs trail, gear lets go.
function tumble(r, t, dt, gear) {
  const H = r.human;
  if (!r.fall) {
    r.fall = { side: r.side || 1, gear: gear.map((g, i) => ({ g, v: new V((i ? 1 : -1) * 1.4, 2.4 + i, 1.2), w: new V(3 + i, (i ? -4 : 5), 2) })) };
    r.pose({ ...r.channels.x }, { dt: 0, speed01: 0.2, steer: 0 });
  }
  const f = r.fall, s = f.side, k = smootherstep(t, 0, 1.25);
  const loose = Math.sin(Math.min(1, t / 1.25) * Math.PI);
  r.pivot.rotation.set(-k * 0.35 * loose, s * k * 0.9, 0);
  const roll = s * (k * (Math.PI * 2 + 1.35));
  const h = lerp(0.62, 0.20, k) + loose * 0.32;
  const at = t1.set(-s * k * 0.35, h, 0.1);
  const all = qf.setFromAxisAngle(Z, roll);
  H.torso(at, qa.copy(all).multiply(orient(qc, 0.1 * loose, 0.35 + 0.4 * loose, 0)), qb.copy(all).multiply(orient(qc, -0.3 * loose * s, 0.55 + 0.35 * loose, 0.2 * loose)), qc.copy(all).multiply(q2.setFromAxisAngle(X, -0.25)));
  const place = (x, y, z) => t2.set(x, y, z).applyQuaternion(all).add(at).setY(Math.max(0.07, t2.y));
  for (const [side, sx] of [['L', -1], ['R', 1]]) {
    const wave = Math.sin(t * 9 + sx * 1.7) * loose;
    if (r.mode === 'board') {        // both feet are bolted to one plank: lift them together
      const foot = (x) => t2.set(x, -0.58 + 0.16 * loose, -0.14).applyQuaternion(all).add(at);
      const up = Math.max(0, 0.11 - Math.min(foot(0.265).y, foot(-0.265).y));
      foot(sx * 0.265).y += up;
    }
    if (r.mode === 'board') H.reach('leg' + side, t2, t3.set(sx * 0.3, 0, -1).applyQuaternion(all));
    else H.reach('leg' + side, place(sx * (0.16 + 0.12 * loose), -0.62 + 0.18 * loose + 0.1 * wave, -0.16 + 0.22 * sx * (1 - k) + 0.2 * wave), t3.set(0, 0, -1).applyQuaternion(all));
    H.foot(side, qa.copy(all).multiply(q2.setFromAxisAngle(X, r.mode === 'board' ? 0 : -0.5)));
    H.reach('arm' + side, place(sx * (0.42 + 0.16 * loose), 0.42 + 0.26 * wave, -0.22 - 0.22 * loose), t3.set(sx, -0.4, 0.4).applyQuaternion(all));
    const fore = t3.copy(H.P[`${side} Hand`]).sub(H.P[`${side} Forearm`]).normalize();
    H.aimHand(side, fore, t2.set(0, -1, 0.1));
    H.curl(side, 0.35);
  }
  H.uniforms.uFrost.value = Math.min(0.95, 0.25 + k);
  H.apply();
  for (const { g, v, w } of f.gear) {
    if (g.position.y > 0.03 || v.y > 0) {
      v.y -= 9 * dt; g.position.addScaledVector(v, dt);
      g.quaternion.premultiply(q1.setFromAxisAngle(t2.copy(w).normalize(), w.length() * dt));
      if (g.position.y < 0.03) { g.position.y = 0.03; v.set(v.x * 0.35, Math.abs(v.y) > 1.2 ? -v.y * 0.3 : 0, v.z * 0.35); w.multiplyScalar(0.3); }
    }
    if (v.y <= 0 && g.position.y < 0.08) {   // settle on its base, whatever way it points
      qf.setFromAxisAngle(Y, Math.atan2(2 * (g.quaternion.w * g.quaternion.y + g.quaternion.x * g.quaternion.z), 1 - 2 * (g.quaternion.y ** 2 + g.quaternion.x ** 2)));
      g.quaternion.slerp(qf, 1 - Math.exp(-14 * dt));
    }
  }
}

// ==================================================================
//  Sideways riders: snowboard and longboard share stance and balance
// ==================================================================
class Boarder extends Rider {
  constructor(scene, mode) {
    super(scene, mode);
    this.channels = new Channels({ _: [12, 0.92], lean: [15, 0.9], yaw: [12, 0.82], h: [12, 0.8], fx: [10, 0.7], fy: [10, 0.68], fz: [10, 0.7], rx: [9, 0.68], ry: [9, 0.66], rz: [9, 0.68], roll: [18, 0.9] });
    this.grab = 0;
  }

  async load() {
    this.skate = this.mode === 'skate';
    await this.human.load(this.mode);
    this.board = this.skate ? makeLongboard() : makeBoard();
    this.pivot.add(this.board);
    // Joint height above the deck, and where each foot stands along it.
    this.sole = this.skate ? 0.098 : 0.128;
    this.deck = this.skate ? 0.125 : 0.018;
    this.stance = this.skate ? [-0.27, 0.23] : [-0.265, 0.265];
    this.angles = this.skate ? [-0.86, -1.42] : [-1.27, -1.69];
    this.ready = true;
    this.pushing = 0;
    this.phase = 0;
    this.reset();
    this.pose(this.channels.x, { dt: 0, speed01: 0, steer: 0 });
    return this;
  }

  target({ steer, brake, tuck, air, speed01: v, slip = 0, landing = 0, push = 0 }) {
    const a = Math.abs(steer), heel = Math.max(0, steer), toe = Math.max(0, -steer), skate = this.mode === 'skate';
    const k = steer * (skate ? 0.12 + 0.42 * v : 0.24 + 0.5 * v);
    const p = {
      h: (skate ? 0.80 : 0.755) - 0.03 * v - a * 0.10 - heel * 0.03, lean: k, yaw: slip, along: 0, roll: skate ? clamp(steer * 0.17, -0.17, 0.17) : k * 1.18, pitch: 0, lift: 0,
      sit: heel * 0.10 - toe * 0.035 - 0.015,
      hipYaw: -1.18 + heel * 0.15 - toe * 0.06, hipBow: 0.24 + heel * 0.24 - toe * 0.10, hipLean: k * 0.62,
      chestYaw: -1.0 + heel * 0.24 - toe * 0.12, chestBow: 0.42 + heel * 0.18 + 0.10 * v, chestLean: k * 0.30,
      headYaw: -0.22, headBow: 0.12, headLean: k * 0.12,
      fx: 0.19, fy: -0.36, fz: -0.36, rx: 0.24, ry: -0.36, rz: 0.29, press: toe * 0.5, foot: 0, tight: 0, back: 0,
    };
    if (skate) Object.assign(p, { hipYaw: -0.98, chestYaw: -0.72 + heel * 0.16 - toe * 0.12, fx: 0.10, fy: -0.42, fz: -0.30, rx: 0.33, ry: -0.42, rz: 0.17 });
    if (tuck && !brake && !air) {
      if (skate) Object.assign(p, { h: 0.565, sit: -0.03, along: 0.05, hipYaw: -0.62, hipBow: 0.90, chestYaw: -0.34, chestBow: 1.26, headBow: 0.20, headYaw: -0.06, chestLean: k * 0.5, back: 1, fx: 0, fy: 0, fz: 0, rx: 0, ry: 0, rz: 0 });
      else Object.assign(p, { h: 0.60, hipBow: 0.55, chestBow: 0.98, chestYaw: -0.72, headBow: 0.25, fx: 0.16, fy: -0.28, fz: -0.36, rx: 0.28, ry: -0.36, rz: 0.10 });
    }
    if (brake && !air) {
      const g = smoothstep(v, 0.03, 0.16);
      Object.assign(p, {
        yaw: 1.28 * g, lean: (skate ? 0.16 : 0.12) + (skate ? 0.28 : 0.24) * v, roll: skate ? 0.05 : 0.26 + 0.2 * v, h: skate ? 0.64 : 0.655, sit: 0.12, hipBow: 0.55, chestBow: 0.82, hipYaw: -1.35, chestYaw: -1.32, headYaw: -1.30, headBow: 0.10, hipLean: 0.05, chestLean: -0.12,
        fx: 0.36, fy: -0.20, fz: -0.36, rx: 0.32, ry: -0.24, rz: 0.40, press: 0,
      });
    }
    if (air) {
      const r = smoothstep(landing, 0, 1), f = 1 - r;
      Object.assign(p, {
        h: lerp(0.60, 0.78, r), lift: (skate ? 0.12 : 0.15) * f, lean: k * 0.2, roll: skate ? 0 : 0.22 * f, pitch: (skate ? 0.10 : 0.16) * f, yaw: steer * 0.7 * f, sit: 0.06 * f,
        hipBow: lerp(0.62, 0.3, r), chestBow: lerp(1.02, 0.45, r), chestLean: 0, hipLean: 0, headBow: 0.3, press: 0.25 * f,
        fx: 0.10, fy: 0.02 * f - 0.25 * r, fz: -0.46, rx: 0.30, ry: -0.36, rz: 0.12,
      });
    }
    if (push) Object.assign(p, { h: 0.80, sit: 0, along: -0.12, hipYaw: -0.34, chestYaw: -0.16, chestBow: 0.52, hipBow: 0.30, headYaw: 0, foot: 1, chestLean: 0, hipLean: 0 });
    p.tight = air && !skate ? 1 - smoothstep(landing, 0, 0.6) : 0;
    return p;
  }

  pose(p, s) {
    const H = this.human, v = s.speed01 ?? 0, air = s.air ? 1 : 0, calm = 1 - air, sk = this.skate;
    this.pivot.rotation.y = p.yaw;
    const rough = calm * v * (sk ? 0.0035 : 0.011), tr = this.travel * (sk ? 5 : 2.2);
    const foot = clamp(p.foot, 0, 1);
    if (foot > 0.02) this.phase = (this.phase + (s.dt ?? 0) * (0.95 + 0.5 * v)) % 1; else this.phase = 0;
    const ph = this.phase, stride = Math.sin(ph * Math.PI * 2);
    const flow = calm * v * 0.04 * (1 - Math.min(1, Math.abs(p.lean) * 2.8));

    const board = this.board;
    board.position.set(0, p.lift + (sk ? 0 : 0.004 + 0.128 * Math.abs(Math.sin(p.roll))) + rough * 0.5 * wob(tr, 2), 0);
    board.rotation.set(p.pitch, 0, sk ? 0 : p.roll, 'YXZ');
    board.updateMatrix();
    if (sk) board.userData.lean(p.roll, this.travel, p.pitch);
    const deckQ = qf.copy(board.quaternion);
    if (sk) deckQ.multiply(q1.setFromAxisAngle(Z, p.roll));

    const h = p.h + flow - Math.max(0, this.absorb) - foot * 0.035 * (0.5 - 0.5 * Math.cos(ph * 4 * Math.PI)) + 0.005 * Math.sin(this.time * 1.8) * (1 - v);
    const hips = t1.set(-Math.sin(p.lean) * h - p.sit + foot * 0.035, Math.cos(p.lean) * h + this.deck + p.lift + rough * 0.4 * wob(tr * 0.6, 7), p.along + 0.01);
    orient(qa, p.hipYaw + foot * stride * 0.10, p.hipBow + this.absorb * 0.5, p.hipLean);
    orient(qb, p.chestYaw - foot * stride * 0.20 + 0.014 * wob(tr * 0.3, 4) * v, p.chestBow + this.absorb * 0.7 + 0.01 * Math.sin(this.time * 1.8), p.chestLean + 0.014 * wob(tr * 0.35, 1) * v);
    orient(qc, p.headYaw + 0.02 * wob(this.time * 0.7, 3), p.headBow + this.absorb * 0.2, p.headLean);
    H.torso(hips, qa, qb, qc);

    for (const [i, side, sx] of [[0, 'L', -1], [1, 'R', 1]]) {
      let yaw = this.angles[i];
      const at = t2.set(0, this.deck + (sk ? 0 : 0), this.stance[i]);
      if (i === 0) { yaw = lerp(yaw, -0.22, foot); at.z = lerp(at.z, -0.17, foot); }
      qa.copy(deckQ).multiply(q1.setFromAxisAngle(Y, yaw));
      at.applyQuaternion(deckQ).add(board.position);
      let toe = 0;
      if (i === 1 && foot > 0.02) {
        // Kick: plant beside the board, drive back, trail, swing through.
        const w = ph < 0.45 ? ph / 0.45 : 0, sw = ph < 0.45 ? 0 : (ph - 0.45) / 0.55;
        const z = ph < 0.45 ? lerp(-0.22, 0.62, w) : lerp(0.62, -0.22, smootherstep(sw, 0, 1));
        const y = ph < 0.45 ? smoothstep(w, 0.72, 1) * 0.07 : 0.07 + Math.sin(sw * Math.PI) * 0.15 - 0.07 * smoothstep(sw, 0.8, 1);
        const pitch = ph < 0.45 ? -smoothstep(w, 0.6, 1) * 0.75 : -0.75 * (1 - sw) + 0.25 * Math.sin(sw * Math.PI);
        at.lerp(t3.set(0.215, y, z), foot);
        qb.setFromAxisAngle(Y, -0.12).multiply(q1.setFromAxisAngle(X, pitch));
        qa.slerp(qb, foot);
        toe = ph < 0.45 ? -pitch * 0.7 * foot : 0;
      }
      at.add(t3.set(0, this.sole, 0.0).applyQuaternion(qa));
      // Heel hang: the joint sits behind the middle of the foot.
      at.add(t3.set(0, 0, sk ? 0.045 : 0.04).applyQuaternion(qa));
      const pole = t3.set(0, 0, -1).applyQuaternion(qa);
      pole.z += sx * (0.42 - 0.3 * foot) * (sk ? 0.35 : 1); pole.x += p.press; pole.x -= p.lean * 0.35;
      H.reach('leg' + side, at, pole);
      H.foot(side, qa, toe);
    }

    const neck = H.P.Neck;
    orient(qa, p.chestYaw + 1.0, 0, p.chestLean * 0.6 + p.lean * 0.15);
    const swing = foot * stride;
    for (const [i, side, sx] of [[0, 'L', -1], [1, 'R', 1]]) {
      const lead = i === 0;
      H.shoulder(side, 0.05 + 0.10 * p.tight * (lead ? 1 : -1), 0.12);
      const hand = t2.set(lead ? p.fx : p.rx, (lead ? p.fy : p.ry) + 0.02 * wob(tr * 0.25, i * 5) * v, lead ? p.fz : p.rz);
      if (foot > 0.01) hand.lerp(t3.set(sx * 0.25 * 0.9 + 0.12, -0.44 + Math.abs(swing) * 0.05, sx * 0.0 + (lead ? -1 : 1) * swing * -0.30 - 0.06), foot);
      hand.applyQuaternion(qa).add(neck);
      if (p.back > 0.01) hand.lerp(t3.set(sx * 0.055, 0.10, 0.155).applyQuaternion(H.D.Spine1).add(H.P.Spine1), clamp(p.back, 0, 1));
      if (!lead && p.tight > 0.02) {
        // Trailing hand finds the toe edge between the feet.
        const g = t3.set(0.150, 0.045, 0.02).applyQuaternion(deckQ).add(board.position);
        hand.lerp(g, smoothstep(p.tight, 0.1, 0.8));
      }
      const elbow = t3.set(lead ? 0.1 : 0.15, -0.9, lead ? -0.45 : 0.55);
      if (p.back > 0.3) elbow.set(sx * 0.9, 0.7, 0.4);
      H.reach('arm' + side, hand, elbow);
      const wrist = H.P[`${side} Hand`], fore = t3.copy(wrist).sub(H.P[`${side} Forearm`]).normalize();
      if (p.back > 0.3) H.aimHand(side, t2.set(-sx, 0.1, 0.1).applyQuaternion(H.D.Spine1), t1.set(0, 0, 1).applyQuaternion(H.D.Spine1));
      else H.aimHand(side, fore, t2.set(0.25, -0.75, 0.0).addScaledVector(t1.copy(neck).sub(wrist).setY(0).normalize(), 0.6));
      H.curl(side, !lead && p.tight > 0.4 ? 0.7 : sk ? 0.22 : 0.34, sk ? 0.15 : 0.3);
    }
    H.apply();
  }

  tumble(t, dt) {
    tumble(this, t, dt, this.skate ? [this.board] : []);
    if (this.skate) return;
    // Bindings hold: the snowboard goes wherever the boots go.
    const H = this.human, L = H.P['L Foot'], R = H.P['R Foot'], b = this.board;
    b.position.addVectors(L, R).multiplyScalar(0.5);
    b.quaternion.copy(H.D['L Foot']).multiply(q1.setFromAxisAngle(Y, Math.PI / 2));
    b.position.add(t1.set(0, -this.sole - this.deck, -0.04).applyQuaternion(H.D['L Foot']));
  }
}

export class Snowboarder extends Boarder { constructor(scene) { super(scene, 'board'); } }
export class Longboarder extends Boarder { constructor(scene) { super(scene, 'skate'); } }
