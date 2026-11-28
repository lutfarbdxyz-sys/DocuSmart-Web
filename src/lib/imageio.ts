import type { RGBAImage } from './types';

export const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/bmp';
const MAX_PIXELS = 50_000_000; // ~50 MP; larger photos would exhaust browser memory

export class ImageLoadError extends Error {}

/**
 * Decode a user file into full-resolution RGBA pixels. The original File is
 * never modified. EXIF orientation from phone cameras is applied.
 */
export async function fileToImage(file: File): Promise<RGBAImage> {
  if (/heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name)) {
    throw new ImageLoadError('HEIC (iPhone) ফরম্যাট ব্রাউজারে খোলে না। ছবিটি JPG হিসেবে সেভ/শেয়ার করে আবার দিন।');
  }
  if (file.type && !file.type.startsWith('image/')) {
    throw new ImageLoadError('এটি ছবি ফাইল নয়। JPG, PNG বা WebP দিন।');
  }
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new ImageLoadError('ছবিটি খোলা যায়নি। ফাইলটি নষ্ট বা অসমর্থিত ফরম্যাটের হতে পারে।');
  }
  if (bmp.width * bmp.height > MAX_PIXELS) {
    bmp.close();
    throw new ImageLoadError(`ছবিটি অনেক বড় (${bmp.width}×${bmp.height})। ৫০ মেগাপিক্সেলের কম ছবি দিন।`);
  }
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  // transparent PNG areas become white (not black) — documents print on white paper
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return { width: d.width, height: d.height, data: d.data };
}

export function imageToCanvas(img: RGBAImage): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c;
}

/** Down-scaled copy for on-screen display only (never used for output). */
export function displayCanvas(img: RGBAImage, maxDim: number): HTMLCanvasElement {
  const full = imageToCanvas(img);
  const s = Math.min(1, maxDim / Math.max(img.width, img.height));
  if (s === 1) return full;
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * s);
  c.height = Math.round(img.height * s);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, 0, 0, c.width, c.height);
  return c;
}

export function canvasToBytes(c: HTMLCanvasElement, type: 'image/jpeg' | 'image/png', quality = 0.95): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    c.toBlob(async (b) => {
      if (!b) return reject(new Error('ছবি এনকোড করা যায়নি'));
      resolve(new Uint8Array(await b.arrayBuffer()));
    }, type, quality);
  });
}

export function downloadBytes(bytes: Uint8Array, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function timestampName(prefix: string, ext: string) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}
