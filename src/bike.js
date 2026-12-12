import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildBody, solveChain } from './player.js';
import { elevation } from './valley.js';

const kit = {
  cycle:true, jacket:0xff9b13, panel:0x154552, pants:0x223041, helmet:0xffb11e,
  lens:0x23d6f1, gloves:0x101c28, accent:0xe9ff5b
};
const black=0x141b24, steel=0x909ca4, carbon=0x253340, paint=0x00bca9, lime=0xe2fb54, copper=0xf69b27;
const V=THREE.Vector3;
const metal = new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.43,metalness:0.34});
const rubber = new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.89});
const up = new V(0,1,0);
const {sin,cos,PI}=Math;

function group(parent,x=0,y=0,z=0) {
  const part = new THREE.Group();
  parent.add(part);
  part.position.set(x,y,z);
  return part;
}

// Batch the tubing, brake rotors and hardware by moving assembly.
class Parts {
  items=[];
  add(g,color,at){
    g.translate(...at);
    g.deleteAttribute('uv');
    const c=new THREE.Color(color);
    const colors=new Float32Array(g.attributes.position.count*3);
    for(let i=0;i<colors.length;i+=3)c.toArray(colors,i);
    g.setAttribute('color',new THREE.BufferAttribute(colors,3));
    this.items.push(g.index?g.toNonIndexed():g);
  }
  tube(a,b,r,color,r2=r,sides=10){
    const from=new V(...a), to=new V(...b), d=to.clone().sub(from);
    const geo=new THREE.CylinderGeometry(r2,r,d.length(),sides);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up,d.normalize()));
    this.add(geo,color,from.lerp(to,0.5).toArray());
  }
  ring(at,r,t,color,n=56){
    this.add(new THREE.TorusGeometry(r,t,8,n).rotateY(PI/2),color,at);
  }
  box(at,size,color,round=0.005,angle=0){
    this.add(new RoundedBoxGeometry(...size,1,round).rotateX(angle),color,at);
  }
  cable(path,r,color){
    this.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path.map(p=>new V(...p))),20,r,5),color,[0,0,0]);
  }
  finish(parent,material=metal){
    const obj=new THREE.Mesh(mergeGeometries(this.items),material);
    obj.castShadow=obj.receiveShadow=true;
    parent.add(obj);
    return obj;
  }
}

function wheel(parent) {
  const spin=group(parent);
  const tire = new Parts(), rim=new Parts();
  tire.ring([0,0,0],0.328,0.033,0x15191e,80);
  for(let j=0;j<68;j++) {
    const a=2*PI*j/68;
    const tread=new THREE.BoxGeometry(0.048,0.011,0.017).rotateY(j%2?0.31:-0.31).rotateX(a);
    tire.add(tread,0x212429,[0,0.36*cos(a),0.36*sin(a)]);
  }
  for(const s of [-1,1]) {
    tire.ring([s*0.022,0,0],0.316,0.009,0x87502c);
    rim.ring([s*0.012,0,0],0.297,0.011,carbon);
  }
  tire.finish(spin,rubber);
  rim.tube([-0.068,0,0],[0.068,0,0],0.023,paint);
  rim.ring([-0.052,0,0],0.091,0.007,steel);
  for(let j=0;j<32;j++){
    const a=2*PI*j/32, b=a+(j%4<2?0.47:-0.47);
    rim.tube([j%2?0.041:-0.041,0.022*cos(b),0.022*sin(b)],
      [0,0.298*cos(a),0.298*sin(a)],0.00155,steel,0.00155,4);
    if(!(j%4)) rim.tube([-0.052,0,0],[-0.052,0.091*cos(a),0.091*sin(a)],0.0045,steel);
    if(j%16<2) rim.tube([0,0.298*cos(a),0.298*sin(a)],[0,0.298*cos(a+0.086),0.298*sin(a+0.086)],0.015,lime);
  }
  rim.finish(spin);
  return spin;
}

function chassis(frame) {
  const p=new Parts();
  const motor=[0,0.352,0.124], seat=[0,0.91,0.272], neck=[0,0.856,-0.421];
  p.tube(motor,seat,0.029,carbon,0.019);
  p.tube(motor,[0,0.73,-0.466],0.047,paint,0.036);
  p.tube([0,0.687,0.215],neck,0.025,paint,0.04);
  p.tube([0,0.706,-0.478],[0,0.903,-0.4],0.04,carbon);
  p.tube([0,0.57,0.19],[0,0.62,0.201],0.036,lime);
  p.tube([0,0.43,0.012],[0,0.54,-0.146],0.047,carbon,0.045);
  p.tube([0,0.546,-0.156],[0,0.561,-0.178],0.045,lime);
  // Rear triangle, shock and chain
  for(const s of [-1,1]) {
    p.tube([s*0.066,0.365,0.605],[s*0.05,0.36,0.123],0.015,carbon,0.024);
    p.tube([s*0.066,0.365,0.605],[s*0.065,0.615,0.21],0.012,paint,0.02);
    p.tube([s*0.065,0.615,0.21],[0,0.583,0.088],0.019,carbon);
  }
  p.tube([0,0.58,0.095],[0,0.695,-0.217],0.023,steel);
  p.tube([0,0.61,0.012],[0,0.687,-0.201],0.032,black);
  for(let i=0;i<6;i++)p.tube([0,0.617+i*0.01,-0.01-i*0.028],[0,0.622+i*0.01,-0.024-i*0.028],0.035,copper);
  p.tube([0.055,0.365,0.605],[0.079,0.365,0.605],0.081,steel,0.032,24);
  p.tube([0.067,0.432,0.605],[0.067,0.434,0.124],0.005,black);
  p.tube([0.067,0.252,0.641],[0.067,0.272,0.124],0.005,black);
  p.tube([0.066,0.365,0.605],[0.067,0.252,0.641],0.014,carbon);
  p.ring([0.067,0.252,0.641],0.026,0.008,black,20);
  p.box([0,0.923,0.305],[0.15,0.045,0.164],black,0.022);
  p.box([0,0.925,0.194],[0.064,0.038,0.16],black,0.018);
  p.cable([[0,0.93,-0.51],[0.15,0.795,-0.595],[0.09,0.729,-0.53],[0.032,0.716,-0.393]],0.005,black);
  p.finish(frame);
}

function cockpit(fork) {
  const p = new Parts();
  for(const s of [-1,1]) {
    p.tube([s*0.074,0.36,0],[s*0.074,0.637,0.105],0.024,black);
    p.tube([s*0.074,0.573,0.08],[s*0.074,0.635,0.103],0.025,paint);
    p.tube([s*0.074,0.634,0.104],[s*0.074,0.804,0.171],0.018,copper);
    p.tube([s*0.074,0.797,0.169],[0,0.799,0.17],0.024,black);
    p.tube([0,0.978,0.154],[s*0.175,1.008,0.158],0.018,carbon,0.014);
    p.tube([s*0.17,1.008,0.158],[s*0.392,1.008,0.185],0.014,carbon);
    p.tube([s*0.254,1.008,0.169],[s*0.388,1.008,0.185],0.021,black);
    p.tube([s*0.38,1.008,0.184],[s*0.396,1.008,0.186],0.022,lime);
    p.tube([s*0.229,1.0,0.16],[s*0.301,0.954,0.106],0.007,steel);
    p.cable([[s*0.23,1.006,0.161],[s*0.14,0.902,-0.027],[s*0.033,0.8,0.137]],0.004,black);
  }
  p.tube([0,0.89,0.202],[0,0.967,0.23],0.024,black);
  p.tube([0,0.966,0.232],[0,0.98,0.151],0.026,carbon);
  p.box([0,1.006,0.22],[0.065,0.021,0.084],black,0.009,-0.24);
  p.box([0,1.018,0.22],[0.05,0.004,0.06],0x64ded1,0.002,-0.24);
  p.finish(fork);
}

export class Cyclist {
  constructor(scene) {
    this.mode='bike';
    this.root=group(scene);
    this.pitch=group(this.root);
    this.frame=group(this.pitch);
    this.fork=group(this.frame,0,0,-0.605);
    this.front=wheel(group(this.fork,0,0.365,0));
    this.rear=wheel(group(this.frame,0,0.365,0.605));
    chassis(this.frame);
    cockpit(this.fork);
    this.crank=group(this.frame,0,0.352,0.124);
    const chain=new Parts();
    chain.ring([0.067,0,0],0.082,0.01,black);
    this.targets=[];
    for(const s of [-1,1]){
      chain.tube([s*0.08,0,0],[s*0.08,0.165*s,0],0.014,carbon);
      const pedal=group(this.crank,s*0.122,0.165*s,0);
      const shoe=new Parts();
      shoe.box([0,0,0],[0.106,0.019,0.105],paint);
      shoe.box([0,0.025,0.031],[0.116,0.034,0.264],0xdac6a0,0.015);
      shoe.box([0,0.065,0.035],[0.119,0.082,0.254],black,0.036);
      shoe.box([0,0.116,0.087],[0.109,0.144,0.129],carbon,0.031);
      for(let j=0;j<3;j++)shoe.box([0,0.108+j*0.009,-0.045+j*0.025],[0.092,0.012,0.009],steel);
      shoe.box([0,0.064,0.16],[0.076,0.022,0.008],lime);
      shoe.finish(pedal,rubber);
      this.targets.push({pedal,s,side:s<0?'L':'R',ankle:group(pedal,0,0.136,0.09),
        wrist:group(this.fork,s*0.326,1.04,0.19)});
    }
    chain.finish(this.crank);
    this.pelvis=group(this.frame);
    buildBody(this,kit);
    const shadow=new THREE.ShaderMaterial({
      depthWrite:false,transparent:true,
      vertexShader:`
        varying vec2 q;
        void main(){
          q=uv*2.-1.;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec2 q;
        void main(){
          float occlusion=.61*exp(-q.x*q.x*37.-pow(abs(abs(q.y)-.606),2.)*72.);
          occlusion+=.21*exp(-q.x*q.x*4.-q.y*q.y*3.);
          gl_FragColor=vec4(.093,.054,.032,occlusion);
        }`
    });
    this.contact=new THREE.Mesh(new THREE.PlaneGeometry(1.05,2).rotateX(-PI/2),shadow);
    this.contact.position.y=.019;
    this.pitch.add(this.contact);
    this.tmp=new V();
    this.q=new THREE.Quaternion();
    this.hint=new V();
  }

  cockpitView(enabled) {
    // Keep arms, grips and front wheel in view. Hide the jacket, helmet
    // and legs close to the eye point without detaching the arm joints.
    this.firstPerson=enabled;
    this.head.visible=!enabled;
    for(const node of [...this.chest.children,...this.pelvis.children]){
      if(node.isMesh)node.visible=!enabled;
    }
    this.thighL.visible=this.thighR.visible=!enabled;
  }

  update(g,time) {
    const {pos,heading,steering,pedaling,spin,crank,compression,air}=g;
    const dx=-sin(heading)*0.605,dz=-cos(heading)*0.605;
    const front=elevation(pos.x+dx,pos.z+dz),rear=elevation(pos.x-dx,pos.z-dz);
    const tilt=Math.atan2(front-rear,1.21);
    this.root.position.set(pos.x,(front+rear)/2+air,pos.z);
    this.root.rotation.y=heading;
    this.contact.visible=g.grounded;
    this.pitch.rotation.x=tilt+Math.min(1,air*3)*g.vy*0.052;
    this.frame.rotation.z=g.lean;
    this.frame.position.y=0.032*(1-cos(g.lean));
    this.fork.rotation.y=steering*0.39/(1+0.12*g.speed);
    this.front.rotation.x=this.rear.rotation.x=-spin;
    this.crank.rotation.x=-crank;

    const bob=sin(crank*2)*pedaling;
    const stand=Math.min(1,air*3)+pedaling*0.3;
    this.pelvis.position.set(0.016*pedaling*sin(crank),1.061+0.012*bob-0.084*compression+0.035*stand,0.262+0.038*compression);
    this.spine.rotation.set(-0.88-0.15*compression-0.07*stand+0.009*sin(time*2),0,-g.lean*0.45,'ZXY');
    this.head.rotation.set(0.65,steering*0.32,-g.lean*0.26,'YXZ');
    for (const {s,side,pedal,ankle,wrist} of this.targets) {
      pedal.rotation.x=crank-0.14*cos(crank)*s*pedaling;
      this.pelvis.worldToLocal(ankle.getWorldPosition(this.tmp));
      solveChain(this['thigh'+side],this['shin'+side],this.tmp,this.hint.set(s*0.21,0,-1),0.40,0.38);
      const arm=this['upper'+side];
      if(this.firstPerson) {
        this.frame.localToWorld(this.tmp.set(s*.445,1.05,.08));
        arm.position.copy(this.chest.worldToLocal(this.tmp));
        this.hint.set(s,-.9,.3);
      } else {
        arm.position.set(s*.212,.428,0);
        this.hint.set(s,.1,.52);
      }
      this.chest.worldToLocal(wrist.getWorldPosition(this.tmp));
      solveChain(arm,this['fore'+side],this.tmp,this.hint,0.28,0.26);
      const hand=this['hand'+side];
      hand.quaternion.copy(hand.parent.getWorldQuaternion(this.q).invert());
      hand.quaternion.multiply(this.fork.getWorldQuaternion(this.q));
      hand.rotateX(.42);
    }
    this.flex();
  }
}
