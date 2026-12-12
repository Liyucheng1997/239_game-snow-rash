import * as THREE from 'three';
import { Cyclist } from './bike.js';
import { elevation, guide, pedal, resetBike, roadMask, routes, shore } from './valley.js';
import { grove, landscape, mirrorLake, wildflowers } from './meadow.js';
import { landmarks, swallows } from './landmarks.js';
import { makeSky } from './effects.js';

const {sin,cos,hypot}=Math;
const {damp,clamp}=THREE.MathUtils;
const v=new THREE.Vector3();
const sunDir=new THREE.Vector3(-0.64,0.48,-0.61).normalize();

export class Cycling {
  constructor(mountains) {
    this.scene=new THREE.Scene();
    this.scene.fog=new THREE.FogExp2(0xc2d6dc,.00292);
    this.sky=makeSky(this.scene,sunDir);
    this.sky.material.fragmentShader=this.sky.material.fragmentShader
      .replace('0.86, 0.90, 0.96','1.0, 0.878, 0.699')
      .replace('0.29, 0.60, 0.87','0.49, 0.748, 0.87')
      .replace('0.065, 0.26, 0.56','0.085, 0.367, 0.646');
    this.peaks=mountains.clone();
    this.peaks.material=mountains.material.clone();
    this.peaks.material.fragmentShader=this.peaks.material.fragmentShader
      .replace('vec3(.82,.54,.25)','vec3(-.64,.48,-.61)')
      .replace('vec3(.79,.875,.98)','vec3(.773,.842,.881)')
       .replace('float snow=smoothstep(.29,.64,N.y','float snow=smoothstep(.33,.66,N.y')
      .replace('clamp(.15 + length(p.xz)*.00017','clamp(.34 + length(p.xz)*.00015')
      .replace('vec3 color=mix(rock','snow*=smoothstep(14.,106.,p.y+strata*47.); vec3 color=mix(rock');
    this.peaks.scale.set(1.32,2.18,1.32);
    this.peaks.position.y=46;
    this.scene.add(this.peaks);
    this.sun=new THREE.DirectionalLight(0xffe0b3,3.46);
    this.sun.castShadow=true;
    const shadow=this.sun.shadow;
    shadow.mapSize.set(2048,2048);
    Object.assign(shadow.camera,{left:-36,right:36,top:36,bottom:-36,near:1,far:240});
    shadow.normalBias=.027;
    shadow.bias=-.00009;
    this.scene.add(this.sun,this.sun.target,new THREE.HemisphereLight(0xd0eaff,0xffe8c1,1.29));
    const fill=new THREE.DirectionalLight(0xfff0d7,.72);
    fill.position.set(1,1,1);
    this.scene.add(fill);
    this.grid=new Map();
    this.mask=roadMask();
    const paths=landscape(this.scene,this.mask);
    this.lake=mirrorLake(this.scene);
    this.animate=landmarks(this);
    this.flock=swallows(this.scene);
    grove(this);
    this.grass=wildflowers(this.scene,paths);
    this.rider=new Cyclist(this.scene);
    this.preview={pos:new THREE.Vector3()};
    resetBike(this.preview);
    this.preview.crank=1.12;
    this.map=document.getElementById('bikeMap');
    this.baseMap=this.drawBase();
  }

  // Register each trunk and outcrop in the nearby cells, so collision
  // checks touch only a small local list at each physics substep.
  key(x,z) { return Math.floor(x/12)*1000+Math.floor(z/12); }
  solid(x,z,radius) {
    const obj={x,z,r:radius+.32};
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const k=this.key(x+i*12,z+j*12);
      if(!this.grid.has(k))this.grid.set(k,[]);
      this.grid.get(k).push(obj);
    }
  }
  occupied(x,z,r=0) {
    return this.grid.get(this.key(x,z))?.some(o=>(o.x-x)**2+(o.z-z)**2<(o.r+r)**2);
  }
  resolve(p) {
    const items=this.grid.get(this.key(p.x,p.z));
    if(!items)return;
    for(const o of items) {
      const dx=p.x-o.x,dz=p.z-o.z;
      const d2=dx*dx+dz*dz;
      if(d2>=o.r*o.r)continue;
      const k=o.r/Math.sqrt(d2||1);
      p.x=o.x+(d2?dx*k:o.r);
      p.z=o.z+dz*k;
    }
  }
  start(g){
    resetBike(g);
    this.camYaw=0;
    this.orbit=0;
    this.orbitHeight=0;
    this.dragging=false;
    this.firstPerson=false;
    this.camGrade=0;
    this.rider.root.visible=true;
    this.mapTime=0;
    this.elapsed=0;
  }
  cruise(g) {
    const wasOn=!!g.guide;
    guide(g);
    if(wasOn)return '已切换为自由骑行';
    return g.guide?'沿'+g.guide.route.name+'巡游':'靠近土路再按 C 巡游';
  }
  drawBase(){
    const c=document.createElement('canvas');
    c.width=c.height=384;
    const ctx=c.getContext('2d');
    ctx.translate(192,192);
    ctx.scale(.54,.54);
    ctx.beginPath(); ctx.arc(0,0,338,0,Math.PI*2);
    ctx.fillStyle='rgba(12,36,37,.79)';ctx.fill();
    ctx.strokeStyle='#e3f6db88'; ctx.lineWidth=4;ctx.stroke();
    ctx.beginPath(); ctx.ellipse(45,-38,93,73,0,0,Math.PI*2);
    ctx.fillStyle='#72cdcb';ctx.fill();
    for(const {path} of routes){
      ctx.beginPath();
      path.forEach(p=>ctx.lineTo(p.x,p.z));
      ctx.closePath();
      ctx.strokeStyle='#fff0cc';ctx.lineWidth=7;ctx.stroke();
    }
    return c;
  }
  drawMap(g) {
    const ctx=this.map.getContext('2d');
    ctx.clearRect(0,0,384,384);
    ctx.drawImage(this.baseMap,0,0);
    if(g.guide) {
      ctx.save();
      ctx.translate(192,192);
      ctx.scale(.54,.54);
      ctx.beginPath();
      for(const p of g.guide.route.path)ctx.lineTo(p.x,p.z);
      ctx.closePath();
      ctx.lineWidth=12;
      ctx.strokeStyle='#d2ff54';
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(192+g.pos.x*.54,192+g.pos.z*.54);
    ctx.rotate(-g.heading);
    ctx.beginPath(); ctx.moveTo(0,-25); ctx.lineTo(17,17); ctx.lineTo(0,10);ctx.lineTo(-17,17);ctx.closePath();
    ctx.lineWidth=6; ctx.strokeStyle='#152933';ctx.stroke();
    ctx.fillStyle='#e5ff45';ctx.fill();
    ctx.restore();
  }

  camera(g,camera,dt){
    const speed=g.speed/20;
    this.camYaw=damp(this.camYaw,g.heading,7,dt);
    this.camGrade=damp(this.camGrade,g.grade,5.6,dt);
    if(!this.dragging && g.speed>0.6){
      this.orbit=damp(this.orbit,0,3.7,dt);
      this.orbitHeight=damp(this.orbitHeight,0,3.7,dt);
    }
    const p=g.pos;
    const yaw=this.camYaw+this.orbit;
    const grade=this.camGrade*cos(this.orbit);
    const back=4.23+speed*.73;
    const y=p.y-0.31*g.air;
    this.rider.cockpitView(this.firstPerson);
    if(this.firstPerson){
      const theta=g.heading+this.orbit;
      camera.position.set(p.x+.108*sin(g.heading),p.y+1.485-.044*g.compression,p.z+.108*cos(g.heading));
      camera.lookAt(p.x-sin(theta),camera.position.y+grade*.83-.188-this.orbitHeight*.22,p.z-cos(theta));
    }else{
      camera.position.set(p.x+sin(yaw)*back,y+1.98-grade*back*.51+this.orbitHeight,p.z+cos(yaw)*back);
      camera.position.y=Math.max(elevation(camera.position.x,camera.position.z)+.68, camera.position.y);
      v.set(p.x-sin(yaw)*1.76,y+1.04+grade*1.1,p.z-cos(yaw)*1.76);
      camera.lookAt(v);
    }
    camera.rotateZ(-g.lean*(this.firstPerson ? .32 : .115));
    camera.fov=damp(camera.fov,(this.firstPerson?78:55)+speed*10,5,dt);
  }
  frame(g,camera,dt,keys,audio,previewYaw){
    const menu=g.state==='menu';
    camera.layers.enable(1);
    const bike=menu?this.preview:g;
    if(menu) {
      bike.heading=1.83+previewYaw+0.21*sin(g.time*.46);
      bike.steering=0.36;
      const narrow=camera.aspect<1.12;
      const offset=narrow?0:-0.64*camera.aspect;
      const p=bike.pos;
      camera.fov=narrow?47:35;
      camera.position.set(p.x+offset,p.y+1.09,p.z+(narrow?5.32:Math.max(4.4,6.6/camera.aspect)));
      camera.lookAt(p.x+offset,p.y+(narrow?.23:.89),p.z);
      this.rider.cockpitView(false);
    }else{
      const input={
        steer:Number(!!(keys.KeyA||keys.ArrowLeft))-Number(!!(keys.KeyD||keys.ArrowRight)),
        brake:keys.KeyS||keys.ArrowDown, power:keys.KeyW||keys.ArrowUp,
        sprint:keys.ShiftLeft||keys.ShiftRight
      };
      const n=Math.max(1,Math.ceil(dt*120));
      for(let j=0;j<n;j++){
        pedal(bike,input,dt/n,this);
        if(bike.impact)audio.touchdown(bike.impact*.63);
      }
      if(g.speed>1)this.elapsed+=dt;
      document.querySelector('.ride-keys').classList.toggle('faded',this.elapsed>9 && g.speed>1);
      this.camera(bike,camera,dt);
      const road=this.mask.at(bike.pos.x,bike.pos.z);
      audio.bicycle(bike,road,shore(bike.pos.x,bike.pos.z),dt);
      this.mapTime-=dt;
      if(this.mapTime<=0){
        this.mapTime=.075;
        this.drawMap(bike);
        const area=shore(bike.pos.x,bike.pos.z)<33?'镜湖岸边':bike.pos.x<-100?'松岭林地':bike.pos.x>158?'风车草甸':bike.pos.z>139?'南坡花田':'镜湖山谷';
        document.getElementById('bikePlace').textContent=bike.guide?bike.guide.route.name+' · 巡游':area;
        document.getElementById('bikeKm').textContent=(bike.distance/1000).toFixed(2)+' km';
        document.getElementById('bikeSpeed').textContent=Math.round(bike.speed*3.6);
      }
    }
    camera.updateProjectionMatrix();
    this.rider.update(bike,g.time);
    this.grass.material.uniforms.clock.value=this.lake.value=this.sky.material.uniforms.uTime.value=g.time;
    this.sky.position.copy(camera.position);
    this.animate(g.time);
    this.flock(g.time);
    this.sun.target.position.copy(bike.pos);
    this.sun.position.copy(bike.pos).addScaledVector(sunDir,110);
  }
}
