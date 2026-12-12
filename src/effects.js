import * as THREE from 'three';

// 圆形柔边粒子贴图
function makeDotTexture(soft = true) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(soft ? 0.35 : 0.7, 'rgba(255,255,255,.7)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const DOT = makeDotTexture(true);
const DOT_HARD = makeDotTexture(false);

// ---- 漫天飘雪（自定义点着色器：每片大小/透明度不同，带风） ----
export class Snowfall {
  constructor(scene, count = 2600) {
    this.count = count;
    this.box = new THREE.Vector3(150, 70, 170);
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const alpha = new Float32Array(count);
    this.drift = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.box.x;
      pos[i * 3 + 1] = (Math.random() - 0.5) * this.box.y;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.box.z;
      const near = Math.random() < 0.25;
      size[i] = near ? 0.11 + Math.random() * 0.13 : 0.1 + Math.random() * 0.14;
      alpha[i] = near ? 0.9 : 0.55 + Math.random() * 0.3;
      this.drift[i * 2] = Math.random() * Math.PI * 2;
      this.drift[i * 2 + 1] = 0.6 + Math.random() * 0.9;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: DOT }, uScale: { value: 142 } },
      vertexShader: `
        attribute float aSize; attribute float aAlpha; varying float vA;
        uniform float uScale;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / -mv.z;
          vA = aAlpha * (1.0 - smoothstep(30.0, 90.0, -mv.z)) * smoothstep(0.5, 3.0, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map; varying float vA;
        void main(){
          vec4 t = texture2D(map, gl_PointCoord);
          gl_FragColor = vec4(vec3(1.0), t.a * vA);
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  update(center, dt, t) {
    const prev = this.points.position;
    const pos = this.points.geometry.attributes.position;
    const arr = pos.array;
    const wind = Math.sin(t * 0.25) * 1.2;
    for (let i = 0; i < this.count; i++) {
      // Wrap a world-space volume instead of carrying the flakes with the camera.
      arr[i*3] += prev.x-center.x;
      arr[i*3+1] += prev.y-center.y;
      arr[i*3+2] += prev.z-center.z;
      const sp = this.drift[i * 2 + 1];
      arr[i * 3 + 1] -= dt * (1.6 * sp);
      arr[i * 3] += (Math.sin(t * 1.3 + this.drift[i * 2]) * 0.6 + wind) * dt;
      arr[i * 3 + 2] += Math.cos(t * 0.9 + this.drift[i * 2]) * 0.4 * dt;
      for (let j=0; j<3; j++) {
        const extent = this.box.getComponent(j);
        const k = 3*i+j;
        arr[k] -= Math.round(arr[k]/extent)*extent;
      }
    }
    prev.copy(center);
    pos.needsUpdate = true;
  }
}

// ---- 喷雪粒子（转弯 / 刹车 / 落地）：随寿命膨胀并淡出 ----
export class SnowSpray {
  constructor(scene, max = 900) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.life0 = new Float32Array(max);
    this.size = new Float32Array(max);
    this.aLife = new Float32Array(max);
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.aLife, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: DOT }, uScale: { value: 420 } },
      vertexShader: `
        attribute float aSize; attribute float aLife; varying float vL;
        uniform float uScale;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float grow = 1.0 + (1.0 - aLife) * 1.6;
          gl_PointSize = min(190.0, aSize * grow * uScale / max(0.3,-mv.z));
          vL = aLife * smoothstep(0.55,1.8,-mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map; varying float vL;
        void main(){
          vec4 t = texture2D(map, gl_PointCoord);
          float grain = fract(sin(dot(floor(gl_PointCoord*43.),vec2(13.71,47.87)))*3185.5);
          float a = t.a * vL * (0.32 + grain*grain*0.6);
          gl_FragColor = vec4(vec3(0.96, 0.98, 1.0), a);
        }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -9999;
  }

  clear() {
    this.life.fill(0);
    this.aLife.fill(0);
    this.cursor=0;
  }

  emit(origin, baseVel, count, spread = 1.6, size = 0.55) {
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      this.pos[i * 3] = origin.x + (Math.random() - 0.5) * 0.35;
      this.pos[i * 3 + 1] = origin.y + Math.random() * 0.15;
      this.pos[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.35;
      this.vel[i * 3] = baseVel.x + (Math.random() - 0.5) * spread;
      this.vel[i * 3 + 1] = baseVel.y + Math.random() * spread;
      this.vel[i * 3 + 2] = baseVel.z + (Math.random() - 0.5) * spread;
      this.life[i] = this.life0[i] = 0.25 + Math.random() * 0.45;
      this.size[i] = size * (Math.random()<0.64 ? 0.045 + 0.18*Math.random() : 0.6 + Math.random()*0.8);
      this.aLife[i] = 1;
    }
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.pos[i * 3 + 1] = -9999; this.aLife[i] = 0; continue; }
      this.aLife[i] = this.life[i] / this.life0[i];
      this.vel[i * 3 + 1] -= 7.5 * dt;
      // 空气阻力
      const d = 1 - 1.8 * dt;
      this.vel[i * 3] *= d; this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aLife.needsUpdate = true;
    g.attributes.aSize.needsUpdate = true;
  }
}

// ---- 雪板刻痕尾迹：中间深、两侧翻起的雪沿 ----
export class Trail {
  constructor(scene, width = 0.12, maxSeg = 260) {
    this.width = width;
    this.maxSeg = maxSeg;
    this.head = 0;
    this.positions = new Float32Array(maxSeg * 2 * 3);
    this.alphas = new Float32Array(maxSeg * 2).fill(0);
    const us = new Float32Array(maxSeg * 2);
    for (let i = 0; i < maxSeg; i++) { us[i * 2] = 0; us[i * 2 + 1] = 1; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    geo.setAttribute('aU', new THREE.BufferAttribute(us, 1));
    const idx = [];
    for (let i = 0; i < maxSeg - 1; i++) {
      const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
      idx.push(a, b, c, b, d, c);
    }
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `
        attribute float aAlpha; attribute float aU; varying float vA; varying float vU;
        void main(){ vA = aAlpha; vU = aU; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        varying float vA; varying float vU;
        void main(){
          float c = sin(vU * 3.14159);
          vec3 groove = vec3(0.31, 0.46, 0.66);
          vec3 edge = vec3(1.0, 1.0, 1.0);
          vec3 col = mix(edge, groove, c);
          float a = vA * (0.16 + 0.35 * c);
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.lastPos = null;
    this.connected = false;
    scene.add(this.mesh);
  }

  push(center, sideDir, widthScale = 1) {
    if (this.connected && this.lastPos && this.lastPos.distanceTo(center) < 0.35) return;
    this.lastPos = (this.lastPos || new THREE.Vector3()).copy(center);
    const i = this.head;
    this.head = (this.head + 1) % this.maxSeg;
    const hw = (this.width * widthScale) / 2;
    this.positions[i * 6] = center.x - sideDir.x * hw;
    this.positions[i * 6 + 1] = center.y + 0.015;
    this.positions[i * 6 + 2] = center.z - sideDir.z * hw;
    this.positions[i * 6 + 3] = center.x + sideDir.x * hw;
    this.positions[i * 6 + 4] = center.y + 0.015;
    this.positions[i * 6 + 5] = center.z + sideDir.z * hw;
    this.alphas[i * 2] = this.alphas[i * 2 + 1] = 1;
    // Disable the link across the ring buffer seam and any airborne gap.
    const idx = this.mesh.geometry.index;
    const a = i*2;
    if (i > 0) idx.array.set(this.connected ? [a-2,a-1,a,a-1,a+1,a] : [a,a,a,a,a,a],(i-1)*6);
    if (i+1 < this.maxSeg) idx.array.fill(a,i*6,i*6+6);
    idx.needsUpdate = true;
    this.connected = true;
    const seam = this.head;
    this.alphas[seam * 2] = this.alphas[seam * 2 + 1] = 0;
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.aAlpha.needsUpdate = true;
  }

  fade(dt) {
    let dirty = false;
    for (let i = 0; i < this.alphas.length; i++) {
      if (this.alphas[i] > 0) { this.alphas[i] = Math.max(0, this.alphas[i] - dt * 0.1); dirty = true; }
    }
    if (dirty) this.mesh.geometry.attributes.aAlpha.needsUpdate = true;
  }
}

// ---- 天空：渐变 + 太阳 + 程序云 ----
export function makeSky(scene, sunDir) {
  const geo = new THREE.SphereGeometry(1500, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: { value: sunDir.clone() }, uTime: { value: 0 } },
    vertexShader: `
      varying vec3 vDir;
      void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 uSun; uniform float uTime;
      float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
      float vnoise(vec2 p){
        vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
        float a = hash21(i), b = hash21(i+vec2(1,0)), c = hash21(i+vec2(0,1)), d = hash21(i+vec2(1,1));
        return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
      }
      float fbm(vec2 p){
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; }
        return v;
      }
      void main(){
        float h = clamp(vDir.y, -0.1, 1.0);
        vec3 horizon = vec3(0.86, 0.90, 0.96);
        vec3 mid     = vec3(0.29, 0.60, 0.87);
        vec3 zenith  = vec3(0.065, 0.26, 0.56);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.18, h));
        col = mix(col, zenith, smoothstep(0.15, 0.75, h));
        // 太阳与光晕
        float sd = max(dot(vDir, uSun), 0.0);
        float sun = pow(sd, 900.0);
        float halo = pow(sd, 12.0);
        float glow = pow(sd, 2.5);
        col += vec3(1.0, 0.97, 0.9) * sun * 2.0 + vec3(1.0, 0.92, 0.75) * halo * 0.35 + vec3(0.9, 0.85, 0.7) * glow * 0.12;
        // 云层：把方向投影到高空平面
        if (vDir.y > 0.02) {
          vec2 uv = vDir.xz / (vDir.y + 0.08) * 2.4 + vec2(uTime * 0.004, uTime * 0.0015);
          float n = fbm(uv);
          float cover = smoothstep(0.48, 0.69, n) * smoothstep(0.02, 0.2, vDir.y);
          float shade = smoothstep(0.5, 0.9, n);
          vec3 cloud = mix(vec3(0.78, 0.83, 0.9), vec3(1.0, 1.0, 1.0), shade);
          cloud += vec3(1.0, 0.95, 0.85) * halo * 0.3;
          col = mix(col, cloud, cover * 0.85);
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  scene.add(sky);
  return sky;
}

// ---- 远山：环形高度场，按坡度混合岩石 / 积雪 ----
function hash(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}
function fbm(x, y, oct = 5) {
  let v = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { v += a * vnoise(x * f, y * f); f *= 2.05; a *= 0.5; }
  return v;
}

export function makeMountains(scene) {
  // Polar mesh with a deep apron down to the valley, two ridgelines and
  // progressively finer erosion. All distances in metres.
  const sectors = 1536, rows = 108;
  const pos = [], indices = [];
  for (let j=0; j<=rows; j++) {
    const t=j/rows, r=225+1050*t;
    for (let i=0; i<sectors; i++) {
      const a=i*Math.PI*2/sectors, x=Math.sin(a), z=-Math.cos(a);
      const u=x*5+12, v=z*5+31;
      const ridge = (f,offset) => 1-Math.abs(2*vnoise((u+t*2)*f+offset,(v-t*5)*f)-1);
      const crest = ridge(1.3,1.9)*0.43 + ridge(2.7,12)*0.26 + ridge(5.1,2)*0.15
        + ridge(11,8)*0.08 + ridge(24,16)*0.05;
      const mass = 0.48 + 0.87*fbm(u*0.63+5,v*0.63-t*3,3);
      const apron = -320*(1-THREE.MathUtils.smoothstep(t,0,0.42));
      const h=apron + r*((mass*(0.1+crest*0.64)-0.125)*(0.71+0.29*t)
        - 0.22*Math.exp(-((t-0.60)**2)*63) - 0.075);
      pos.push(r*x,h*0.58 - 0.06*r - 44,r*z);
      if (j) {
        const b=j*sectors+i, c=j*sectors+(i+1)%sectors;
        indices.push(b-sectors,c-sectors,b,b,c-sectors,c);
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    vertexShader:`
      varying vec3 p,n;
      void main(){
        p = position;
        n = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec3 p,n;
      float hash(vec2 p){
        vec3 p3=fract(p.xyx*0.1031);
        p3+=dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      float noise2(vec2 p){
        vec2 i=floor(p), f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main(){
        vec2 uv=vec2(atan(p.x,-p.z)*1200.+p.y*0.31,p.y+length(p.xz)*0.35);
        float strata=noise2(uv*vec2(.048,.15))*.48 + noise2(uv*.28)*.32+noise2(uv*.61)*.2;
        float gully=noise2(uv*vec2(.088,.022)+strata)*.67 + noise2(uv*vec2(.25,.07))*.33;
        vec3 N=normalize(n + vec3(gully-.5,strata-.5,0.)*.6);
        float sun=smoothstep(-.05,.82,dot(N,normalize(vec3(.82,.54,.25))));
        float snow=smoothstep(.29,.64,N.y + (gully-.5)*.51 + .00048*p.y);
        vec3 rock=mix(vec3(.085,.136,.215),vec3(.39,.375,.385),sun)*(.5+strata);
        vec3 color=mix(rock,mix(vec3(.37,.545,.76), vec3(1.,.992,.96),sun),snow);
        float layer = smoothstep(770.,920.,length(p.xz));
        float haze=clamp(.15 + length(p.xz)*.00017 + layer*.13 + .65*(1.-smoothstep(-106.,70.,p.y)),.1,.97);
        gl_FragColor=vec4(mix(color,vec3(.79,.875,.98),haze),1.);
      }`
  });
  const mesh = new THREE.Mesh(geo,mat);
  scene.add(mesh);
  return mesh;
}
