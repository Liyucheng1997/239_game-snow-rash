import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { elevation, guide, pedal, resetBike, roadMask, routes, shore, RADIUS } from '../src/valley.js';

const world={mask:roadMask(),resolve(){}};
function start(){
  const g={pos:new Vector3()};
  resetBike(g);
  return g;
}
function advance(g, seconds, input={}) {
  for(let i=0;i<Math.round(120*seconds);i++)pedal(g,input,1/120,world);
}

test('park, pedal, coast, stop and pivot in place',()=>{
  const g=start();
  advance(g,3);
  assert.equal(g.distance,0);
  advance(g,3,{power:true});
  assert.ok(g.speed>5);
  const old=g.distance;
  advance(g,1);
  assert.ok(g.distance>old+3);
  advance(g,4,{brake:true});
  assert.equal(g.speed,0);
  const p=g.pos.clone();
  advance(g,4.2,{steer:1});
  assert.ok(g.heading>Math.PI);
  assert.equal(p.distanceTo(g.pos),0);
});

test('sprint accelerates, jump lands and either steering key takes over cruise',()=>{
  const g=start(),slow=start();
  advance(g,2,{power:true,sprint:true});
  advance(slow,2,{power:true});
  assert.ok(g.speed>slow.speed);
  g.jumpBuffer=.13;
  advance(g,.25);
  assert.ok(g.air>0 && !g.grounded);
  advance(g,1);
  assert.ok(g.grounded && g.air===0);
  assert.equal(g.pos.y,elevation(g.pos.x,g.pos.z));
  for (const steer of [1,-1]) {
    resetBike(g);
    assert.ok(guide(g));
    advance(g,1);
    advance(g,.15,{steer});
    assert.equal(g.guide,null);
  }
});

test('shore and outer boundary prevent leaving the rideable surface',()=>{
  const g=start();
  g.pos.set(45,0,37);
  g.speed=17;
  advance(g,3,{power:true});
  assert.ok(shore(g.pos.x,g.pos.z)>=1.199);
  g.pos.set(0,0,-332);
  g.speed=16;
  advance(g,3,{power:true});
  assert.ok(Math.hypot(g.pos.x,g.pos.z)<=RADIUS+.001);
  assert.equal(guide(g),false);
});

for (const route of routes) {
  test(route.name+' follows both directions through junctions',()=>{
    for (const dir of [-1,1]) {
      const g=start();
      const p=route.path[90],q=route.path[90+dir*2];
      g.pos.copy(p);
      g.heading=Math.atan2(p.x-q.x,p.z-q.z);
      assert.ok(guide(g));
      assert.equal(g.guide.route,route);
      assert.equal(g.guide.dir,dir);
      let off=0;
      for(let i=0;i<150*60;i++){
        pedal(g,{},1/60,world);
        assert.ok(g.guide);
        const point=route.path[g.guide.index];
        off=Math.max(off,Math.hypot(g.pos.x-point.x,g.pos.z-point.z));
      }
      assert.ok(off<1.6);
      assert.ok(g.distance>route.path.length*.65);
    }
  });
}
