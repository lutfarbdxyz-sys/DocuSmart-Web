import type { Point, Quad } from './types';

export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Order 4 arbitrary points as TL, TR, BR, BL (clockwise, TL = smallest x+y). */
export function orderQuad(pts: Point[]): Quad {
  if (pts.length !== 4) throw new Error('orderQuad needs 4 points');
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  let tl = 0;
  for (let i = 1; i < 4; i++) if (sorted[i].x + sorted[i].y < sorted[tl].x + sorted[tl].y) tl = i;
  return [0, 1, 2, 3].map((k) => sorted[(tl + k) % 4]) as Quad;
}

/** Average lengths of the "horizontal" (TL-TR, BL-BR) and "vertical" sides. */
export function quadSideLengths(q: Quad) {
  const top = dist(q[0], q[1]);
  const bottom = dist(q[3], q[2]);
  const left = dist(q[0], q[3]);
  const right = dist(q[1], q[2]);
  return { top, bottom, left, right, width: Math.max(top, bottom), height: Math.max(left, right) };
}

/**
 * Rotate the corner assignment by k * 90° clockwise. Re-labelling the corners
 * rotates the warped output without any extra resampling.
 */
export function rotateQuad(q: Quad, k: number): Quad {
  const n = ((k % 4) + 4) % 4;
  return [0, 1, 2, 3].map((i) => q[(i + 4 - n) % 4]) as Quad;
}

/** Make sure TL→TR is the longer side (landscape output, e.g. ID card). */
export function landscapeQuad(q: Quad): Quad {
  const s = quadSideLengths(q);
  return (s.top + s.bottom) / 2 >= (s.left + s.right) / 2 ? q : rotateQuad(q, 1);
}

export function quadArea(q: Point[]): number {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const p = q[i], n = q[(i + 1) % q.length];
    a += p.x * n.y - n.x * p.y;
  }
  return Math.abs(a) / 2;
}

export function isConvex(q: Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length], c = q[(i + 2) % q.length];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) < 1e-9) continue;
    const s = Math.sign(cr);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return sign !== 0;
}

/** Homogeneous line through point p with direction d. */
export type Line = { p: Point; d: Point; n: number };

export function intersect(l1: Line, l2: Line): Point | null {
  // p1 + t d1 = p2 + s d2
  const det = l1.d.x * -l2.d.y - l1.d.y * -l2.d.x;
  if (Math.abs(det) < 1e-9) return null;
  const rx = l2.p.x - l1.p.x, ry = l2.p.y - l1.p.y;
  const t = (rx * -l2.d.y - ry * -l2.d.x) / det;
  return { x: l1.p.x + t * l1.d.x, y: l1.p.y + t * l1.d.y };
}

/** Least-squares (PCA) line fit, equivalent to cv.fitLine(DIST_L2). */
export function fitLine(xs: Float64Array, ys: Float64Array, idx: number[]): { p: Point; d: Point } {
  let mx = 0, my = 0;
  for (const i of idx) { mx += xs[i]; my += ys[i]; }
  mx /= idx.length; my /= idx.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const i of idx) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: mx, y: my }, d: { x: Math.cos(theta), y: Math.sin(theta) } };
}

/** Small deterministic PRNG so detection results are reproducible. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
