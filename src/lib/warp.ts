import type { CV } from './cv';
import type { Quad, RGBAImage } from './types';
import { quadSideLengths } from './geometry';

/**
 * Perspective-correct the quad into an outW × outH image.
 * `insetFraction` trims an equal fraction from every side (0.005 = 0.5 %)
 * WITHOUT an extra resampling step and without changing the aspect ratio:
 * the destination rectangle is simply enlarged so the outer band falls outside.
 */
export function warpQuad(cv: CV, img: RGBAImage, quad: Quad, outW: number, outH: number, insetFraction = 0): RGBAImage {
  const mats: any[] = [];
  try {
    const src = cv.matFromImageData(img as unknown as ImageData); mats.push(src);
    const dx = (outW * insetFraction) / (1 - 2 * insetFraction);
    const dy = (outH * insetFraction) / (1 - 2 * insetFraction);
    const s = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flatMap((p) => [p.x, p.y])); mats.push(s);
    const d = cv.matFromArray(4, 1, cv.CV_32FC2, [
      -dx, -dy,
      outW + dx, -dy,
      outW + dx, outH + dy,
      -dx, outH + dy,
    ]); mats.push(d);
    const M = cv.getPerspectiveTransform(s, d); mats.push(M);
    const out = new cv.Mat(); mats.push(out);
    cv.warpPerspective(src, out, M, new cv.Size(outW, outH), cv.INTER_CUBIC, cv.BORDER_REPLICATE, new cv.Scalar());
    return { width: outW, height: outH, data: new Uint8ClampedArray(out.data) };
  } finally {
    for (const m of mats) m.delete();
  }
}

/**
 * Output pixel size for a fixed physical aspect ratio (e.g. ID card 85.6×54).
 * Uses the source's own resolution (never upscales artificially) but caps at
 * `maxDpi` for the given physical width so memory stays reasonable.
 */
export function outputSizeForAspect(quad: Quad, widthMm: number, heightMm: number, maxDpi = 600) {
  const s = quadSideLengths(quad);
  const aspect = widthMm / heightMm;
  // native resolution along the longer measured dimension
  let w = Math.max(s.width, s.height * aspect);
  const capW = (widthMm / 25.4) * maxDpi;
  const capped = w > capW;
  if (capped) w = capW;
  const outW = Math.max(8, Math.round(w));
  const outH = Math.max(8, Math.round(outW / aspect));
  return { outW, outH, dpi: outW / (widthMm / 25.4), capped };
}
