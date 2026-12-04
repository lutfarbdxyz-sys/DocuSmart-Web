import { useEffect, useMemo, useRef, useState } from 'react';
import type { Point, Quad } from '../lib/types';

interface Props {
  display: HTMLCanvasElement; // down-scaled display copy
  full: HTMLCanvasElement; // full-resolution source (for the magnifier)
  srcW: number;
  srcH: number;
  quad: Quad;
  onCommit: (q: Quad) => void;
}

const LABELS = ['উপর-বাম', 'উপর-ডান', 'নিচ-ডান', 'নিচ-বাম'];
const PAD = 0.04; // show a margin around the photo so corners outside it stay reachable

/**
 * Manual four-corner crop. Drag the round handles; while dragging, a 4×
 * magnifier shows the full-resolution pixels. Arrow keys nudge the selected
 * corner by 1 px (Shift = 10 px).
 */
export default function CornerEditor({ display, full, srcW, srcH, quad, onCommit }: Props) {
  const [local, setLocal] = useState<Quad>(quad);
  const [active, setActive] = useState<number | null>(null);
  const [selected, setSelected] = useState<number>(0);
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);

  useEffect(() => { if (!dragging.current) setLocal(quad); }, [quad]);

  const vb = useMemo(() => {
    const px = srcW * PAD, py = srcH * PAD;
    return { x: -px, y: -py, w: srcW + 2 * px, h: srcH + 2 * py };
  }, [srcW, srcH]);

  // draw display image once
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    c.width = display.width;
    c.height = display.height;
    c.getContext('2d')!.drawImage(display, 0, 0);
  }, [display]);

  const toSrc = (e: { clientX: number; clientY: number }): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    const x = vb.x + ((e.clientX - r.left) / r.width) * vb.w;
    const y = vb.y + ((e.clientY - r.top) / r.height) * vb.h;
    return {
      x: Math.min(vb.x + vb.w, Math.max(vb.x, x)),
      y: Math.min(vb.y + vb.h, Math.max(vb.y, y)),
    };
  };

  // magnifier
  const loupeIdx = active ?? null;
  useEffect(() => {
    const c = loupeRef.current;
    if (!c || loupeIdx === null) return;
    const p = local[loupeIdx];
    const ctx = c.getContext('2d')!;
    const Z = 4, S = c.width;
    const half = S / Z / 2;
    ctx.fillStyle = '#555';
    ctx.fillRect(0, 0, S, S);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(full, p.x - half, p.y - half, 2 * half, 2 * half, 0, 0, S, S);
    ctx.strokeStyle = '#ff2d55';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(S / 2, 0); ctx.lineTo(S / 2, S);
    ctx.moveTo(0, S / 2); ctx.lineTo(S, S / 2);
    ctx.stroke();
  }, [local, loupeIdx, full]);

  const unitsPerPx = () => {
    const r = svgRef.current?.getBoundingClientRect();
    return r && r.width ? vb.w / r.width : 1;
  };
  const handleR = 9 * unitsPerPx();

  const onDown = (i: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    dragging.current = true;
    setActive(i);
    setSelected(i);
  };
  const onMove = (e: React.PointerEvent) => {
    if (active === null) return;
    const p = toSrc(e);
    setLocal((q) => q.map((v, k) => (k === active ? p : v)) as Quad);
  };
  const onUp = () => {
    if (active === null) return;
    dragging.current = false;
    setActive(null);
    onCommit(local);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (e.key === 'Tab') return;
    if (d[e.key]) {
      e.preventDefault();
      const [dx, dy] = d[e.key];
      const q = local.map((v, k) => (k === selected ? { x: v.x + dx, y: v.y + dy } : v)) as Quad;
      setLocal(q);
      onCommit(q);
    } else if (['1', '2', '3', '4'].includes(e.key)) {
      setSelected(Number(e.key) - 1);
    }
  };

  const poly = local.map((p) => `${p.x},${p.y}`).join(' ');
  const strokeW = 2 * unitsPerPx();
  const lp = loupeIdx !== null ? local[loupeIdx] : null;
  const loupeOnLeft = lp ? lp.x > srcW / 2 : false;

  return (
    <div className="corner-editor" tabIndex={0} onKeyDown={onKey} aria-label="চার কোণা ক্রপ এডিটর">
      <div className="ce-stage" style={{ aspectRatio: `${vb.w} / ${vb.h}` }}>
        <canvas
          ref={canvasRef}
          className="ce-img"
          style={{
            left: `${(-vb.x / vb.w) * 100}%`,
            top: `${(-vb.y / vb.h) * 100}%`,
            width: `${(srcW / vb.w) * 100}%`,
            height: `${(srcH / vb.h) * 100}%`,
          }}
        />
        <svg
          ref={svgRef}
          className="ce-svg"
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          preserveAspectRatio="none"
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <path
            d={`M${vb.x},${vb.y} h${vb.w} v${vb.h} h${-vb.w} Z M${poly.split(' ').join(' L')} Z`}
            fill="rgba(0,0,0,0.38)"
            fillRule="evenodd"
          />
          <polygon points={poly} fill="none" stroke="#00b3ff" strokeWidth={strokeW} />
          {local.map((p, i) => (
            <g key={i}>
              <circle
                cx={p.x}
                cy={p.y}
                r={handleR}
                className={`ce-handle ${selected === i ? 'sel' : ''}`}
                strokeWidth={strokeW}
                onPointerDown={onDown(i)}
              />
              <title>{LABELS[i]}</title>
            </g>
          ))}
        </svg>
        {lp && (
          <canvas ref={loupeRef} width={160} height={160} className={`ce-loupe ${loupeOnLeft ? 'left' : 'right'}`} />
        )}
      </div>
      <div className="ce-hint">
        কোণা টেনে সরান। সূক্ষ্ম কাজের জন্য: কোণায় ক্লিক করে কীবোর্ডের তীর চিহ্ন (Shift = ১০ গুণ)। নির্বাচিত: <b>{LABELS[selected]}</b>
      </div>
    </div>
  );
}
