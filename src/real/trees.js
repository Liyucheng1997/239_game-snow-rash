import * as THREE from 'three';
import { color, data, texture, patch } from './assets.js';

// Trees are scans reduced to ~220 branch cards baked from the real needles, with
// eight-view impostors past CARD_FAR. Normals live in tree space, so light wraps
// round the crown instead of flashing from card to card.
const CARD_FAR = 48, FADE = 5;

const VERT = /* glsl */`
  attribute vec2 aFade; varying vec2 vSpin; varying float vDither; varying vec3 vTree;
  uniform float uClock,uSway;`;
const SPIN = /* glsl */`
  { vec3 ax=instanceMatrix[0].xyz; float s=length(ax); vSpin=vec2(ax.x,ax.z)/s; vDither=aFade.x; }`;
const SCREEN_DOOR = /* glsl */`
  float ign=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
  if(vDither>=0.?ign>vDither:ign<=-vDither)discard;`;
const NORMAL = (map) => /* glsl */`
  vec4 baked=texture2D(${map},vMapUv); vec2 bx=baked.rg*2.-1.; vec3 tn=vec3(bx.x,sqrt(max(.04,1.-dot(bx,bx))),bx.y);
  vec3 wn=vec3(vSpin.x*tn.x-vSpin.y*tn.z,tn.y,vSpin.y*tn.x+vSpin.x*tn.z);
  vec3 normal=normalize((viewMatrix*vec4(wn,0.)).xyz); vec3 nonPerturbedNormal=normal;`;

/** Lay the baked snow over the needles once, on the GPU, and keep the result. */
function dress(renderer, green, snow, size, amount) {
  const rt = new THREE.WebGLRenderTarget(size[0], size[1], { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8, depthBuffer: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthTest: false, blending: THREE.NoBlending, toneMapped: false, uniforms: { a: { value: green }, b: { value: snow }, k: { value: amount } },
    vertexShader: 'varying vec2 q; void main(){ q=uv; gl_Position=vec4(position.xy,0.,1.); }',
    // Still gamma encoded; the leaf shader decodes after sampling.
    fragmentShader: `varying vec2 q; uniform sampler2D a,b; uniform float k;
      void main(){ vec4 g=texture2D(a,q), s=texture2D(b,q); float w=smoothstep(.12,.8,s.b)*k;
        vec3 c=mix(pow(g.rgb,vec3(1.18))*vec3(.62,.74,.74),vec3(.925,.945,.975),w); gl_FragColor=vec4(c,mix(g.a,max(g.a,s.a),k)); }`,
  }));
  quad.frustumCulled = false;
  const old = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(quad, new THREE.Camera());
  renderer.setRenderTarget(old);
  quad.material.dispose();
  return rt.texture;
}

export class TreeKind {
  async load(renderer, name, { snow = 0, tint = 1 } = {}) {
    const raw = { flip: false, repeat: false };
    const [info, c, s, ic, is, bark] = await Promise.all([
      data(`tree/${name}.json`), texture(`tree/${name}_card_c.webp`, raw), texture(`tree/${name}_card_s.webp`, raw),
      texture(`tree/${name}_imp_c.webp`, raw), texture(`tree/${name}_imp_s.webp`, raw), color(`tree/${name}_bark.webp`),
    ]);
    this.info = info;
    this.uniforms = { uClock: { value: 0 }, uSway: { value: 0 }, uWet: { value: 0 }, uCrust: { value: snow } };
    const cardMap = dress(renderer, c, s, [info.size, info.size], snow), impMap = dress(renderer, ic, is, [2048, 2048], snow);

    // --- branch cards ---
    const pos = [], uv = [], idx = [], out = [], A = info.size;
    info.cards.forEach(([ox, oy, oz, ux, uy, uz, vx, vy, vz, hx, hy, rx, ry, rw, rh], i) => {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        pos.push(ox + ux * a * hx + vx * b * hy, oy + uy * a * hx + vy * b * hy, oz + uz * a * hx + vz * b * hy);
        uv.push((rx + (a + 1) / 2 * rw) / A, (ry + (b + 1) / 2 * rh) / A);
        out.push(0, 1, 0);
      }
      const k = i * 4; idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(out, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.cards = g;
    this.cardMat = this._leaf(cardMap, s, 'card', tint);

    const t = new THREE.BufferGeometry();
    t.setAttribute('position', new THREE.Float32BufferAttribute(info.tp, 3));
    t.setAttribute('normal', new THREE.Float32BufferAttribute(info.tn, 3));
    t.setAttribute('uv', new THREE.Float32BufferAttribute(info.tu, 2));
    this.trunk = t;
    this.barkMat = new THREE.MeshStandardMaterial({ map: bark, roughness: 0.95 });
    this.barkMat.color.setScalar(0.75);
    patch(this.barkMat, 'bark' + snow, (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + SPIN + '\nvTree=position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDither; varying vec2 vSpin; varying vec3 vTree; uniform float uCrust;')
        .replace('#include <clipping_planes_fragment>', SCREEN_DOOR)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float wind=vSpin.x*normalize(vTree.xz+1e-4).x-vSpin.y*normalize(vTree.xz+1e-4).y;
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.85,.88,.94),uCrust*smoothstep(.25,.8,wind+fract(sin(dot(floor(vTree*46.),vec3(12.9,78.2,37.7)))*4375.)*.5-.12));`);
    });

    // --- far view ---
    const q = new THREE.PlaneGeometry(2, 2);
    this.imp = q;
    this.impMat = this._leaf(impMap, is, 'imp', tint);
    this.impDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: impMap, alphaTest: 0.4 });
    this.cardDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: cardMap, alphaTest: 0.35, side: THREE.DoubleSide });
    for (const [m, kind] of [[this.impDepth, 'imp'], [this.cardDepth, 'card']]) this._billboard(m, kind, true);
    return this;
  }

  _leaf(map, normals, kind, tint) {
    const m = new THREE.MeshStandardMaterial({ map, alphaTest: kind === 'card' ? 0.38 : 0.42, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.86, envMapIntensity: 0.95 });
    m.color.setScalar(tint);
    const baked = { value: normals };
    this._billboard(m, kind, false);
    patch(m, 'leaf' + kind, (sh) => {
      sh.uniforms.uBaked = baked;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uBaked; varying vec2 vSpin; varying float vDither;')
        .replace('#include <clipping_planes_fragment>', SCREEN_DOOR)
        .replace('#include <map_fragment>', `
          vec4 leaf=texture2D(map,vMapUv); vec2 px=vMapUv*vec2(textureSize(map,0)); float lod=.5*log2(max(dot(dFdx(px),dFdx(px)),dot(dFdy(px),dFdy(px))));
          leaf.a*=1.+max(0.,lod)*.22; diffuseColor*=vec4(pow(leaf.rgb,vec3(2.2)),leaf.a);`)
        .replace('#include <normal_fragment_begin>', 'float faceDirection=1.;\n' + NORMAL('uBaked'))
        .replace('#include <normal_fragment_maps>', '');
    });
    return m;
  }

  _billboard(m, kind, depth) {
    const { hr, hh, H } = this.info;
    patch(m, kind + depth, (sh) => {
      Object.assign(sh.uniforms, this.uniforms);
      const place = kind === 'card' ? /* glsl */`
        { float k=transformed.y*transformed.y*.004*uSway; float ph=instanceMatrix[3].x*.7+instanceMatrix[3].z*.3;
          transformed.x+=k*(sin(uClock*1.3+ph)+.35*sin(uClock*4.1+transformed.y*1.7+ph)); transformed.z+=k*.6*sin(uClock*1.7+ph*1.3); }`
        : /* glsl */`
        { vec3 root=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
          vec2 e=${depth ? 'vec2(viewMatrix[0][2],viewMatrix[2][2])' : 'cameraPosition.xz-root.xz'}; e=normalize(e+1e-5);
          vec2 c=vec2(vSpin.x*e.x+vSpin.y*e.y,-vSpin.y*e.x+vSpin.x*e.y);
          float turn=atan(c.x,c.y)/.78539816; float pick=mod(floor(turn+aFade.y),8.);
          float a=pick*.78539816; vec2 cell=vec2(mod(pick,4.),floor(pick/4.));
          transformed=vec3(position.x*${hr.toFixed(4)}*c.y,position.y*${hh.toFixed(4)}+${(H / 2).toFixed(4)},-position.x*${hr.toFixed(4)}*c.x);
          vMapUv=(cell+(position.xy*.5+.5)*vec2(.998,.998)+.001)/vec2(4.,2.); }`;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + SPIN + place);
    });
  }
}

/** All trees of a scene. Static list in, per-frame near/far split out. */
export class Grove {
  constructor(scene, kinds, rig, { cards = 260, far = 2600, cardFar = CARD_FAR } = {}) {
    this.kinds = kinds;
    this.cardFar = cardFar;
    this.items = kinds.map(() => new Map());
    this.serial = 0;
    this.sets = kinds.map((k) => {
      const mk = (geo, mat, n, depth) => {
        const g = geo.clone();
        g.setAttribute('aFade', new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage));
        const m = new THREE.InstancedMesh(g, rig.material(mat), n);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.count = 0; m.frustumCulled = false; m.castShadow = m.receiveShadow = true;
        if (depth) m.customDepthMaterial = depth;
        scene.add(m);
        return m;
      };
      return { card: mk(k.cards, k.cardMat, cards, k.cardDepth), trunk: mk(k.trunk, k.barkMat, cards), imp: mk(k.imp, k.impMat, far, k.impDepth) };
    });
    // A flat impostor facing the lens cannot take shadows from one facing the sun.
    for (const s of this.sets) s.imp.receiveShadow = false;
    this.at = new THREE.Vector3(1e9, 0, 0);
    this.dirty = true;
    this.o = new THREE.Object3D();
  }

  add(kind, x, y, z, height, spin = Math.random() * 6.283, squash = 1) {
    const s = height / this.kinds[kind].info.H;
    this.o.position.set(x, y, z); this.o.rotation.set(0, spin, 0); this.o.scale.set(s * squash, s, s * squash); this.o.updateMatrix();
    const id = ++this.serial;
    this.items[kind].set(id, { x, y, z, m: this.o.matrix.clone().elements, r: Math.random() });
    this.dirty = true;
    return [kind, id];
  }
  remove([kind, id]) { this.items[kind].delete(id); this.dirty = true; }
  clear() { this.items.forEach((m) => m.clear()); this.dirty = true; }

  update(camera, clock, sway = 0.5) {
    for (const k of this.kinds) { k.uniforms.uClock.value = clock; k.uniforms.uSway.value = sway; }
    if (!this.dirty && this.at.distanceToSquared(camera.position) < 1) return;
    this.at.copy(camera.position); this.dirty = false;
    const C = this.cardFar, { x: cx, z: cz } = camera.position;
    this.sets.forEach((set, k) => {
      const nc = set.card.instanceMatrix.count, ni = set.imp.instanceMatrix.count;
      const ca = set.card.instanceMatrix.array, ta = set.trunk.instanceMatrix.array, ia = set.imp.instanceMatrix.array;
      const cf = set.card.geometry.attributes.aFade.array, tf = set.trunk.geometry.attributes.aFade.array, jf = set.imp.geometry.attributes.aFade.array;
      let c = 0, i = 0;
      for (const t of this.items[k].values()) {
        const d = Math.hypot(t.x - cx, t.z - cz), w = THREE.MathUtils.clamp((C - d) / FADE, 0, 1);
        if (w > 0 && c < nc) { ca.set(t.m, c * 16); ta.set(t.m, c * 16); cf[c * 2] = tf[c * 2] = w; cf[c * 2 + 1] = t.r; c++; }
        if (w < 1 && i < ni) { ia.set(t.m, i * 16); jf[i * 2] = w > 0 ? -w : 1; jf[i * 2 + 1] = t.r; i++; }
      }
      set.card.count = set.trunk.count = c; set.imp.count = i;
      for (const m of [set.card, set.trunk, set.imp]) { m.instanceMatrix.needsUpdate = true; m.geometry.attributes.aFade.needsUpdate = true; }
    });
  }
}
