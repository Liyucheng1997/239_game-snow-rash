import { outfit } from './outfit.js';
import * as THREE from 'three';

// 山地车手的分段关节骨架（滑雪和滑板的真人骨架在 src/real/human.js）
const L1 = 0.40;            // 大腿
const L2 = 0.38;            // 小腿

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
