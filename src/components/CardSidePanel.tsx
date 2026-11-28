import { useEffect, useRef, useState } from 'react';
import CornerEditor from './CornerEditor';
import type { useCardSide } from '../hooks/useCardSide';
import { NATURAL_CARD, NO_ENHANCE, type ColorMode } from '../lib/enhance';
import { ACCEPTED_IMAGE_TYPES } from '../lib/imageio';

type Side = ReturnType<typeof useCardSide>;

function Slider(props: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  const { label, value, min, max, step = 1, unit = '', onChange } = props;
  return (
    <label className="slider">
      <span className="slider-label">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="slider-val">{value}{unit}</span>
    </label>
  );
}

function CanvasView({ canvas, className }: { canvas: HTMLCanvasElement | null; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !canvas) return;
    c.width = canvas.width;
    c.height = canvas.height;
    c.getContext('2d')!.drawImage(canvas, 0, 0);
  }, [canvas]);
  return <canvas ref={ref} className={className} />;
}

export default function CardSidePanel({ side, title }: { side: Side; title: string }) {
  const { state, actions } = side;
  const { source, edit, warp } = state;
  const [showOriginal, setShowOriginal] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = (files: FileList | null) => {
    const f = files?.[0];
    if (f) actions.load(f);
  };

  const dropZone = (
    <div
      className={`drop ${dragOver ? 'over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); pick(e.dataTransfer.files); }}
      onClick={() => fileRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click(); }}
    >
      <div className="drop-icon">⬆</div>
      <div><b>{title}</b> এর ছবি এখানে টেনে আনুন, অথবা ক্লিক করে বাছাই করুন</div>
      <div className="muted">JPG, PNG, WebP · মোবাইলে তোলা ছবি বা স্ক্যান — দুটোই চলবে</div>
    </div>
  );

  return (
    <section className="side-panel">
      <input ref={fileRef} type="file" accept={ACCEPTED_IMAGE_TYPES} hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
      {state.error && <div className="alert error">{state.error}</div>}
      {!source && !state.busy && dropZone}
      {!source && state.busy && <div className="busy-box"><span className="spinner" /> {state.busy}</div>}

      {source && edit && (
        <>
          <div className="toolbar">
            <span className="file-name" title={source.name}>📄 {source.name} · {source.image.width}×{source.image.height}px</span>
            <span className="spacer" />
            <button onClick={() => fileRef.current?.click()}>অন্য ছবি</button>
            <button onClick={actions.clear} className="ghost">সরান</button>
          </div>
          <div className={`alert ${source.detectOk ? 'info' : 'warn'}`}>{source.detectNote}</div>

          <div className="two-col">
            <div className="col">
              <h4>১. ক্রপ — চার কোণা</h4>
              <CornerEditor
                display={source.display}
                full={source.full}
                srcW={source.image.width}
                srcH={source.image.height}
                quad={edit.quad}
                onCommit={actions.setQuad}
              />
              <div className="btn-row">
                <button onClick={actions.autoDetect} disabled={!source.autoQuad} title="স্বয়ংক্রিয় সনাক্ত করা কোণায় ফেরত">অটো ক্রপ</button>
                <button onClick={actions.wholeImage} title="ছবি আগে থেকে ক্রপ করা থাকলে">পুরো ছবি</button>
                <button onClick={() => actions.rotate(-1)} title="বাম দিকে ৯০° ঘোরান">⟲ ৯০°</button>
                <button onClick={() => actions.rotate(1)} title="ডান দিকে ৯০° ঘোরান">⟳ ৯০°</button>
                <button onClick={() => actions.rotate(2)} title="উল্টো (১৮০°)">১৮০°</button>
              </div>
            </div>

            <div className="col">
              <h4>২. ফলাফল {state.busy && <span className="busy-inline"><span className="spinner" /> {state.busy}</span>}</h4>
              <div className="result-box">
                <CanvasView canvas={showOriginal ? state.warpedCanvas : state.finalCanvas} className="result-canvas" />
                <div className="compare-badge">{showOriginal ? 'আসল (এনহান্স ছাড়া)' : 'এনহান্স করা'}</div>
              </div>
              <div className="btn-row">
                <button
                  className={showOriginal ? 'active' : ''}
                  onPointerDown={() => setShowOriginal(true)}
                  onPointerUp={() => setShowOriginal(false)}
                  onPointerLeave={() => setShowOriginal(false)}
                  title="চেপে ধরে রাখলে আসল ছবি দেখাবে"
                >চেপে ধরুন: আসল দেখুন</button>
                <button onClick={actions.undo} disabled={!state.canUndo}>↶ Undo</button>
                <button onClick={actions.redo} disabled={!state.canRedo}>↷ Redo</button>
                <button onClick={actions.resetAll} className="ghost">সব রিসেট</button>
              </div>
              {warp && (
                <div className={`res-info ${warp.dpi < 200 ? 'low' : ''}`}>
                  আউটপুট: {warp.image.width}×{warp.image.height}px · কার্ডের আসল প্রস্থে (85.6 মিমি) <b>{Math.round(warp.dpi)} DPI</b>
                  {warp.capped && ' (৬০০ DPI-তে সীমিত, প্রিন্টের জন্য যথেষ্ট)'}
                  {warp.dpi < 200 && (
                    <div>⚠ রেজোলিউশন কম — প্রিন্টে লেখা কিছুটা ঝাপসা দেখাতে পারে। হারানো খুঁটিনাটি সফটওয়্যারে ফেরানো সম্ভব নয়; সম্ভব হলে আরও কাছ থেকে / বেশি রেজোলিউশনে ছবি তুলুন।</div>
                  )}
                </div>
              )}

              <h4>৩. এনহান্সমেন্ট</h4>
              <div className="seg">
                {([['color', 'রঙিন'], ['gray', 'গ্রে-স্কেল'], ['bw', 'সাদা-কালো']] as [ColorMode, string][]).map(([m, l]) => (
                  <button key={m} className={edit.enhance.mode === m ? 'on' : ''} onClick={() => actions.setEnhance({ mode: m })}>{l}</button>
                ))}
              </div>
              <Slider label="আলো/ছায়া ঠিক করা" value={edit.enhance.illumination} min={0} max={100} onChange={(v) => actions.setEnhance({ illumination: v })} />
              <Slider label="উজ্জ্বলতা" value={edit.enhance.brightness} min={-50} max={50} onChange={(v) => actions.setEnhance({ brightness: v })} />
              <Slider label="কনট্রাস্ট" value={edit.enhance.contrast} min={-50} max={50} onChange={(v) => actions.setEnhance({ contrast: v })} />
              <Slider label="রঙের গাঢ়তা" value={edit.enhance.saturation} min={-50} max={50} onChange={(v) => actions.setEnhance({ saturation: v })} />
              <Slider label="শার্পনেস" value={edit.enhance.sharpness} min={0} max={100} onChange={(v) => actions.setEnhance({ sharpness: v })} />
              <div className="btn-row">
                <button onClick={() => actions.setEnhanceAll({ ...NATURAL_CARD, mode: edit.enhance.mode })}>স্বাভাবিক (ডিফল্ট)</button>
                <button onClick={() => actions.setEnhanceAll({ ...NO_ENHANCE, mode: edit.enhance.mode })}>কোনো এনহান্স নয়</button>
              </div>
              <h4>৪. কিনারা</h4>
              <label className="check">
                <input type="checkbox" checked={edit.roundCorners} onChange={(e) => actions.setRound(e.target.checked)} />
                কার্ডের গোল কোণার বাইরের অংশ সাদা করুন (টেবিলের রঙ সরাতে)
              </label>
              <Slider label="কিনারা ছাঁটা" value={edit.insetPct} min={0} max={3} step={0.1} unit="%" onChange={actions.setInset} />
            </div>
          </div>
        </>
      )}
    </section>
  );
}
