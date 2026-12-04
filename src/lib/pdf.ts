import { PDFDocument } from 'pdf-lib';
import { A4, type Placement } from './nidLayout';

export const MM_TO_PT = 72 / 25.4;

export interface PlacedImage {
  bytes: Uint8Array; // JPEG or PNG bytes
  format: 'jpeg' | 'png';
  place: Placement; // mm, top-left origin
}

/**
 * Build a true A4 (210 × 297 mm = 595.28 × 841.89 pt) single-page PDF.
 * Images are embedded at their full pixel resolution; only their placement
 * size is set in millimetres, so nothing is resampled here.
 */
export async function buildA4Pdf(images: PlacedImage[], title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setCreator('DocuSmart Web');
  doc.setProducer('DocuSmart Web (pdf-lib)');
  doc.setCreationDate(new Date());
  const page = doc.addPage([A4.w * MM_TO_PT, A4.h * MM_TO_PT]);
  for (const im of images) {
    const emb = im.format === 'png' ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes);
    const { x, y, w, h } = im.place;
    page.drawImage(emb, {
      x: x * MM_TO_PT,
      y: (A4.h - y - h) * MM_TO_PT,
      width: w * MM_TO_PT,
      height: h * MM_TO_PT,
    });
  }
  return doc.save();
}
