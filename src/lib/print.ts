import { A4, type Placement } from './nidLayout';

export interface PrintItem { url: string; place: Placement }

/**
 * Build the exact print page as HTML: an A4 page with zero CSS margins and
 * images absolutely positioned in millimetres. Chrome/Edge honour
 * `@page { size: A4; margin: 0 }`, so with "Scale: Default (100%)" the cards
 * print at their real size.
 */
export function buildPrintHtml(items: PrintItem[], title: string): string {
  const imgs = items
    .map(({ url, place: p }) =>
      `<img src="${url}" style="left:${p.x.toFixed(3)}mm;top:${p.y.toFixed(3)}mm;width:${p.w.toFixed(3)}mm;height:${p.h.toFixed(3)}mm">`)
    .join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>
@page { size: A4 portrait; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
.page { position: relative; width: ${A4.w}mm; height: ${A4.h}mm; overflow: hidden; }
.page img { position: absolute; display: block; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body><div class="page">${imgs}</div></body></html>`;
}

/** Open the browser's (Windows) print dialog for the page, via a hidden iframe. */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    if (!doc) { iframe.remove(); reject(new Error('প্রিন্ট পেজ তৈরি করা যায়নি')); return; }
    doc.open();
    doc.write(html);
    doc.close();
    const imgs = Array.from(doc.images);
    Promise.all(imgs.map((im) => (im.complete ? Promise.resolve() : new Promise((r) => { im.onload = r; im.onerror = r; }))))
      .then(() => {
        const w = iframe.contentWindow!;
        const cleanup = () => setTimeout(() => iframe.remove(), 1000);
        w.addEventListener('afterprint', cleanup, { once: true });
        w.focus();
        w.print();
        setTimeout(cleanup, 60_000);
        resolve();
      });
  });
}
