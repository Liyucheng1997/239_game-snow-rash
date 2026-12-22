import { MathUtils } from 'three';
import { EDGE, RAIL, DITCH, bank, curvature, grade, locate, roadHeading, landY } from './roadpath.js';

const { clamp, damp, smoothstep } = MathUtils;
const at = {};

export function resetSkate(g, z = 0) {
  Object.assign(g, {
    heading: roadHeading(z), speed: 0, vy: 0, grounded: true, airTime: 0, steerCur: 0, edge: 0, brake: 0, tuck: 0, slip: 0,
    jumpBuffer: 0, landing: 0, impact: 0, pushT: 0, pushing: false, distance: 0, roadZ: z, off: 0, scrape: 0, wobble: 0, crash: null,
  });
  locate(g.pos.x, g.pos.z, at);
  g.off = at.d;
  g.pos.y = landY(g.pos.x, g.pos.z);
}

/**
 * One physics step. `wet` (0..1) lowers grip: slides run longer, hard turns wash out.
 * Sets g.crash to a reason when the rider goes down.
 */
export function skate(g, input, dt, wet = 0) {
  const { pos } = g, before = g.grounded;
  locate(pos.x, pos.z, at);
  const z = at.z, d = at.d, v = g.speed, road = roadHeading(z), kappa = curvature(z);
  const grip = 1 - 0.38 * wet;
  g.impact = 0; g.scrape = 0;
  g.roadZ = z; g.off = d;
  const gravel = Math.abs(d) > EDGE + 0.15;

  g.brake = damp(g.brake, Number(!!input.brake && g.grounded && v > 0.4), 9, dt);
  g.tuck = damp(g.tuck, Number(!!input.tuck && !input.brake && g.grounded), 6, dt);
  g.steerCur = damp(g.steerCur, input.steer ?? 0, 9, dt);
  if (Math.abs(g.steerCur) < 0.004) g.steerCur = 0;

  // Kicks come in strides; only useful below a run.
  const wants = !!input.push && !input.brake && !input.tuck && g.grounded && v < 7.6 && !gravel;
  g.pushT = wants ? 0.45 : Math.max(0, g.pushT - dt);
  g.pushing = g.pushT > 0 && g.grounded && !input.brake;

  if (g.grounded) {
    const reach = Math.min(1, v / 3.5) * (1 - 0.25 * g.tuck);
    g.edge = damp(g.edge, g.steerCur * reach, 8.5, dt);
    // Yaw rate is bounded by the lateral grip of four small wheels.
    const limit = Math.min(1.75, 7.6 * grip / Math.max(2.5, v));
    let yaw = g.edge * limit * (1 + 0.35 * g.brake);
    // The board tracks the road by itself at walking pace; at speed bends must be ridden.
    const assist = 0.94 - 0.36 * smoothstep(v, 6, 20);
    yaw += kappa * v * assist;
    const rel = g.heading - road;
    yaw -= rel * (1 - Math.min(1, Math.abs(g.steerCur) * 1.4)) * (1.0 + 0.5 * Math.min(1, v / 10));
    // Camber drains the rider gently towards the low side.
    yaw += bank(z) * 0.4;
    g.heading = clamp(g.heading + yaw * dt, road - 0.95, road + 0.95);
    g.slip = damp(g.slip, g.edge * (0.05 + 0.10 * wet) * Math.min(1, v / 12), 8, dt);

    const roll = 0.17 + (gravel ? 0.9 + 0.22 * v : 0), air = 0.0031 * (1 - 0.47 * g.tuck) * v * v;
    const scrub = g.edge * g.edge * v * 0.045 + g.brake * (3.4 + 0.16 * v) * grip;
    let acc = 9.81 * grade(z) * Math.cos(rel) - roll - air - scrub;
    if (g.pushing) acc += 2.5 * (1 - v / 8.4);
    g.speed = Math.max(0, v + acc * dt);
    if (input.brake && g.speed < 0.25) g.speed = 0;
    else if (g.speed < 1.2 && !input.brake) g.speed = Math.min(1.2, g.speed + dt * 1.6);
    if (g.jumpBuffer > 0 && !gravel) {
      g.vy = 3.35 + Math.min(1, v / 14) * 0.45 - g.speed * grade(z) * Math.cos(rel);
      g.grounded = false; g.airTime = 0; g.jumpBuffer = 0; g.landing = 0;
    }
  } else {
    g.edge = damp(g.edge, 0, 4, dt); g.slip = damp(g.slip, 0, 4, dt);
    g.heading += kappa * v * 0.5 * dt;
  }
  g.jumpBuffer = Math.max(0, g.jumpBuffer - dt);

  const step = g.speed * dt;
  pos.x -= Math.sin(g.heading) * step; pos.z -= Math.cos(g.heading) * step;
  g.distance += step;
  locate(pos.x, pos.z, at);

  // Guard rail: brushing it costs speed, meeting it square throws the rider.
  const into = Math.sin(g.heading - roadHeading(at.z)) * -1;       // + = towards the valley
  if (at.d > RAIL - 0.42 && g.grounded) {
    if (into * g.speed > 5.2) g.crash = 'rail';
    push(g, RAIL - 0.42 - at.d, at.z);
    // The beam turns the board along itself, so a leaning rider grinds on instead of sticking.
    g.speed *= Math.exp(-(0.45 + 9 * Math.max(0, into)) * dt);
    g.heading = Math.max(g.heading, roadHeading(at.z) - 0.02); g.scrape = Math.min(1, g.speed / 8);
  }
  if (at.d < DITCH + 0.15 && g.grounded) {
    if (g.speed > 4.2) g.crash = 'ditch';
    push(g, DITCH + 0.15 - at.d, at.z);
    g.heading = Math.min(g.heading, roadHeading(at.z) + 0.02);
    g.speed *= Math.exp(-1.2 * dt);
  }
  if (gravel && g.speed > 13.5) g.wobble += dt * 1.6; else g.wobble = Math.max(0, g.wobble - dt * 2);
  if (g.wobble > 1) g.crash ??= 'gravel';
  g.off = at.d; g.roadZ = at.z;

  const y = landY(pos.x, pos.z);
  if (g.grounded) pos.y = y;
  else {
    const G = 9.81;
    g.airTime += dt;
    pos.y += (g.vy - 0.5 * G * dt) * dt; g.vy -= G * dt;
    const closing = -g.vy - g.speed * grade(at.z);
    g.landing = closing > 0 ? 1 - smoothstep(pos.y - y, 0, 0.05 + closing * 0.16) : 0;
    if (pos.y <= y && closing > -0.5) { pos.y = y; g.impact = clamp(closing * 0.16, 0.15, 1.2); g.vy = 0; g.grounded = true; }
  }
  return before && !g.grounded;
}

function push(g, by, z) {
  const h = roadHeading(z);
  // Right of the road in world terms is (cos h, -sin h).
  g.pos.x += Math.cos(h) * by; g.pos.z -= Math.sin(h) * by;
}
