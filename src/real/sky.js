import * as THREE from 'three';
import { color, pixels, NOISE } from './assets.js';

// Photographed skies. `az` / `el` locate the sun inside each panorama; `sun` is
// the measured direct irradiance, `gain` trims the panorama to a common scale.
export const SKIES = {
  alpine:   { file: 'kloofendal_43d_clear', az: 216.17, el: 42.93 },
  cumulus:  { file: 'kloofendal_48d_partly_cloudy', az: 214.23, el: 47.86 },
  sunset:   { file: 'belfast_sunset', az: 216.34, el: 2.5 },
  overcast: { file: 'kloofendal_overcast', az: 209.58, el: 23.07 },
  storm:    { file: 'overcast_soil', az: 168.53, el: 34.5 },
  mist:     { file: 'kloofendal_misty_morning', az: 222.58, el: 44.17 },
  dusk:     { file: 'qwantani_dusk_2', az: 212.56, el: 12.17 },
  golden:   { file: 'table_mountain_1', az: 229.53, el: 12.88 },
};

const DECODE = /* glsl */`
  uniform sampler2D uA,uB; uniform float uMix; uniform vec4 uYawGain; // yawA yawB gainA gainB
  uniform vec3 uTintA,uTintB;
  vec3 pano(sampler2D t,vec3 d,float yaw){
    float u=fract(atan(d.z,d.x)/6.2831853+.5+yaw), v=acos(clamp(d.y,-1.,1.))/3.14159265;
    // image holds the top 52% of the panorama, stored as (value/8)^(1/2.6)
    vec3 c=textureLod(t,vec2(u,1.-min(v/.52,.945)),0.).rgb;
    return pow(c,vec3(2.6))*8.;
  }
  vec3 skyAt(vec3 d){
    vec3 a=pano(uA,d,uYawGain.x)*uYawGain.z*uTintA; if(uMix<=0.)return a;
    return mix(a,pano(uB,d,uYawGain.y)*uYawGain.w*uTintB,uMix);
  }`;

/**
 * Everything the light in a scene depends on: panorama, sun, image based
 * ambient, haze. Two panoramas can be cross-faded so weather rolls in.
 */
export class Sky {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.air = {
      fog: new THREE.Color(0.5, 0.6, 0.75), glow: new THREE.Color(0, 0, 0), sun: new THREE.Vector3(0, 1, 0),
      params: new THREE.Vector4(0.0006, 0.004, 0, 6), mist: 0,
    };
    this.uniforms = {
      uA: { value: null }, uB: { value: null }, uMix: { value: 0 }, uYawGain: { value: new THREE.Vector4(0, 0, 1, 1) },
      uTintA: { value: new THREE.Color(1, 1, 1) }, uTintB: { value: new THREE.Color(1, 1, 1) },
      uSun: { value: this.air.sun }, uDisc: { value: new THREE.Color(0, 0, 0) }, uFog: { value: this.air.fog },
      uGlow: { value: this.air.glow }, uAir: { value: this.air.params }, uGround: { value: new THREE.Color(0.8, 0.85, 0.95) }, uStars: { value: 0 },
    };
    const vertexShader = `varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1900, 64, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false, toneMapped: false, uniforms: this.uniforms, vertexShader,
      fragmentShader: /* glsl */`
        varying vec3 d; uniform vec3 uSun,uDisc,uFog,uGlow; uniform vec4 uAir; uniform float uStars;
        ${NOISE} ${DECODE}
        void main(){
          vec3 n=normalize(d); vec3 c=skyAt(n);
          float s=dot(n,uSun);
          c+=uDisc*(smoothstep(.99994,.99998,s)*90.+pow(max(s,0.),2400.)*5.+pow(max(s,0.),180.)*.35);
          if(uStars>0.){
            vec2 q=vec2(atan(n.z,n.x)*160.,asin(n.y)*190.); vec2 id=floor(q); float h=hash12(id);
            vec2 f=fract(q)-.5-(vec2(hash12(id+3.),hash12(id+9.))-.5)*.7;
            c+=uStars*step(.955,h)*exp(-dot(f,f)*160.)*pow(fract(h*57.),6.)*2.4*smoothstep(.02,.3,n.y);
          }
          // Horizon haze matches the depth fog so distant ground dissolves cleanly.
          float haze=1.-exp(-uAir.x*900./max(n.y+.015,.004)*.10);
          float lobe=pow(max(s,0.),uAir.w);
          c=mix(c,uFog+uGlow*lobe,clamp(haze,0.,1.)*smoothstep(.55,-.02,n.y));
          gl_FragColor=vec4(c,1.);
        }`,
    }));
    this.dome.renderOrder = -1000;
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    // Ambient probe: same panorama, no disc, bounced ground underneath.
    this.probeScene = new THREE.Scene();
    this.probeScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, uniforms: this.uniforms, vertexShader, toneMapped: false,
      fragmentShader: /* glsl */`
        varying vec3 d; uniform vec3 uGround; ${DECODE}
        void main(){ vec3 n=normalize(d); vec3 c=min(skyAt(vec3(n.x,max(n.y,.004),n.z)),vec3(9.)); gl_FragColor=vec4(mix(uGround,c,smoothstep(-.05,.03,n.y)),1.); }`,
    })));
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.env = null;
  }

  async load(...names) {
    const maps = await Promise.all(names.map((n) => color(`sky/${SKIES[n].file}.webp`, { srgb: false, mip: false })));
    // Encoded values are not sRGB: sample them raw.
    maps.forEach((m) => { m.colorSpace = THREE.NoColorSpace; m.wrapT = THREE.ClampToEdgeWrapping; });
    this.maps ??= {};
    names.forEach((n, i) => { this.maps[n] = maps[i]; });
  }

  /** Rotate the panorama so its sun sits on the requested compass bearing. */
  yaw(name, sunDir) {
    const at = Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2) + 0.5;
    return SKIES[name].az / 360 - at;
  }

  show(a, b, mix, sunDir, gainA = 1, gainB = 1) {
    const u = this.uniforms;
    u.uA.value = this.maps[a];
    u.uB.value = this.maps[b ?? a];
    u.uMix.value = mix;
    u.uYawGain.value.set(this.yaw(a, sunDir), this.yaw(b ?? a, sunDir), gainA, gainB);
  }

  /** Re-integrate ambient light from whatever the sky currently shows. */
  capture() {
    const rt = this.pmrem.fromScene(this.probeScene, 0, 0.1, 100);
    this.env?.dispose();
    this.env = rt;
    this.scene.environment = rt.texture;
  }

  follow(camera) { this.dome.position.copy(camera.position); }
}

const PIXEL = 26.55;          // metres per elevation sample at 46°N
const BACKDROP = 0.1;         // drawn at one tenth scale, then depth is cleared

/**
 * The real Alps: a radial mesh over measured elevation around one viewpoint.
 * Shadows are marched across the height map once per sun position.
 */
export class Alps {
  constructor(renderer, sky, { file, turn = 0, drop = 0, snowline = 2300, treeline = 2050, winter = 1, inner = 1300, rim = 500, at = [512, 512] }) {
    this.renderer = renderer;
    this.sky = sky;
    this.file = file;
    this.group = new THREE.Group();
    this.uniforms = {
      uHeight: { value: null }, uNormal: { value: null }, uShade: { value: null }, uRock: { value: null },
      uSun: { value: sky.air.sun }, uSunW: { value: sky.air.sun }, uSunE: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() },
      uFog: { value: sky.air.fog }, uGlow: { value: sky.air.glow }, uHaze: { value: 0.00006 }, uVeil: { value: 0 }, uLobe: { value: 6 },
      uLines: { value: new THREE.Vector3(snowline, treeline, winter) }, uEyeH: { value: 0 }, uTurn: { value: turn }, uBase: { value: 0 },
    };
    this.turn = turn;
    this.drop = drop;
    this.inner = inner;
    this.rim = rim;
    this.at = at;             // viewpoint, in elevation samples
  }

  async load() {
    const [img, rock] = await Promise.all([pixels(`dem/${this.file}.webp`), color('tex/rock_face_03_c.webp')]);
    const n = img.width, H = new Float32Array(n * n);
    for (let i = 0; i < H.length; i++) H[i] = (img.data[i * 4] * 256 + img.data[i * 4 + 1]) / 8;
    // Knock out the 1/8 m terracing before taking slopes.
    const at = (x, y) => H[Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))];
    const height = new THREE.DataTexture(H, n, n, THREE.RedFormat, THREE.FloatType);
    height.minFilter = height.magFilter = THREE.LinearFilter;
    height.needsUpdate = true;
    const N = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) / (2 * PIXEL), dy = (at(x, y + 1) - at(x, y - 1)) / (2 * PIXEL);
      const l = 1 / Math.hypot(dx, 1, dy), k = (y * n + x) * 4;
      const cavity = (at(x + 3, y) + at(x - 3, y) + at(x, y + 3) + at(x, y - 3)) / 4 - at(x, y);
      N[k] = (-dx * l * 0.5 + 0.5) * 255; N[k + 1] = (-dy * l * 0.5 + 0.5) * 255;
      N[k + 2] = Math.min(255, Math.max(0, 128 + cavity * 2.2)); N[k + 3] = 255;
    }
    const normal = new THREE.DataTexture(N, n, n);
    normal.minFilter = THREE.LinearMipmapLinearFilter; normal.magFilter = THREE.LinearFilter;
    normal.generateMipmaps = true; normal.anisotropy = 8; normal.needsUpdate = true;
    const [vx, vy] = this.at;
    this.base = at(vx, vy) + this.drop;
    this.uniforms.uBase.value = this.base;
    this.uniforms.uHeight.value = height;
    this.uniforms.uNormal.value = normal;
    this.uniforms.uRock.value = rock;

    const bi = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
      return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
    };
    const A = 1280, R = 300, r0 = this.inner, r1 = 13500;
    const pos = new Float32Array((A + 1) * (R + 1) * 3), uv = new Float32Array((A + 1) * (R + 1) * 2), idx = new Uint32Array(A * R * 6);
    const ct = Math.cos(this.turn), st = Math.sin(this.turn);
    for (let j = 0, k = 0; j <= R; j++) {
      const r = r0 * (r1 / r0) ** (j / R);
      for (let i = 0; i <= A; i++, k++) {
        const a = i / A * Math.PI * 2, x = Math.sin(a) * r, z = -Math.cos(a) * r;
        const mx = (x * ct - z * st) / PIXEL + vx, my = (x * st + z * ct) / PIXEL + vy;
        // Lower the inner rim: the playable hill hides it.
        const rim = 1 - Math.min(1, j / 18);
        pos.set([x * BACKDROP, (bi(mx, my) - this.base - rim * this.rim) * BACKDROP, z * BACKDROP], k * 3);
        uv.set([(mx + 0.5) / n, (my + 0.5) / n], k * 2);
      }
    }
    for (let j = 0, k = 0; j < R; j++) for (let i = 0; i < A; i++) {
      const a = j * (A + 1) + i, b = a + 1, c = a + A + 1, d = c + 1;
      idx.set([a, b, c, b, d, c], k); k += 6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mesh = this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.DoubleSide, toneMapped: false, fog: false,
      vertexShader: /* glsl */`
        varying vec2 q; varying vec3 rel; varying float alt;
        uniform float uBase;
        void main(){
          q=uv; vec4 w=modelMatrix*vec4(position,1.); rel=(w.xyz-cameraPosition)/${BACKDROP.toFixed(2)};
          alt=position.y/${BACKDROP.toFixed(2)}+uBase; gl_Position=projectionMatrix*viewMatrix*w;
        }`,
      fragmentShader: /* glsl */`
        varying vec2 q; varying vec3 rel; varying float alt;
        uniform sampler2D uNormal,uShade,uRock; uniform vec3 uSun,uSunW,uSunE,uAmb,uFog,uGlow,uLines; uniform float uHaze,uLobe,uTurn,uVeil;
        ${NOISE}
        void main(){
          vec3 t=texture2D(uNormal,q).rgb; vec2 s=t.rg*2.-1.;
          vec3 N=vec3(s.x,sqrt(max(.02,1.-dot(s,s))),s.y);
          vec2 m=q*1024.*${PIXEL.toFixed(2)};          // map metres
          float dist=length(rel), near=smoothstep(9000.,2200.,dist);
          // Erosion the 26 m survey cannot see: gullies along the fall line plus fractured rock.
          vec2 fall=normalize(N.xz+1e-4); vec2 g=vec2(dot(m,vec2(-fall.y,fall.x)),dot(m,fall));
          float steep=1.-N.y;
          float e=9., r0=fbm2(m*.011)+.5*fbm2(m*.047), rx=fbm2((m+vec2(e,0))*.011)+.5*fbm2((m+vec2(e,0))*.047), rz=fbm2((m+vec2(0,e))*.011)+.5*fbm2((m+vec2(0,e))*.047);
          float rough=mix(.35,2.3,smoothstep(.10,.38,steep));
          vec3 D=normalize(N-vec3(rx-r0,0.,rz-r0)*rough*1.6);
          float gully=noise2(vec2(g.x*.022,alt*.0035))*.6+noise2(vec2(g.x*.07,alt*.011))*.4;
          vec3 side=abs(N); vec2 tuv=side.x>side.z?vec2(m.y,alt):vec2(m.x,alt);
          vec3 tex=texture2D(uRock,tuv/420.).rgb*.6+texture2D(uRock,tuv.yx/95.+.37).rgb*.4;
          float lum=dot(tex,vec3(.3,.6,.1));
          vec3 rock=mix(vec3(lum),tex,.35)*vec3(.74,.78,.86)*(.55+.75*gully);
          vec3 snow=vec3(.88,.91,.96);
          float line=uLines.x+(r0-.75)*620.+(gully-.5)*500.;
          float hold=smoothstep(.40,.17,1.-D.y+(gully-.5)*.46+(lum-.3)*.4);
          float cover=hold*smoothstep(line-260.,line+240.,alt);
          // Below the treeline: conifer forest with clearings, dusted white in winter.
          float wood=smoothstep(uLines.y+160.,uLines.y-240.,alt+(r0-.7)*420.)*smoothstep(.62,.30,steep);
          float clear_=smoothstep(.50,.60,fbm2(m*.0021+3.)+steep*.35);
          vec3 meadow=mix(vec3(.085,.115,.035),vec3(.14,.13,.06),noise2(m*.004));
          float crown=mix(.5,noise2(m*.13)*.65+noise2(m*.31)*.35,near); vec3 trees=mix(vec3(.010,.021,.011),vec3(.040,.060,.026),clamp(noise2(m*.045)*noise2(m*.013+4.)*1.1+(crown-.5)*1.5+.12,0.,1.));
          meadow*=mix(1.,.72+.56*noise2(m*.21),near);
          vec3 low=mix(meadow,trees,wood*clear_);
          low=mix(low,mix(snow*.95,mix(trees*1.4,snow*.42,.30+.35*noise2(m*.03)),wood*clear_),uLines.z);
          vec3 bare=mix(low,rock,smoothstep(.22,.42,steep+(lum-.3)*.3)+smoothstep(uLines.y+80.,uLines.y+420.,alt)*(1.-uLines.z)*.75*step(.0,1.));
          bare=mix(bare,rock,clamp(smoothstep(.30,.46,steep),0.,1.));
          vec3 alb=mix(bare,snow,cover);
          float shade=texture2D(uShade,q).r;
          float ndl=max(dot(D,uSun),0.)*step(0.,dot(N,uSun)+.12);
          float ao=clamp(1.-(t.b-.5)*2.2,.45,1.15);
          vec3 c=alb/3.14159*(uSunE*ndl*shade+uAmb*(.55+.45*D.y)*ao*3.14159);
          c+=alb*uSunE*.035*shade*cover;
          float air=1.-exp(-uVeil-uHaze*dist*(1.+smoothstep(600.,-900.,rel.y)*1.4));
          float lobe=pow(max(dot(normalize(rel),uSunW),0.),uLobe);
          c=mix(c,uFog+uGlow*lobe,clamp(air,0.,1.));
          gl_FragColor=vec4(c,1.);
        }`,
    }));
    mesh.renderOrder = -900;
    mesh.frustumCulled = false;
    // Hand the playable terrain a clean depth buffer.
    mesh.onAfterRender = (renderer) => { renderer.state.buffers.depth.setMask(true); renderer.clearDepth(); };
    this.group.add(mesh);

    this.shadeRT = new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false, minFilter: THREE.LinearFilter });
    this.uniforms.uShade.value = this.shadeRT.texture;
    this.march = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, uniforms: { h: { value: height }, s: { value: new THREE.Vector3() } },
      vertexShader: `varying vec2 q; void main(){ q=uv; gl_Position=vec4(position.xy,0.,1.); }`,
      fragmentShader: /* glsl */`
        varying vec2 q; uniform sampler2D h; uniform vec3 s;
        void main(){
          float y=texture2D(h,q).r+14.; vec2 d=normalize(s.xz)/1024.; float up=s.y/length(s.xz)*${PIXEL.toFixed(2)};
          float lit=1., t=1.5;
          for(int i=0;i<150;i++){
            vec2 p=q+d*t; if(p.x<0.||p.y<0.||p.x>1.||p.y>1.)break;
            float clear_=(y+up*t)-texture2D(h,p).r; lit=min(lit,clear_/(t*2.4)+.5); if(lit<=0.)break; t+=1.+t*.02;
          }
          gl_FragColor=vec4(vec3(smoothstep(0.,1.,lit)),1.);
        }`,
    }));
    this.march.frustumCulled = false;
    this.marchCam = new THREE.Camera();
    return this;
  }

  /** Recompute cast shadows; call when the sun has moved. */
  relight(sunColor, ambient) {
    const { x, y, z } = this.sky.air.sun, c = Math.cos(this.turn), s = Math.sin(this.turn);
    this.march.material.uniforms.s.value.set(x * c - z * s, Math.max(y, 0.02), x * s + z * c);
    // The mesh was laid out in world axes, normals in map axes: rotate the sun, not the map.
    this.uniforms.uSun.value = this.march.material.uniforms.s.value;
    this.uniforms.uSunE.value.copy(sunColor);
    this.uniforms.uAmb.value.copy(ambient);
    const old = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.shadeRT);
    this.renderer.render(this.march, this.marchCam);
    this.renderer.setRenderTarget(old);
  }

  follow(camera, lift = 0) {
    this.group.position.set(camera.position.x, camera.position.y + lift * BACKDROP, camera.position.z);
  }
}
