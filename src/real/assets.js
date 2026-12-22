import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Photographed and scanned source material, packed by hand into /public/real.
// Everything is cached by path, so both snow riders and the road share uploads.
const ROOT = 'real/';
const cache = new Map();
const listeners = new Set();
let started = 0, done = 0;

export function onProgress(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function track(key, make) {
  if (!cache.has(key)) {
    started++;
    const job = make().then((value) => {
      done++;
      for (const fn of listeners) fn(done / started);
      return value;
    });
    job.catch(() => cache.delete(key));
    cache.set(key, job);
  }
  return cache.get(key);
}

const images = new THREE.ImageLoader();
const gltf = new GLTFLoader();

/** flip:false keeps row 0 at v=0, which is how the atlases were baked. */
export function texture(path, { srgb = false, repeat = true, flip = true, aniso = 8, mip = true } = {}) {
  return track(`${path}|${srgb}|${flip}|${repeat}`, async () => {
    const image = await images.loadAsync(ROOT + path);
    await image.decode?.().catch(() => {});
    const t = new THREE.Texture(image);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.flipY = flip;
    t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.anisotropy = aniso;
    t.generateMipmaps = mip;
    t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  });
}

export const color = (path, options) => texture(path, { srgb: true, ...options });

export function model(path) {
  return track(path, () => gltf.loadAsync(ROOT + path));
}

export function data(path) {
  return track(path, () => fetch(ROOT + path).then((r) => {
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  }));
}

/** Raw pixels, for the elevation maps the CPU has to read. */
export function pixels(path) {
  return track('px:' + path, async () => {
    const image = await images.loadAsync(ROOT + path);
    const c = document.createElement('canvas');
    c.width = image.width; c.height = image.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(0, 0, c.width, c.height);
  });
}

// Shared GLSL. Hash without sine keeps the pattern identical across GPUs.
export const NOISE = /* glsl */`
  float hash12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float noise2(vec2 p){
    vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash12(i),hash12(i+vec2(1,0)),f.x),mix(hash12(i+vec2(0,1)),hash12(i+1.),f.x),f.y);
  }
  float fbm2(vec2 p){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*noise2(p); p=mat2(1.6,1.2,-1.2,1.6)*p+7.3; a*=.5; } return s; }
`;

/** Chain a shader patch onto whatever already hooks the material (e.g. cascaded shadows). */
export function patch(material, key, fn) {
  const before = material.onBeforeCompile;
  const oldKey = material.customProgramCacheKey?.bind(material);
  const base = oldKey ? oldKey() : '';
  material.onBeforeCompile = (shader, renderer) => {
    before?.call(material, shader, renderer);
    fn(shader);
  };
  material.customProgramCacheKey = () => base + '|' + key;
  return material;
}
