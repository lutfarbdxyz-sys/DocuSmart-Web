/**
 * Natural document enhancement — pure TypeScript, runs in the browser.
 *
 * Design rules (from the feasibility test):
 *  - Illumination/shadow correction is estimated ONLY from paper-like pixels
 *    (bright + low colour). Photos, seals and dark areas are never treated as
 *    background, so a face photo is not washed out.
 *  - "card" mode: smooth 2-D polynomial (handles gradual lighting).
 *    "document" mode: polynomial + local paper level (handles sharper shadows),
 *    falling back to the polynomial where a region is much darker than paper
 *    (that is an object, not a shadow).
 *  - A soft highlight knee keeps light security patterns from clipping to
 *    pure white.
 */
import type { RGBAImage } from './types';
import { createImage } from './types';

export type ColorMode = 'color' | 'gray' | 'bw';

export interface EnhanceParams {
  mode: ColorMode;
  illumination: number; // 0..100  light / shadow correction strength
  brightness: number; // -50..50
  contrast: number; // -50..50
  saturation: number; // -50..50
  sharpness: number; // 0..100
}

export const NO_ENHANCE: EnhanceParams = { mode: 'color', illumination: 0, brightness: 0, contrast: 0, saturation: 0, sharpness: 0 };
export const NATURAL_CARD: EnhanceParams = { mode: 'color', illumination: 70, brightness: 0, contrast: 6, saturation: 4, sharpness: 25 };
export const NATURAL_DOCUMENT: EnhanceParams = { mode: 'color', illumination: 85, brightness: 0, contrast: 6, saturation: 3, sharpness: 25 };

const PAPER_TARGET = 240;

// ---------------------------------------------------------------- helpers
function downsample(img: RGBAImage, maxDim: number) {
  const s = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(2, Math.round(img.width * s)), h = Math.max(2, Math.round(img.height * s));
  const out = new Float32Array(w * h * 3);
  const cnt = new Float32Array(w * h);
  const { data, width, height } = img;
  for (let y = 0; y < height; y++) {
    const sy = Math.min(h - 1, Math.floor((y * h) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(w - 1, Math.floor((x * w) / width));
      const o = (sy * w + sx), i = (y * width + x) * 4;
      out[o * 3] += data[i]; out[o * 3 + 1] += data[i + 1]; out[o * 3 + 2] += data[i + 2];
      cnt[o]++;
    }
  }
  for (let o = 0; o < w * h; o++) { const c = cnt[o] || 1; out[o * 3] /= c; out[o * 3 + 1] /= c; out[o * 3 + 2] /= c; }
  return { w, h, rgb: out };
}

function percentile(arr: Float32Array | number[], p: number): number {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.max(0, Math.floor((p / 100) * (a.length - 1))))];
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const v = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / v;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}

const polyTerms = (x: number, y: number) => [1, x, y, x * x, x * y, y * y];

function fitPoly(xs: number[], ys: number[], vs: number[]): number[] {
  let sel = vs.map(() => true);
  let coef = [vs.reduce((a, b) => a + b, 0) / Math.max(vs.length, 1), 0, 0, 0, 0, 0];
  for (let pass = 0; pass < 3; pass++) {
    const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const b = new Array(6).fill(0);
    let n = 0;
    for (let i = 0; i < vs.length; i++) {
      if (!sel[i]) continue;
      const t = polyTerms(xs[i], ys[i]);
      for (let r = 0; r < 6; r++) { b[r] += t[r] * vs[i]; for (let c = 0; c < 6; c++) A[r][c] += t[r] * t[c]; }
      n++;
    }
    if (n < 12) break;
    coef = solve(A, b);
    // drop dark residuals (text inside the paper mask) and refit
    const res = vs.map((v, i) => v - polyTerms(xs[i], ys[i]).reduce((s, t, k) => s + t * coef[k], 0));
    const used = res.filter((_, i) => sel[i]);
    const sd = Math.sqrt(used.reduce((s, r) => s + r * r, 0) / used.length) || 1;
    sel = res.map((r) => r > -sd);
  }
  return coef;
}

function maxFilter(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.max(m, src[y * w + k]);
    tmp[y * w + x] = m;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.max(m, tmp[k * w + x]);
    out[y * w + x] = m;
  }
  return out;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) { s += src[y * w + k]; n++; }
    tmp[y * w + x] = s / n;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0;
    for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) { s += tmp[k * w + x]; n++; }
    out[y * w + x] = s / n;
  }
  return out;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Per-channel gain map (low resolution) that brings the paper to PAPER_TARGET.
 */
export function illuminationGains(img: RGBAImage, kind: 'card' | 'document') {
  const { w, h, rgb } = downsample(img, kind === 'document' ? 320 : 200);
  const N = w * h;
  const L = new Float32Array(N), C = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    C[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const lThr = percentile(L, 40), cThr = percentile(C, 70);
  const xs: number[] = [], ys: number[] = [], idx: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (L[i] >= lThr && C[i] <= cThr) { xs.push(x / w); ys.push(y / h); idx.push(i); }
  }
  const gains = new Float32Array(N * 3);
  const poly = new Float32Array(N * 3);
  for (let c = 0; c < 3; c++) {
    const coef = fitPoly(xs, ys, idx.map((i) => rgb[i * 3 + c]));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = polyTerms(x / w, y / h);
      poly[(y * w + x) * 3 + c] = t.reduce((s, v, k) => s + v * coef[k], 0);
    }
  }
  if (kind === 'document') {
    // local paper level: max filter removes text, blur smooths
    const r = Math.max(2, Math.round(0.025 * Math.max(w, h)));
    const polyL = new Float32Array(N);
    for (let i = 0; i < N; i++) polyL[i] = 0.299 * poly[i * 3] + 0.587 * poly[i * 3 + 1] + 0.114 * poly[i * 3 + 2];
    const local = [0, 1, 2].map((c) => {
      const ch = new Float32Array(N);
      for (let i = 0; i < N; i++) ch[i] = rgb[i * 3 + c];
      return boxBlur(maxFilter(ch, w, h, r), w, h, r * 2);
    });
    const localL = new Float32Array(N);
    for (let i = 0; i < N; i++) localL[i] = 0.299 * local[0][i] + 0.587 * local[1][i] + 0.114 * local[2][i];
    for (let i = 0; i < N; i++) {
      // ratio < ~0.45 → much darker than paper: an object (photo, block), not a shadow
      const wgt = smoothstep(0.4, 0.62, localL[i] / Math.max(polyL[i], 1));
      for (let c = 0; c < 3; c++) poly[i * 3 + c] = wgt * local[c][i] + (1 - wgt) * poly[i * 3 + c];
    }
  }
  for (let i = 0; i < N * 3; i++) gains[i] = PAPER_TARGET / Math.max(poly[i], 30);
  return { w, h, gains };
}

function sampleGain(g: { w: number; h: number; gains: Float32Array }, fx: number, fy: number, c: number) {
  const x = Math.min(g.w - 1, Math.max(0, fx * g.w - 0.5));
  const y = Math.min(g.h - 1, Math.max(0, fy * g.h - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(g.w - 1, x0 + 1), y1 = Math.min(g.h - 1, y0 + 1);
  const ax = x - x0, ay = y - y0;
  const v = (xx: number, yy: number) => g.gains[(yy * g.w + xx) * 3 + c];
  return (v(x0, y0) * (1 - ax) + v(x1, y0) * ax) * (1 - ay) + (v(x0, y1) * (1 - ax) + v(x1, y1) * ax) * ay;
}

/** Soft knee: values above `k` approach 255 asymptotically (never hard-clip). */
function knee(v: number, k = 228) {
  if (v <= k) return v;
  const room = 254 - k;
  return k + room * (1 - Math.exp(-(v - k) / room));
}

function gaussianKernel(sigma: number) {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return { k, r };
}

function blurRGB(src: Float32Array, w: number, h: number, sigma: number) {
  const { k, r } = gaussianKernel(sigma);
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let i = -r; i <= r; i++) { const xx = Math.min(w - 1, Math.max(0, x + i)); s += src[(y * w + xx) * 3 + c] * k[i + r]; }
    tmp[(y * w + x) * 3 + c] = s;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let i = -r; i <= r; i++) { const yy = Math.min(h - 1, Math.max(0, y + i)); s += tmp[(yy * w + x) * 3 + c] * k[i + r]; }
    out[(y * w + x) * 3 + c] = s;
  }
  return out;
}

// ---------------------------------------------------------------- main
export function enhance(img: RGBAImage, p: EnhanceParams, kind: 'card' | 'document' = 'card'): RGBAImage {
  const { width: w, height: h, data } = img;
  const N = w * h;
  const f = new Float32Array(N * 3);
  const s = p.illumination / 100;
  const gainMap = s > 0 ? illuminationGains(img, kind) : null;
  const bright = p.brightness * 1.2;
  const contrast = 1 + p.contrast / 100;
  const sat = 1 + p.saturation / 100;
  for (let y = 0; y < h; y++) {
    const fy = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      if (gainMap) {
        const fx = (x + 0.5) / w;
        r *= 1 + s * (sampleGain(gainMap, fx, fy, 0) - 1);
        g *= 1 + s * (sampleGain(gainMap, fx, fy, 1) - 1);
        b *= 1 + s * (sampleGain(gainMap, fx, fy, 2) - 1);
      }
      r = (r - 128) * contrast + 128 + bright;
      g = (g - 128) * contrast + 128 + bright;
      b = (b - 128) * contrast + 128 + bright;
      if (sat !== 1) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
      }
      f[i * 3] = r; f[i * 3 + 1] = g; f[i * 3 + 2] = b;
    }
  }
  let src = f;
  if (p.sharpness > 0) {
    const amount = (p.sharpness / 100) * 0.8;
    const bl = blurRGB(f, w, h, 1.0);
    src = new Float32Array(f.length);
    for (let i = 0; i < f.length; i++) src[i] = f[i] + amount * (f[i] - bl[i]);
  }
  const out = createImage(w, h);
  const o = out.data;
  if (p.mode === 'bw') return toBW(src, w, h);
  for (let i = 0; i < N; i++) {
    let r = knee(src[i * 3]), g = knee(src[i * 3 + 1]), b = knee(src[i * 3 + 2]);
    if (p.mode === 'gray') { const l = 0.299 * r + 0.587 * g + 0.114 * b; r = g = b = l; }
    o[i * 4] = r; o[i * 4 + 1] = g; o[i * 4 + 2] = b; o[i * 4 + 3] = 255;
  }
  return out;
}

/** Black & white via local-mean adaptive threshold (integral image). */
function toBW(src: Float32Array, w: number, h: number): RGBAImage {
  const N = w * h;
  const L = new Float64Array(N);
  for (let i = 0; i < N; i++) L[i] = 0.299 * src[i * 3] + 0.587 * src[i * 3 + 1] + 0.114 * src[i * 3 + 2];
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += L[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; }
  }
  const r = Math.max(7, Math.round(Math.min(w, h) / 60));
  const out = createImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    const sum = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
    const mean = sum / ((x1 - x0) * (y1 - y0));
    const v = L[y * w + x] < mean - 12 ? 0 : 255;
    const i = (y * w + x) * 4;
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v; out.data[i + 3] = 255;
  }
  return out;
}

/**
 * Paint everything outside a rounded rectangle white (anti-aliased).
 * Removes the desk/background that shows in the corners of a rounded ID card.
 */
export function whiteRoundedCorners(img: RGBAImage, radiusPx: number): RGBAImage {
  const { width: w, height: h } = img;
  const out = { width: w, height: h, data: new Uint8ClampedArray(img.data) };
  const r = Math.max(0, Math.min(radiusPx, w / 2, h / 2));
  if (r < 1) return out;
  const corners = [
    { cx: r, cy: r, x0: 0, y0: 0 },
    { cx: w - r, cy: r, x0: w - Math.ceil(r), y0: 0 },
    { cx: r, cy: h - r, x0: 0, y0: h - Math.ceil(r) },
    { cx: w - r, cy: h - r, x0: w - Math.ceil(r), y0: h - Math.ceil(r) },
  ];
  const R = Math.ceil(r);
  for (const c of corners) {
    for (let y = c.y0; y < c.y0 + R; y++) for (let x = c.x0; x < c.x0 + R; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const d = Math.hypot(x + 0.5 - c.cx, y + 0.5 - c.cy);
      // only the outer side of the arc (pixels farther from the centre than r)
      const inQuadrant = (x + 0.5 - c.cx) * (c.cx < w / 2 ? -1 : 1) > 0 && (y + 0.5 - c.cy) * (c.cy < h / 2 ? -1 : 1) > 0;
      if (!inQuadrant) continue;
      const a = Math.min(1, Math.max(0, d - r + 0.5)); // 0 inside, 1 outside
      if (a <= 0) continue;
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) out.data[i + k] = out.data[i + k] * (1 - a) + 255 * a;
    }
  }
  return out;
}

/** Fraction of pixels that are pure white on all channels (clipping check). */
export function clippedWhiteFraction(img: RGBAImage): number {
  let n = 0;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) if (d[i] >= 255 && d[i + 1] >= 255 && d[i + 2] >= 255) n++;
  return n / (d.length / 4);
}
