import * as THREE from 'three';
import { texture, patch, NOISE } from './assets.js';
import { PISTE_HALF } from '../terrain.js';

const TX = 64, TZ = 40;                    // metres covered by the live track map
export const TRACK_SPAN = TZ;

/** 32 m of tracks other people left: arcs, straight runs and a few skids. */
function oldTracks() {
  const n = 1024, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true });
  let s = 9173; const R = () => (s = s * 16807 % 2147483647) / 2147483647;
  g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, n, n);
  g.lineCap = 'round';
  const stroke = (pts, w, col, blur) => {
    g.filter = `blur(${blur}px)`; g.lineWidth = w; g.strokeStyle = col;
    for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x + ox, y + oy) : g.moveTo(x + ox, y + oy))); g.stroke(); }
  };
  for (let i = 0; i < 17; i++) {
    const x0 = R() * n, amp = R() < 0.4 ? 6 + R() * 14 : 30 + R() * 95, ph = R() * 6.28, turns = 1 + (R() < 0.35), drift = 0, k = 0.25 + R() ** 1.6 * 0.6, gap = 7 + R() * 4;
    const path = (o) => [...Array(90)].map((_, j) => { const t = j / 89; return [x0 + Math.sin(t * 6.283 * turns + ph) * amp + drift * t + o, t * n]; });
    for (const o of [0, gap]) { stroke(path(o), 4.4, `rgba(200,200,200,${0.26 * k})`, 1.2); stroke(path(o), 1.7, `rgba(38,38,38,${0.9 * k})`, 0.45); }
  }
  for (let i = 0; i < 16; i++) { const x = R() * n, y = R() * n, l = 30 + R() * 90, a = R() * 0.8 - 0.4; stroke([[x, y], [x + Math.cos(a) * l, y + Math.sin(a) * l]], 24 + R() * 16, `rgba(78,78,78,${0.10 + R() * 0.16})`, 5); stroke([[x, y + 20], [x + Math.cos(a) * l, y + 20 + Math.sin(a) * l]], 9, 'rgba(215,215,215,.22)', 3); }
  g.filter = 'none';
  const h = g.getImageData(0, 0, n, n).data, out = new Uint8Array(n * n * 4), at = (x, y) => h[(((y + n) % n) * n + (x + n) % n) * 4];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = (y * n + x) * 4;
    out[k] = THREE.MathUtils.clamp(128 + (at(x - 1, y) - at(x + 1, y)) * 1.1, 0, 255); out[k + 1] = THREE.MathUtils.clamp(128 + (at(x, y - 1) - at(x, y + 1)) * 1.1, 0, 255); out[k + 2] = at(x, y); out[k + 3] = 255;
  }
  const t = new THREE.DataTexture(out, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 12; t.needsUpdate = true;
  return t;
}

/** Grooves and ridges cut by the rider this run, in a map that scrolls downhill. */
export class TrackMap {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(3072, 2048, { depthBuffer: false, format: THREE.RGFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.rt.texture.wrapT = THREE.RepeatWrapping;
    this.cam = new THREE.Camera();
    const max = 64;
    const g = this.geo = new THREE.BufferGeometry();
    g.setAttribute('position', this.p = new THREE.BufferAttribute(new Float32Array(max * 12 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', this.q = new THREE.BufferAttribute(new Float32Array(max * 12 * 2), 2).setUsage(THREE.DynamicDrawUsage));
    const idx = []; for (let i = 0; i < max * 3; i++) { const k = i * 4; idx.push(k, k + 1, k + 2, k, k + 2, k + 3); }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      depthTest: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 q; varying float s; void main(){ q=uv; s=position.z; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: `varying vec2 q; varying float s; void main(){ float x=abs(q.x);
        float cut=smoothstep(.52,.34,x), rim=smoothstep(.42,.62,x)*smoothstep(1.,.70,x); gl_FragColor=vec4(cut*s,rim*s*.8,0.,1.); }`,
    }));
    this.mesh.frustumCulled = false;
    this.wipe = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0, depthTest: false, side: THREE.DoubleSide }));
    this.wipe.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(36), 3));
    this.wipe.geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11]);
    this.wipe.material.toneMapped = false;
    this.wipe.frustumCulled = false;
    this.n = 0; this.last = [];
    this.clear();
  }
  clear() {
    const old = this.renderer.getRenderTarget(), c = this.renderer.getClearColor(new THREE.Color()), a = this.renderer.getClearAlpha();
    this.renderer.setRenderTarget(this.rt); this.renderer.setClearColor(0, 0); this.renderer.clear(true, false, false);
    this.renderer.setRenderTarget(old); this.renderer.setClearColor(c, a);
    this.last = []; this.wiped = undefined;
  }
  _quad(a, b, c, d, strength) {        // corners a,b (u=-1), c,d (u=+1): order a→d→c→b
    if (this.n >= 64) return;
    const base = Math.floor(a[1] / TZ);
    for (let o = -1; o <= 1; o++) {
      const k = (this.n * 3 + o + 1) * 4;
      [[a, -1], [b, -1], [c, 1], [d, 1]].forEach(([p, u], i) => { this.p.setXYZ(k + i, p[0] / TX * 2, ((p[1] / TZ - base + o) * 2) - 1, strength); this.q.setXY(k + i, u, 0); });
    }
    this.n++;
  }
  /** Drag an edge from its previous position. `tail`/`tip` are world xz pairs. */
  drag(id, x, z, dx, dz, half, strength, skid) {
    const prev = this.last[id], len = 0.72;
    const now = { x, z, dx, dz };
    if (prev && Math.hypot(x - prev.x, z - prev.z) < 4) {
      let mx = x - prev.x, mz = z - prev.z; const l = Math.hypot(mx, mz);
      if (l < 0.02) return;
      mx /= l; mz /= l;
      const w = half * 2, e = 0.06;
      this._quad([prev.x + mz * w - mx * e, prev.z - mx * w - mz * e], [x + mz * w + mx * e, z - mx * w + mz * e], [x - mz * w + mx * e, z + mx * w + mz * e], [prev.x - mz * w - mx * e, prev.z + mx * w - mz * e], strength);
      if (skid > 0.12) { // the full running length sweeps a broad shallow band
        const s = Math.min(0.5, skid * 0.5), a = Math.abs(mx * dz - mz * dx) * len + 0.05;
        this._quad([prev.x + mz * a * 1.6, prev.z - mx * a * 1.6], [x + mz * a * 1.6, z - mx * a * 1.6], [x - mz * a * 1.6, z + mx * a * 1.6], [prev.x - mz * a * 1.6, prev.z + mx * a * 1.6], s);
      }
    }
    this.last[id] = now;
  }
  lift(id) { this.last[id] = null; }
  flush(playerZ) {
    const r = this.renderer, old = r.getRenderTarget(), auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    // Clear the band that is about to be reused ahead of the rider.
    const z1 = playerZ - TZ * 0.30, z0 = playerZ - TZ * 0.62, base = Math.floor(z0 / TZ), p = this.wipe.geometry.attributes.position;
    for (let o = -1; o <= 1; o++) [[-1, z0], [1, z0], [1, z1], [-1, z1]].forEach(([x, z], i) => p.setXYZ((o + 1) * 4 + i, x, (z / TZ - base + o) * 2 - 1, 0));
    p.needsUpdate = true;
    r.render(this.wipe, this.cam);
    if (this.n) {
      this.geo.setDrawRange(0, this.n * 18); this.p.needsUpdate = this.q.needsUpdate = true;
      r.render(this.mesh, this.cam);
      this.n = 0;
    }
    r.setRenderTarget(old);
    r.autoClear = auto;
  }
}

export async function snowMaterial(tracks) {
  const [detail, grain] = await Promise.all([texture('tex/snow_02_n.webp', { aniso: 12 }), texture('tex/snow_floor_n.webp', { aniso: 12 })]);
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });
  m.color.setRGB(0.90, 0.925, 0.955);
  const u = m.userData.uniforms = {
    uDetail: { value: detail }, uGrain: { value: grain }, uOld: { value: oldTracks() }, uTrack: { value: tracks?.rt.texture ?? null }, uTrackZ: { value: 1e9 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunE: { value: new THREE.Color(5, 5, 5) }, uFresh: { value: 0 }, uTick: { value: 0 },
  };
  patch(m, 'snow', (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp=(modelMatrix*vec4(transformed,1.)).xyz; vWn=normalize(mat3(modelMatrix)*objectNormal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        varying vec3 vWp,vWn; uniform sampler2D uDetail,uGrain,uOld,uTrack; uniform float uTrackZ,uFresh; uniform vec3 uSunDir,uSunE;
        ${NOISE}
        vec2 tr(vec2 p){ return texture2D(uTrack,vec2(p.x/${TX}.+.5,p.y/${TZ}.)).rg; }
        float th(vec2 p){ vec2 t=tr(p); return t.y*.022-t.x*.036; }
        float groom, dig, camD;`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
        vec2 w=vWp.xz; camD=length(cameraPosition-vWp);
        float edgeWob=(noise2(w*.21)-.5)*2.4;
        groom=(1.-smoothstep(${(PISTE_HALF + 0.4).toFixed(1)},${(PISTE_HALF + 2.6).toFixed(1)},abs(w.x)+edgeWob))*(1.-uFresh*.75);
        float worn=smoothstep(.42,.72,fbm2(w*.13+3.))*groom;
        vec3 slope=normalize(vWn); vec2 g=vec2(0.);
        // Wind-packed relief from photogrammetry at three scales, rotated so it never tiles.
        mat2 r1=mat2(.80,.60,-.60,.80), r2=mat2(.35,.94,-.94,.35);
        vec2 d0=texture2D(uDetail,r1*w/4.3).xy*2.-1., d1=texture2D(uDetail,r2*w/17.).xy*2.-1., d2=texture2D(uGrain,w/1.15).xy*2.-1.;
        float far=1.-smoothstep(50.,190.,camD);
        g-=(d0*r1)*mix(.62,.20+.25*worn,groom);
        g-=(d1*r2)*mix(.75,.20,groom);
        g-=d2*mix(.26,.20,groom)*(1.-smoothstep(8.,34.,camD));
        // Powder waves off piste.
        float e=.45, n0=fbm2(w*.42); vec2 gn=vec2(fbm2((w+vec2(e,0.))*.42)-n0,fbm2((w+vec2(0.,e))*.42)-n0)/e; g+=gn*mix(.95,.10,groom)*far;
        // Groomer corduroy: 38 mm ribs in 5.6 m passes, softened by traffic.
        float pass=w.x/5.6, lane=fract(pass); float cx=w.x+.018*sin(w.y*.6+floor(pass)*4.)+.03*noise2(w*vec2(.3,.07));
        float fw=fwidth(cx)*165.; float rib=(1.-smoothstep(.9,2.6,fw))*groom*(1.-worn*.92);
        float live=smoothstep(${(TZ * 0.5).toFixed(1)},${(TZ * 0.42).toFixed(1)},abs(w.y-uTrackZ-${(TZ * 0.17).toFixed(1)}))*step(abs(w.x),31.);
        vec2 cutw=live>0.?tr(w)*live:vec2(0.); rib*=1.-smoothstep(.03,.30,cutw.x+cutw.y);
        g.x+=cos(cx*165.)*.34*rib; g.x+=(smoothstep(.0,.012,lane)-smoothstep(.02,.05,lane))*.35*groom;
        // Everyone who skied here earlier.
        vec3 o1=texture2D(uOld,vec2(w.x,-w.y)/32.).xyz, o2=texture2D(uOld,vec2(w.x*.83+w.y*.06+7.,-w.y*.9)/41.).xyz;
        float ok=groom*(1.-uFresh)*(1.-smoothstep(60.,170.,camD)); vec2 og=(o1.xy*2.-1.)+(o2.xy*2.-1.)*.8; og.y*=-1.; g-=og*1.15*ok;
        dig=clamp((.5-o1.z)*.9+(.5-o2.z)*.7,0.,.6)*ok;
        // This run.
        if(live>0.&&camD<40.){ float q=.018; vec2 c=tr(w); g+=vec2(th(w+vec2(q,0.))-th(w-vec2(q,0.)),th(w+vec2(0.,q))-th(w-vec2(0.,q)))/(2.*q)*.85*live;
          float dist=c.x+c.y; g+=(d2+d0)*dist*.55*live; dig=max(dig,c.x*.75*live); }
        // Shaded pits read darker and bluer; packed snow is a touch grey.
        diffuseColor.rgb*=mix(vec3(1.),vec3(.70,.78,.88),dig);
        diffuseColor.rgb*=1.-.045*groom-.05*fbm2(w*.045)*(1.-groom);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(.86,.62,groom*(1.-dig));')
      .replace('#include <normal_fragment_maps>', /* glsl */`
        vec3 nw=normalize(vec3(slope.x-g.x,slope.y,slope.z-g.y)); normal=normalize((viewMatrix*vec4(nw,0.)).xyz);`)
      .replace('#include <opaque_fragment>', /* glsl */`
        { // Light leaks through the top grains: soft terminator, faint warm glow.
          float ndl=dot(nw,uSunDir), wrap=smoothstep(-.35,.45,ndl)-max(ndl,0.); outgoingLight+=diffuseColor.rgb*uSunE*.055*max(wrap,0.);
          // Ice facets: one mirror per few millimetres, flashing as the lens moves.
          vec3 vd=normalize(cameraPosition-vWp), hv=normalize(vd+uSunDir);
          float s=max(1.,camD*.42); float lev=floor(log2(s)), cs=150./exp2(lev); vec2 id=floor(w*cs);
          float h1=hash12(id+17.), h2=hash12(id+91.); vec3 fn=normalize(nw*1.6+vec3(h1-.5,.0,h2-.5)*2.4);
          float glint=pow(max(dot(fn,hv),0.),900.)*step(.78,hash12(id+5.)); vec2 f=fract(w*cs)-.5; glint*=smoothstep(.34,.05,length(f));
          float litK=clamp(dot(reflectedLight.directDiffuse,vec3(.33))/max(dot(uSunE,vec3(.33))*.16,.01),0.,1.);
          outgoingLight+=uSunE*glint*26.*litK*(1.-smoothstep(16.,70.,camD));
        }
        #include <opaque_fragment>`);
  });
  return m;
}

/** Drape snow over anything with upward faces. */
export function snowCap(material, amount = 1, key = 'cap') {
  const u = { uCap: { value: amount } };
  patch(material, key, (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCapP,vCapN;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        { mat4 im=modelMatrix;
        #ifdef USE_INSTANCING
          im=modelMatrix*instanceMatrix;
        #endif
          vCapN=normalize(mat3(im)*objectNormal); vCapP=(im*vec4(position,1.)).xyz; }`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCapP,vCapN; uniform float uCap; ${NOISE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float capN=fbm2(vCapP.xz*2.3)*.55+fbm2(vCapP.xz*9.+vCapP.y*5.)*.45; float cap=smoothstep(.10,.26,normalize(vCapN).y-.70+capN*.62)*uCap;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.90,.925,.955),cap); roughnessFactor=mix(roughnessFactor,.85,cap);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal=normalize(mix(normal,normalize((viewMatrix*vec4(normalize(vCapN+vec3(0.,.6,0.)+vec3(capN-.5,0.,capN-.45)*.35),0.)).xyz),cap*.85));`);
  });
  material.userData.cap = u.uCap;
  return material;
}


