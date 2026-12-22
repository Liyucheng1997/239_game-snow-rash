import * as THREE from 'three';
import { model, color, texture, patch } from './assets.js';

// ------------------------------------------------------------------
// A photographed, skinned person driven entirely by targets.
//
// All poses are given in "body space": metres, y up, the figure's own forward
// is -z and its left is -x. Every bone is posed by the rotation D that carries
// it from the rest pose, so rider code never sees the rig's private axes.
// ------------------------------------------------------------------
const V = THREE.Vector3, Q = THREE.Quaternion;
const BONES = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'];
for (const s of ['L', 'R']) for (const b of ['Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Thigh', 'Calf', 'Foot', 'Toe0']) BONES.push(`${s} ${b}`);

const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();
const a = new V(), b = new V(), c = new V(), d = new V(), e = new V(), f = new V();
const q1 = new Q(), q2 = new Q();

/** Rotation carrying the orthonormal pair (u, v) onto (u2, v2). v is re-squared against u. */
function carry(out, u, v, u2, v2) {
  a.copy(u).normalize(); b.copy(v).addScaledVector(a, -v.dot(a)).normalize(); c.crossVectors(a, b);
  m1.makeBasis(a, b, c);
  d.copy(u2).normalize(); e.copy(v2).addScaledVector(d, -v2.dot(d));
  if (e.lengthSq() < 1e-8) e.set(0.01, 0, 1).addScaledVector(d, -(d.x * 0.01 + d.z));
  e.normalize(); f.crossVectors(d, e);
  m2.makeBasis(d, e, f);
  return out.setFromRotationMatrix(m2.multiply(m1.transpose()));
}

export class Human {
  constructor() {
    this.group = new THREE.Group();     // place this in body space
    this.uniforms = { uWind: { value: 0 }, uClock: { value: 0 }, uWindDir: { value: new V(0, 0, 1) }, uFrost: { value: 0 }, uWet: { value: 0 } };
    this.D = {};                        // body-space rotation from rest, per bone
    this.P = {};                        // body-space joint position after solving
  }

  async load(name, { skin = 0.52 } = {}) {
    const [gltf, body, bodyN, bodyR, head, headN] = await Promise.all([
      model(`human/${name}.glb`),
      color(`human/${name}_body.webp`, { flip: false }), texture(`human/${name}_body_n.webp`, { flip: false }), texture(`human/${name}_body_r.webp`, { flip: false }),
      color(`human/${name}_head.webp`, { flip: false }), texture(`human/${name}_head_n.webp`, { flip: false }),
    ]);
    const cloth = new THREE.MeshPhysicalMaterial({ map: body, normalMap: bodyN, roughnessMap: bodyR, roughness: 1, normalScale: new THREE.Vector2(1.5, 1.5), sheen: 0.35, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.35, 0.37, 0.4) });
    this.materials = {
      body: cloth,
      head: new THREE.MeshPhysicalMaterial({ map: head, normalMap: headN, roughness: skin, normalScale: new THREE.Vector2(0.8, 0.8), sheen: 0.3, sheenRoughness: 0.4, sheenColor: new THREE.Color(0.5, 0.16, 0.09) }),
      glove: new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.68, normalMap: bodyN, normalScale: new THREE.Vector2(1.2, 1.2) }),
      helmet: new THREE.MeshPhysicalMaterial({ color: name === 'ski' ? 0xe9eaec : 0x17191c, roughness: name === 'ski' ? 0.34 : 0.55, clearcoat: name === 'ski' ? 0.55 : 0.15, clearcoatRoughness: 0.22 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.82 }),
      strap: new THREE.MeshStandardMaterial({ color: name === 'ski' ? 0x1a1c20 : 0x8a4a22, roughness: 0.9 }),
      lens: new THREE.MeshPhysicalMaterial({ color: name === 'ski' ? 0x7a2408 : 0x0b3c52, metalness: 0.92, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 0.55, iridescenceIOR: 1.7, envMapIntensity: 1.35 }),
    };
    patch(cloth, 'cloth', (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uWind,uClock; varying vec3 vRest;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vRest=position;
          { // Loose fabric shivers in the airstream; cuffs and hems move most.
            float loose=smoothstep(.55,1.,position.y)*smoothstep(1.5,1.2,position.y)+smoothstep(.8,.25,position.y)*.8+smoothstep(.25,.6,abs(position.x))*.7;
            float w=sin(position.y*47.+uClock*39.+position.x*31.)*.5+sin(position.y*83.-uClock*61.+position.z*57.)*.32+sin(position.x*71.+uClock*48.)*.25;
            transformed+=objectNormal*w*loose*uWind*.0052;
          }`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRest; uniform float uFrost,uWet; float hsh(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}')
        .replace('#include <color_fragment>', `#include <color_fragment>
          diffuseColor.rgb*=mix(1.,.62,uWet);
          { // Snow caught in the weave: legs, seat, forearms.
            float n=hsh(floor(vRest*260.))*.55+hsh(floor(vRest*90.))*.45;
            float k=uFrost*(smoothstep(.75,.12,vRest.y)*.9+smoothstep(.35,.62,abs(vRest.x))*.35);
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.89,.94),smoothstep(1.-k*.55,1.05-k*.3,n)*.85);
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,roughnessFactor*.55,uWet);');
    });

    const scene = gltf.scene.clone(true);
    // SkinnedMesh.clone keeps the old skeleton: rebind by name.
    const bones = {};
    scene.traverse((o) => { if (o.isBone) bones[o.name.replace(/[_ ]/g, ' ')] = o; });
    const source = [];
    gltf.scene.traverse((o) => { if (o.isSkinnedMesh) source.push(o); });
    let i = 0;
    this.meshes = [];
    scene.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      const src = source[i++];
      o.bind(new THREE.Skeleton(src.skeleton.bones.map((x) => bones[x.name.replace(/[_ ]/g, ' ')]), src.skeleton.boneInverses), src.bindMatrix);
      o.material = this.materials[o.material.name.split('.')[0]] ?? cloth;
      o.castShadow = o.receiveShadow = true;
      o.frustumCulled = false;
      this.meshes.push(o);
    });
    // The export faces +z; body space faces -z.
    const turn = new THREE.Group();
    turn.rotation.y = Math.PI;
    turn.add(scene);
    this.group.add(turn);
    this.group.updateMatrixWorld(true);

    const inv = this.group.matrixWorld.clone().invert();
    this.bone = {}; this.restP = {}; this.restQ = {}; this.parent = {}; this.fingers = [];
    const all = Object.keys(bones).filter((k) => k.startsWith('Bip01 '));
    for (const key of all) {
      const short = key.slice(6), o = bones[key];
      this.bone[short] = o;
      const mat = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
      const p = new V(), q = new Q(), s = new V();
      mat.decompose(p, q, s);
      this.restP[short] = p; this.restQ[short] = q;
      this.D[short] = new Q(); this.P[short] = p.clone();
    }
    for (const key of all) {
      const short = key.slice(6), up = bones[key].parent;
      this.parent[short] = up?.isBone ? up.name.replace(/[_ ]/g, ' ').slice(6) : null;
    }
    const mat = new THREE.Matrix4().multiplyMatrices(inv, this.bone.Pelvis.parent.matrixWorld);
    this.baseInv = mat.clone().invert();
    this.baseQ = new Q().setFromRotationMatrix(mat).invert();
    this.scale = 1;

    // Bones in parent-first order.
    this.order = [];
    const visit = (o) => { for (const ch of o.children) if (ch.isBone) { const k = ch.name.replace(/[_ ]/g, ' ').slice(6); this.order.push(k); visit(ch); } };
    this.order.push('Pelvis'); visit(this.bone.Pelvis);

    this.limb = {};
    for (const side of ['L', 'R']) {
      this.limb['leg' + side] = this._limb(`${side} Thigh`, `${side} Calf`, `${side} Foot`, new V(0, 0, -1));
      this.limb['arm' + side] = this._limb(`${side} UpperArm`, `${side} Forearm`, `${side} Hand`, new V(0, -0.35, 1));
      this._hand(side);
    }
    const eye = this.restP.Head;
    this.eye = new V(0, 0.098, -0.09);   // from Head joint
    this.headTop = eye.y;
    return this;
  }

  _limb(up, low, end, pole) {
    const A = this.restP[up], B = this.restP[low], C = this.restP[end];
    return { up, low, end, l1: A.distanceTo(B), l2: B.distanceTo(C), d1: B.clone().sub(A).normalize(), d2: C.clone().sub(B).normalize(), pole };
  }

  _hand(side) {
    const base = (n) => this.restP[`${side} Finger${n}`];
    const wrist = this.restP[`${side} Hand`];
    const dir = base(2).clone().sub(wrist).normalize();
    const across = base(1).clone().sub(base(4) ?? base(3)).normalize();   // little finger → index
    across.addScaledVector(dir, -across.dot(dir)).normalize();
    this[`hand${side}`] = { dir, across };
    for (let n = 0; n < 5; n++) for (const seg of ['', '1', '2']) {
      const key = `${side} Finger${n}${seg}`;
      if (this.bone[key]) this.fingers.push({ key, side, n, seg: seg === '' ? 0 : +seg });
    }
    // Curl axis: positive closes the fist, whichever hand it is.
    const palm = new V().crossVectors(dir, across);
    const thumb = base(0).clone().sub(wrist);
    this[`hand${side}`].palm = palm.dot(thumb) > 0 ? palm : palm.negate();
    this[`hand${side}`].axis = new V().crossVectors(dir, this[`hand${side}`].palm).normalize();
    this[`hand${side}`].grip = base(2).clone().sub(wrist).multiplyScalar(0.92).addScaledVector(this[`hand${side}`].palm, 0.032);
  }

  /** Joint position implied by the parent chain as currently posed. */
  _fk(key) {
    const up = this.parent[key];
    return this.P[key].copy(this.restP[key]).sub(this.restP[up]).applyQuaternion(this.D[up]).add(this.P[up]);
  }

  /** Two-bone solve to a body-space target with a bend hint. Returns the joint's straightness. */
  reach(name, target, pole) {
    const L = this.limb[name], from = this._fk(L.up);
    const to = this._to ??= new V(), axis = this._axis ??= new V(), dir1 = this._d1 ??= new V(), dir2 = this._d2 ??= new V(), bend = this._bend ??= new V();
    to.copy(target).sub(from);
    const max = (L.l1 + L.l2) * 0.9985, dist = THREE.MathUtils.clamp(to.length(), Math.abs(L.l1 - L.l2) + 0.03, max);
    to.normalize();
    bend.copy(pole).addScaledVector(to, -pole.dot(to));
    if (bend.lengthSq() < 1e-6) bend.set(0, 0, name.startsWith('leg') ? -1 : 1).addScaledVector(to, -to.z * (name.startsWith('leg') ? -1 : 1));
    bend.normalize();
    const cos = THREE.MathUtils.clamp((L.l1 ** 2 + dist ** 2 - L.l2 ** 2) / (2 * L.l1 * dist), -1, 1), sin = Math.sqrt(1 - cos * cos);
    dir1.copy(to).multiplyScalar(cos).addScaledVector(bend, sin);
    const knee = this.P[L.low].copy(from).addScaledVector(dir1, L.l1);
    const end = this.P[L.end].copy(from).addScaledVector(to, dist);
    dir2.copy(end).sub(knee).normalize();
    // Hinge axis stays fixed to both segments so cloth never twists at the joint.
    axis.crossVectors(dir1, bend).normalize();
    const restAxis = this._ra ??= new V();
    restAxis.crossVectors(L.d1, L.pole).normalize();
    carry(this.D[L.up], L.d1, restAxis, dir1, axis);
    carry(this.D[L.low], L.d2, restAxis, dir2, axis);
    return dist / max;
  }

  /** Close the hand around a rod: `rod` is the direction leaving the thumb side. */
  gripRod(side, rod, along) {
    const h = this[`hand${side}`];
    carry(this.D[`${side} Hand`], h.across, h.dir, rod, along);
  }

  /** Hand as a flat paddle: fingers along `dir`, palm facing `palm`. */
  aimHand(side, dir, palm) {
    const h = this[`hand${side}`];
    carry(this.D[`${side} Hand`], h.dir, h.palm, dir, palm);
  }

  /** curl 0 = relaxed open, 1 = fist. */
  curl(side, amount, thumb = amount) {
    const h = this[`hand${side}`], hand = this.D[`${side} Hand`];
    for (const j of this.fingers) {
      if (j.side !== side) continue;
      const k = j.n === 0 ? thumb * [0.15, 0.5, 0.6][j.seg] : amount * [1.15, 2.55, 3.35][j.seg] + (4 - j.n) * 0.0 + (1 - amount) * j.n * 0.03;
      q1.setFromAxisAngle(h.axis, k);
      if (j.n === 0) q1.multiply(q2.setFromAxisAngle(h.dir, (side === 'L' ? -1 : 1) * thumb * 0.55));
      this.D[j.key].copy(hand).multiply(q1);
    }
  }

  torso(hips, hipQ, chestQ, headQ) {
    this.P.Pelvis.copy(hips);
    this.D.Pelvis.copy(hipQ);
    this.D.Spine.copy(hipQ);
    this.D.Spine1.copy(hipQ).slerp(chestQ, 0.42);
    this.D.Spine2.copy(hipQ).slerp(chestQ, 0.82);
    this.D.Neck.copy(chestQ);
    this.D.Head.copy(headQ);
    for (const k of ['Spine', 'Spine1', 'Spine2', 'Neck', 'Head']) this._fk(k);
    for (const s of ['L', 'R']) { this.D[`${s} Clavicle`].copy(chestQ); this._fk(`${s} Clavicle`); }
  }

  /** Let the shoulder girdle follow the hand a little: +up, +forward (radians). */
  shoulder(side, up, forward) {
    const s = side === 'L' ? -1 : 1, D = this.D[`${side} Clavicle`];
    D.copy(this.D.Neck).multiply(q1.setFromAxisAngle(Z, s * up)).multiply(q2.setFromAxisAngle(Y, s * forward));
  }

  foot(side, quat, toe = 0) {
    this.D[`${side} Foot`].copy(quat);
    this.D[`${side} Toe0`].copy(quat).multiply(q1.setFromAxisAngle(X, toe));
  }

  /** Write the solved pose into the skeleton. */
  apply() {
    for (const key of this.order) {
      const o = this.bone[key], up = this.parent[key];
      const qm = (this._qm ??= {})[key] ??= new Q();
      qm.copy(this.D[key]).multiply(this.restQ[key]);
      if (key === 'Pelvis') {
        o.position.copy(this.P.Pelvis).applyMatrix4(this.baseInv);
        o.quaternion.copy(this.baseQ).multiply(qm);
      } else o.quaternion.copy(this._qm[up]).invert().multiply(qm);
    }
  }

  headVisible(on) {
    for (const m of this.meshes) if (['head', 'helmet', 'rubber', 'strap', 'lens'].includes(Object.keys(this.materials).find((k) => this.materials[k] === m.material))) m.visible = on;
  }
}

export { BONES };
