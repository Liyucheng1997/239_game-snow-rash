import * as THREE from 'three';

function puffTexture() {
  const n = 128, c = document.createElement('canvas');
  c.width = n * 2; c.height = n * 2;
  const g = c.getContext('2d');
  let s = 41; const R = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let k = 0; k < 4; k++) {
    const ox = (k % 2) * n, oy = (k >> 1) * n;
    g.save(); g.beginPath(); g.rect(ox, oy, n, n); g.clip();
    for (let i = 0; i < 230; i++) {
      const a = R() * 6.283, r = R() ** 0.62 * n * 0.33, x = ox + n / 2 + Math.cos(a) * r, y = oy + n / 2 + Math.sin(a) * r, q = 2 + R() * n * 0.10 * (1 - r / n);
      const f = g.createRadialGradient(x, y, 0, x, y, q); f.addColorStop(0, `rgba(255,255,255,${0.10 + R() * 0.22})`); f.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = f; g.fillRect(x - q, y - q, q * 2, q * 2);
    }
    for (let i = 0; i < 90; i++) { const a = R() * 6.283, r = R() ** 0.5 * n * 0.44; g.fillStyle = `rgba(255,255,255,${0.35 + R() * 0.6})`; const q = 0.5 + R() * 0.9; g.fillRect(ox + n / 2 + Math.cos(a) * r, oy + n / 2 + Math.sin(a) * r, q, q); }
    g.restore();
  }
  return new THREE.CanvasTexture(c);
}

/**
 * Airborne powder, tyre mist and splash droplets. Two populations share one
 * buffer: ballistic grains that fall, and fine smoke that hangs and drifts.
 */
export class Spray {
  constructor(scene, max = 5200) {
    this.max = max; this.at = 0;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.info = new Float32Array(max * 4);              // size, alpha, variant+spin, grain
    this.life = new Float32Array(max); this.span = new Float32Array(max); this.kind = new Uint8Array(max); this.base = new Float32Array(max); this.dense = new Float32Array(max);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aPos', this.aPos = new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aInfo', this.aInfo = new THREE.InstancedBufferAttribute(this.info, 4).setUsage(THREE.DynamicDrawUsage));
    this.uniforms = { map: { value: puffTexture() }, uSunCol: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uAlbedo: { value: new THREE.Color(0.93, 0.95, 1) } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false, fog: false, uniforms: this.uniforms,
      vertexShader: /* glsl */`
        attribute vec3 aPos; attribute vec4 aInfo; varying vec2 q,c; varying float al,gr; varying vec3 lit; uniform vec3 uSunCol,uAmb,uSun;
        void main(){
          vec4 mv=viewMatrix*vec4(aPos,1.); float a=aInfo.z*6.2831853; c=position.xy; vec2 r=mat2(cos(a),sin(a),-sin(a),cos(a))*position.xy;
          float d=-mv.z; mv.xy+=r*aInfo.x; gl_Position=projectionMatrix*mv;
          float v=floor(fract(aInfo.z*7.)*4.); q=(position.xy*.5+.5+vec2(mod(v,2.),floor(v/2.)))*.5;
          al=aInfo.y*smoothstep(.35,1.6,d); gr=aInfo.w;
          vec3 e=normalize(cameraPosition-aPos); float g=dot(-e,uSun);              // forward scatter
          float ph=.55+1.5*pow(max(g,0.),5.)+.35*max(uSun.y,0.);
          vec3 up=normalize((viewMatrix*vec4(uSun,0.)).xyz); lit=uSunCol*ph*(.82+.35*dot(r,up.xy))*.60+uAmb*(1.15+.15*r.y);
        }`,
      fragmentShader: /* glsl */`
        varying vec2 q,c; varying float al,gr; varying vec3 lit; uniform sampler2D map; uniform vec3 uAlbedo;
        void main(){
          float t=texture2D(map,q).a, r=dot(c,c); float a=mix(t,smoothstep(1.,.25,r),gr)*al; if(a<.004)discard;
          gl_FragColor=vec4(lit*uAlbedo,a);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
    this.wind = new THREE.Vector3();
    this.floor = () => -1e9;
  }
  light(dir, sun, amb) { this.uniforms.uSun.value.copy(dir); this.uniforms.uSunCol.value.copy(sun); this.uniforms.uAmb.value.copy(amb); }
  clear() { this.life.fill(0); this.info.fill(0); this.aInfo.needsUpdate = true; }

  /** kind 0 = hanging powder, 1 = ballistic grains */
  emit(p, v, count, { spread = 1, size = 0.12, life = 0.8, alpha = 0.5, kind = 0, jitter = 0.12 } = {}) {
    for (let n = 0; n < count; n++) {
      const i = this.at, k = i * 3; this.at = (i + 1) % this.max;
      const r = () => Math.random() + Math.random() - 1;
      this.pos[k] = p.x + r() * jitter; this.pos[k + 1] = p.y + Math.random() * jitter * 0.6; this.pos[k + 2] = p.z + r() * jitter;
      const j = 0.55 + Math.random() * 0.75;
      this.vel[k] = v.x * j + r() * spread; this.vel[k + 1] = v.y * j + (r() + 0.35) * spread * 0.6; this.vel[k + 2] = v.z * j + r() * spread;
      this.life[i] = this.span[i] = life * (0.45 + Math.random() * 0.9);
      this.kind[i] = kind; this.base[i] = size * (kind ? 0.35 + Math.random() ** 3 * 1.5 : 0.5 + Math.random()); this.dense[i] = alpha * (0.5 + Math.random() * 0.5);
      this.info[i * 4 + 2] = Math.random(); this.info[i * 4 + 3] = kind;
    }
  }
  update(dt) {
    const { pos, vel, life, info, wind } = this;
    let live = false;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) continue;
      live = true;
      const k = i * 3, u = 1 - (life[i] -= dt) / this.span[i];
      if (life[i] <= 0) { info[i * 4 + 1] = 0; continue; }
      const grain = this.kind[i], drag = Math.exp(-(grain ? 0.7 : 3.4) * dt);
      vel[k] = wind.x + (vel[k] - wind.x) * drag; vel[k + 2] = wind.z + (vel[k + 2] - wind.z) * drag;
      vel[k + 1] = vel[k + 1] * drag - (grain ? 9.4 : 1.1) * dt;
      if (!grain) { vel[k] += Math.sin(pos[k + 2] * 3.1 + i) * 2.2 * dt; vel[k + 2] += Math.cos(pos[k] * 2.7 + i * 1.3) * 2.2 * dt; vel[k + 1] += Math.sin(pos[k] * 2.3 + i * 0.7) * 1.2 * dt; }
      pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
      if ((i & 3) === 0) { const f = this.floor(pos[k], pos[k + 2]); if (pos[k + 1] < f) { pos[k + 1] = f; vel[k + 1] = 0; if (grain) life[i] = 0.001; } }
      info[i * 4] = this.base[i] * (grain ? 1 : 0.55 + 2.6 * u ** 0.6);
      info[i * 4 + 1] = this.dense[i] * (grain ? 1 - u * u : Math.min(1, u * 14) * (1 - u) ** 1.35);
    }
    this.mesh.visible = live;
    this.aPos.needsUpdate = this.aInfo.needsUpdate = true;
  }
}

/**
 * Falling rain, snow or ice dust. Positions are pure functions of time in a box
 * that wraps round the camera, stretched along the velocity a lens would see.
 */
export class Precip {
  constructor(scene, { count, box = [26, 16, 26], width, shutter, soft = 0 }) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(count * 4); for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    this.count = count;
    this.uniforms = {
      uBox: { value: new THREE.Vector3(...box) }, uMove: { value: new THREE.Vector3() }, uRel: { value: new THREE.Vector3() }, uWidth: { value: width }, uShutter: { value: shutter }, uClock: { value: 0 },
      uCol: { value: new THREE.Color(1, 1, 1) }, uAlpha: { value: 0 }, uSoft: { value: soft }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uGlow: { value: new THREE.Color() },
    };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false, fog: false, uniforms: this.uniforms, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec4 aSeed; uniform vec3 uBox,uMove,uRel,uSun; uniform float uWidth,uShutter,uClock,uSoft; varying vec2 q; varying float a,sc;
        void main(){
          vec3 b=uBox, p=aSeed.xyz*b+uMove*(.8+.4*aSeed.w);
          p+=uSoft*vec3(sin(uClock*1.1+aSeed.w*40.),sin(uClock*1.7+aSeed.x*31.)*.3,cos(uClock*.9+aSeed.y*37.))*.35;
          p=mod(p-cameraPosition,b)-b*.5; float d=length(p); vec3 w=cameraPosition+p;
          vec3 v=uRel*uShutter*(.8+.4*aSeed.w); float wid=uWidth*(.6+.8*aSeed.w); wid=max(wid,d*.00075);
          float len=length(v); if(len<wid*2.){ v=vec3(0.,wid*2.,0.); }
          vec3 side=normalize(cross(v,p))*wid; vec3 o=w+side*position.x+v*(position.y-.5);
          gl_Position=projectionMatrix*viewMatrix*vec4(o,1.); q=vec2(position.x,position.y*2.-1.);
          a=smoothstep(b.x*.5,b.x*.3,d)*smoothstep(.35,1.1,d)*min(1.,uWidth*(.6+.8*aSeed.w)/(d*.00075))*(.5+.5*aSeed.w);
          sc=pow(max(dot(normalize(p),uSun),0.),6.);
        }`,
      fragmentShader: /* glsl */`
        varying vec2 q; varying float a,sc; uniform vec3 uCol,uGlow; uniform float uAlpha;
        void main(){ float e=1.-q.x*q.x; float f=e*smoothstep(1.,.55,abs(q.y))*a*uAlpha; if(f<.003)discard; gl_FragColor=vec4(uCol+uGlow*sc,f); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 30;
    scene.add(this.mesh);
    this.last = new THREE.Vector3(); this.cam = new THREE.Vector3(); this.amount = 1;
  }
  update(camera, velocity, dt) {
    const u = this.uniforms;
    this.mesh.visible = this.amount > 0.01;
    this.mesh.geometry.instanceCount = Math.floor(this.count * Math.min(1, this.amount));
    u.uClock.value = (u.uClock.value + dt) % 1000;
    u.uMove.value.addScaledVector(velocity, dt);
    for (const k of ['x', 'y', 'z']) u.uMove.value[k] %= u.uBox.value[k] * 1000;
    if (dt > 0) this.cam.lerp(this.last.negate().add(camera.position).divideScalar(dt).clampLength(0, 45), 1 - Math.exp(-14 * dt));
    this.last.copy(camera.position);
    u.uRel.value.copy(velocity).sub(this.cam);
  }
}
