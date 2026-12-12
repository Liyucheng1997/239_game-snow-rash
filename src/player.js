import { outfit, makeBoot, deckFinish } from './outfit.js';
import * as THREE from 'three';

// ============================================================
//  滑雪者：分段关节 + 两骨腿部 IK + 姿态状态机
//  层级：
//  root(位置/航向) → tilt(贴合坡面) → pivot(雪板/身体整体偏转，滑动转向)
//     ├ stance(雪板 + 雪靴；空中可整体抬起)
//     └ lean(全身内倾，支点在雪面) → body(站姿朝向) → pelvis
//           ├ thighL/R → shinL/R   (IK 解算，脚踝钉在雪靴上)
//           └ spine → chest → head / shoulderL/R → upperArm → forearm → hand(+雪杖)
// ============================================================

const L1 = 0.40;            // 大腿
const L2 = 0.38;            // 小腿（膝盖到靴口）
const HIP_STAND = 0.93;     // 放松站立髋高

const SCHEMES = {
  ski: {
    jacket: 0xff481c, panel: 0x202c40, pants: 0x303f58, helmet: 0xf3f5f8,
    lens: 0xff5221, gloves: 0x1a1d24, boots: 0x161a21, accent: 0xffba24,
    top: 0xff621d, base: 0x101216, pole: 0x273446,
  },
  board: {
    jacket: 0x18cdbf, panel: 0x212643, pants: 0x49365f, helmet: 0x1a1d24,
    lens: 0x1cdcff, gloves: 0x2a2e3a, boots: 0x262a33, accent: 0xf4a62a,
    top: 0x652ee2, base: 0x101216, pole: 0x273446,
  },
};

function std(color, roughness = 0.8, metalness = 0, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}
function mesh(geo, material) {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = true;
  return m;
}
// ---------- 雪板扫掠几何（带侧切、翘头、拱形） ----------
function sweep(samples, thick, mats) {
  const n = samples.length;
  const pos = [], uv = [];
  const idx = [];
  const strips = [
    (s) => [[-s.hw, s.y + thick, s.z], [s.hw, s.y + thick, s.z]],
    (s) => [[s.hw, s.y, s.z], [-s.hw, s.y, s.z]],
    (s) => [[-s.hw, s.y, s.z], [-s.hw, s.y + thick, s.z]],
    (s) => [[s.hw, s.y + thick, s.z], [s.hw, s.y, s.z]],
  ];
  let base = 0;
  const starts = [];
  for (let st = 0; st < 4; st++) {
    starts.push(idx.length);
    for (let i = 0; i < n; i++) {
      const [a, b] = strips[st](samples[i]);
      pos.push(...a, ...b);
      const v = 1-i/(n-1);
      uv.push(0,v,1,v);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    base += n * 2;
  }
  // Close the vertical end caps at the tip and tail.
  for (const k of [0,2*(n-1)]) {
    const a=k, b=k+1, c=2*n+k, d=c+1;
    if (k===0) idx.push(a,b,c,a,c,d);
    else idx.push(a,c,b,a,d,c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(idx);
  geo.addGroup(0, starts[1], 0);
  geo.addGroup(starts[1], idx.length - starts[1], 1);
  geo.computeVertexNormals();
  return mesh(geo, mats);
}

function roundEnd(hw, d, r) {
  if (d >= r) return hw;
  const k = 1 - d / r;
  return hw * Math.sqrt(Math.max(0, 1 - k * k));
}

function skiSamples(L = 1.72) {
  const out = [];
  const N = 48;
  for (let i = 0; i < N; i++) {
    const z = -L / 2 + (i / (N - 1)) * L;
    const u = z / (L / 2);
    let hw = 0.05 + (u < 0 ? 0.018 : 0.011) * u * u;
    const dTip = z + L / 2, dTail = L / 2 - z;
    hw = roundEnd(hw, dTip, 0.17);
    hw = roundEnd(hw, dTail, 0.05);
    let y = (1 - u * u) * 0.006;
    if (dTip < 0.34) { const k = 1 - dTip / 0.34; y += k * k * 0.085; }
    if (dTail < 0.12) { const k = 1 - dTail / 0.12; y += k * k * 0.02; }
    out.push({ z, y, hw: Math.max(hw, 0.003) });
  }
  return out;
}

function boardSamples(L = 1.54) {
  const out = [];
  const N = 56;
  for (let i = 0; i < N; i++) {
    const z = -L / 2 + (i / (N - 1)) * L;
    const u = z / (L / 2);
    let hw = 0.123 + 0.024 * u * u;
    const dTip = z + L / 2, dTail = L / 2 - z;
    hw = roundEnd(hw, dTip, 0.24);
    hw = roundEnd(hw, dTail, 0.22);
    let y = (1 - u * u) * 0.005;
    if (dTip < 0.34) { const k = 1 - dTip / 0.34; y += k * k * 0.06; }
    if (dTail < 0.3) { const k = 1 - dTail / 0.3; y += k * k * 0.05; }
    out.push({ z, y, hw: Math.max(hw, 0.003) });
  }
  return out;
}

// ---------- 单支双板（含固定器、雪靴） ----------
function makeSki(C) {
  const g = new THREE.Group();
  const th = 0.014;
  const s = skiSamples();
  g.add(sweep(s,th,[deckFinish(C,false),std(C.base,0.5,0.2)]));
  // 固定器
  const dark = std(0x1c1f26, 0.5, 0.2);
  const plate = mesh(new THREE.BoxGeometry(0.07, 0.012, 0.36), dark);
  plate.position.set(0, th + 0.006, 0.02);
  const toe = mesh(new THREE.BoxGeometry(0.096, 0.037, 0.059), dark);
  toe.position.set(0, th + 0.025, -0.169);
  const heel = mesh(new THREE.BoxGeometry(0.085, 0.07, 0.075), std(C.accent, 0.45, 0.2));
  heel.position.set(0, th + 0.045, 0.165);
  g.add(plate, toe, heel);
  const boot = makeBoot(C, false);
  boot.position.set(0, th + 0.012, 0);
  g.add(boot);
  g.userData.anchor = boot.userData.anchor;
  return g;
}

// ---------- 单板（含两个固定器、雪靴） ----------
function makeSnowboard(C) {
  const g = new THREE.Group();
  const th = 0.014;
  const s = boardSamples();
  g.add(sweep(s,th,[deckFinish(C,true),std(C.base,0.5,0.2)]));
  const anchors = [];
  const dark = std(0x1c1f26, 0.55, 0.15);
  const acc = std(C.accent, 0.5, 0.1);
  // 前脚 +18°（朝板头），后脚 -6°
  for (const [z, ang] of [[-0.29, 0.31], [0.29, -0.1]]) {
    const b = new THREE.Group();
    b.position.set(0, th, z);
    b.rotation.y = -Math.PI / 2 + ang;
    const plate = mesh(new THREE.BoxGeometry(0.17, 0.014, 0.27), dark);
    plate.position.y = 0.007;
    const high = mesh(new THREE.BoxGeometry(0.14, 0.2, 0.018), dark);
    high.position.set(0, 0.13, 0.13);
    high.rotation.x = -0.28;
    const strapA = mesh(new THREE.TorusGeometry(0.07, 0.013, 6, 14, Math.PI), acc);
    strapA.position.set(0, 0.085, 0.03);
    const strapT = mesh(new THREE.TorusGeometry(0.058, 0.011, 6, 14, Math.PI), acc);
    strapT.position.set(0, 0.06, -0.075);
    strapT.rotation.x = 0.5;
    const boot = makeBoot(C, true);
    boot.position.y = 0.014;
    b.add(plate, high, strapA, strapT, boot);
    g.add(b);
    anchors.push(boot.userData.anchor);
  }
  g.userData.anchors = anchors;
  return g;
}

// ---------- 雪杖 ----------
function makePole(C) {
  const g = new THREE.Group();
  const L = 1.15;
  const shaft = mesh(new THREE.CylinderGeometry(0.009, 0.007, L, 8), std(C.pole, 0.35, 0.7));
  shaft.position.y = -L / 2 + 0.06;
  const grip = mesh(new THREE.CylinderGeometry(0.02, 0.017, 0.13, 8), std(0x1c1f26, 0.7));
  grip.position.y = 0.0;
  const basket = mesh(new THREE.TorusGeometry(0.04, 0.008, 6, 12), std(0x1c1f26, 0.7));
  basket.rotation.x = Math.PI / 2;
  basket.position.y = -L + 0.13;
  const tip = mesh(new THREE.ConeGeometry(0.008, 0.06, 6), std(0x777d88, 0.4, 0.8));
  tip.position.y = -L + 0.04;
  tip.rotation.x = Math.PI;
  g.add(shaft, grip, basket, tip);
  return g;
}

// 两骨 IK：thigh 的父坐标系中，把小腿末端放到 target，膝盖朝 hint 方向弯
const _d = new THREE.Vector3(), _axis = new THREE.Vector3(), _td = new THREE.Vector3();
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3();
const _m = new THREE.Matrix4();
export function solveChain(thigh, shin, target, hint, lengthA, lengthB) {
  _d.copy(target).sub(thigh.position);
  let dist = _d.length();
  const maxD = (lengthA + lengthB) * 0.995, minD = Math.abs(lengthA - lengthB) + 0.02;
  dist = THREE.MathUtils.clamp(dist, minD, maxD);
  _d.normalize();
  const cosA = THREE.MathUtils.clamp((lengthA * lengthA + dist * dist - lengthB * lengthB) / (2 * lengthA * dist), -1, 1);
  const cosB = THREE.MathUtils.clamp((lengthA * lengthA + lengthB * lengthB - dist * dist) / (2 * lengthA * lengthB), -1, 1);
  const A = Math.acos(cosA), B = Math.acos(cosB);
  _axis.crossVectors(_d, hint);
  if (_axis.lengthSq() < 1e-6) _axis.set(1, 0, 0); else _axis.normalize();
  _td.copy(_d).applyAxisAngle(_axis, A);
  _by.copy(_td).negate();
  _bx.copy(_axis);
  _bz.crossVectors(_bx, _by).normalize();
  _m.makeBasis(_bx, _by, _bz);
  thigh.quaternion.setFromRotationMatrix(_m);
  shin.rotation.set(-(Math.PI - B), 0, 0);
}

const _up = new THREE.Vector3(0, 1, 0);
const _nLocal = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _hint = new THREE.Vector3();
const _t = new THREE.Vector3();
const _arm = new THREE.Quaternion();

export function buildBody(rider,C) {
    const bone = (parent, x, y, z = 0) => {
      const group = new THREE.Group();
      group.position.set(x,y,z);
      parent.add(group);
      return group;
    };
    rider.spine = bone(rider.pelvis, 0, 0.02);
    rider.chest = bone(rider.spine, 0, 0);
    rider.head = bone(rider.chest, 0, 0.6, -0.035);
    for (const side of ['L','R']) {
      const s = side === 'L' ? -1 : 1;
      const thigh = rider['thigh'+side] = bone(rider.pelvis, s*0.107, -0.06);
      rider['shin'+side] = bone(thigh, 0, -L1);
      const upper = rider['upper'+side] = bone(rider.chest, s*0.212, 0.428);
      const fore = rider['fore'+side] = bone(upper, 0, -0.28);
      rider['hand'+side] = bone(fore, 0, -0.26);
    }
    rider.flex = outfit(rider,C,L1,L2);
}

export class Player {
  constructor(scene, mode) {
    this.mode = mode;
    this.isSki = mode === 'ski';
    const C = (this.C = SCHEMES[mode]);

    this.root = new THREE.Group();
    this.tilt = new THREE.Group();
    this.pivot = new THREE.Group();
    this.stance = new THREE.Group();
    this.lean = new THREE.Group();
    this.body = new THREE.Group();
    this.pelvis = new THREE.Group();
    this.root.add(this.tilt);
    this.tilt.add(this.pivot);
    this.pivot.add(this.stance, this.lean);
    this.lean.add(this.body);
    this.body.add(this.pelvis);
    scene.add(this.root);

    if (!this.isSki) this.body.rotation.y = -(Math.PI / 2 - 0.35);

    this._buildGear(C);
    this._buildBody(C);
    // Diffuse contact underneath the edge, including in the shadow of a tree.
    this.contact = new THREE.Group();
    this.pivot.add(this.contact);
    const shadow = new THREE.ShaderMaterial({
      transparent:true, depthWrite:false,
      vertexShader:`
        varying vec2 q;
        void main(){
          q=uv*2.-1.;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec2 q;
        void main(){
          float alpha = exp(-q.x*q.x*6.) * (1.-smoothstep(.42,1.,abs(q.y)));
          gl_FragColor=vec4(.05,.13,.24,.46*alpha);
        }`
    });
    this.contacts = (this.isSki ? [-1,1] : [0]).map(()=>{
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(this.isSki?0.34:0.61,1.94).rotateX(-Math.PI/2),shadow);
      this.contact.add(plane);
      return plane;
    });

    this.reset();
  }

  reset() {
    this.pivot.rotation.set(0,0,0);
    this.pivot.position.set(0,0,0);
    this.root.rotation.set(0,0,0);
    this.tilt.quaternion.identity();
    // 姿态当前值（全部数值化便于插值）
    this.cur = this._pose();
    this.plantL = 0; this.plantR = 0;
    this.plantTimerL = 0; this.plantTimerR = 0;
    this.prevSteer = 0;
    this.absorb = 0; this.absorbV = 0;
    this.time = 0;
    this.airT = 0;
    this._applyPose(this.cur);
  }

  // ---------------- 装备 ----------------
  _buildGear(C) {
    if (this.isSki) {
      this.skiL = makeSki(C); this.skiR = makeSki(C);
      this.skiL.position.x = -0.17; this.skiR.position.x = 0.17;
      this.stance.add(this.skiL, this.skiR);
      this.anchors = [this.skiL.userData.anchor, this.skiR.userData.anchor];
    } else {
      this.board = makeSnowboard(C);
      this.stance.add(this.board);
      this.anchors = this.board.userData.anchors;
    }
  }

  // ---------------- 身体 ----------------
  _buildBody(C) {
    buildBody(this,C);
    if (this.isSki) {
      this.poleL = makePole(C); this.poleR = makePole(C);
      this.poleL.position.y = -0.02; this.poleR.position.y = -0.02;
      this.handL.add(this.poleL); this.handR.add(this.poleR);
    }
  }

  // ---------------- 姿态目标 ----------------
  _pose() {
    // 默认：放松滑行
    const p = {
      hipY: HIP_STAND, hipX: 0, hipZ: 0,
      lean: 0, pivotYaw: 0, stanceY: 0,
      spineX: 0.25, spineY: 0, spineZ: 0, headX: -0.15, headY: 0,
      uLx: 0.55, uLz: -0.3, uLy: 0, fLx: 0.55,
      uRx: 0.55, uRz: 0.3, uRy: 0, fRx: 0.55,
      poleX: -0.45,
      skiLz: 0, skiRz: 0, skiLyaw: 0, skiRyaw: 0, skiLroll: 0, skiRroll: 0, skiLx: -0.17, skiRx: 0.17, skiPitch: 0,
      boardRoll: 0, boardPitch: 0,
      kneeX: 0, kneeIn: 0,
    };
    if (!this.isSki) {
      // 单板基础站姿：前手指向板头，后手放松，头看向前进方向
      Object.assign(p, {
        hipY: HIP_STAND - 0.15, spineX: 0.2, spineY: 0.35, headY: 0.7, headX: -0.1,
        uLx: 0.15, uLz: -0.95, uLy: 0.2, fLx: 0.35,
        uRx: 0.2, uRz: 0.55, uRy: 0, fRx: 0.45,
      });
    }
    return p;
  }

  // steer -1..1；brake 0/1；tuck 0/1；air bool；speed01 0..1
  _target(steer, brake, tuck, air, speed01) {
    const p = this._pose();
    const isSki = this.isSki;
    const a = Math.abs(steer);
    const sgn = Math.sign(steer);
    // 内倾角：速度越快倾角越大
    const incl = steer * (0.32 + 0.49 * speed01);
    const carve = 0.35 + 0.65 * speed01;   // 高速走刃，低速搓雪

    if (isSki) {
      p.hipY = HIP_STAND - 0.06 * speed01 - a * 0.08;
      p.lean = incl;
      p.pivotYaw = steer * 0.22 * (1 - carve * 0.6);       // 板子比速度方向多转一点（搓雪）
      p.spineZ = -incl * 0.55;                              // 上身反向 → 肩膀保持水平（角度平衡）
      p.spineY = -steer * 0.3;                              // 上身面向落线（反拧）
      p.hipX = -steer * 0.045;
      p.hipZ = 0.105 + speed01 * 0.046 + a * 0.044;
      p.skiLroll = incl * 1.15; p.skiRroll = incl * 1.15;   // 立刃
      p.skiLz = -0.12 * Math.max(0, steer); p.skiRz = -0.12 * Math.max(0, -steer); // 内侧板领先
      p.spineX = 0.39 + 0.23 * speed01 + a * 0.09;
      p.headX = -p.spineX*0.72; p.headY = steer*0.42;
      p.kneeX = -steer * 0.5;
      // 手：前伸，内侧手略高
      p.uLx = p.spineX - 0.21 - steer*0.22; p.uRx = p.spineX - 0.21 + steer*0.22;
      p.uLz = -0.44 - a*0.32; p.uRz = 0.44 + a*0.32;
      p.fLx = 1.08; p.fRx = 1.08;
      p.poleX = -0.5;

      if (brake) {
        // 犁式刹车：板尾张开、板头靠拢、内刃立起，身体直立、手前伸
        const w = 0.225;
        p.skiLyaw = -w; p.skiRyaw = w;
        p.skiLx = -0.24; p.skiRx = 0.24;
        p.skiLroll = -0.22 + incl * 0.5; p.skiRroll = 0.22 + incl * 0.5;
        p.hipY = HIP_STAND - 0.16;
        p.hipZ = 0.19;
        p.spineX = 0.28; p.lean = incl * 0.5; p.pivotYaw = steer * 0.12;
        p.uLx = 0.85; p.uRx = 0.85; p.uLz = -0.4; p.uRz = 0.4; p.fLx = 0.3; p.fRx = 0.3;
        p.poleX = -0.9;
        p.kneeIn = 0.4; // 双膝内扣
      }
      if (tuck && !brake) {
        // tuck：深蹲、上身水平、雪杖夹在腋下向后
        p.hipY = HIP_STAND - 0.22;
        p.hipZ = 0.205;
        p.spineX = 0.89; p.headX = -0.79;
        p.spineZ = -incl * 0.3;
        p.uLx = 1.38; p.uRx = 1.38; p.uLz = -0.29; p.uRz = 0.29; p.fLx = 1.43; p.fRx = 1.43;
        p.poleX = -1.45;
        p.skiLx = -0.13; p.skiRx = 0.13;
        p.pivotYaw = steer * 0.08;
      }
      if (air) {
        // 空中：收腿抬板、板头微翘、双臂展开找平衡
        p.stanceY = 0.12;
        p.skiPitch = 0.18;
        p.hipY = 0.775; p.hipZ = 0.157;
        p.lean = incl * 0.3; p.pivotYaw = 0;
        p.spineX = 0.35; p.spineZ = 0; p.spineY = 0;
        p.uLx = 0.25; p.uRx = 0.25; p.uLz = -1.11 - steer*0.28; p.uRz = 0.89 - steer*0.32; p.fLx = 0.35; p.fRx = 0.35;
        p.poleX = -1.11;
        p.skiLx=-0.205; p.skiRx=0.205;
        p.skiLyaw=0.085; p.skiRyaw=-0.085;
        p.skiLroll = 0; p.skiRroll = 0; p.skiLz = 0; p.skiRz = 0;
      }
    } else {
      // ---------- 单板 ----------
      // steer>0 左转 = 后刃（脚跟侧）；steer<0 右转 = 前刃（脚尖侧）
      const heel = Math.max(0, steer), toe = Math.max(0, -steer);
      p.lean = incl*0.78;
      p.boardRoll = incl * 1.2;
      p.pivotYaw = steer * 0.32 * (1 - carve * 0.5);
      p.hipY = HIP_STAND - 0.035 - a * 0.115 - heel * 0.052;
      p.hipZ = 0.115 + heel * 0.065 - toe * 0.10;       // 后刃坐髋在脚跟上，前刃髋压向脚尖
      p.hipX = 0.0;
      p.spineX = 0.2 + toe * 0.35 + heel * 0.05;   // 前刃上身前压，后刃上身直立平衡
      p.spineZ = -incl * 0.4;
      p.spineY = 0.35 + heel * 0.15 - toe * 0.2;   // 后刃肩膀更开，前刃略反拧
      p.headY = 0.7;
      p.headX = -0.1 - toe * 0.2;
      p.uLx = 0.15 + toe * 0.25; p.uLz = -0.95 - heel * 0.25; p.uLy = 0.2;
      p.uRx = 0.2 + heel * 0.35; p.uRz = 0.55 + toe * 0.3;
      p.fLx = 0.35; p.fRx = 0.45;
      p.kneeX = 0;

      if (brake) {
        // 横板后刃刹车
        p.pivotYaw = 1.18;
        p.lean = 0.24;
        p.boardRoll = 0.32;
        p.hipY = 0.74; p.hipZ = 0.175;
        p.spineX = 0.5; p.spineY = 0.1; p.spineZ = -0.12; p.headY = 0.2;
        p.uLx = 0.4; p.uLz = -0.9; p.uRx = 0.4; p.uRz = 0.9;
      }
      if (tuck && !brake) {
        p.hipY = HIP_STAND - 0.22;
        p.spineX = 0.75; p.headX = -0.5;
        p.uLx = 0.55; p.uLz = -0.4; p.uRx = 0.55; p.uRz = 0.35; p.fLx = 0.9; p.fRx = 0.9;
      }
      if (air) {
        // Indy 抓板：收膝抬板，后手（右手）向下抓板前刃，前手举起
        p.stanceY = 0.225;
        p.kneeX = 0.52;
        p.boardPitch = 0.26;
        p.hipY = 0.725; p.hipZ = 0.248;
        p.lean = -0.025; p.pivotYaw = -0.52;
        p.spineX = 1.06; p.spineZ = -0.48; p.spineY = 0.12; p.headX = -0.72;
        p.uLx = -0.58; p.uLz = -1.11; p.fLx = 0.3;
        p.uRx = 0.52; p.uRz = -0.48; p.fRx = 0.42;
        p.boardRoll = 0.37;
      }
    }
    return p;
  }

  _applyPose(p) {
    const plantL = this.plantL, plantR = this.plantR;
    this.lean.rotation.z = p.lean;
    this.pivot.rotation.y = p.pivotYaw;
    this.stance.position.y = p.stanceY;

    this.pelvis.position.set(p.hipX, p.hipY - this.absorb * 0.2, p.hipZ);
    this.spine.rotation.set(-p.spineX - this.absorb * 0.25, p.spineY, p.spineZ, 'YZX');
    this.head.rotation.set(-p.headX + this.absorb * 0.2, p.headY, -p.lean * 0.22, 'YXZ');

    // 手臂（点杖时内侧手前推、杖尖下落）
    this.upperL.rotation.set(p.uLx + plantL * 0.9, p.uLy, p.uLz + plantL * 0.15);
    this.foreL.rotation.set(p.fLx - plantL * 0.3, 0, 0);
    this.upperR.rotation.set(p.uRx + plantR * 0.9, p.uRy, p.uRz - plantR * 0.15);
    this.foreR.rotation.set(p.fRx - plantR * 0.3, 0, 0);

    if (this.isSki) {
      // Aim from the actual grip in the slope frame, including shoulder yaw.
      this.pivot.updateWorldMatrix(true,false);
      for (const [pole, side, plant] of [[this.poleL,-1,plantL],[this.poleR,1,plantR]]) {
        pole.getWorldPosition(_t);
        this.pivot.worldToLocal(_t);
        const down = Math.min(0.99, Math.max(0.04, _t.y/1.12));
        const pitch = Math.min(p.poleX*(1-plant), -Math.acos(down));
        _hint.set(side * (0.18 + Math.abs(p.lean)*0.45), -Math.cos(pitch), -Math.sin(pitch)).normalize();
        _hint.applyQuaternion(this.pivot.getWorldQuaternion(_q));
        _hint.applyQuaternion(pole.parent.getWorldQuaternion(_q).invert());
        pole.quaternion.setFromUnitVectors(_d.set(0,-1,0), _hint);
      }
      this.skiL.position.set(p.skiLx, 0.054*Math.abs(Math.sin(p.skiLroll)), p.skiLz);
      this.skiR.position.set(p.skiRx, 0.054*Math.abs(Math.sin(p.skiRroll)), p.skiRz);
      this.skiL.rotation.set(p.skiPitch, p.skiLyaw, p.skiLroll);
      this.skiR.rotation.set(p.skiPitch, p.skiRyaw, p.skiRroll);
    } else {
      this.board.position.y = 0.125*Math.abs(Math.sin(p.boardRoll));
      this.board.rotation.set(p.boardPitch, 0, p.boardRoll);
    }

    if (this.isSki) {
      this.contacts[0].position.set(p.skiLx,0.012,p.skiLz);
      this.contacts[1].position.set(p.skiRx,0.012,p.skiRz);
      this.contacts[0].rotation.y=p.skiLyaw;
      this.contacts[1].rotation.y=p.skiRyaw;
    } else {
      this.contacts[0].position.set(-0.115*Math.sin(p.boardRoll),0.012,0);
    }

    // ---- 腿部 IK ----
    this.pelvis.updateWorldMatrix(true,false);
    for (const [thigh, shin, anchor, sx] of [[this.thighL, this.shinL, this.anchors[0], -1], [this.thighR, this.shinR, this.anchors[1], 1]]) {
      anchor.getWorldPosition(_t);
      this.pelvis.worldToLocal(_t);
      // 双板：膝盖随转向内压 / 刹车时内扣；单板：膝盖朝身体前方并略向外
      if (this.isSki) _hint.set(p.kneeX - sx * p.kneeIn, 0, -1).normalize();
      else _hint.set(sx * (0.32+p.kneeX), 0, -1).normalize();
      solveChain(thigh, shin, _t, _hint,L1,L2);
    }
    if (!this.isSki && p.stanceY > 0.02) {
      // Indy: the trailing mitten follows a point between the bindings.
      // Ease into the constraint as the board comes up to meet the hand.
      const weight = THREE.MathUtils.smoothstep(p.stanceY,0.02,0.196);
      this.board.localToWorld(_t.set(0.144,0.053,-0.006));
      this.chest.worldToLocal(_t);
      _hint.set(-0.2,0,-1);
      _arm.copy(this.upperR.quaternion);
      const oldBend = this.foreR.rotation.x;
      solveChain(this.upperR,this.foreR,_t,_hint,0.28,0.26);
      this.upperR.quaternion.slerp(_arm,1-weight);
      this.foreR.rotation.x = THREE.MathUtils.lerp(oldBend,this.foreR.rotation.x,weight);
    }
    this.flex();
  }

  // 触发点杖（side: -1 左 / 1 右）
  plant(side) {
    if (side < 0) this.plantTimerL = 0.42; else this.plantTimerR = 0.42;
  }

  // 落地缓冲
  land(strength = 1) {
    this.absorbV += 10 * strength;
  }

  /**
   * @param {object} s  { steer, brake, tuck, air, speed01, normal(世界系坡面法线或 null), heading, dt }
   */
  update(s) {
    const dt = s.dt;
    this.time += dt;

    // 换弯点杖：转向从 0/反向切换到新方向，且有一定速度
    if (this.isSki && s.speed01 > 0.12 && !s.air && !s.tuck) {
      if (Math.abs(s.steer)>0.16 && Math.sign(s.steer) !== Math.sign(this.prevSteer)) this.plant(s.steer > 0 ? -1 : 1);
    }
    this.prevSteer = Math.abs(s.steer)>0.16 ? s.steer : 0;
    for (const side of ['L', 'R']) {
      const key = 'plantTimer' + side;
      if (this[key] > 0) {
        this[key] = Math.max(0, this[key] - dt);
        this['plant' + side] = Math.sin(Math.PI * (1 - this[key] / 0.42));
      } else this['plant' + side] = 0;
    }

    // 落地缓冲弹簧
    const k = 90, c = 12;
    this.absorbV += (-k * this.absorb - c * this.absorbV) * dt;
    this.absorb = Math.max(0, this.absorb + this.absorbV * dt);
    if (this.absorb === 0 && this.absorbV < 0) this.absorbV = 0;

    this.airT = s.air ? this.airT + dt : 0;

    // 目标姿态 + 平滑
    const tgt = this._target(s.steer, s.brake, s.tuck, s.air, s.speed01);
    if (!s.air && !s.brake && s.slip !== undefined) tgt.pivotYaw = s.slip;
    if (s.air) {
      // Extend legs before touchdown.
      const reach = THREE.MathUtils.smoothstep(s.landing ?? 0, 0, 1);
      const tweak = s.steer * (1-reach);
      tgt.pivotYaw = tgt.pivotYaw*(1-reach) + tweak * (this.isSki ? 0.91 : 0.85);
      tgt.spineY -= tweak * (this.isSki ? 0.52 : 0.16);
      tgt.headY -= tweak * 0.36;
      tgt.lean += tweak*(this.isSki ? 0.17 : 0.055);
      tgt.stanceY *= 1-reach;
      tgt.skiPitch *= 1-reach;
      tgt.boardPitch *= 1-reach;
      tgt.hipY += reach * 0.14;
      tgt.boardRoll *= 1-reach;
      if (!this.isSki) {
        tgt.spineZ *= 1-reach;
        tgt.spineX -= reach*0.68;
        tgt.headX += reach*0.52;
      }
    }
    const rate = s.air ? 14 : 16;
    const kk = 1 - Math.exp(-rate * dt);
    for (const key in tgt) this.cur[key] += (tgt[key] - this.cur[key]) * kk;

    // 呼吸 / 微颤（速度感）
    const p = this.cur;
    if (!s.air) {
      p.stanceY = p.skiPitch = p.boardPitch = 0;
      p.hipY += Math.sin(this.time * 17) * s.speed01 * 0.009 * kk;
    }

    // 贴合坡面
    if (s.normal && (!s.air || s.landing>0.1)) {
      _nLocal.copy(s.normal).applyAxisAngle(_up, -s.heading);
      _q.setFromUnitVectors(_up, _nLocal);
      this.tilt.quaternion.slerp(_q, s.air ? 1 - Math.exp(-14*dt) : 1);
    } else {
      _q.identity();
      // 空中：轻微前倾/后仰随滞空时间
      _q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.sin(this.airT * 3) * 0.06);
      this.tilt.quaternion.slerp(_q, 1 - Math.pow(0.02, dt));
    }

    this.lean.position.y = 0;
    this.contact.visible = !s.air;
    this._applyPose(p);
  }

  // 摔倒：整体翻滚 + 四肢甩动
  tumble(t) {
    // Keep feet and equipment attached as the whole rig rolls onto its side.
    const roll = THREE.MathUtils.smootherstep(t,0,0.86);
    this.contact.visible=false;
    this.pivot.rotation.z = roll*1.52;
    this.pivot.rotation.y = Math.sin(t*3.4)*0.94;
    this.pivot.position.y = Math.sin(t*Math.PI)*0.62 + roll*0.31;
    this.upperL.rotation.z = -0.48 - 0.64*Math.sin(t*Math.PI);
    this.upperR.rotation.z = 0.53 + 0.78*Math.sin(t*Math.PI);
    this.flex();
  }
}
