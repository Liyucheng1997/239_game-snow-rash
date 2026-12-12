import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { elevation, routes } from './valley.js';
import { randomSource } from './meadow.js';

const timber=0x875434, trim=0xf3daa1, slate=0x344452, red=0xb94329;
class Builder {
  parts=[];
  add(g,color,x=0,y=0,z=0) {
    g.translate(x,y,z);
    g.deleteAttribute('uv');
    const rgb=new THREE.Color(color);
    const colors=new Float32Array(g.attributes.position.count*3);
    for(let i=0;i<colors.length;i+=3)rgb.toArray(colors,i);
    g.setAttribute('color',new THREE.BufferAttribute(colors,3));
    this.parts.push(g.index?g.toNonIndexed():g);
    return g;
  }
  box(x,y,z,a,b,c,color,roll=0) {
    return this.add(new THREE.BoxGeometry(a,b,c).rotateZ(roll),color,x,y,z);
  }
  build(parent,x=0,y=0,z=0) {
    const mesh=new THREE.Mesh(mergeGeometries(this.parts),new THREE.MeshStandardMaterial({vertexColors:true}));
    mesh.position.set(x,y,z);
    mesh.castShadow=mesh.receiveShadow=true;
    parent.add(mesh);
    return mesh;
  }
}

function chalet(world,x,z,angle) {
  const b=new Builder();
  b.box(0,0,0,7.9,2.4,6.1,0x897863);
  for(let i=0;i<14;i++) b.box(0,1.05+i*.244,0,8.05,0.235,6.18,i%2?0xa66637:timber);
  b.box(0,2.04,3.126,1.25,2.48,.13,slate);
  b.box(0,2.06,3.2,1.04,2.35,.04,0x754028);
  for(let i=0;i<10;i++) b.box(0,4.32+i*.2,0,8-i*.8,.23,6.1,timber);
  for(const s of [-1,1]){
    b.box(s*2.35,5.21,0,5.36,.27,7.55,red,-s*.463);
    for(let j=0;j<12;j++)b.box(s*2.35,5.365,j*.65-3.57,5.33,.06,.062,0x973b27,-s*.463);
    b.box(s*2.17,2.58,3.12,1.5,1.51,.1,trim);
    b.box(s*2.17,2.58,3.2,1.32,1.34,.1,0x314755);
    b.box(s*2.17,2.58,3.27,1.5,.075,.05,trim);
    b.box(s*2.17,2.58,3.27,.075,1.5,.05,trim);
    for(let j=-1;j<=1;j++){
      b.box(s*4.05,2.6,j*1.87,.1,1.51,1.42,trim);
      b.box(s*4.11,2.6,j*1.87,.08,1.31,1.22,slate);
    }
    b.box(s*3.94,2.55,3.13,.19,3.3,.16,trim);
  }
  b.box(1.95,6,-1,.78,2.6,.89,slate);
  b.box(0,.82,3.93,8,.35,1.8,timber);
  b.build(world.scene,x,elevation(x,z)-.48,z).rotation.y=angle;
  world.solid(x,z,5.23);
}

function windmill(world,x,z) {
  const b=new Builder();
  b.add(new THREE.CylinderGeometry(2.42,3.85,13,16),0xfce6b8,0,5.1,0);
  b.add(new THREE.ConeGeometry(3.12,4,16),red,0,13.2,0);
  b.box(0,1.4,3.66,1.67,2.88,.18,timber);
  b.box(0,5,3.09,1,1.4,.15,slate);
  const tower=b.build(world.scene,x,elevation(x,z),z);
  tower.rotation.y=-1.24;
  world.solid(x,z,4.2);
  const sails=new Builder();
  for(let i=0;i<4;i++){
    const a=i*Math.PI/2;
    sails.box(0,4,0,.24,8,.21,timber).rotateZ(a);
    sails.box(.79,5.44,0,1.42,5,.11,trim).rotateZ(a);
    for(let j=0;j<6;j++)sails.box(.76,3+j*.97,.08,1.54,.064,.08,timber).rotateZ(a);
  }
  sails.add(new THREE.CylinderGeometry(.56,.56,1.32,12).rotateX(Math.PI/2),red);
  return sails.build(tower,0,10.05,3.02);
}

function balloon(scene,x,y,z,color) {
  const b=new Builder();
  const profile=[[0,0],[1.24,0],[1.61,1.63],[3.64,4],[5.2,7.05],
    [5.57,9.43],[5.11,11.31],[3.97,12.76],[2.43,13.67],[0,14.07]]
    .map(([r,h])=>new THREE.Vector2(r,h));
  for(let i=0;i<20;i++){
    const g=new THREE.LatheGeometry(profile,4,i*Math.PI/10,Math.PI/10);
    b.add(g,i%2?color:0xffe6b3);
  }
  b.box(0,-2.62,0,1.9,1.43,1.75,timber);
  for(const s of [-1,1]) for(const q of [-1,1]) b.box(s*.82,-1,q*.72,.049,2.22,.049,slate);
  const obj=b.build(scene,x,y,z);
  obj.castShadow=false;
  return {obj,x,y,z};
}

function fence(world,from,to,side) {
  const path=routes[0].path;
  const b=new Builder();
  let prev;
  for(let i=from;i<=to;i+=5) {
    const a=path[i],c=path[i+1];
    const x=a.x+(c.z-a.z)*side*6.6,z=a.z-(c.x-a.x)*side*6.6;
    const y=elevation(x,z);
    b.box(x,y+.51,z,.138,1.38,.16,timber);
    world.solid(x,z,.13);
    if(prev) {
      const d=new THREE.Vector3(x-prev.x,y-prev.y,z-prev.z);
      for(const h of [.46,.91]) {
        const g=new THREE.BoxGeometry(.091,.123,d.length()+.08);
        g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),d.normalize()));
        b.add(g,0xb47c48,(x+prev.x)/2,(y+prev.y)/2+h,(z+prev.z)/2);
        d.set(x-prev.x,y-prev.y,z-prev.z);
      }
    }
    prev={x,y,z};
  }
  b.build(world.scene);
}

export function landmarks(world) {
  chalet(world,-63,79,.78);
  chalet(world,95,52,-.72);
  chalet(world,-175,-118,2.11);
  chalet(world,-35,223,-2.8);
  const rotor=windmill(world,223,14);
  fence(world,22,66,1);
  fence(world,142,182,-1);
  fence(world,466,526,1);
  const balloons=[
    balloon(world.scene,4,47,-88,0xe55524),
    balloon(world.scene,-138,67,-164,0x207682),
    balloon(world.scene,123,88,198,0xe88d14)
  ];
  const random=randomSource(854);
  const rock=new THREE.IcosahedronGeometry(1,0);
  const outcrops=new THREE.InstancedMesh(rock,new THREE.MeshStandardMaterial({roughness:1}),640);
  const o=new THREE.Object3D();
  let count=0;
  for(let i=0;i<1200 && count<640;i++){
    const x=random()*620-310,z=random()*620-310;
    const y=elevation(x,z);
    if(y<-.2 || world.mask.at(x,z)>0 || world.occupied(x,z,2))continue;
    const size=.32+random()**3*1.63;
    o.position.set(x,y-.19*size,z);
    o.rotation.set(.21,random()*6.28,random()*.51);
    o.scale.set(size,.79*size,size*1.17);
    o.updateMatrix();
    outcrops.setMatrixAt(count,o.matrix);
    outcrops.setColorAt(count++,new THREE.Color(0x938776).multiplyScalar(.52+.54*random()));
    world.solid(x,z,size*.92);
  }
  outcrops.count=count;
  outcrops.castShadow=outcrops.receiveShadow=true;
  world.scene.add(outcrops);

  return t=>{
    rotor.rotation.z=t*.174;
    balloons.forEach(({obj,x,y,z},i)=>{
      obj.position.set(x+16*Math.sin(.023*t+i),y+3*Math.sin(.17*t+i),z+8*Math.cos(.035*t+i));
    });
  };
}

// A small flock circles the lake. Each bird has two hinged, tapered
// wings, with gliding intervals between strokes.
export function swallows(scene) {
  const shape=new THREE.BufferGeometry();
  shape.setAttribute('position',new THREE.Float32BufferAttribute([
    0,0,-.074, .22,.026,-.102, .465,.085,.058, .204,0,.03, 0,0,.05
  ],3));
  shape.setIndex([0,1,3,1,2,3,0,3,4]);
  const material=new THREE.MeshBasicMaterial({color:0x273333,side:THREE.DoubleSide});
  const flock=[];
  const body=new THREE.SphereGeometry(1,8,6).scale(.039,.04,.173);
  for(let i=0;i<8;i++){
    const bird=new THREE.Mesh(body,material);
    const left=new THREE.Mesh(shape,material),right=new THREE.Mesh(shape,material);
    left.scale.x=-1;
    bird.add(left,right);
    scene.add(bird);
    flock.push({bird,left,right});
  }
  return time=>{
    flock.forEach(({bird,left,right},i)=>{
      const phase=time+i*2.7;
      const a=.142*time+.101*i-1.6;
      const r=62+6*Math.cos(phase*.31)+i*.86;
      bird.position.set(45+Math.sin(a)*r,9+i*1.14+3*Math.sin(.53*phase),-38+Math.cos(a)*r);
      bird.rotation.set(0,a-Math.PI/2,.27*Math.sin(.32*phase),'YXZ');
      right.rotation.z=.096+.66*Math.sin(phase*18)*Math.max(0,Math.sin(phase*1.72));
      left.rotation.z=-right.rotation.z;
    });
  };
}
