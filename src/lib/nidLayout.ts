/**
 * NID A4 layout model. All values are millimetres on an A4 portrait page.
 * Card height is always derived from the card's aspect ratio (85.6 : 54),
 * so a card can never be stretched.
 */
export const A4 = { w: 210, h: 297 } as const;
export const CARD = { w: 85.6, h: 54, cornerRadius: 3.18 } as const; // ISO/IEC 7810 ID-1

export interface NidLayout {
  frontWidth: number; // mm
  backWidth: number; // mm
  top: number; // mm from page top to front card top
  gap: number; // mm between front bottom and back top
  offsetX: number; // mm horizontal shift of both cards (0 = exactly centred)
}

export interface NidPreset {
  id: string;
  name: string;
  layout: NidLayout;
  builtIn?: boolean;
  note?: string;
}

export const cardHeight = (width: number) => (width * CARD.h) / CARD.w;

/** Default: real card size, same top offset & gap as the shop's reference PDF. */
export const PRESET_STANDARD: NidPreset = {
  id: 'standard',
  name: 'স্ট্যান্ডার্ড — আসল কার্ড সাইজ 85.6 × 54 মিমি',
  builtIn: true,
  layout: { frontWidth: 85.6, backWidth: 85.6, top: 67.6, gap: 12.1, offsetX: 0 },
};

/**
 * Measured from nid11111.pdf (300 dpi raster): front 87.8 mm wide at 67.6 mm
 * from top, back 93.2 mm wide, starting 135.9 mm from top, both ~0.6 mm left
 * of centre. Heights in the reference are not the true card ratio, so we keep
 * the reference widths/positions and centre each card in its reference box.
 */
export const PRESET_REFERENCE: NidPreset = {
  id: 'reference',
  name: 'রেফারেন্স — nid11111.pdf এর মতো',
  builtIn: true,
  note: 'সামনে 87.8 মিমি, পেছনে 93.2 মিমি চওড়া (রেফারেন্স থেকে মাপা)',
  layout: {
    frontWidth: 87.8,
    backWidth: 93.2,
    top: 67.6 + (56.1 - cardHeight(87.8)) / 2,
    gap: 135.9 + (61.0 - cardHeight(93.2)) / 2 - (67.6 + (56.1 - cardHeight(87.8)) / 2) - cardHeight(87.8),
    offsetX: -0.6,
  },
};

export interface Placement { x: number; y: number; w: number; h: number }

export function computePlacements(l: NidLayout): { front: Placement; back: Placement } {
  const fh = cardHeight(l.frontWidth), bh = cardHeight(l.backWidth);
  const front = { x: (A4.w - l.frontWidth) / 2 + l.offsetX, y: l.top, w: l.frontWidth, h: fh };
  const back = { x: (A4.w - l.backWidth) / 2 + l.offsetX, y: l.top + fh + l.gap, w: l.backWidth, h: bh };
  return { front, back };
}

/** Top offset that centres the front+back group vertically. */
export function verticallyCentredTop(l: NidLayout): number {
  const total = cardHeight(l.frontWidth) + l.gap + cardHeight(l.backWidth);
  return (A4.h - total) / 2;
}

/** Problems a shop user should know about before printing. */
export function layoutWarnings(l: NidLayout): string[] {
  const w: string[] = [];
  const { front, back } = computePlacements(l);
  const SAFE = 5; // most office printers cannot print the outer ~4-5 mm
  for (const [name, p] of [['সামনের', front], ['পেছনের', back]] as const) {
    if (p.x < 0 || p.y < 0 || p.x + p.w > A4.w || p.y + p.h > A4.h) w.push(`${name} কার্ড পাতার বাইরে চলে যাচ্ছে।`);
    else if (p.x < SAFE || p.y < SAFE || A4.w - (p.x + p.w) < SAFE || A4.h - (p.y + p.h) < SAFE)
      w.push(`${name} কার্ড পাতার কিনারার ${SAFE} মিমির মধ্যে — প্রিন্টারে কেটে যেতে পারে।`);
  }
  if (l.gap < 0) w.push('দুই কার্ড একটার উপর আরেকটা পড়ছে (ফাঁক ঋণাত্মক)।');
  return w;
}

// ------------------------------------------------ saved presets (this browser only)
const KEY = 'docusmart.nid.presets.v1';
const LAST = 'docusmart.nid.lastLayout.v1';

export function loadCustomPresets(): NidPreset[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((p) => p && p.id && p.layout) : [];
  } catch {
    return [];
  }
}

export function saveCustomPresets(list: NidPreset[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function loadLastLayout(): { presetId: string; layout: NidLayout } | null {
  try {
    const v = JSON.parse(localStorage.getItem(LAST) || 'null');
    return v && v.layout ? v : null;
  } catch {
    return null;
  }
}

export function saveLastLayout(presetId: string, layout: NidLayout) {
  localStorage.setItem(LAST, JSON.stringify({ presetId, layout }));
}
