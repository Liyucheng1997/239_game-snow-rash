import { groundNormal, groundY } from './terrain.js';
import { Vector3, MathUtils } from 'three';

const profiles = {
  ski:   { response: 13, turn: 1.65, airDrag: 0.0021, grip: 0.060, edgeDrag: 0.036 },
  board: { response: 16, turn: 2.12, airDrag: 0.0027, grip: 0.095, edgeDrag: 0.057 },
};
const normal = new Vector3();
const { clamp, damp } = MathUtils;

export function resetRide(g) {
  Object.assign(g, {
    heading: 0, speed: 6, vy: 0, grounded: true, airTime: 0,
    steerCur: 0, edge: 0, brake: 0, tuck: 0, slip: 0, jumpBuffer: 0,
    landing: 0, impact: 0, sprayCount: 0
  });
  g.pos.set(0,groundY(0,0),0);
}

// speed is horizontal. Add the vertical component of the downhill tangent
// before applying pop, so the slope doesn't get counted twice on takeoff.
export function launch(g, ramp = false) {
  groundNormal(g.pos.x,g.pos.z,normal);
  const fall = (normal.x*Math.sin(g.heading)+normal.z*Math.cos(g.heading))/normal.y;
  g.vy = g.speed * fall + (ramp ? 6.6 : 4.85) + g.speed*0.054 + g.tuck*0.65;
  g.grounded = false;
  g.airTime = g.jumpBuffer = g.landing = 0;
}

export function ride(g, input, dt) {
  const p = profiles[g.mode];
  const {pos} = g;
  const startOnSnow = g.grounded;
  const v = Math.min(1,g.speed/38);
  g.impact = 0;
  g.brake = damp(g.brake,Number(!!input.brake && g.grounded),15,dt);
  g.tuck = damp(g.tuck,Number(!!input.tuck && !input.brake && g.grounded),7,dt);
  g.steerCur = damp(g.steerCur,input.steer ?? 0,p.response,dt);
  if (Math.abs(g.steerCur)<0.004) g.steerCur=0;
  if (g.grounded) {
    groundNormal(pos.x,pos.z,normal);
    const fall = -(normal.x*Math.sin(g.heading)+normal.z*Math.cos(g.heading))/normal.y;
    const edgeTarget = g.steerCur * Math.min(1,g.speed/4) * (1-0.18*g.tuck);
    g.edge = damp(g.edge,edgeTarget,19,dt);
    const grip = Math.abs(g.edge);
    const bank = MathUtils.smoothstep(Math.abs(pos.x),24,43);
    // Release the edge to return gradually to the fall line. A banked
    // shoulder steers back into the valley before running out of terrain.
    const recover = (1-Math.abs(g.steerCur))*(0.62+0.57*v)*(1-g.brake);
    const yaw = g.edge*p.turn*(1-0.41*v)*Math.min(1,g.speed/5);
    const pull = bank * (Math.sign(pos.x) * (1.1 + 1.8*bank) - g.heading * 1.6);
    g.heading = clamp(g.heading + (yaw+pull-g.heading*recover)*dt,-1.23,1.23);
    g.slip = damp(g.slip,g.edge*(p.grip*(2.25-v) + g.brake*0.29),10,dt);
    const drag = p.airDrag*(1-0.30*g.tuck)*g.speed*g.speed + 0.016*Math.max(0,g.speed-34)**2
      + grip*grip*g.speed*p.edgeDrag + Math.abs(g.slip)*g.speed*0.12;
    const acc = 9.81*fall/(1+fall*fall) + 0.56*g.tuck - 0.19 - drag - g.brake*(9+g.speed*0.28);
    g.speed = Math.max(0,g.speed+acc*dt);
    if (!input.brake && g.speed<2) g.speed = Math.min(2,g.speed+dt*2);
    if (g.jumpBuffer>0) launch(g);
  } else {
    g.slip = damp(g.slip,0,4,dt);
    g.edge = damp(g.edge,0,5,dt);
  }
  g.jumpBuffer = Math.max(0,g.jumpBuffer-dt);
  pos.x -= Math.sin(g.heading)*g.speed*dt;
  pos.z -= Math.cos(g.heading)*g.speed*dt;
  const y=groundY(pos.x,pos.z);
  if (g.grounded) {
    pos.y=y;
  } else {
    const gravity=13.8;
    g.airTime+=dt;
    pos.y+=(g.vy-0.5*gravity*dt)*dt;
    g.vy-=gravity*dt;
    groundNormal(pos.x,pos.z,normal);
    const closing = g.speed*(normal.x*Math.sin(g.heading)+normal.z*Math.cos(g.heading))/normal.y-g.vy;
    g.landing = closing>0 ? 1-MathUtils.smoothstep(pos.y-y,0,closing*0.23) : 0;
    if (pos.y<=y && closing>0) {
      pos.y=y;
      g.impact=clamp(closing*0.18,0.3,1.65);
      g.vy=0;
      g.grounded=true;
    }
  }
  return startOnSnow && !g.grounded;
}
