/**
 * Automatic document / ID-card boundary detection.
 *
 * Ported 1:1 from the feasibility prototype (docs/feasibility/detect.py, v3):
 *  1. Candidate blobs from (a) a "paper-like" low-saturation mask (Otsu on HSV S),
 *     (b) the same mask AND bright pixels, (c) Canny edges.
 *  2. For each blob, straight sides are found with RANSAC on the contour points
 *     (glare / wood-grain bumps and image-border pixels are ignored), and the
 *     best 4 lines (2 horizontal-ish + 2 vertical-ish, convex) are intersected.
 *     Intersecting lines gives the true sharp corners even for rounded card
 *     corners or a page corner that is slightly outside the photo.
 *  3. Candidates are scored by IoU(blob, quad) * sqrt(area).
 */
import type { CV } from './cv';
import type { Point, Quad, RGBAImage } from './types';
import { refineQuad } from './refine';
import { fitLine, intersect, isConvex, mulberry32, orderQuad, quadArea, type Line } from './geometry';

export interface DetectResult {
  quad: Quad; // in full-resolution source pixel coordinates
  method: 'mask' | 'edges';
  iou: number; // how well the straight-sided quad matches the detected region (0..1)
  areaFraction: number; // detected area / photo area
  clipped: boolean; // document touches the photo border (a corner may be outside)
}

const WORK_SIZE = 1000;

function ransacLines(xs: Float64Array, ys: Float64Array, minInliers: number, thr = 2.5, iters = 400, nLines = 6): Line[] {
  const rnd = mulberry32(1);
  let alive: number[] = Array.from({ length: xs.length }, (_, i) => i);
  const lines: Line[] = [];
  for (let k = 0; k < nLines; k++) {
    if (alive.length < minInliers) break;
    let bestCount = 0;
    let bestInl: number[] | null = null;
    for (let it = 0; it < iters; it++) {
      const i = alive[Math.floor(rnd() * alive.length)];
      const j = alive[Math.floor(rnd() * alive.length)];
      const dx = xs[j] - xs[i], dy = ys[j] - ys[i];
      const L = Math.hypot(dx, dy);
      if (L < 20) continue;
      const nx = -dy / L, ny = dx / L;
      let c = 0;
      for (const a of alive) if (Math.abs((xs[a] - xs[i]) * nx + (ys[a] - ys[i]) * ny) < thr) c++;
      if (c > bestCount) {
        bestCount = c;
        bestInl = alive.filter((a) => Math.abs((xs[a] - xs[i]) * nx + (ys[a] - ys[i]) * ny) < thr);
      }
    }
    if (!bestInl || bestCount < minInliers) break;
    const f = fitLine(xs, ys, bestInl);
    lines.push({ p: f.p, d: f.d, n: bestCount });
    const inl = new Set(bestInl);
    alive = alive.filter((a) => !inl.has(a));
  }
  return lines;
}

function quadFromLines(lines: Line[], W: number, H: number): Point[] | null {
  let best: { support: number; q: Point[] } | null = null;
  const n = lines.length;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) {
    const Ls = [lines[a], lines[b], lines[c], lines[d]];
    const hor = Ls.filter((l) => Math.abs(l.d.x) > Math.abs(l.d.y));
    const ver = Ls.filter((l) => Math.abs(l.d.x) <= Math.abs(l.d.y));
    if (hor.length !== 2 || ver.length !== 2) continue;
    const yAtCenter = (l: Line) => l.p.y + ((W / 2 - l.p.x) * l.d.y) / l.d.x;
    const xAtCenter = (l: Line) => l.p.x + ((H / 2 - l.p.y) * l.d.x) / l.d.y;
    hor.sort((u, v) => yAtCenter(u) - yAtCenter(v));
    ver.sort((u, v) => xAtCenter(u) - xAtCenter(v));
    const [T, B] = hor, [Lf, R] = ver;
    const corners = [intersect(T, Lf), intersect(T, R), intersect(B, R), intersect(B, Lf)];
    if (corners.some((p) => !p)) continue;
    const q = corners as Point[];
    if (q.some((p) => p.x < -0.25 * W || p.x > 1.25 * W || p.y < -0.25 * H || p.y > 1.25 * H)) continue;
    if (!isConvex(q)) continue;
    const support = Ls.reduce((s, l) => s + l.n, 0);
    if (!best || support > best.support) best = { support, q };
  }
  return best ? best.q : null;
}

function otsuThreshold(cv: CV, src: any, inverse: boolean) {
  const dst = new cv.Mat();
  cv.threshold(src, dst, 0, 255, (inverse ? cv.THRESH_BINARY_INV : cv.THRESH_BINARY) + cv.THRESH_OTSU);
  return dst;
}

function medianOf(gray: any): number {
  const hist = new Uint32Array(256);
  const d: Uint8Array = gray.data;
  for (let i = 0; i < d.length; i++) hist[d[i]]++;
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= d.length / 2) return v; }
  return 128;
}

export function detectDocument(cv: CV, img: RGBAImage): DetectResult | null {
  const scale = Math.min(1, WORK_SIZE / Math.max(img.width, img.height));
  const mats: any[] = [];
  const track = <T>(m: T): T => { mats.push(m); return m; };
  try {
    const src = track(cv.matFromImageData(img as unknown as ImageData));
    const small = track(new cv.Mat());
    if (scale < 1) cv.resize(src, small, new cv.Size(Math.round(img.width * scale), Math.round(img.height * scale)), 0, 0, cv.INTER_AREA);
    else src.copyTo(small);
    const W = small.cols, H = small.rows, A = W * H;
    const rgb = track(new cv.Mat());
    cv.cvtColor(small, rgb, cv.COLOR_RGBA2RGB);

    // ---- candidate masks ----
    const hsv = track(new cv.Mat());
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    const ch = track(new cv.MatVector());
    cv.split(hsv, ch);
    const S = track(new cv.Mat()), V = track(new cv.Mat());
    cv.GaussianBlur(ch.get(1), S, new cv.Size(5, 5), 0);
    cv.GaussianBlur(ch.get(2), V, new cv.Size(5, 5), 0);
    ch.get(0).delete(); ch.get(1).delete(); ch.get(2).delete();
    const ms = track(otsuThreshold(cv, S, true));
    const mv = track(otsuThreshold(cv, V, false));
    const msv = track(new cv.Mat());
    cv.bitwise_and(ms, mv, msv);
    const k9 = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
    const masks: { m: any; method: 'mask' | 'edges' }[] = [];
    for (const m of [ms, msv]) {
      const t = track(new cv.Mat());
      cv.morphologyEx(m, t, cv.MORPH_CLOSE, k9, new cv.Point(-1, -1), 2);
      cv.morphologyEx(t, t, cv.MORPH_OPEN, k9);
      masks.push({ m: t, method: 'mask' });
    }
    const gray = track(new cv.Mat());
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    const med = medianOf(gray);
    const edges = track(new cv.Mat());
    cv.Canny(gray, edges, Math.max(0, 0.66 * med), Math.min(255, 1.33 * med));
    const k3 = track(cv.Mat.ones(3, 3, cv.CV_8U));
    cv.dilate(edges, edges, k3, new cv.Point(-1, -1), 2);
    masks.push({ m: edges, method: 'edges' });

    // ---- candidates ----
    const cands: DetectResult[] = [];
    const minInl = Math.round(0.04 * Math.sqrt(A));
    for (const { m, method } of masks) {
      const contours = track(new cv.MatVector());
      const hier = track(new cv.Mat());
      cv.findContours(m, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
      const list: { i: number; area: number }[] = [];
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i);
        list.push({ i, area: cv.contourArea(c) });
        c.delete();
      }
      list.sort((a, b) => b.area - a.area);
      for (const { i, area } of list.slice(0, 2)) {
        if (area < 0.15 * A) continue;
        const c = contours.get(i);
        const d: Int32Array = c.data32S;
        const n = d.length / 2;
        const xs: number[] = [], ys: number[] = [];
        let border = 0;
        const b = 3;
        for (let k = 0; k < n; k++) {
          const x = d[2 * k], y = d[2 * k + 1];
          if (x > b && x < W - 1 - b && y > b && y < H - 1 - b) { xs.push(x); ys.push(y); } else border++;
        }
        c.delete();
        const clipped = border / n > 0.02;
        const lines = ransacLines(Float64Array.from(xs), Float64Array.from(ys), minInl);
        const q = quadFromLines(lines, W, H);
        if (!q) continue;
        // IoU between the straight-sided quad and the detected blob
        const poly = track(cv.Mat.zeros(H, W, cv.CV_8U));
        const pts = track(cv.matFromArray(4, 1, cv.CV_32SC2, q.flatMap((p) => [Math.round(p.x), Math.round(p.y)])));
        const pv = track(new cv.MatVector());
        pv.push_back(pts);
        cv.fillPoly(poly, pv, new cv.Scalar(255));
        const blob = track(cv.Mat.zeros(H, W, cv.CV_8U));
        cv.drawContours(blob, contours, i, new cv.Scalar(255), -1);
        const inter = track(new cv.Mat()), uni = track(new cv.Mat());
        cv.bitwise_and(poly, blob, inter);
        cv.bitwise_or(poly, blob, uni);
        const ni = cv.countNonZero(inter), nu = cv.countNonZero(uni);
        const iou = ni / Math.max(nu, 1);
        const quad = orderQuad(q.map((p) => ({ x: p.x / scale, y: p.y / scale })));
        cands.push({ quad, method, iou, areaFraction: quadArea(q) / A, clipped });
      }
    }
    if (!cands.length) return null;
    const score = (c: DetectResult) => c.iou * Math.sqrt(Math.min(1, c.areaFraction));
    cands.sort((a, b) => score(b) - score(a));
    const best = cands[0];
    return { ...best, quad: refineQuad(img, best.quad) };
  } finally {
    for (const m of mats) { try { m.delete(); } catch { /* already freed */ } }
  }
}

/** Whole image as the quad (for photos that are already cropped). */
export function fullImageQuad(img: { width: number; height: number }): Quad {
  return [
    { x: 0, y: 0 },
    { x: img.width, y: 0 },
    { x: img.width, y: img.height },
    { x: 0, y: img.height },
  ];
}
