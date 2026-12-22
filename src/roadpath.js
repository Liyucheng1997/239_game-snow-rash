// An endless mountain road, written as x = roadX(z), y = roadY(z) so every
// system (physics, asphalt, terrain, rails) can ask the same closed form.
const { sin, cos, sqrt, abs, max, min, floor } = Math;
export const LANE = 3.45;          // lane width
export const EDGE = 3.95;          // asphalt half width
export const RAIL = 4.85;          // guard rail, valley side (d > 0)
export const DITCH = -4.75;        // drain, hill side (d < 0)

const BEND = [[66, 1 / 139, 0.35], [21, 1 / 53, 1.3], [7.5, 1 / 27, 0.5]];
export function roadX(z) { let x = 0; for (const [a, k, p] of BEND) x += a * (sin(z * k + p) - sin(p)); return x; }
export function roadDX(z) { let x = 0; for (const [a, k, p] of BEND) x += a * k * cos(z * k + p); return x; }
export function roadDDX(z) { let x = 0; for (const [a, k, p] of BEND) x -= a * k * k * sin(z * k + p); return x; }
export function roadY(z) { return 0.103 * z + 2.9 * sin(z / 88 + 0.7) + 1.05 * sin(z / 36 + 2); }
export function roadDY(z) { return 0.103 + 2.9 / 88 * cos(z / 88 + 0.7) + 1.05 / 36 * cos(z / 36 + 2); }

/** Signed curvature seen by a rider heading towards -z: + bends left. */
export function curvature(z) { const d = roadDX(z); return -roadDDX(z) / (1 + d * d) ** 1.5; }
/** Heading of the road, same convention as the riders: 0 = -z, + = left. */
export function roadHeading(z) { return Math.atan(roadDX(z)); }
/** Downhill grade along the direction of travel (positive = descending). */
export function grade(z) { const d = roadDX(z); return roadDY(z) / sqrt(1 + d * d); }
/** Superelevation: the outside of a bend is raised. */
export function bank(z) { return max(-0.055, min(0.055, curvature(z) * 3.2)); }

/** Road coordinates of a world point: foot of the perpendicular and offset (+ = right). */
export function locate(x, z, out = {}) {
  let q = z;
  for (let i = 0; i < 4; i++) {
    const dx = roadDX(q), f = (roadX(q) - x) * dx + (q - z), g = 1 + dx * dx + (roadX(q) - x) * roadDDX(q);
    q -= max(-12, min(12, f / max(0.35, g)));
  }
  const dx = roadDX(q), n = sqrt(1 + dx * dx);
  out.z = q;
  out.d = ((x - roadX(q)) - (z - q) * dx) / n;
  return out;
}
/** World point for road coordinates. */
export function place(z, d, out = {}) {
  const dx = roadDX(z), n = sqrt(1 + dx * dx);
  out.x = roadX(z) + d / n;
  out.z = z - d * dx / n;
  return out;
}

/** Like place(), but safe at any distance: rows never cross. */
export function placeWide(z, d, out = {}) {
  const dx = roadDX(z), n = sqrt(1 + dx * dx), w = 1 - smooth(9, 34, abs(d));
  out.x = roadX(z) + d * (w / n + (1 - w) * n);
  out.z = z - d * dx / n * w;
  return out;
}

const smooth = (a, b, x) => { const t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y) => { const s = sin(x * 127.1 + y * 311.7) * 43758.5453; return s - floor(s); };
export function noise(x, y) {
  const i = floor(x), j = floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) + (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b;
}
export function fbm(x, y, n = 4) { let s = 0, a = 0.5; for (let i = 0; i < n; i++) { s += a * noise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.2; a *= 0.5; } return s; }

/** Height of the cut face above the road, metres. */
export function cutHeight(z) { return 1.6 + 8.5 * smooth(0.36, 0.72, noise(z * 0.013 + 4, 1.5)) + 1.3 * noise(z * 0.09, 7); }

const tmp = {};
/** Ground anywhere: carriageway, drain, rock cut and hillside, or embankment and valley. */
export function landY(x, z) {
  // Close in, use the true perpendicular; far out it would fold inside bends,
  // so fade to a plain sideways offset.
  const slope = roadDX(z), side = (x - roadX(z)) / sqrt(1 + slope * slope), w = smooth(13, 36, abs(side));
  let q = z, d = side;
  if (w < 1) { locate(x, z, tmp); q = tmp.z + (z - tmp.z) * w; d = tmp.d + (side - tmp.d) * w; }
  const base = roadY(q);
  if (abs(d) <= EDGE) return base + d * bank(q) - d * d * 0.0011;
  const rim = base + Math.sign(d) * EDGE * bank(q) - 0.017;
  if (d < 0) {
    const o = -d - EDGE, h = cutHeight(q);
    if (o < 0.30) return rim - o * 0.05;
    if (o < 1.35) return rim - 0.02 - 0.26 * sin(Math.PI * min(1, max(0, (o - 0.35) / 0.9)));     // drain
    const t = o - 1.35, face = h * 0.40;
    const step = noise(q * 0.33, t * 1.1) * 0.9 + noise(q * 1.1, t * 2.6) * 0.35;
    const rock = h * smooth(0, face, t + (step - 0.6) * 0.55 * smooth(0, 0.8, t));
    const hill = max(0, t - face) * (0.50 + 0.12 * noise(q * 0.02, 3)) + 7 * (fbm(x * 0.021, z * 0.021) - 0.47) * smooth(face, face + 22, t);
    return rim + rock + hill + 0.5 * (fbm(x * 0.21, z * 0.21, 3) - 0.45) * smooth(0.2, 3, t);
  }
  const o = d - EDGE;
  const flat = 1.7 + 5.5 * smooth(0.60, 0.80, noise(q * 0.011 + 9, 4.2));             // lay-bys
  if (o < flat) return rim - o * 0.035 + 0.07 * (noise(x * 1.4, z * 1.4) - 0.5) * smooth(0.2, 0.9, o);
  const t = o - flat;
  const drop = 0.78 * min(t, 9) + 0.47 * max(0, t - 9);
  return rim - flat * 0.035 - drop * smooth(-1.5, 2.5, t) + 6 * (fbm(x * 0.024 + 40, z * 0.024) - 0.47) * smooth(3, 26, t) + 0.55 * (fbm(x * 0.23, z * 0.23, 3) - 0.45) * smooth(0.4, 4, t);
}
/** Smooth riding surface for the wheels (no gravel noise). */
export function roadNormal(z, out) {
  const g = roadDY(z), dx = roadDX(z), n = sqrt(1 + dx * dx), b = bank(z);
  // Tangent (dx,g,1), side (1/n, b, -dx/n): their cross product points up.
  const ax = dx, ay = g, az = 1, bx = 1 / n, by = b, bz = -dx / n;
  return out.set(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx).normalize();
}
