import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { EDGE, RAIL, bank, curvature, grade, landY, locate, place, roadDX, roadHeading, roadNormal, roadX, roadY } from '../src/roadpath.js';
import { resetSkate, skate } from '../src/skating.js';

function rider(z = 0, speed = 8, d = 0) {
  const g = { pos: new Vector3() }, p = place(z, d);
  g.pos.set(p.x, 0, p.z);
  resetSkate(g, z);
  g.speed = speed;
  return g;
}
const run = (g, s, input = {}, wet = 0) => { for (let i = 0; i < Math.round(s * 120) && !g.crash; i++) skate(g, typeof input === 'function' ? input(g) : input, 1 / 120, wet); return g; };
/** Steer like a person: aim at the centre line a little way ahead. */
const follow = (g) => {
  const look = g.roadZ - 4 - g.speed * 0.55, x = roadX(look) - g.pos.x, z = look - g.pos.z;
  const err = Math.atan2(-x, -z) - g.heading;
  return { steer: Math.max(-1, Math.min(1, err * 5)) };
};

test('road coordinates round-trip and the surface is continuous at the edges', () => {
  for (let z = 50; z > -4000; z -= 37) for (const d of [-9, -3.9, 0, 2.5, 4.8, 12]) {
    const p = place(z, d), q = locate(p.x, p.z);
    assert.ok(Math.abs(q.d - d) < 0.01 && Math.abs(q.z - z) < 0.05, `${z} ${d}`);
  }
  for (let z = 0; z > -1500; z -= 11) for (const s of [-1, 1]) {
    const a = place(z, s * (EDGE - 0.01)), b = place(z, s * (EDGE + 0.01));
    assert.ok(Math.abs(landY(a.x, a.z) - landY(b.x, b.z)) < 0.03);
  }
});

test('road stays rideable: always downhill, bends no tighter than a real pass', () => {
  for (let z = 0; z > -9000; z -= 3) {
    assert.ok(grade(z) > 0.005 && grade(z) < 0.18);
    assert.ok(Math.abs(curvature(z)) < 1 / 27);
    assert.ok(Math.abs(roadHeading(z)) < 1);
  }
  // Curvature sign: positive bends left, i.e. heading grows while travelling to -z.
  for (const z of [-40, -200, -390]) assert.equal(Math.sign(roadHeading(z - 0.5) - roadHeading(z)), Math.sign(curvature(z)));
  const n = roadNormal(-120, new Vector3()), h = 0.01;
  assert.ok(n.y > 0.97);
  const t = new Vector3(roadDX(-120) * h, roadY(-120 + h) - roadY(-120), h).normalize();
  assert.ok(Math.abs(n.dot(t)) < 1e-3);
  assert.ok(Math.abs(bank(-120)) <= 0.055);
});

test('pushing gets going from a stop, tucking is faster than standing', () => {
  const still = rider(-30, 0), kick = rider(-30, 0);
  run(still, 4, follow); run(kick, 4, (g) => ({ ...follow(g), push: true }));
  assert.ok(kick.speed > still.speed + 1);
  const a = run(rider(0, 10), 25, follow), b = run(rider(0, 10), 25, (g) => ({ ...follow(g), tuck: true }));
  assert.ok(!a.crash && !b.crash, `${a.crash} ${b.crash}`);
  assert.ok(b.speed > a.speed && b.speed < 30);
});

test('slide brakes to a stop, wet asphalt takes longer', () => {
  const stop = (wet) => { const g = rider(-60, 15); let t = 0; while (g.speed > 0.3 && t < 20 && !g.crash) { skate(g, { ...follow(g), brake: true }, 1 / 120, wet); t += 1 / 120; } return t; };
  const dry = stop(0), wet = stop(1);
  assert.ok(dry > 1.5 && dry < 6 && wet > dry * 1.2, `${dry} ${wet}`);
});

test('ollie leaves and lands once, close to the road', () => {
  const g = rider(-90, 11);
  g.jumpBuffer = 0.15;
  let hits = 0, peak = 0;
  for (let i = 0; i < 240; i++) {
    skate(g, follow(g), 1 / 120);
    peak = Math.max(peak, g.pos.y - landY(g.pos.x, g.pos.z));
    if (g.impact) { hits++; assert.ok(g.airTime > 0.35 && g.airTime < 1.4, `${g.airTime}`); }
  }
  assert.equal(hits, 1);
  assert.ok(peak > 0.25 && peak < 1.6, `${peak}`);
});

test('the rail holds: leaning on it scrapes, charging it crashes', () => {
  const g = rider(-90, 5, 3);
  run(g, 6, { steer: -0.5 });
  assert.ok(g.off <= RAIL - 0.3 && g.speed > 1, `${g.off} ${g.speed}`);
  const verge = run(rider(-90, 3, -3), 8, { steer: 0.6 });
  assert.ok(verge.crash === 'ditch' || verge.speed > 1, `${verge.crash} ${verge.speed}`);
  const fast = rider(-90, 19, 0);
  run(fast, 4, { steer: -1 });
  assert.equal(fast.crash, 'rail');
});
