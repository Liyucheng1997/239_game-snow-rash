import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene, Vector3 } from 'three';
import { resetRide, launch, ride } from '../src/riding.js';
import { groundY, Terrain, CHUNK_LEN } from '../src/terrain.js';

function start(mode='ski', speed=20) {
  const g={mode,pos:new Vector3()};
  resetRide(g);
  g.speed=speed;
  return g;
}

function advance(g, seconds, input={}) {
  for (let i=0; i<Math.round(120*seconds); i++) ride(g,input,1/120);
}

test('board changes edge sooner, both modes recenter after release',()=>{
  const ski=start(), board=start('board');
  for (const g of [ski,board]) advance(g,0.28,{steer:1});
  assert.ok(board.heading>ski.heading && ski.heading>0);
  for (const g of [ski,board]) {
    advance(g,0.45,{steer:-1});
    assert.ok(g.edge<0 && g.slip<0);
    advance(g,4);
    assert.ok(Math.abs(g.heading)<0.02);
  }
});

test('downhill tuck is faster, brake overrides tuck and stays stopped',()=>{
  for (const mode of ['ski','board']) {
    const normal=start(mode), tucked=start(mode);
    advance(normal,40);
    advance(tucked,40,{tuck:true});
    assert.ok(normal.speed<tucked.speed && tucked.speed<45);
    advance(tucked,7,{brake:true,tuck:true});
    assert.equal(tucked.speed,0);
    advance(tucked,1);
    assert.ok(tucked.speed>0);
  }
});

test('airborne steering leaves momentum intact, jump and ramp land exactly once',()=>{
  for (const speed of [6,35]) {
    for (const ramp of [false,true]) {
      const g=start('board',speed);
      if (ramp) launch(g,true);
      else g.jumpBuffer=0.15;
      let hits=0, peak=0;
      for(let i=0;i<220;i++){
        ride(g,{steer:g.grounded?0:1},1/120);
        const h=g.pos.y-groundY(g.pos.x,g.pos.z);
        peak=Math.max(peak,h);
        if (!g.grounded) assert.equal(g.pos.x,0);
        if (g.impact) {
          hits++;
          assert.equal(h,0);
          assert.ok(g.airTime<1.6 && g.airTime>0.6);
        }
      }
      assert.equal(hits,1);
      assert.ok(g.grounded && peak>0.7 && peak<3.2);
    }
  }
});

test('long turns stay in the valley, reset clears momentum',()=>{
  for (const mode of ['ski','board']) {
    const g=start(mode,38);
    for(let i=0;i<7200;i++){
      ride(g,{steer:-1,tuck:true},1/120);
      assert.ok(Math.abs(g.pos.x)<55 && Number.isFinite(g.speed));
    }
    resetRide(g);
    assert.equal(g.edge,0);
    assert.equal(g.heading,0);
    assert.equal(g.pos.z,0);
  }
});

test('terrain chunks meet after multiple cycles and restart',()=>{
  const terrain=new Terrain(new Scene(),new Vector3(0,1,0));
  const check=()=>{
    for(const chunk of terrain.chunks){
      const z=chunk.userData.z0;
      const p=chunk.geometry.attributes.position;
      assert.equal(p.getZ(0),z-CHUNK_LEN);
      assert.equal(p.getZ(p.count-1),z);
      const mid=Math.floor(p.count/2);
      assert.ok(Math.abs(p.getY(mid)-groundY(0,z-CHUNK_LEN/2))<0.0002);
    }
  };
  for(let z=0;z>-3600;z-=CHUNK_LEN) {
    terrain.update(z);
    check();
  }
  terrain.reset();
  check();
  assert.equal(terrain.chunks[0].userData.z0,60);
});
