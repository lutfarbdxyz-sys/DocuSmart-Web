import { useEffect, useMemo, useState } from 'react';
import CardSidePanel from '../components/CardSidePanel';
import A4Preview from '../components/A4Preview';
import { useCardSide } from '../hooks/useCardSide';
import {
  PRESET_REFERENCE, PRESET_STANDARD, computePlacements, layoutWarnings, loadCustomPresets, loadLastLayout,
  saveCustomPresets, saveLastLayout, verticallyCentredTop, cardHeight, type NidLayout, type NidPreset,
} from '../lib/nidLayout';
import { buildA4Pdf } from '../lib/pdf';
import { canvasToBytes, downloadBytes, timestampName } from '../lib/imageio';
import { buildPrintHtml, printHtml } from '../lib/print';

const BUILT_IN = [PRESET_STANDARD, PRESET_REFERENCE];
const r1 = (v: number) => Math.round(v * 10) / 10;

function MmInput({ label, value, onChange, min, max, hint }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; hint?: string }) {
  const [text, setText] = useState(String(r1(value)));
  useEffect(() => { setText(String(r1(value))); }, [value]);
  const commit = (t: string) => {
    const v = Number(t.replace(',', '.'));
    if (Number.isFinite(v) && v >= min && v <= max) onChange(v);
    else setText(String(r1(value)));
  };
  return (
    <label className="mm-input" title={hint}>
      <span>{label}</span>
      <span className="mm-field">
        <button type="button" onClick={() => onChange(Math.max(min, r1(value - 0.5)))} aria-label="কমান">−</button>
        <input
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); }}
        />
        <button type="button" onClick={() => onChange(Math.min(max, r1(value + 0.5)))} aria-label="বাড়ান">+</button>
        <em>মিমি</em>
      </span>
    </label>
  );
}

export default function NidPrint() {
  const front = useCardSide();
  const back = useCardSide();
  const [tab, setTab] = useState<'front' | 'back'>('front');
  const last = useMemo(() => loadLastLayout(), []);
  const [custom, setCustom] = useState<NidPreset[]>(() => loadCustomPresets());
  const [presetId, setPresetId] = useState<string>(last?.presetId ?? PRESET_STANDARD.id);
  const [layout, setLayout] = useState<NidLayout>(last?.layout ?? PRESET_STANDARD.layout);
  const [guides, setGuides] = useState(true);
  const [newName, setNewName] = useState('');
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [working, setWorking] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);

  useEffect(() => { saveLastLayout(presetId, layout); }, [presetId, layout]);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);

  const all = [...BUILT_IN, ...custom];
  const current = all.find((p) => p.id === presetId);
  const modified = !current || JSON.stringify(current.layout) !== JSON.stringify(layout);
  const place = computePlacements(layout);
  const warnings = layoutWarnings(layout);
  const set = (p: Partial<NidLayout>) => { setLayout((l) => ({ ...l, ...p })); };

  const choosePreset = (id: string) => {
    const p = all.find((x) => x.id === id);
    if (p) { setPresetId(id); setLayout({ ...p.layout }); }
  };
  const savePreset = () => {
    const name = newName.trim();
    if (!name) { setMsg({ kind: 'error', text: 'প্রিসেটের একটা নাম লিখুন।' }); return; }
    const p: NidPreset = { id: `custom-${Date.now()}`, name, layout: { ...layout } };
    const list = [...custom, p];
    setCustom(list); saveCustomPresets(list); setPresetId(p.id); setNewName('');
    setMsg({ kind: 'info', text: `"${name}" প্রিসেট এই ব্রাউজারে সেভ হয়েছে।` });
  };
  const deletePreset = () => {
    if (!current || current.builtIn) return;
    if (!window.confirm(`"${current.name}" প্রিসেট মুছে ফেলবেন?`)) return;
    const list = custom.filter((p) => p.id !== current.id);
    setCustom(list); saveCustomPresets(list); setPresetId(PRESET_STANDARD.id);
  };

  const fc = front.state.finalCanvas, bc = back.state.finalCanvas;
  const ready = !!fc && !!bc && !front.state.busy && !back.state.busy;
  const missing = [!fc && 'সামনের দিক', !bc && 'পেছনের দিক'].filter(Boolean).join(' ও ');

  const makePdf = async () => {
    if (!fc || !bc) return null;
    const [fb, bb] = await Promise.all([canvasToBytes(fc, 'image/jpeg', 0.95), canvasToBytes(bc, 'image/jpeg', 0.95)]);
    return buildA4Pdf([
      { bytes: fb, format: 'jpeg', place: place.front },
      { bytes: bb, format: 'jpeg', place: place.back },
    ], 'NID Print — DocuSmart Web');
  };

  const onDownload = async () => {
    setWorking(true); setMsg(null);
    try {
      const pdf = await makePdf();
      if (pdf) {
        downloadBytes(pdf, timestampName('NID', 'pdf'), 'application/pdf');
        setMsg({ kind: 'info', text: `PDF তৈরি হয়েছে (A4, 210 × 297 মিমি, ${(pdf.length / 1024).toFixed(0)} KB)। ডাউনলোড ফোল্ডারে দেখুন।` });
      }
    } catch (e) { setMsg({ kind: 'error', text: `PDF তৈরি করা যায়নি: ${e instanceof Error ? e.message : e}` }); }
    setWorking(false);
  };

  const onOpenPdf = async () => {
    setWorking(true); setMsg(null);
    try {
      const pdf = await makePdf();
      if (pdf) {
        if (pdfUrl) URL.revokeObjectURL(pdfUrl);
        const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
        setPdfUrl(url);
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (e) { setMsg({ kind: 'error', text: `PDF তৈরি করা যায়নি: ${e instanceof Error ? e.message : e}` }); }
    setWorking(false);
  };

  const onPrint = async () => {
    if (!fc || !bc) return;
    setWorking(true); setMsg(null);
    try {
      const [fb, bb] = await Promise.all([canvasToBytes(fc, 'image/png'), canvasToBytes(bc, 'image/png')]);
      const fu = URL.createObjectURL(new Blob([fb as BlobPart], { type: 'image/png' }));
      const bu = URL.createObjectURL(new Blob([bb as BlobPart], { type: 'image/png' }));
      await printHtml(buildPrintHtml([{ url: fu, place: place.front }, { url: bu, place: place.back }], 'NID Print'));
      setTimeout(() => { URL.revokeObjectURL(fu); URL.revokeObjectURL(bu); }, 120_000);
    } catch (e) { setMsg({ kind: 'error', text: `প্রিন্ট শুরু করা যায়নি: ${e instanceof Error ? e.message : e}` }); }
    setWorking(false);
  };

  const tabStatus = (s: typeof front.state) => (s.finalCanvas ? '✓' : s.busy ? '…' : '');

  return (
    <div className="page nid-page">
      <header className="page-head">
        <h2>NID প্রিন্ট</h2>
        <p className="muted">সামনে ও পেছনের ছবি আলাদা দিন → ক্রপ ও এনহান্স ঠিক করুন → ডানে A4 প্রিভিউ দেখে PDF বা প্রিন্ট করুন। সব প্রসেসিং এই কম্পিউটারেই হয়।</p>
      </header>
      <div className="nid-grid">
        <div className="nid-left">
          <div className="tabs">
            <button className={tab === 'front' ? 'on' : ''} onClick={() => setTab('front')}>সামনের দিক (Front) {tabStatus(front.state)}</button>
            <button className={tab === 'back' ? 'on' : ''} onClick={() => setTab('back')}>পেছনের দিক (Back) {tabStatus(back.state)}</button>
          </div>
          <div hidden={tab !== 'front'}><CardSidePanel side={front} title="সামনের দিক" /></div>
          <div hidden={tab !== 'back'}><CardSidePanel side={back} title="পেছনের দিক" /></div>
        </div>

        <aside className="nid-right">
          <div className="card">
            <h3>A4 প্রিভিউ <span className="muted small">(210 × 297 মিমি, আসল অনুপাতে)</span></h3>
            <A4Preview
              items={[
                { canvas: fc, place: place.front, label: 'সামনের দিক' },
                { canvas: bc, place: place.back, label: 'পেছনের দিক' },
              ]}
              showGuides={guides}
            />
            <label className="check small">
              <input type="checkbox" checked={guides} onChange={(e) => setGuides(e.target.checked)} />
              গাইড লাইন দেখান (প্রিভিউতে শুধু; PDF/প্রিন্টে আসবে না)
            </label>
            <div className="dims small">
              সামনে: {r1(place.front.w)} × {r1(place.front.h)} মিমি, উপর থেকে {r1(place.front.y)} মিমি, বাম থেকে {r1(place.front.x)} মিমি<br />
              পেছনে: {r1(place.back.w)} × {r1(place.back.h)} মিমি, উপর থেকে {r1(place.back.y)} মিমি, বাম থেকে {r1(place.back.x)} মিমি
            </div>
          </div>

          <div className="card">
            <h3>লেআউট</h3>
            <label className="field">
              <span>প্রিসেট</span>
              <select value={presetId} onChange={(e) => choosePreset(e.target.value)}>
                {all.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            {current?.note && <div className="muted small">{current.note}</div>}
            {modified && <div className="muted small">✎ প্রিসেট থেকে পরিবর্তিত</div>}
            <div className="mm-grid">
              <MmInput label="সামনের কার্ডের প্রস্থ" value={layout.frontWidth} min={40} max={200} onChange={(v) => set({ frontWidth: v })} hint={`উচ্চতা স্বয়ংক্রিয়: ${r1(cardHeight(layout.frontWidth))} মিমি`} />
              <MmInput label="পেছনের কার্ডের প্রস্থ" value={layout.backWidth} min={40} max={200} onChange={(v) => set({ backWidth: v })} hint={`উচ্চতা স্বয়ংক্রিয়: ${r1(cardHeight(layout.backWidth))} মিমি`} />
              <MmInput label="উপরের মার্জিন" value={layout.top} min={0} max={280} onChange={(v) => set({ top: v })} />
              <MmInput label="দুই কার্ডের ফাঁক" value={layout.gap} min={-20} max={200} onChange={(v) => set({ gap: v })} />
              <MmInput label="ডানে/বামে সরানো" value={layout.offsetX} min={-100} max={100} onChange={(v) => set({ offsetX: v })} hint="0 = একদম মাঝখানে; ঋণাত্মক = বামে" />
            </div>
            <div className="muted small">কার্ডের উচ্চতা সবসময় প্রস্থ থেকে হিসাব হয় (85.6 : 54) — তাই কার্ড কখনো টেনে লম্বা/চ্যাপ্টা হবে না।</div>
            <div className="btn-row">
              <button onClick={() => set({ offsetX: 0 })}>আড়াআড়ি মাঝখানে</button>
              <button onClick={() => set({ top: r1(verticallyCentredTop(layout)) })}>খাড়াভাবে মাঝখানে</button>
              <button onClick={() => current && setLayout({ ...current.layout })} disabled={!modified || !current} className="ghost">প্রিসেটে ফেরত</button>
            </div>
            <div className="save-row">
              <input placeholder="নতুন প্রিসেটের নাম" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <button onClick={savePreset}>প্রিসেট সেভ</button>
              {current && !current.builtIn && <button className="ghost" onClick={deletePreset}>মুছুন</button>}
            </div>
            {warnings.map((w) => <div key={w} className="alert warn small">{w}</div>)}
          </div>

          <div className="card export">
            <h3>এক্সপোর্ট</h3>
            {!ready && <div className="muted small">{missing ? `${missing} এর ছবি দিন।` : 'প্রসেস শেষ হওয়া পর্যন্ত অপেক্ষা করুন…'}</div>}
            <div className="btn-col">
              <button className="primary" disabled={!ready || working} onClick={onDownload}>⬇ PDF ডাউনলোড (A4)</button>
              <button disabled={!ready || working} onClick={onOpenPdf}>PDF নতুন ট্যাবে খুলুন</button>
              <button disabled={!ready || working} onClick={onPrint}>🖨 প্রিন্ট</button>
            </div>
            <details className="small">
              <summary>প্রিন্টের নিয়ম (সঠিক মাপের জন্য)</summary>
              <ul>
                <li>প্রিন্ট ডায়ালগে <b>Paper size: A4</b> রাখুন।</li>
                <li><b>Scale: Default / 100%</b> রাখুন — "Fit to page" দেবেন না।</li>
                <li>PDF থেকে প্রিন্ট করলে <b>Actual size</b> বাছাই করুন।</li>
                <li>প্রিন্টারের নিজস্ব সেটিং (রঙ/গ্রে, কাগজের ট্রে) Windows প্রিন্টার ড্রাইভার থেকে ঠিক করুন।</li>
              </ul>
            </details>
            {msg && <div className={`alert ${msg.kind} small`}>{msg.text}</div>}
          </div>
        </aside>
      </div>
    </div>
  );
}
