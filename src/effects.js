import * as THREE from 'three';

// 山地骑行场景的天空与远山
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
