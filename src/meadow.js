import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { canopy, makeFir } from './fir.js';
import { elevation, LAKE, shore, MAP_SIZE, MAP_SPAN } from './valley.js';

// Isolate the valley's seed from the randomized ski runs.
export function randomSource(seed) {
  return ()=> (seed=seed*16807%2147483647)/2147483647;
}

export function landscape(scene,mask){
  const paths = new THREE.DataTexture(mask.data,MAP_SIZE,MAP_SIZE,THREE.RedFormat);
  paths.magFilter=paths.minFilter=THREE.LinearFilter;
  paths.needsUpdate=true;
  const seeds = randomSource(522);
  const noise = new THREE.DataTexture(Uint8Array.from({length:256*256},()=>seeds()*256),256,256,THREE.RedFormat);
  noise.magFilter=THREE.LinearFilter;
  noise.minFilter=THREE.LinearMipMapLinearFilter;
  noise.generateMipmaps=true;
  noise.wrapS=noise.wrapT=THREE.RepeatWrapping;
  noise.needsUpdate=true;
  const mat=new THREE.MeshStandardMaterial({roughness:1});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.roads={value:paths};
    shader.uniforms.grain={value:noise};
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 wp;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nwp=position;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>',`#include <common>
        varying vec3 wp;
        uniform sampler2D roads,grain;
        float smudge(vec2 q){return texture2D(grain,q/256.).r;}
      `)
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec2 st=wp.xz;
        float patches=smudge(st*.07)*.56+smudge(st*.31)*.29+smudge(st*1.1)*.15;
        float turf=smudge(st*3.1), grit=smudge(st*19.);
        float d=texture2D(roads,st/${MAP_SPAN.toFixed(1)}+.5).r;
        float micro=smudge(st*69.);
        float path=smoothstep(.25,.39,d+.13*(turf-.5)+.097*(grit-.5)+.18*(patches-.5));
        float rut=1.-smoothstep(.043,.16,abs(d-.74+.066*(patches-.5)));
        float edge=smoothstep(.75,.99,d);
        float pebble=step(.79,grit)*smoothstep(.47,.71,micro);
        vec3 grass=mix(vec3(.043,.105,.018),vec3(.27,.423,.066),smoothstep(.15,.83,patches));
        grass=mix(grass,vec3(.59,.451,.086),.56*smoothstep(.53,.82,patches));
        grass*=.48+.38*turf+.66*grit;
        float stone=smoothstep(.73,.95,grit)*smoothstep(.45,.82,turf);
        vec3 trail=mix(vec3(.31,.164,.081),vec3(.73,.49,.263),.23*patches+.41*turf+.36*grit);
        trail*=.53+.31*grit+.18*patches+.29*stone+.32*micro;
        trail*=1.-rut*.16-edge*.07;
        trail=mix(trail,vec3(.117,.079,.053),.64*pebble);
        trail*=.95+.10*smudge(st*4.8);
        float sand=1.-smoothstep(.28,1.52,wp.y+patches*.49);
        diffuseColor.rgb=mix(grass,trail,max(sand,path));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.135,.18,.11)*(.55+patches),smoothstep(27.,77.,wp.y));
        diffuseColor.rgb*=.79+.24*smudge(st*.019);
      `)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        normal=normalize(normal+mat3(viewMatrix)*vec3(turf-.5,0.,grit+micro*.33-.66)*.42);
      `);
  };
  for(let i=-4;i<4;i++)for(let j=-4;j<4;j++){
    const n=96;
    const g=new THREE.PlaneGeometry(128,128,n,n);
    g.rotateX(-Math.PI/2);
    const p=g.attributes.position;
    for(let k=0;k<p.count;k++){
      const x=p.getX(k)+i*128+64,z=p.getZ(k)+j*128+64;
      p.setXYZ(k,x,elevation(x,z),z);
    }
    g.computeVertexNormals();
    const tile=new THREE.Mesh(g,mat);
    tile.receiveShadow=true;
    scene.add(tile);
  }
  return paths;
}

export function mirrorLake(scene) {
  const shader={
    ...Reflector.ReflectorShader,
    uniforms:{...Reflector.ReflectorShader.uniforms,clock:{value:0}},
    fragmentShader:`
      uniform sampler2D tDiffuse;
      uniform float clock;
      varying vec4 vUv;
      varying vec3 point;
      void main(){
        vec3 ray=normalize(cameraPosition-point);
        vec2 p=point.xz;
        float waves = sin(p.y*6.2+p.x*.72+clock*1.7+sin(p.x*.67+clock*.77))
          + sin(p.y*14.-p.x*2.7+clock*2.4)*.42 + sin(p.x*3.+clock*.82+p.y*.66)*.6;
        vec2 uv=vUv.xy/vUv.w + vec2(.003,.012)*waves;
        vec3 reflection=texture2D(tDiffuse,uv).rgb;
        float shallows=smoothstep(.74,1.,length((p-vec2(45.,-38.))/vec2(93.,73.)));
        vec3 deep=mix(vec3(.008,.139,.217),vec3(.041,.47,.42),shallows);
        float glint=pow(max(0.,dot(reflect(-ray,normalize(vec3(.055*waves,1.,waves*.09))),normalize(vec3(-.6,.44,-.7)))),150.);
        gl_FragColor=vec4(mix(deep,reflection,.09+.38*pow(1.-abs(ray.y),7.))+vec3(.011*waves+.85*glint),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  };
  shader.vertexShader=shader.vertexShader.replace('varying vec4 vUv;', 'varying vec4 vUv; varying vec3 point;')
    .replace('void main() {','void main() { point=(modelMatrix*vec4(position,1.)).xyz;');
  const lake=new Reflector(new THREE.PlaneGeometry(194,154),{shader,textureWidth:640,textureHeight:360,multisample:0});
  lake.rotation.x=-Math.PI/2;
  lake.position.set(LAKE.x,0,LAKE.z);
  scene.add(lake);
  return lake.material.uniforms.clock;
}

// The tall birches are drawn branch by branch, back to front. Reuse each
// canopy in a full stand, tinting individual trees at instancing time.
function birch(random) {
  const c=document.createElement('canvas');
  c.width=640; c.height=960;
  const ctx=c.getContext('2d');
  ctx.lineCap='round';
  function limb(x,y,u,v,r,color) {
    ctx.beginPath(); ctx.strokeStyle=color; ctx.lineWidth=r;
    ctx.moveTo(x,y); ctx.lineTo(u,v); ctx.stroke();
  }
  limb(318,956,328,175,21,'#544839');
  limb(323,956,332,184,9,'#c4b393');
  for(let j=0;j<68;j++) {
    const s=j%2?1:-1, t=1-j/68;
    const y=95+546*t;
    const dx=s*(48+192*Math.sin(Math.PI*(0.78*t+0.035)))*(0.16+0.84*random());
    const x=320+dx;
    limb(324,Math.min(803,y+135),x,y,3+t*4,'#61513d');
    for(let k=0;k<8;k++){
      const u=x+random()*84-42,v=y+random()*99-49;
      limb(x,y,u,v,1.7,'#6f613b');
      const light=random();
      for(let f=0;f<58;f++) {
        const a=random()*6.28,r=Math.sqrt(random());
        const l=light*24+12+random()*14+13*Math.cos(a)*r;
        ctx.fillStyle='hsl('+(57+random()*22)+',65%,'+l+'%)';
        ctx.beginPath();
        ctx.ellipse(u+36*r*Math.sin(a),v-49*r*Math.cos(a),3+random()*4,7+random()*6,a,0,Math.PI*2);
        ctx.fill();
      }
    }
  }
  return canopy(c,0.69,true);
}


export function grove(world) {
  const random=randomSource(253);
  const pines=makeFir(true), birches=birch(random);
  const stands=[[],[]];
  const dummy=new THREE.Object3D();
  for(let i=0;i<12900;i++) {
    const x=(random()-0.5)*790, z=(random()-0.5)*790;
    const y=elevation(x,z);
    if(shore(x,z)<3 || world.mask.at(x,z)>0 || world.occupied(x,z,3.8))continue;
    const canopy=Math.sin(x*.078+z*.035)+Math.cos(z*.105-x*.027)+Math.sin(z*.036-x*.051);
    if(canopy<0.7 && random()>0.047 && y<32)continue;
    if(Math.abs(x+46)<12 && z>51 && z<133)continue;
    if(x>-42 && x<8 && z>25 && z<117) continue;
    const kind=(y<23 && random()<0.35)?1:0;
    const h=(kind?5:6)+random()*(kind?6:11);
    stands[kind].push([x,y-0.18,z,h]);
    if(Math.hypot(x,z)<341)world.solid(x,z,0.16+h*.011);
  }
  for (const [x,z,h] of [[-54,95,10],[-33,74,9]]) {
    stands[1].push([x,elevation(x,z)-.2,z,h]);
    world.solid(x,z,.26);
  }
  [pines,birches].forEach(({geometry,material},kind)=>{
    const instances=new THREE.InstancedMesh(geometry,material,stands[kind].length);
    instances.receiveShadow=instances.castShadow=true;
    stands[kind].forEach(([x,y,z,h],i)=>{
      dummy.position.set(x,y,z);
      dummy.rotation.y=random()*6.283;
      const w=h*(0.78+random()*0.43);
      dummy.scale.set(w,h,w);
      dummy.updateMatrix();
      instances.setMatrixAt(i,dummy.matrix);
      const tint=new THREE.Color().setScalar(0.66+random()*.46);
      if(kind && random()<.45)tint.multiply(new THREE.Color(1.28,.68,.39));
      instances.setColorAt(i,tint);
    });
    world.scene.add(instances);
  });
}

// Scatter detailed grass in a moving window, anchored to a fixed metre
// grid. Instance positions wrap in the shader. No vegetation on the road.
export function wildflowers(scene,paths) {
  const random=randomSource(736);
  const grassCount=26700;
  const g=new THREE.InstancedBufferGeometry();
  const pos=[],tints=[];
  for(let i=0;i<7;i++){
    const x=random()*.48-.24,z=random()*.48-.24,h=.12+.27*random();
    const u=random()*.022,v=.018-u;
    pos.push(x-u,0,z-v,x+u,0,z+v,x+random()*.23-.08,h,z+random()*.12);
    tints.push(.16,.27,.055,.16,.27,.055,.73,.81,.21);
  }
  const flowerColors=[[.99,.84,.64],[1,.55,.055],[.54,.37,.98],[1,.98,.85]];
  for(let j=0;j<2;j++){
    const x=random()*.6-.3,z=random()*.6-.3,h=.22+.22*random();
    pos.push(x-.006,0,z,x+.006,0,z,x+.036,h,z);
    tints.push(.13,.21,.03,.13,.21,.03,.32,.49,.1);
    for(let i=0;i<5;i++){
      const a=i*1.257,b=a+1.257;
      pos.push(x+.035,h-.015,z,x+.035+Math.cos(a)*.049,h+.025*Math.cos(a),z+.046*Math.sin(a),
        x+.035+Math.cos(b)*.049,h+.025*Math.cos(b),z+.046*Math.sin(b));
      tints.push(1,.48,.06,1,1,1,1,1,1);
    }
  }
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(tints,3));
  const seeds=[],colors=[];
  for(let i=0;i<grassCount;i++) {
    seeds.push(random()*62,random()*62,random(),random());
    colors.push(...flowerColors[Math.floor(random()*4)]);
  }
  g.setAttribute('seed',new THREE.InstancedBufferAttribute(new Float32Array(seeds),4));
  g.setAttribute('petal',new THREE.InstancedBufferAttribute(new Float32Array(colors),3));
  g.instanceCount=grassCount;
  const size=1024,heights=new Float32Array(size*size);
  for(let i=0;i<heights.length;i++){
    heights[i]=elevation(((i%size+.5)/size-.5)*MAP_SPAN,((Math.floor(i/size)+.5)/size-.5)*MAP_SPAN);
  }
  const heightMap=new THREE.DataTexture(heights,size,size,THREE.RedFormat,THREE.FloatType);
  heightMap.needsUpdate=true;
  const mat=new THREE.ShaderMaterial({
    uniforms:{roads:{value:paths},topo:{value:heightMap},clock:{value:0}},
    side:THREE.DoubleSide, vertexColors:true,
    vertexShader:`
      uniform sampler2D roads,topo;
      uniform float clock;
      attribute vec4 seed;
      attribute vec3 petal;
      varying vec3 tint;
      float heightAt(vec2 uv) {
        vec2 p=uv*1024.-.5; ivec2 i=ivec2(floor(p)); vec2 t=fract(p);
        return mix(mix(texelFetch(topo,i,0).r,texelFetch(topo,i+ivec2(1,0),0).r,t.x),
          mix(texelFetch(topo,i+ivec2(0,1),0).r,texelFetch(topo,i+ivec2(1,1),0).r,t.x),t.y);
      }
      void main(){
        vec2 delta=mod(seed.xy-cameraPosition.xz+31.,62.)-31.;
        vec2 q=cameraPosition.xz+delta;
        float dist=length(delta);
        vec2 uv=q/768.+.5;
        float road=texture2D(roads,uv).r;
        float h=heightAt(uv);
        float cluster=sin(q.x*.4)*sin(q.y*.56)+.4*sin(q.x*1.66+q.y*.38);
        bool flower=gl_VertexID>=21;
        if(dist>30. || h<.62 || road>.36 || (flower && seed.z>.153+.47*cluster)){
          gl_Position=vec4(2.,2.,2.,1.); return;
        }
        float scale=(.43+seed.w*.86)*(1.-smoothstep(15.,30.,dist))*(1.-smoothstep(.07,.38,road));
        vec3 w=position*scale;
        w.x+=sin(clock*1.8+q.x*.63+q.y*.72)*w.y*.25;
        w+=vec3(q.x,h-.025,q.y);
        tint = flower ? color*petal : color*(.53+.47*seed.z)*vec3(.6,.68,.39);
        tint=mix(tint,vec3(.38,.47,.12),.42*smoothstep(12.,30.,dist));
        gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
      }`,
    fragmentShader:`
      varying vec3 tint;
      void main(){
        gl_FragColor=vec4(tint,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const grass=new THREE.Mesh(g,mat);
  grass.frustumCulled=false;
  grass.layers.set(1);
  scene.add(grass);
  return grass;
}
