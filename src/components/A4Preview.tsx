import { useEffect, useRef } from 'react';
import { A4, type Placement } from '../lib/nidLayout';

interface Item { canvas: HTMLCanvasElement | null; place: Placement; label: string }

interface Props {
  items: Item[];
  showGuides: boolean;
  widthPx?: number;
}

/** True-proportion A4 preview drawn from the same mm placements used for PDF/print. */
export default function A4Preview({ items, showGuides, widthPx = 460 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const pxPerMm = (widthPx / A4.w) * dpr;
    c.width = Math.round(A4.w * pxPerMm);
    c.height = Math.round(A4.h * pxPerMm);
    c.style.width = `${widthPx}px`;
    c.style.height = `${(widthPx * A4.h) / A4.w}px`;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    const mm = (v: number) => v * pxPerMm;
    if (showGuides) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,90,0,0.55)';
      ctx.setLineDash([mm(2), mm(2)]);
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeRect(mm(5), mm(5), mm(A4.w - 10), mm(A4.h - 10)); // typical unprintable border
      ctx.strokeStyle = 'rgba(0,120,255,0.45)';
      ctx.beginPath();
      ctx.moveTo(mm(A4.w / 2), 0); ctx.lineTo(mm(A4.w / 2), c.height);
      ctx.stroke();
      ctx.restore();
    }
    for (const it of items) {
      const { x, y, w, h } = it.place;
      if (it.canvas) {
        ctx.drawImage(it.canvas, mm(x), mm(y), mm(w), mm(h));
      } else {
        ctx.save();
        ctx.fillStyle = '#f1f4f8';
        ctx.fillRect(mm(x), mm(y), mm(w), mm(h));
        ctx.strokeStyle = '#9aa7b8';
        ctx.setLineDash([mm(1.5), mm(1.5)]);
        ctx.lineWidth = Math.max(1, dpr);
        ctx.strokeRect(mm(x), mm(y), mm(w), mm(h));
        ctx.fillStyle = '#6b7a90';
        ctx.font = `${mm(5)}px "Noto Sans Bengali", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(it.label, mm(x + w / 2), mm(y + h / 2));
        ctx.restore();
      }
      if (showGuides) {
        ctx.save();
        ctx.strokeStyle = 'rgba(0,120,255,0.6)';
        ctx.lineWidth = Math.max(1, dpr);
        ctx.strokeRect(mm(x), mm(y), mm(w), mm(h));
        ctx.restore();
      }
    }
  }, [items, showGuides, widthPx]);
  return <canvas ref={ref} className="a4-preview" aria-label="A4 প্রিভিউ" />;
}
