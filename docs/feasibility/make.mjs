import { PDFDocument } from 'pdf-lib';
import fs from 'fs';
const MM = 72 / 25.4;
const A4 = { w: 210, h: 297 };
async function img(doc, p) { return doc.embedJpg(fs.readFileSync(p)); }
function place(page, im, xmm, ymm, wmm, hmm) {
  // pdf origin bottom-left; we use top-left mm coordinates
  page.drawImage(im, { x: xmm * MM, y: (A4.h - ymm - hmm) * MM, width: wmm * MM, height: hmm * MM });
}
async function nid(out, front, back) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4.w * MM, A4.h * MM]);
  const f = await img(doc, '../out_nid_front.jpg'), b = await img(doc, '../out_nid_back.jpg');
  for (const [im, box] of [[f, front], [b, back]]) {
    // fit inside the box WITHOUT changing the image aspect ratio
    const r = im.width / im.height; let w = box.w, h = box.w / r;
    if (h > box.h) { h = box.h; w = box.h * r; }
    place(page, im, (A4.w - w) / 2 + (box.dx || 0), box.y + (box.h - h) / 2, w, h);
  }
  fs.writeFileSync(out, await doc.save());
}
async function fitA4(out, src, m) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4.w * MM, A4.h * MM]);
  const im = await img(doc, src);
  const aw = A4.w - m.l - m.r, ah = A4.h - m.t - m.b;
  const r = im.width / im.height;
  let w = aw, h = aw / r; if (h > ah) { h = ah; w = ah * r; }
  place(page, im, m.l + (aw - w) / 2, m.t + (ah - h) / 2, w, h);
  fs.writeFileSync(out, await doc.save());
}
// Default preset: real card size 85.6x54, same top offset (67.6mm) and gap (12.1mm) as reference
await nid('nid_default_85.6x54.pdf', { w: 85.6, h: 54, y: 67.6 }, { w: 85.6, h: 54, y: 67.6 + 54 + 12.1 });
// Reference preset: measured from nid11111.pdf
await nid('nid_reference_preset.pdf', { w: 87.8, h: 56.1, y: 67.6, dx: -0.6 }, { w: 93.2, h: 61.0, y: 135.9, dx: -0.65 });
await fitA4('birth_A4.pdf', '../out_birth.jpg', { l: 10, r: 10, t: 13.7, b: 13.7 });
await fitA4('marksheet_A4.pdf', '../out_marksheet.jpg', { l: 10, r: 10, t: 10, b: 10 });
console.log('ok');
