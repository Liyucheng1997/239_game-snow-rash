import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Draw layered, snow-laden boughs once per atlas. Crossed cutouts keep the
// silhouette detailed even when hundreds of trees are visible down the run.
export function makeFir(summer=false) {
  const c = document.createElement('canvas');
  c.width=512; c.height=1024;
  const ctx=c.getContext('2d');
  let seed=327;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  function stroke(x,y,dx,dy,w,color) {
    ctx.beginPath();
    ctx.strokeStyle=summer ? ({
      '#1a3842':'#172f24','#102636':'#142d27','#31525c':'#304525','#809cb5':'#234536',
      '#9db5cc':'#335638','#b9cfdf':'#517039','#f1f8ff':'#708b46','#e1effc':'#82994a','#d7e3ed':'#5d783e'
    }[color] || color) : color;
    ctx.lineWidth=w;
    ctx.moveTo(x,y);
    ctx.lineTo(x+dx,y+dy);
    ctx.stroke();
  }
  ctx.lineCap='round';
  stroke(256,1024,0,-799,29,'#3b3333');
  stroke(256,890,0,-840,14,'#323137');
  stroke(263,1024,0,-786,6,'#675445');
  for(let i=0;i<57;i++) {
    const t=1-i/57;
    const y=20+t*818;
    const width=15+210*t**0.82;
    for(let b=0;b<6;b++){
      const side=b%2 ? 1 : -1;
      const dx=width*side*(0.78+rand()*0.22)*(1-0.155*b);
      const dy=(0.11+rand()*0.23)*width+16+b*4;
      const snow=rand()>0.16;
      const twigs=[];
      for(let j=0;j<=32;j++) {
        const u=(j+rand())/33;
        const x=256+u*dx;
        const py=y+dy*(u+0.22*Math.sin(3.14*u))+rand()*6;
        const h=(10+width*0.12)*(1.12-u*0.5)*(0.5+rand());
        const w=Math.min(14,h*0.55);
        stroke(x,py,side*h*0.32,h,w,rand()>0.45?'#1a3842':'#102636');
        stroke(x,py+5,side*h*0.9,h*0.37,w*0.56,'#31525c');
        twigs.push([x,py,h,w]);
      }
      if (!snow) continue;
      const light=rand();
      for(const [x,py,h,w] of twigs){
        stroke(x,py,side*h*0.23,h*0.64,w*1.03,light<0.44?'#809cb5':'#9db5cc');
        stroke(x,py-2,side*h*0.23,h*0.35,w,light<0.44?'#b9cfdf':'#f1f8ff');
        stroke(x,py-1,side*h*0.44,-h*0.26,w*0.53,'#e1effc');
      }
    }
  }
  for(let i=0;i<25;i++) stroke(256,5+i*3,(rand()-0.5)*(7+i),12,3, i%3?'#d7e3ed':'#416170');
  return canopy(c,0.52,summer);
}

export function canopy(c,width,summer) {
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.MeshLambertMaterial({
    map, alphaTest:0.38, side:THREE.DoubleSide, shadowSide:THREE.DoubleSide,
    emissive:summer?0x060905:0x101a24
  });
  const panels = [];
  for(let j=0;j<3;j++){
    const g=new THREE.PlaneGeometry(width,1,6,2).translate(0,0.5,0);
    const {position,normal}=g.attributes;
    for(let i=0;i<normal.count;i++){
      const x=position.getX(i);
      normal.setXYZ(i,x*2,0.86,0.24);
    }
    g.rotateY(j*Math.PI/3);
    panels.push(g);
  }
  const geo=mergeGeometries(panels);
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal *= faceDirection;');
  };
  return new THREE.Mesh(geo,material);
}
