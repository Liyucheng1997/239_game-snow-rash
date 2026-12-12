import { CatmullRomCurve3, MathUtils, Vector3 } from 'three';

const { sin, cos, hypot, atan2 } = Math;
const { damp, clamp, smoothstep } = MathUtils;
export const LAKE = {x: 45, z: -38, rx: 93, rz: 73};
export const RADIUS = 334;
export const START = [-47,105];

export function shore(x,z) {
  return (hypot((x-LAKE.x)/LAKE.rx,(z-LAKE.z)/LAKE.rz)-1)*LAKE.rz;
}

// Signed distance to the lake controls the shore, with rolling pasture
// farther up the valley and a steeper rim beyond the riding area.
export function elevation(x,z) {
  const d=shore(x,z);
  const s=smoothstep(d,0,96);
  const wave = 4.7*sin(x*0.026+z*0.014) + 2.3*cos(z*0.057-x*0.018)
    + 0.96*sin(x*0.094+z*0.076) + 0.62*cos(z*0.153-x*0.065);
  const h = Math.min(d,18)*0.16 + 0.117*Math.max(0,d-18)
    + s*(wave+10*smoothstep(-x,110,207)) + 0.21*sin(z*0.24)*cos(x*0.133)*smoothstep(d,0,16);
  const rim=smoothstep(hypot(x,z),296,467);
  return h+rim*(12+6*sin(x*0.047+z*0.032)+9*cos(z*0.051-x*0.013)+6*sin(x*.13)*cos(z*.193));
}

function loop(name, points) {
  const curve = new CatmullRomCurve3(points.map(([x,z])=>new Vector3(x,0,z)),true);
  curve.arcLengthDivisions=1200;
  const path=curve.getSpacedPoints(Math.ceil(curve.getLength()/0.65));
  path.pop();
  return {name,path};
}

export const routes=[
  loop('镜湖环线',[[-48,125],START,[-40,81],[-48,55],[-46,26],[-57,-3],
    [-65,-47],[-58,-85],[-17,-124],[20,-130],[69,-151],[130,-127],
    [169,-72],[156,-23],[175,27],[139,70],[83,73],[51,98],[19,144],
    [-24,153]]),
  loop('松岭小径',[[-48,55],[-65,68],[-92,59],[-139,87],[-172,120],[-202,83],
    [-233,65],[-266,8],[-247,-30],[-265,-85],[-228,-137],[-178,-134],
    [-127,-92],[-97,-121],[-58,-85],[-92,-47],[-95,4],[-60,20]]),
  loop('风车草甸',[[139,70],[193,81],[237,50],[275,58],[280,2],[253,-38],
    [228,-107],[198,-144],[130,-127],[192,-73],[205,-16],[175,27]]),
  loop('南坡花田',[[-48,125],[-97,134],[-124,180],[-81,235],[-24,257],
    [42,239],[103,249],[157,189],[113,138],[51,98],[26,170],[-13,203],[-67,177]])
];

// The same sampled ribbons drive the road material, planting exclusions,
// tire resistance and the optional hands-free ride.
export const MAP_SIZE=2048, MAP_SPAN=768;
export function roadMask() {
  const data = new Uint8Array(MAP_SIZE*MAP_SIZE);
  const scale=MAP_SIZE/MAP_SPAN;
  routes.forEach(({path},index)=>{
    const width=index===0?2.45:1.75;
    for(const {x,z} of path) {
      const px=(x+MAP_SPAN/2)*scale-0.5, py=(z+MAP_SPAN/2)*scale-0.5;
      const radius=Math.ceil((width+1)*scale);
      for(let j=Math.floor(py)-radius;j<=py+radius;j++){
        for(let i=Math.floor(px)-radius;i<=px+radius;i++){
          const v=clamp((width+1-Math.sqrt((px-i)**2+(py-j)**2)/scale)/(width+1),0,1);
          const k=j*MAP_SIZE+i;
          data[k]=Math.max(data[k],Math.round(255*v));
        }
      }
    }
  });
  return {data, at(x,z){
    return data[Math.floor((z+MAP_SPAN/2)*scale)*MAP_SIZE+Math.floor((x+MAP_SPAN/2)*scale)]/255 || 0;
  }};
}

function nearest(path,pos) {
  let closest=Infinity, index=0;
  for(let i=0;i<path.length;i++){
    const d=(path[i].x-pos.x)**2+(path[i].z-pos.z)**2;
    if(d<closest) { closest=d; index=i; }
  }
  return {index,dist:Math.sqrt(closest)};
}

export function guide(g) {
  if(g.guide) { g.guide=null; return; }
  let best=Infinity;
  for(const route of routes) {
    const {index,dist}=nearest(route.path,g.pos);
    if(dist>=best || dist>6) continue;
    const a=route.path[index], b=route.path[(index+3)%route.path.length];
    const forward=-(b.x-a.x)*sin(g.heading)-(b.z-a.z)*cos(g.heading);
    best=dist;
    g.guide={route,index,dir:forward>=0?1:-1};
  }
  return !!g.guide;
}

function follow(g) {
  const {route,dir}=g.guide;
  const {path}=route;
  const {index,dist}=nearest(path,g.pos);
  g.guide.index=index;
  if(dist>8) { g.guide=null; return 0; }
  const p=path[(index+path.length+dir*Math.round(5+g.speed*0.45))%path.length];
  const delta=atan2(g.pos.x-p.x,g.pos.z-p.z)-g.heading;
  return clamp(atan2(sin(delta),cos(delta))*2.35,-1,1);
}

export function resetBike(g) {
  const [x,z]=START;
  g.pos.set(x,elevation(x,z),z);
  Object.assign(g,{speed:0,heading:0,steering:0,lean:0,guide:null,distance:0,crank:0,
    pedaling:0,spin:0,vy:0,air:0,grounded:true,jumpBuffer:0,impact:0,compression:0,grade:0});
}

export function pedal(g, input, dt, world) {
  if(input.steer || input.brake || input.power) g.guide=null;
  const steer=g.guide?follow(g):input.steer||0;
  const {pos:p}=g;
  g.impact=0;
  g.steering=damp(g.steering,steer,9.5,dt);
  const v=g.speed;
  const road=smoothstep(world.mask.at(p.x,p.z),.22,.45);
  const power=g.guide?clamp((8.4-v)*0.8,0,1):Number(!!input.power);
  const braking=input.brake?1:g.guide?clamp((v-9.2)*0.46,0,0.65):0;
  const effort=power*(1-braking);
  g.pedaling=damp(g.pedaling,g.grounded?effort:0,7,dt);
  if(g.grounded) {
    const yaw=g.steering*(0.78+0.97*Math.min(1,v/3))/(1+0.045*v);
    g.heading+=yaw*dt;
    g.lean=damp(g.lean,Math.atan2(yaw*v,13)*0.74,7,dt);
    const dx=-sin(g.heading)*0.61, dz=-cos(g.heading)*0.61;
    g.grade=(elevation(p.x+dx,p.z+dz)-elevation(p.x-dx,p.z-dz))/1.22;
    const torque=effort*(input.sprint?8.3:5.7)/(1+v*0.12);
    const resistance=0.25+(1-road)*0.54+v*v*0.013+Math.abs(yaw)*v*0.035;
    const gravity= -9.81*g.grade/(1+g.grade*g.grade);
    const parked=v<0.24 && !effort;
    g.speed=parked?0:clamp(v+(torque+gravity-resistance-10*braking)*dt,0,24);
    if(g.jumpBuffer>0) {
      g.grounded=false;
      g.vy=3.45+0.038*v;
      g.jumpBuffer=0;
    }
  } else {
    g.lean=damp(g.lean,steer*0.17,4,dt);
  }
  g.jumpBuffer=Math.max(0,g.jumpBuffer-dt);
  const prevX=p.x, prevZ=p.z;
  p.x-=sin(g.heading)*g.speed*dt;
  p.z-=cos(g.heading)*g.speed*dt;
  // Slide along the lakeshore, hills and trees. A bump never ends a ride.
  const limit=hypot(p.x,p.z);
  if(limit>RADIUS) {
    p.x*=RADIUS/limit; p.z*=RADIUS/limit;
  }
  if(shore(p.x,p.z)<1.2) {
    const scale=(LAKE.rz+1.2)/(LAKE.rz+shore(p.x,p.z));
    p.x=LAKE.x+(p.x-LAKE.x)*scale;
    p.z=LAKE.z+(p.z-LAKE.z)*scale;
  }
  world.resolve(p);
  const step=hypot(p.x-prevX,p.z-prevZ);
  if(step<g.speed*dt*0.82) g.speed*=Math.exp(-7*dt);
  g.distance+=step;
  g.spin=(g.spin+step/0.365)%(Math.PI*2);
  g.crank=(g.crank+g.pedaling*Math.min(11,2.1+v*0.65)*dt)%(Math.PI*2);
  g.compression*=Math.exp(-8*dt);
  if(!g.grounded) {
    g.air+=g.vy*dt-5.8*dt*dt;
    g.vy-=11.6*dt;
    if(g.air<=0) {
      g.impact=g.compression=Math.min(1,-g.vy*0.21);
      g.vy=g.air=0;
      g.grounded=true;
    }
  }
  p.y=elevation(p.x,p.z)+g.air;
}
