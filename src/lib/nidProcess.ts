import type { CV } from './cv';
import type { Quad, RGBAImage } from './types';
import { CARD } from './nidLayout';
import { outputSizeForAspect, warpQuad } from './warp';
import { enhance, whiteRoundedCorners, type EnhanceParams } from './enhance';

/** Default trim on every side (percent). Removes the 1-3 px dark card-edge /
 * shadow band that remains after perspective correction. 0.3 % ≈ 0.26 mm. */
export const DEFAULT_CARD_INSET_PCT = 0.3;

export interface CardWarp {
  image: RGBAImage; // perspective-corrected, NOT enhanced (the "original" view)
  dpi: number; // effective dpi at real card width 85.6 mm
  capped: boolean; // true if the source had more than 600 dpi and was limited
}

/** Perspective-correct the card to the exact ID-1 aspect ratio (85.6 : 54). */
export function warpCard(cv: CV, source: RGBAImage, quad: Quad, insetPct: number): CardWarp {
  const { outW, outH, dpi, capped } = outputSizeForAspect(quad, CARD.w, CARD.h, 600);
  const image = warpQuad(cv, source, quad, outW, outH, insetPct / 100);
  return { image, dpi, capped };
}

export interface FinishOptions {
  enhance: EnhanceParams;
  roundCorners: boolean;
}

/** Apply enhancement, then whiten the area outside the rounded card corners. */
export function finishCard(warped: RGBAImage, opts: FinishOptions): RGBAImage {
  let out = enhance(warped, opts.enhance, 'card');
  if (opts.roundCorners) {
    const pxPerMm = warped.width / CARD.w;
    // +1.5 px so the soft (blurred) edge of the physical corner is also covered
    out = whiteRoundedCorners(out, CARD.cornerRadius * pxPerMm + 1.5);
  }
  return out;
}
