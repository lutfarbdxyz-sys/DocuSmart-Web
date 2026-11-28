/**
 * Sub-pixel edge refinement at FULL resolution.
 *
 * Detection runs on a ~1000 px copy and its morphology/dilation can place the
 * sides 2-4 px outside the real edge (a thin band of desk shows in the crop).
 * For every side we sample the luminance profile across the edge, take the
 * position of the strongest gradient, and refit the line robustly.
 */
import type { Point, Quad, RGBAImage } from './types';
import { intersect, orderQuad, type Line } from './geometry';

function lumAt(img: RGBAImage, x: number, y: number): number {
  const { width: w, height: h, data } = img;
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const ax = x - x0, ay = y - y0;
  const L = (xx: number, yy: number) => {
    const i = (yy * w + xx) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  return (L(x0, y0) * (1 - ax) + L(x1, y0) * ax) * (1 - ay) + (L(x0, y1) * (1 - ax) + L(x1, y1) * ax) * ay;
}

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

export function refineQuad(img: RGBAImage, quad: Quad): Quad {
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4;
  const cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const lines: Line[] = [];
  for (let k = 0; k < 4; k++) {
    const a = quad[k], b = quad[(k + 1) % 4];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len;
    // outward normal (pointing away from the quad centre)
    let nx = -uy, ny = ux;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if ((mx - cx) * nx + (my - cy) * ny < 0) { nx = -nx; ny = -ny; }
    const R = Math.max(4, Math.min(16, Math.round(len * 0.012)));
    const samples = 80;
    const pts: { x: number; y: number; off: number }[] = [];
    for (let s = 0; s < samples; s++) {
      const t = 0.1 + (0.8 * s) / (samples - 1);
      const px = a.x + dx * t, py = a.y + dy * t;
      // average 3 parallel profiles for noise robustness
      const prof: number[] = [];
      for (let o = -R; o <= R; o++) {
        let v = 0, n = 0;
        for (const d of [-1.5, 0, 1.5]) {
          const l = lumAt(img, px + nx * o + ux * d, py + ny * o + uy * d);
          if (!Number.isNaN(l)) { v += l; n++; }
        }
        prof.push(n ? v / n : NaN);
      }
      if (prof.some((v) => Number.isNaN(v))) continue; // near/outside the photo border
      let best = -1, bestG = 0;
      for (let i = 1; i < prof.length - 1; i++) {
        // document is brighter than desk in most shop photos, but use |gradient|
        const g = Math.abs(prof[i + 1] - prof[i - 1]);
        if (g > bestG) { bestG = g; best = i; }
      }
      if (best < 1 || bestG < 6) continue;
      // parabola sub-pixel peak
      const g0 = Math.abs(prof[best] - prof[best - 2] || 0), g1 = bestG, g2 = best + 2 < prof.length ? Math.abs(prof[best + 2] - prof[best]) : g1;
      const den = g0 - 2 * g1 + g2;
      const sub = Math.abs(den) > 1e-6 ? (0.5 * (g0 - g2)) / den : 0;
      const off = best - R + Math.max(-0.5, Math.min(0.5, sub));
      pts.push({ x: px + nx * off, y: py + ny * off, off });
    }
    if (pts.length < samples * 0.3) {
      lines.push({ p: a, d: { x: ux, y: uy }, n: 0 });
      continue;
    }
    // keep points that agree with the dominant offset (rejects texture/glare hits)
    const m = median(pts.map((p) => p.off));
    const good = pts.filter((p) => Math.abs(p.off - m) <= 1.5);
    const use = good.length >= 10 ? good : pts;
    let sx = 0, sy = 0;
    for (const p of use) { sx += p.x; sy += p.y; }
    sx /= use.length; sy /= use.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of use) { const ex = p.x - sx, ey = p.y - sy; sxx += ex * ex; syy += ey * ey; sxy += ex * ey; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let d = { x: Math.cos(th), y: Math.sin(th) };
    // keep the original direction sign; reject if the refit rotated too much (> 2°)
    if (d.x * ux + d.y * uy < 0) d = { x: -d.x, y: -d.y };
    if (d.x * ux + d.y * uy < Math.cos((2 * Math.PI) / 180)) d = { x: ux, y: uy };
    lines.push({ p: { x: sx, y: sy }, d, n: use.length });
  }
  const out: Point[] = [];
  for (let k = 0; k < 4; k++) {
    const p = intersect(lines[(k + 3) % 4], lines[k]);
    if (!p) return quad;
    out.push(p);
  }
  // safety: refinement must stay close to the detected quad
  for (let k = 0; k < 4; k++) if (Math.hypot(out[k].x - quad[k].x, out[k].y - quad[k].y) > 40) return quad;
  return orderQuad(out);
}
