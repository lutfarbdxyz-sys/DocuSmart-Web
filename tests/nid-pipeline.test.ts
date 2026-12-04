/**
 * End-to-end test of the real app code (src/lib) in Node:
 *   photo → auto-detect → perspective warp → enhancement → A4 PDF.
 * Uses the shop's private samples in samples/private (git-ignored).
 * Writes results to test-output/ for visual + PDF-geometry checks.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { waitReady, type CV } from '../src/lib/cv';
import { detectDocument, fullImageQuad } from '../src/lib/detect';
import { landscapeQuad, quadSideLengths } from '../src/lib/geometry';
import { warpCard, finishCard, DEFAULT_CARD_INSET_PCT } from '../src/lib/nidProcess';
import { NATURAL_CARD, NATURAL_DOCUMENT, NO_ENHANCE, clippedWhiteFraction, enhance } from '../src/lib/enhance';
import { computePlacements, PRESET_REFERENCE, PRESET_STANDARD } from '../src/lib/nidLayout';
import { buildA4Pdf } from '../src/lib/pdf';
import { warpQuad } from '../src/lib/warp';
import type { RGBAImage } from '../src/lib/types';

const S = path.resolve(__dirname, '../samples/private');
const OUT = path.resolve(__dirname, '../test-output');
const have = fs.existsSync(path.join(S, 'nid_front_photo.png'));
let cv: CV;

function readPng(f: string): RGBAImage {
  const p = PNG.sync.read(fs.readFileSync(path.join(S, f)));
  return { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
}
function writePng(img: RGBAImage, f: string) {
  const p = new PNG({ width: img.width, height: img.height });
  p.data = Buffer.from(img.data);
  fs.writeFileSync(path.join(OUT, f), PNG.sync.write(p));
}
function toJpeg(img: RGBAImage, q = 95) {
  return new Uint8Array(jpeg.encode({ width: img.width, height: img.height, data: Buffer.from(img.data) }, q).data);
}

describe.skipIf(!have)('NID pipeline on real shop samples', () => {
  beforeAll(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const require = createRequire(import.meta.url);
    cv = await waitReady(require('@techstark/opencv-js'));
  }, 60000);

  const results: Record<string, { warped: RGBAImage; final: RGBAImage }> = {};

  for (const side of ['front', 'back'] as const) {
    it(`detects + warps NID ${side}`, () => {
      const img = readPng(`nid_${side}_photo.png`);
      const t = Date.now();
      const det = detectDocument(cv, img);
      const ms = Date.now() - t;
      expect(det).not.toBeNull();
      const q = landscapeQuad(det!.quad);
      const s = quadSideLengths(q);
      console.log(`[${side}] detect ${ms} ms, method=${det!.method} iou=${det!.iou.toFixed(3)} area=${det!.areaFraction.toFixed(3)} quad=${JSON.stringify(q.map((p) => [+p.x.toFixed(1), +p.y.toFixed(1)]))}`);
      // the card covers ~60-70 % of these photos and has strongly straight sides
      expect(det!.iou).toBeGreaterThan(0.95);
      expect(det!.areaFraction).toBeGreaterThan(0.5);
      expect(s.width / s.height).toBeGreaterThan(1.5);
      // expected corners (from the visually verified prototype), tolerance 8 px
      const expected = side === 'front'
        ? [[97.6, 155.5], [1347.3, 155.8], [1378.6, 931.8], [82.9, 946.7]]
        : [[93.9, 170.4], [1349.6, 164.0], [1381.9, 940.5], [76.6, 951.2]];
      q.forEach((p, i) => {
        expect(Math.abs(p.x - expected[i][0])).toBeLessThan(8);
        expect(Math.abs(p.y - expected[i][1])).toBeLessThan(8);
      });
      const w = warpCard(cv, img, q, DEFAULT_CARD_INSET_PCT);
      expect(Math.abs(w.image.width / w.image.height - 85.6 / 54)).toBeLessThan(0.003);
      console.log(`[${side}] warped ${w.image.width}x${w.image.height}px = ${w.dpi.toFixed(0)} dpi at 85.6 mm`);
      const final = finishCard(w.image, { enhance: NATURAL_CARD, roundCorners: true });
      const unrounded = finishCard(w.image, { enhance: NATURAL_CARD, roundCorners: false });
      const clip = clippedWhiteFraction(unrounded);
      console.log(`[${side}] pure-white pixels after enhancement: ${(clip * 100).toFixed(2)} %`);
      expect(clip).toBeLessThan(0.02); // problem #5: no highlight clipping
      // problem #1: corners must be white (no desk colour) after rounding
      const px = (x: number, y: number) => { const i = (y * final.width + x) * 4; return [final.data[i], final.data[i + 1], final.data[i + 2]]; };
      for (const [x, y] of [[1, 1], [final.width - 2, 1], [1, final.height - 2], [final.width - 2, final.height - 2]]) {
        expect(Math.min(...px(x, y))).toBeGreaterThanOrEqual(250);
      }
      writePng(w.image, `nid_${side}_warped.png`);
      writePng(final, `nid_${side}_final.png`);
      results[side] = { warped: w.image, final };
    }, 60000);
  }

  it('photo on the card is NOT washed out by enhancement', () => {
    // face/hair region of the front photo: x 3-15 %, y 25-35 % of the card
    const { warped, final } = results.front;
    const mean = (im: RGBAImage) => {
      let s = 0, n = 0;
      for (let y = Math.round(im.height * 0.25); y < im.height * 0.33; y++)
        for (let x = Math.round(im.width * 0.05); x < im.width * 0.14; x++) {
          const i = (y * im.width + x) * 4; s += (im.data[i] + im.data[i + 1] + im.data[i + 2]) / 3; n++;
        }
      return s / n;
    };
    const a = mean(warped), b = mean(final);
    console.log(`[front] hair region mean: original ${a.toFixed(1)}, enhanced ${b.toFixed(1)}`);
    expect(b - a).toBeLessThan(25);
  });

  it('builds both A4 PDFs (standard 85.6×54 + reference preset)', async () => {
    for (const preset of [PRESET_STANDARD, PRESET_REFERENCE]) {
      const pl = computePlacements(preset.layout);
      const bytes = await buildA4Pdf([
        { bytes: toJpeg(results.front.final), format: 'jpeg', place: pl.front },
        { bytes: toJpeg(results.back.final), format: 'jpeg', place: pl.back },
      ], `NID ${preset.id}`);
      fs.writeFileSync(path.join(OUT, `NID_${preset.id}.pdf`), bytes);
      expect(bytes.length).toBeGreaterThan(10000);
    }
  });

  it('already-cropped low-resolution cards (n1/n2) work with "whole image"', async () => {
    const out: RGBAImage[] = [];
    for (const f of ['n1.png', 'n2.png']) {
      const img = readPng(f);
      const w = warpCard(cv, img, fullImageQuad(img), 0);
      console.log(`[${f}] ${img.width}x${img.height} → ${w.image.width}x${w.image.height}px, ${w.dpi.toFixed(0)} dpi (low-res warning expected)`);
      expect(w.dpi).toBeLessThan(200);
      out.push(finishCard(w.image, { enhance: NO_ENHANCE, roundCorners: false }));
    }
    const pl = computePlacements(PRESET_REFERENCE.layout);
    fs.writeFileSync(path.join(OUT, 'NID_n1n2_reference.pdf'), await buildA4Pdf([
      { bytes: toJpeg(out[0]), format: 'jpeg', place: pl.front },
      { bytes: toJpeg(out[1]), format: 'jpeg', place: pl.back },
    ], 'NID n1 n2'));
  });

  // Shared-engine fixes for the A4 documents (UI comes in Phase 2)
  for (const doc of ['birth', 'marksheet'] as const) {
    it(`document engine: ${doc} (detection, inset, shadow, clipping)`, () => {
      const img = readPng(`${doc}_photo.png`);
      const det = detectDocument(cv, img)!;
      expect(det).not.toBeNull();
      const s = quadSideLengths(det.quad);
      console.log(`[${doc}] method=${det.method} iou=${det.iou.toFixed(3)} area=${det.areaFraction.toFixed(3)} clipped=${det.clipped} quad=${JSON.stringify(det.quad.map((p) => [+p.x.toFixed(1), +p.y.toFixed(1)]))}`);
      // must find the PAPER edge, not the printed inner border
      expect(det.areaFraction).toBeGreaterThan(0.68);
      const aspect = doc === 'birth' ? 210 / 297 : s.width / s.height;
      const H = Math.round(s.height), W = Math.round(H * aspect);
      const plain = warpQuad(cv, img, det.quad, W, H, 0);
      const inset = warpQuad(cv, img, det.quad, W, H, 0.006); // problem #2
      const enh = enhance(inset, NATURAL_DOCUMENT, 'document'); // problem #3 + #5
      const clip = clippedWhiteFraction(enh);
      console.log(`[${doc}] ${W}x${H}px, pure-white ${(clip * 100).toFixed(2)} %`);
      expect(clip).toBeLessThan(0.02);
      writePng(plain, `${doc}_warped.png`);
      writePng(enh, `${doc}_enhanced.png`);
    }, 60000);
  }
});
