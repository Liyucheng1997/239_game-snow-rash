import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const { sin, cos, abs } = Math;
const V = THREE.Vector3;
const rubber = 0x141c29, webbing = 0x273446, ice = 0xf6faff;
const shell = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.79 });
const hard = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.16 });

// Small ripstop pattern in garment space. Filter it out before the weave
// becomes sub-pixel to avoid shimmer when the camera pulls back.
shell.onBeforeCompile = shader => {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 cloth;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\ncloth = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 cloth;')
    .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 thread = vec2(cloth.x + cloth.z*0.68,cloth.y - cloth.z*0.27)*89.;
      float fade = 1.-smoothstep(.2,.65,length(fwidth(thread)));
      vec2 ridge = smoothstep(vec2(.57),vec2(.98),cos(thread*6.2831853));
      diffuseColor.rgb *= 1.+(max(ridge.x,ridge.y)-0.4)*0.13*fade;
    `);
};

// All rigid details on a bone share one draw per finish.
class Tailor {
  constructor(parent) {
    this.parent = parent;
    this.parts = new Map();
  }
  add(g, color, mat = shell) {
    g.deleteAttribute('uv');
    if (!g.attributes.color) {
      const col = new THREE.Color(color);
      const a = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < a.length; i += 3) col.toArray(a, i);
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    const parts = this.parts.get(mat) || [];
    parts.push(g.index ? g.toNonIndexed() : g);
    this.parts.set(mat, parts);
  }
  box(color, size, pos, angle = [0,0,0], radius = 0.004, mat = shell) {
    const g = new RoundedBoxGeometry(...size, 2, radius);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...angle)));
    this.add(g.translate(...pos), color, mat);
  }
  oval(color, size, pos, mat = shell) {
    this.add(new THREE.SphereGeometry(1, 24, 16).scale(...size).translate(...pos), color, mat);
  }
  cord(color, radius, path, mat = shell) {
    const curve = new THREE.CatmullRomCurve3(path.map(p => new V(...p)));
    this.add(new THREE.TubeGeometry(curve, path.length * 3, radius, 6), color, mat);
  }
  finish() {
    for (const [material, geometries] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geometries), material);
      mesh.castShadow = mesh.receiveShadow = true;
      this.parent.add(mesh);
    }
  }
}

// Cross sections run bottom to top. Independent front/back radii, offset,
// curved panel boundaries and diagonal folds keep the shell off the skeleton.
function loft(rows, fold = 0, phase = 0, shape = null, n = 36) {
  const pos = [], colors = [], indices = [];
  const c = new THREE.Color();
  for (let j = 0; j < rows.length; j++) {
    const [y, rx, rz, color, dz = 0, amp = 1] = rows[j];
    for (let i = 0; i < n; i++) {
      const a = i * TAU / n, u = sin(a), v = cos(a);
      const ripple = sin(6*a + phase + 12*y) * 0.38 + cos(9*a - 7*y) * 0.25
        + sin(3*a + 56*y + 2*sin(a + phase)) * 0.54;
      const r = 1 + fold * amp * ripple;
      const p = [rx*u*r, y + fold*amp*(0.14*sin(2*a + phase + 8*y) + 0.06*cos(5*a - 18*y)), rz*v*r + dz];
      if (shape) shape(p, u, v, y);
      pos.push(...p);
      c.set(color).multiplyScalar((1 + fold * amp * ripple * 2.8) * (0.95 + 0.05*cos(a*3)));
      colors.push(c.r,c.g,c.b);
      if (j) {
        const b = j*n+i, d = j*n+(i+1)%n;
        indices.push(b-n,d-n,b, b,d-n,d);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Rotate each cross section about the elbow / knee. Blending angles instead
// of vertex positions preserves volume on the outside of a deep bend.
function articulated(parent, joint, geo, span) {
  const mesh = new THREE.Mesh(geo,shell);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  parent.add(mesh);
  const attr = geo.attributes.position;
  attr.setUsage(THREE.DynamicDrawUsage);
  const rest = attr.array.slice(), blend = new Float32Array(attr.count);
  const h = joint.position.y;
  for (let i=0; i<attr.count; i++) {
    blend[i] = THREE.MathUtils.smoothstep(h-rest[i*3+1], -span, span);
  }
  let last = Infinity;
  return () => {
    const angle = joint.rotation.x;
    if (abs(angle-last) < 0.0005) return;
    last = angle;
    for (let i=0; i<attr.count; i++) {
      const k = 3*i, a = blend[i]*angle;
      const y = rest[k+1]-h, z = rest[k+2];
      attr.array[k+1] = h + cos(a)*y - sin(a)*z;
      attr.array[k+2] = sin(a)*y + cos(a)*z;
    }
    attr.needsUpdate = true;
    geo.computeVertexNormals();
  };
}

function branding(parent, text, w, h, pos, rotation, color = '#ffffff') {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = color;
  ctx.font = 'italic 1000 112px Arial Black, Arial';
  ctx.textAlign = 'center';
  ctx.fillText(text, 256, 105, 492);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(w,h),
    new THREE.MeshStandardMaterial({map, transparent:true, depthWrite:false}));
  label.position.set(...pos);
  label.rotation.set(...rotation);
  parent.add(label);
}

// Cylindrical double lens with a nose cutout, rolled gasket and mirrored
// sky/snow response in world space.
function goggles(parent, C) {
  const frame = new Tailor(parent);
  for (const [scale, depth] of [[1.14,0],[1,0.008]]) {
    const g = new THREE.PlaneGeometry(1,1,48,16);
    const p = g.attributes.position;
    for (let i=0; i<p.count; i++) {
      const u = p.getX(i)*2, v = p.getY(i)*2;
      const a = u*scale*(1.1 - 0.09*Math.pow(v,4));
      const cut = Math.exp(-u*u*22) * 0.022 * (1-v)*0.5;
      const r = 0.148 + depth - v*v*0.011;
      p.setXYZ(i, -sin(a)*r, 0.052 + v*0.052*scale*(1-0.31*u**4)+cut, -cos(a)*r - 0.012);
    }
    g.computeVertexNormals();
    if (!depth) {
      frame.add(g, rubber, hard);
      continue;
    }
    const lens = new THREE.ShaderMaterial({
      uniforms: { tint: {value: new THREE.Color(C.lens)} },
      vertexShader: `
        varying vec3 n, eye;
        void main(){
          n = mat3(modelMatrix) * normal;
          vec4 wp = modelMatrix * vec4(position,1.);
          eye = cameraPosition - wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        varying vec3 n, eye;
        uniform vec3 tint;
        void main(){
          vec3 N=normalize(n), E=normalize(eye), R=reflect(-E,N);
          float rim = pow(1.-max(0.,dot(N,E)),2.);
          float h = R.y + 0.045*sin(R.x*23.) + 0.018*cos(63.*R.x);
          vec3 base = mix(tint, vec3(0.08,0.025,0.23), rim*1.6);
          vec3 col = base*(0.12 + smoothstep(-0.15,0.08,h)*1.6 + 0.8*smoothstep(0.28,0.98,-h));
          col += vec3(1.,0.87,0.67)*exp(-9.*abs(h-0.14)) + 0.24*rim;
          gl_FragColor=vec4(col,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    });
    parent.add(new THREE.Mesh(g,lens));
  }
  frame.finish();
}

function helmet(parent,C) {
  const t = new Tailor(parent);
  t.oval(rubber,[0.113,0.143,0.12],[0,0.018,-0.009]);
  t.add(loft([
    [-0.102,0.084,0.084,webbing],[-0.056,0.103,0.105,webbing],
    [-0.032,0.105,0.12,rubber,-0.012],[0.021,0.105,0.129,rubber,-0.013],
    [0.048,0.09,0.116,webbing,-0.01]
  ],0.028),rubber);
  const cap = C.helmet;
  t.add(loft([
    [-0.008,0.118,0.137,rubber],[0.004,0.129,0.148,rubber],
    [0.009,0.131,0.15,cap],[0.07,0.135,0.153,cap],[0.107,0.128,0.148,cap],
    [0.129,0.12,0.135,cap],[0.154,0.099,0.115,cap],[0.172,0.065,0.085,cap],
    [0.182,0.038,0.052,cap],[0.186,0,0,cap]
  ],0,0,(p,u,v,y)=>{p[1]+= Math.max(0,-v)**2 * Math.max(0,0.115-y)*0.95;},56),cap,hard);
  const band = [[0.033,0.137,0.155,rubber],[0.038,0.138,0.156,C.accent],
    [0.041,0.138,0.156,rubber],[0.074,0.138,0.156,rubber],[0.078,0.137,0.155,webbing]];
  t.add(loft(band,0,0,p=>{p[2]=Math.max(-0.092,p[2]);}),rubber);
  t.box(webbing,[0.04,0.068,0.012],[0,0.057,0.158]);
  for (const s of [-1,1]) {
    t.oval(rubber,[0.027,0.057,0.06],[s*0.107,-0.006,0.001]);
    t.cord(rubber,0.009,[[s*0.116,-0.014,-0.023],[s*0.093,-0.053,-0.057],[s*0.04,-0.084,-0.07]]);
    for (let j=0; j<3; j++) {
      t.box(rubber,[0.009,0.006,0.044],[s*(0.036+j*0.02),0.17-j*0.009,0.056],[0.43,s*0.11,-s*0.38],0.003,hard);
    }
    t.box(C.accent,[0.011,0.024,0.021],[s*0.138,0.056,-0.012],[0.32,0,0]);
  }
  if (C.cycle) {
    for(const s of [-1,1]) {
      t.cord(cap,0.018,[[s*0.12,0,-0.004],[s*0.117,-0.03,-0.082],[s*0.076,-0.042,-0.156],[0,-0.039,-0.179]],hard);
      t.box(rubber,[0.057,0.016,0.027],[s*0.076,0.122,-0.096],[0.2,s*0.41,0]);
    }
    t.box(rubber,[0.094,0.041,0.018],[0,-0.032,-0.175],[0.16,0,0],0.009,hard);
  }
  t.box(cap,[0.218,0.014,C.cycle?0.126:0.072],[0,0.113,C.cycle?-0.14:-0.113],[0.1,0,0],0.007,hard);
  t.finish();
  goggles(parent,C);
}

function jacket(player,C) {
  const t = new Tailor(player.chest);
  const J = C.jacket, P = C.panel, A = C.accent;
  t.add(loft([
    [-0.098,0,0,P],[-0.088,0.196,0.151,P],[-0.07,0.213,0.155,P],
    [-0.052,0.221,0.168,P],[-0.025,0.219,0.164,P],[0.002,0.225,0.163,J],
    [0.032,0.227,0.159,J],[0.056,0.213,0.151,J],[0.084,0.22,0.159,J],
    [0.13,0.211,0.155,J],[0.17,0.21,0.15,J],[0.24,0.211,0.152,J],
    [0.303,0.228,0.163,J],[0.33,0.232,0.161,J],[0.337,0.233,0.162,P],
    [0.401,0.241,0.154,P],[0.453,0.239,0.144,P],[0.487,0.227,0.128,P],
    [0.51,0.196,0.12,P],[0.536,0.123,0.103,P],[0.545,0,0,P]
  ],0.035,1,(p,u,v,y)=>{
    p[1]+=0.043*abs(u)*Math.exp(-((y-0.33)**2)/0.008);
    p[2]+=Math.max(0,y-0.27)*-0.11;
  },56));
  // Gathered hood and high storm collar
  t.add(loft([
    [0.389,0.118,0.085,P,0.067],[0.43,0.169,0.142,J,0.051],
    [0.473,0.188,0.166,J,0.042],[0.5,0.19,0.164,J,0.035],
    [0.522,0.174,0.159,J,0.018],[0.548,0.163,0.156,J],
    [0.565,0.143,0.149,J,-0.009],[0.57,0.136,0.14,P,-0.009],
    [0.553,0.086,0.089,rubber]
  ],0.045,2,(p,u,v)=>{p[1]-=0.047*Math.max(v,0);}));
  const zip = [[0,-0.078,-0.159],[0,0.015,-0.174],[0,0.18,-0.157],[0,0.32,-0.177],[0,0.46,-0.172],[0,0.56,-0.16]];
  t.cord(rubber,0.009,zip);
  t.cord(webbing,0.003,zip.map(([x,y,z])=>[x,y,z-0.008]));
  t.box(A,[0.013,0.055,0.009],[0.007,0.51,-0.178],[0,0,-0.2]);
  for (const s of [-1,1]) {
    t.cord(P,0.006,[[s*0.161,0.009,-0.124],[s*0.148,0.094,-0.12],[s*0.109,0.205,-0.14]]);
    t.box(A,[0.01,0.037,0.011],[s*0.114,0.191,-0.146],[0,0,s*0.42]);
    // Harness
    const path = [[s*0.135,0.10,0.121],[s*0.177,0.35,0.11],[s*0.178,0.509,-0.018],
      [s*0.153,0.454,-0.144],[s*0.138,0.328,-0.154],[s*0.177,0.218,-0.112],[s*0.221,0.13,0.013],[s*0.136,0.091,0.147]];
    t.cord(rubber,0.021,path);
    t.cord(webbing,0.009,path.map(([x,y,z])=>[x,y,z+Math.sign(z)*0.014]));
    t.box(rubber,[0.052,0.049,0.026],[s*0.147,0.302,-0.164],[0,-s*0.34,s*0.21]);
    t.box(A,[0.039,0.012,0.015],[s*0.147,0.303,-0.179],[0,-s*0.34,s*0.21]);
  }
  t.box(webbing,[0.27,0.017,0.009],[0,0.355,-0.185]);
  t.box(rubber,[0.051,0.03,0.017],[-0.029,0.355,-0.191]);
  // Low-profile avalanche pack, padded seams, compression straps and pulls
  t.box(rubber,[0.339,0.465,0.166],[0,0.231,0.173],[-0.07,0,0],0.077);
  t.box(P,[0.311,0.425,0.156],[0,0.235,0.201],[-0.07,0,0],0.072);
  t.box(webbing,[0.263,0.348,0.112],[0,0.222,0.241],[-0.07,0,0],0.055);
  t.box(rubber,[0.244,0.233,0.074],[0,0.163,0.27],[-0.07,0,0],0.036);
  for (const s of [-1,1]) {
    t.cord(rubber,0.007,[[s*0.127,0.07,0.278],[s*0.14,0.21,0.262],[s*0.131,0.35,0.253],[s*0.086,0.408,0.24],[0,0.418,0.241]]);
    t.box(A,[0.012,0.064,0.014],[s*0.133,0.305,0.263],[0,0,s*0.2]);
    for (const y of [0.114,0.25]) {
      t.box(rubber,[0.119,0.028,0.019],[s*0.127,y,0.249],[0,s*0.92,0]);
      t.box(webbing,[0.04,0.043,0.019],[s*0.151,y,0.23],[0,s*0.92,0]);
    }
    t.cord(A,0.0038,[[s*0.079,0.087,0.317],[-s*0.079,0.172,0.31],[s*0.079,0.254,0.303]]);
  }
  t.finish();
  branding(player.chest,'RIDGE',0.15,0.044,[0,0.331,0.295],[-0.07,0,0]);
  branding(player.chest,'// 07',0.084,0.032,[-0.069,0.403,-0.188],[0,Math.PI,0]);
}

export function outfit(player,C,L1,L2) {
  const flex = [];
  const seat = new Tailor(player.pelvis);
  seat.oval(C.pants,[0.211,0.166,0.163],[0,-0.035,0.018]);
  seat.finish();
  jacket(player,C);
  helmet(player.head,C);
  for (const side of ['L','R']) {
    const s = side === 'L' ? -1 : 1;
    const thigh = player['thigh'+side], shin = player['shin'+side];
    const upper = player['upper'+side], fore = player['fore'+side], hand = player['hand'+side];
    const J = C.jacket, P = C.panel, A = C.accent, T = C.pants;
    const foot = -L1-L2;
    flex.push(articulated(thigh,shin,loft([
      [foot-0.087,0.066,0.075,rubber],[foot-0.08,0.098,0.108,rubber],
      [foot-0.062,0.102,0.11,webbing],[foot-0.05,0.103,0.11,T],
      [foot-0.012,0.113,0.119,T],[foot+0.009,0.101,0.109,T],
      [foot+0.033,0.104,0.111,T],[foot+0.082,0.098,0.109,T],
      [-0.595,0.089,0.099,T],[-0.543,0.094,0.102,T],[-0.52,0.09,0.103,T],
      [-0.503,0.093,0.1,webbing],[-0.458,0.103,0.106,webbing],
      [-0.427,0.103,0.118,webbing],[-0.4,0.104,0.12,webbing],
      [-0.368,0.105,0.117,webbing],[-0.329,0.106,0.109,webbing],
      [-0.307,0.101,0.11,T],[-0.279,0.107,0.115,T],[-0.254,0.102,0.109,T],
      [-0.19,0.113,0.131,T],[-0.1,0.115,0.132,T],[-0.026,0.112,0.129,T],
      [0.029,0.103,0.101,T],[0.075,0.074,0.082,T],[0.092,0,0,T]
    ],0.058,s*1.6),0.139));
    if (C.cycle) {
      // Narrow trail trousers leave room for the crank and chain stays.
      const leg = thigh.children.find(o=>o.isMesh);
      leg.scale.x=0.8;
    }
    const pocket = new Tailor(thigh);
    pocket.box(T,[0.051,0.161,0.165],[s*0.095,-0.184,0],[0.09,0,0],0.024);
    pocket.box(rubber,[0.01,0.012,0.132],[s*0.121,-0.126,0]);
    pocket.box(A,[0.011,0.043,0.01],[s*0.126,-0.144,-0.05]);
    pocket.finish();
    flex.push(articulated(upper,fore,loft([
      [-0.545,0.049,0.052,rubber],[-0.54,0.067,0.067,rubber],[-0.5,0.071,0.073,rubber],
      [-0.491,0.073,0.075,A],[-0.482,0.075,0.077,A],[-0.476,0.076,0.079,J],
      [-0.455,0.086,0.087,J],[-0.426,0.081,0.081,J],[-0.39,0.087,0.09,J],
      [-0.36,0.081,0.089,J],[-0.312,0.083,0.092,J],[-0.28,0.085,0.09,J],
      [-0.245,0.083,0.089,J],[-0.231,0.086,0.091,J],[-0.221,0.087,0.092,ice],
      [-0.207,0.089,0.094,ice],[-0.201,0.089,0.095,J],[-0.18,0.09,0.097,J],
      [-0.112,0.096,0.106,J],[-0.09,0.099,0.108,J],[-0.082,0.098,0.109,P],
      [-0.028,0.099,0.109,P],[0.016,0.096,0.102,P],[0.046,0.079,0.087,P],
      [0.073,0.05,0.058,P],[0.084,0,0,P]
    ],0.052,s*2.7),0.11));
    const glove = new Tailor(hand);
    glove.box(C.gloves,[0.103,0.128,0.111],[0,-0.036,0],[0.28,0,0],0.039);
    glove.oval(webbing, [0.029,0.05,0.028],[-s*0.041,-0.029,-0.042]);
    for(let i=0;i<4;i++) glove.box(webbing,[0.021,0.059,0.049],[i*0.022-0.033,-0.071,-0.029],[0.37,0,0],0.01);
    glove.finish();
  }
  return () => { for(const update of flex) update(); };
}

export function makeBoot(C, soft) {
  const g = new THREE.Group();
  const t = new Tailor(g);
  const finish = soft ? shell : hard;
  t.box(rubber,[0.129,0.038,0.298],[0,0.019,-0.014],[0,0,0],0.017,hard);
  t.box(webbing,[0.13,0.022,0.285],[0,0.039,-0.015],[0,0,0],0.011,hard);
  t.box(C.boots,[0.128,0.084,0.267],[0,0.072,-0.015],[0,0,0],0.038,finish);
  t.add(loft([
    [0.049,0.064,0.125,C.boots,-0.012],[0.085,0.067,0.129,C.boots,-0.018],
    [0.12,0.069,0.098,webbing,0.003],[0.155,0.068,0.085,webbing,0.017],
    [0.181,0.072,0.079,C.boots,0.019],[0.245,0.075,0.079,C.boots],
    [0.286,0.071,0.072,rubber,-0.012],[0.29,0,0,rubber,-0.012]
  ]),C.boots,finish);
  for (const [y,z] of [[0.109,-0.093],[0.145,-0.058],[0.193,-0.06]]) {
    t.cord(rubber,0.012,[[-0.06,y-0.03,z+0.026],[0,y,z-0.01],[0.06,y-0.03,z+0.026]],finish);
    t.box(soft?webbing:C.accent,[0.078,0.013,0.02],[0,y+0.008,z-0.013],[0.5,0,0],0.004,hard);
  }
  t.box(rubber,[0.097,0.104,0.025],[0,0.11,0.109],[0,0,0],0.012,hard);
  t.box(C.accent,[0.068,0.022,0.011],[0,0.129,0.124],[0,0,0],0.003,hard);
  t.finish();
  const anchor = new THREE.Object3D();
  anchor.position.set(0,0.247,-0.008);
  g.add(anchor);
  g.userData.anchor=anchor;
  return g;
}

export function deckFinish(C, board) {
  const c=document.createElement('canvas');
  c.width=256; c.height=board?1536:3072;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#'+C.top.toString(16);
  ctx.fillRect(0,0,256,c.height);
  for(let i=0;i<2;i++){
    ctx.save();
    if(i) { ctx.translate(256,c.height);ctx.rotate(Math.PI); }
    ctx.fillStyle='#101e32';
    ctx.beginPath();
    ctx.moveTo(0,0);ctx.lineTo(256,0);ctx.lineTo(256,220);ctx.lineTo(0,350);ctx.fill();
    ctx.fillStyle=board?'#52ffed':'#ffce17';
    for(let j=0;j<3;j++){
      ctx.beginPath();
      const y=380+j*48;
      ctx.moveTo(0,y);ctx.lineTo(256,y-130);ctx.lineTo(256,y-105);ctx.lineTo(0,y+25);ctx.fill();
    }
    ctx.translate(167,board?675:985);ctx.rotate(-Math.PI/2);
    ctx.font='italic 1000 126px Arial';
    ctx.fillStyle='#f8feff';ctx.fillText('RIDGE',0,0,board?265:460);
    ctx.restore();
  }
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=8;
  return new THREE.MeshStandardMaterial({map,roughness:0.31,metalness:0.12});
}
