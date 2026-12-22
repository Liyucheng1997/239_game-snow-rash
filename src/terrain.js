import * as THREE from 'three';

// ---- 坡面参数 ----
export const SLOPE = 0.30;        // 整体坡度（下坡方向为 -Z）
export const PISTE_HALF = 26;     // 雪道平滑区半宽
export const CHUNK_LEN = 90;      // 每段地形长度
export const CHUNK_W = 360;       // 地形宽度
export const NUM_CHUNKS = 9;

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// 地形高度（解析函数，物理与网格共用同一来源）
export function groundY(x, z) {
  // A level launch shelf above the trail doubles as the equipment preview.
  let y = z * SLOPE;
  if (z > 0) y = SLOPE * (z < 12 ? z - z*z/24 : 6);
  const ax = Math.abs(x);
  // 大起伏：雪道中心平缓，两侧更明显
  let b =
    Math.sin(x * 0.043 + z * 0.021) * Math.sin(z * 0.017 + 1.7) * 1.15 +
    Math.sin(x * 0.11 + 2.0 + z * 0.043) * 0.42 +
    Math.sin(z * 0.055 + x * 0.021) * 0.5;
  const off = smoothstep(PISTE_HALF * 0.55, PISTE_HALF * 1.7, ax);
  b *= 0.3 + 0.7 * off;
  // 野雪区蘑菇包
  b += Math.sin(x * 0.37 + z * 0.11) * Math.sin(z * 0.31 - x * 0.07) * 0.32 * off;
  y += b;
  // 轻微的沟槽让玩家自然回到雪道中央
  y += x * x * 0.0025;
  y += smoothstep(19,80,ax) * (4.7*Math.sin(x*0.063+z*0.051)+2.4*Math.cos(x*0.125-z*0.09));
  // 雪道边缘压雪机推出的雪坎
  const berm = ax - (PISTE_HALF + 3);
  y += Math.exp(-berm * berm / 6) * 0.35;
  // 两侧雪坡抬升，形成山谷感
  const e = smoothstep(36, 160, ax);
  y += e * e * 24;
  return y;
}

export function groundNormal(x, z, out = new THREE.Vector3()) {
  const e = 0.6;
  const dx = (groundY(x + e, z) - groundY(x - e, z)) / (2 * e);
  const dz = (groundY(x, z + e) - groundY(x, z - e)) / (2 * e);
  return out.set(-dx, 1, -dz).normalize();
}

// ---- 无尽地形块管理 ----
export class Terrain {
  constructor(scene, material) {
    this.scene = scene;
    this.material = material?.isMaterial ? material : new THREE.MeshStandardMaterial({ color: 0xf6f9ff });
    this.chunks = [];
    for (let i = 0; i < NUM_CHUNKS; i++) {
      const mesh = this._buildChunk(60 - i * CHUNK_LEN);
      this.chunks.push(mesh);
      scene.add(mesh);
    }
  }

  _buildChunk(z0) {
    // 区间 [z0 - CHUNK_LEN, z0]
    const geo = new THREE.PlaneGeometry(CHUNK_W, CHUNK_LEN, 220, 90);
    geo.rotateX(-Math.PI / 2);
    this._displace(geo, z0);
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.receiveShadow = true;
    mesh.userData.z0 = z0;
    return mesh;
  }

  _displace(geo, z0) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      // 雪道内加密采样：把 x 向中间压缩
      // Reconstruct from the grid index, never accumulate the previous offset.
      const { widthSegments: nx, heightSegments: nz } = geo.parameters;
      const u = (i % (nx+1))/nx*2-1;
      const x = CHUNK_W * 0.5 * (u*0.41 + u*u*u*0.59);
      const z = z0 - CHUNK_LEN + Math.floor(i/(nx+1))*CHUNK_LEN/nz;
      pos.setX(i, x);
      pos.setY(i, groundY(x, z));
      pos.setZ(i, z);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
  }

  reset() {
    this.chunks.forEach((c,i) => {
      const z0 = 60 - i*CHUNK_LEN;
      if (c.userData.z0 !== z0) this._displace(c.geometry, z0);
      c.userData.z0 = z0;
    });
  }

  // 若有地形块被回收到最前方，返回新铺区间 {zTop, zBottom} 供障碍物生成
  update(playerZ) {
    let minZ0 = Infinity;
    let backChunk = null;
    for (const c of this.chunks) {
      minZ0 = Math.min(minZ0, c.userData.z0);
      if (c.userData.z0 - CHUNK_LEN > playerZ + 80) backChunk = c;
    }
    if (backChunk) {
      const newZ0 = minZ0 - CHUNK_LEN;
      this._displace(backChunk.geometry, newZ0);
      backChunk.userData.z0 = newZ0;
      return { zTop: newZ0, zBottom: newZ0 - CHUNK_LEN };
    }
    return null;
  }
}
