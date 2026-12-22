import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, Effect, EffectAttribute, BloomEffect, BlendFunction, Pass,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { NOISE } from './assets.js';

// ------------------------------------------------------------------
// Aerial perspective. The backdrop clears depth after itself, so depth 1 is
// always "already hazed" sky or mountain.
// ------------------------------------------------------------------
class AirEffect extends Effect {
  constructor(air, camera) {
    super('Air', /* glsl */`
      uniform vec3 uFog, uGlow, uSun, uEye;
      uniform vec4 uAir;      // density, height falloff, reference height, sun lobe
      uniform float uMist;    // drifting banks, 0..1
      uniform float uClock;
      uniform mat4 uInv;
      ${NOISE}
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor){
        if(depth>=.9999995){ outputColor=inputColor; return; }
        vec4 h=uInv*vec4(vec3(uv,depth)*2.-1.,1.);
        vec3 world=h.xyz/h.w, ray=world-uEye;
        float dist=length(ray); vec3 dir=ray/dist;
        // Closed form for density falling exponentially with height.
        float k=uAir.y, dy=dir.y*dist*k;
        float body=abs(dy)>.002 ? (1.-exp(-dy))/dy : 1.-dy*.5;
        float amount=uAir.x*dist*exp(-clamp((uEye.y-uAir.z)*k,-3.,8.))*clamp(body,.02,4.);
        if(uMist>.001){
          vec2 q=(uEye+dir*min(dist,90.)*.55).xz*.021+vec2(uClock*.045,uClock*.03);
          amount*=mix(1.,.45+1.25*fbm2(q),uMist);
        }
        float t=exp(-amount);
        float lobe=pow(max(dot(dir,uSun),0.),uAir.w);
        outputColor=vec4(mix(uFog+uGlow*lobe,inputColor.rgb,t),inputColor.a);
      }`, {
      attributes: EffectAttribute.DEPTH,
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uFog', { value: air.fog }], ['uGlow', { value: air.glow }], ['uSun', { value: air.sun }],
        ['uEye', { value: new THREE.Vector3() }], ['uAir', { value: air.params }],
        ['uMist', { value: 0 }], ['uClock', { value: 0 }], ['uInv', { value: new THREE.Matrix4() }],
      ]),
    });
    this.camera = camera;
    this.air = air;
  }
  update(renderer, input, dt) {
    const u = this.uniforms;
    u.get('uEye').value.setFromMatrixPosition(this.camera.matrixWorld);
    u.get('uInv').value.copy(this.camera.matrixWorld).multiply(this.camera.projectionMatrixInverse);
    u.get('uMist').value = this.air.mist;
    u.get('uClock').value += dt;
  }
}

// ------------------------------------------------------------------
// Camera motion blur from depth reprojection. The rider travels with the
// camera, so everything nearer than the rider stays sharp.
// ------------------------------------------------------------------
class ShutterEffect extends Effect {
  constructor(camera) {
    super('Shutter', /* glsl */`
      uniform mat4 uNow, uBefore; uniform float uShutter; uniform vec2 uNear;
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor){
        vec4 h=uNow*vec4(vec3(uv,depth)*2.-1.,1.); vec3 w=h.xyz/h.w;
        vec4 p=uBefore*vec4(w,1.); vec2 v=(uv-(p.xy/p.w*.5+.5))*uShutter;
        float dist=-getViewZ(depth);
        v*=smoothstep(uNear.x,uNear.y,dist);
        float l=length(v*resolution); if(l<.75){ outputColor=inputColor; return; }
        v*=min(1.,42./l);
        float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
        vec3 sum=inputColor.rgb; float n=1.;
        for(int i=0;i<9;i++){
          vec2 q=uv+v*((float(i)+.5+j)/9.-.5);
          float d=-getViewZ(readDepth(q));
          float ok=smoothstep(uNear.x*.92,uNear.y,d);      // never smear the rider into the snow
          sum+=min(texture2D(inputBuffer,q).rgb,vec3(24.))*ok; n+=ok;
        }
        outputColor=vec4(sum/n,inputColor.a);
      }`, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uNow', { value: new THREE.Matrix4() }], ['uBefore', { value: new THREE.Matrix4() }],
        ['uShutter', { value: 0.5 }], ['uNear', { value: new THREE.Vector2(5, 9) }],
      ]),
    });
    this.camera = camera;
    this.last = new THREE.Matrix4();
    this.scratch = new THREE.Matrix4();
    this.cut = true;
  }
  update(renderer, input, dt) {
    const c = this.camera, u = this.uniforms;
    u.get('uNow').value.copy(c.matrixWorld).multiply(c.projectionMatrixInverse);
    this.scratch.copy(c.projectionMatrix).multiply(c.matrixWorldInverse);
    u.get('uBefore').value.copy(this.cut ? this.scratch : this.last);
    // Constant 1/90 s exposure whatever the display refresh rate is.
    u.get('uShutter').value = Math.min(1, (1 / 90) / Math.max(dt, 1 / 240)) * this.amount;
    this.last.copy(this.scratch);
    this.cut = false;
  }
  amount = 1;
}

// ------------------------------------------------------------------
// Lens and film: rain on the glass, AgX response, slight fringing, grain.
// ------------------------------------------------------------------
class FilmEffect extends Effect {
  constructor() {
    super('Film', /* glsl */`
      uniform float uExposure, uDrops, uClock, uFlash, uSat, uContrast; uniform vec3 uTint;
      ${NOISE}
      vec3 agx(vec3 c){
        const mat3 inM=mat3(.856627153315983,.137318972929847,.11189821299995,.0951212405381588,.761241990602591,.0767994186031903,.0482516061458583,.101439036467562,.811302368396859);
        const mat3 outM=mat3(1.1271005818144368,-.1413297634984383,-.14132976349843826,-.11060664309660323,1.157823702216272,-.11060664309660294,-.016493938717834573,-.016493938717834257,1.2519364065950405);
        const mat3 to2020=mat3(.6274,.0691,.0164,.3293,.9195,.0880,.0433,.0113,.8956);
        const mat3 from2020=mat3(1.6605,-.1246,-.0182,-.5876,1.1329,-.1006,-.0728,-.0083,1.1187);
        c=inM*(to2020*c); c=clamp((log2(max(c,1e-10))+12.47393)/16.5,0.,1.);
        vec3 x2=c*c,x4=x2*x2;
        c=15.5*x4*x2-40.14*x4*c+31.96*x4-6.868*x2*c+.4298*x2+.1191*c-.00232;
        // look
        float l=dot(c,vec3(.2126,.7152,.0722));
        c=pow(max(c,0.),vec3(uContrast))*uTint; l=dot(c,vec3(.2126,.7152,.0722)); c=l+uSat*(c-l);
        c=outM*c; c=pow(max(c,0.),vec3(2.2));
        return clamp(from2020*c,0.,1.);
      }
      vec3 drop(vec2 uv,float scale,float seed){
        vec2 q=uv*vec2(resolution.x/resolution.y,1.)*scale; q.y+=uClock*(.05+.12*hash12(vec2(floor(q.x),seed)));
        vec2 id=floor(q),f=fract(q)-.5; float n=hash12(id+seed),m=hash12(id+seed+7.7);
        float life=fract(uClock*(.10+.14*m)+n*7.); float on=step(1.-uDrops*.55,m)*smoothstep(0.,.04,life)*smoothstep(1.,.55,life);
        vec2 c=(vec2(n,m)-.5)*.55; vec2 d=(f-c)*vec2(1.,.82); float r=(.03+.075*n*n)*on; float k=length(d);
        float in_=smoothstep(r,r*.35,k)*step(.001,r);
        return vec3(-d/max(r,.001)*in_,in_);
      }
      void mainUv(inout vec2 uv){
        if(uDrops>.01){
          vec3 a=drop(uv,9.,1.3)+drop(uv,17.,9.1)*.6+drop(uv,26.,4.4)*.4;
          uv+=a.xy*.026;
        }
      }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){
        vec2 q=uv-.5; float r2=dot(q,q);
        vec3 c=inputColor.rgb;
        c*=uExposure*(1.-.55*smoothstep(.12,.62,r2))*(1.+uFlash);
        c=agx(c);
        float l=dot(c,vec3(.2126,.7152,.0722));
        float g=hash12(gl_FragCoord.xy+fract(uClock)*vec2(917.,431.))+hash12(gl_FragCoord.yx+fract(uClock*1.7)*vec2(271.,613.))-1.;
        c+=g*.011*(.35+sqrt(max(l,0.))*.55);
        outputColor=vec4(max(c,0.),1.);
      }`, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map(Object.entries({
        uExposure: 1, uDrops: 0, uClock: 0, uFlash: 0, uSat: 1.32, uContrast: 1.26,
      }).map(([k, value]) => [k, { value }]).concat([['uTint', { value: new THREE.Vector3(1, 1, 1) }]])),
    });
  }
  update(renderer, input, dt) {
    const c = this.uniforms.get('uClock');
    c.value = (c.value + dt) % 600;
  }
}

// Keeps last frame's radiance and distance so wet asphalt can mirror the scene.
class HistoryPass extends Pass {
  constructor(camera) {
    super('History');
    this.needsSwap = false; this.needsDepthTexture = true; this.eye = camera;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.vp = new THREE.Matrix4(); this.v = new THREE.Matrix4();
    this.fullscreenMaterial = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false, uniforms: { t: { value: null }, d: { value: null }, nf: { value: new THREE.Vector2() }, cap: { value: 80 } },
      vertexShader: 'varying vec2 q; void main(){ q=position.xy*.5+.5; gl_Position=vec4(position.xy,1.,1.); }',
      fragmentShader: `varying vec2 q; uniform sampler2D t,d; uniform vec2 nf; uniform float cap;
        void main(){ float z=texture2D(d,q).r; float dist=z>=.9999995?9000.:nf.x*nf.y/(nf.y-z*(nf.y-nf.x)); gl_FragColor=vec4(min(texture2D(t,q).rgb,vec3(cap)),dist); }`,
    });
  }
  setDepthTexture(t) { this.fullscreenMaterial.uniforms.d.value = t; }
  setSize(w, h) { this.rt.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); }
  render(renderer, input) {
    const u = this.fullscreenMaterial.uniforms, c = this.eye;
    u.t.value = input.texture; u.nf.value.set(c.near, c.far);
    this.v.copy(c.matrixWorldInverse); this.vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    renderer.setRenderTarget(this.rt); renderer.render(this.scene, this.camera);
    this.filled = true;
  }
}

export class Pipeline {
  constructor(renderer, scene, camera, air) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.air = air;
    this.level = 2;
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
    this.composer.autoRenderToScreen = true;
    this.composer.addPass(new RenderPass(scene, camera));
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.ao = new N8AOPostPass(scene, camera, size.x, size.y);
    Object.assign(this.ao.configuration, {
      aoRadius: 1.1, distanceFalloff: 1, intensity: 2.6, gammaCorrection: false, halfRes: true,
      depthAwareUpsampling: true, color: new THREE.Color(0, 0, 0),
    });
    this.ao.setQualityMode('Medium');
    this.composer.addPass(this.ao);
    this.fog = new AirEffect(air, camera);
    this.composer.addPass(new EffectPass(camera, this.fog));
    this.past = new HistoryPass(camera);
    this.past.enabled = false;
    this.composer.addPass(this.past);
    this.shutter = new ShutterEffect(camera);
    this.shutterPass = new EffectPass(camera, this.shutter);
    this.composer.addPass(this.shutterPass);
    this.bloom = new BloomEffect({ intensity: 0.55, luminanceThreshold: 2.4, luminanceSmoothing: 0.8, mipmapBlur: true, radius: 0.72, levels: 7 });
    this.film = new FilmEffect();
    this.composer.addPass(new EffectPass(camera, this.bloom, this.film));
  }

  set(name, value) { this.film.uniforms.get(name).value = value; }

  /** Hand the previous frame to a material's reflection uniforms. */
  history(u, cap) {
    // Lamps mirror through their own specular term; marching their thin heads only streaks.
    this.past.fullscreenMaterial.uniforms.cap.value = cap;
    this.past.enabled = this.level > 0 && u.uWet.value > 0.02;
    u.uHistOn.value = this.past.enabled && this.past.filled && !this.shutter.cut ? 1 : 0;
    u.uHist.value = this.past.rt.texture; u.uHistVP.value.copy(this.past.vp); u.uHistV.value.copy(this.past.v);
  }

  /** Build every shader before the first frame needs it, off the main thread where possible. */
  async warm() {
    const { renderer } = this, old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.composer.inputBuffer);
    const job = renderer.compileAsync(this.scene, this.camera);
    renderer.setRenderTarget(old);
    await Promise.race([job, new Promise((done) => setTimeout(done, 15000))]);
  }

  resize(w, h) { this.composer.setSize(w, h); }

  quality(level) {
    // 0 = integrated graphics, 1 = balanced, 2 = everything
    this.level = level;
    this.composer.multisampling = level > 0 ? 4 : 0;
    this.ao.enabled = level > 0;
    this.shutterPass.enabled = level > 0;
  }

  render(dt) { this.composer.render(dt); }
}
