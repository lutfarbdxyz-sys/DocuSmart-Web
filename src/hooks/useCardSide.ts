import { useCallback, useEffect, useRef, useState } from 'react';
import type { Quad, RGBAImage } from '../lib/types';
import { loadOpenCV } from '../lib/cv';
import { detectDocument, fullImageQuad } from '../lib/detect';
import { landscapeQuad, rotateQuad } from '../lib/geometry';
import { NATURAL_CARD, type EnhanceParams } from '../lib/enhance';
import { DEFAULT_CARD_INSET_PCT, finishCard, warpCard, type CardWarp } from '../lib/nidProcess';
import { displayCanvas, fileToImage, imageToCanvas } from '../lib/imageio';

export interface CardEdit {
  quad: Quad;
  insetPct: number;
  roundCorners: boolean;
  enhance: EnhanceParams;
}

export interface CardSource {
  name: string;
  image: RGBAImage;
  full: HTMLCanvasElement;
  display: HTMLCanvasElement;
  autoQuad: Quad | null;
  detectNote: string;
  detectOk: boolean;
}

export interface CardSideState {
  source: CardSource | null;
  edit: CardEdit | null;
  warp: CardWarp | null;
  warpedCanvas: HTMLCanvasElement | null; // perspective-corrected, not enhanced
  finalCanvas: HTMLCanvasElement | null; // what goes into the PDF / print
  busy: string | null;
  error: string | null;
  canUndo: boolean;
  canRedo: boolean;
}

const COALESCE_MS = 700;

export function useCardSide() {
  const [source, setSource] = useState<CardSource | null>(null);
  const [edit, setEditState] = useState<CardEdit | null>(null);
  const [warp, setWarp] = useState<CardWarp | null>(null);
  const [warpedCanvas, setWarpedCanvas] = useState<HTMLCanvasElement | null>(null);
  const [finalCanvas, setFinalCanvas] = useState<HTMLCanvasElement | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const past = useRef<CardEdit[]>([]);
  const future = useRef<CardEdit[]>([]);
  const burst = useRef<number | null>(null);
  const [, force] = useState(0);
  const initialEdit = useRef<CardEdit | null>(null);

  const editRef = useRef<CardEdit | null>(null);
  const setEdit = (e: CardEdit | null) => { editRef.current = e; setEditState(e); };

  /** Change the edit; rapid successive changes (slider drags) form one undo step. */
  const update = useCallback((fn: (e: CardEdit) => CardEdit) => {
    const cur = editRef.current;
    if (!cur) return;
    if (burst.current === null) {
      past.current.push(cur);
      if (past.current.length > 100) past.current.shift();
      future.current = [];
    } else clearTimeout(burst.current);
    burst.current = window.setTimeout(() => { burst.current = null; force((n) => n + 1); }, COALESCE_MS);
    setEdit(fn(cur));
  }, []);

  const undo = useCallback(() => {
    const cur = editRef.current;
    const prev = past.current.pop();
    if (!prev || !cur) return;
    future.current.push(cur);
    setEdit(prev);
    force((n) => n + 1);
  }, []);

  const redo = useCallback(() => {
    const cur = editRef.current;
    const nxt = future.current.pop();
    if (!nxt || !cur) return;
    past.current.push(cur);
    setEdit(nxt);
    force((n) => n + 1);
  }, []);

  const resetAll = useCallback(() => {
    if (initialEdit.current) update(() => initialEdit.current!);
  }, [update]);

  const load = useCallback(async (file: File) => {
    setError(null);
    setBusy('ছবি খোলা হচ্ছে…');
    try {
      const image = await fileToImage(file);
      setBusy('OpenCV লোড হচ্ছে… (প্রথমবার কয়েক সেকেন্ড লাগতে পারে)');
      const cv = await loadOpenCV();
      setBusy('কার্ডের কিনারা খোঁজা হচ্ছে…');
      await new Promise((r) => setTimeout(r, 20));
      let autoQuad: Quad | null = null;
      let detectNote: string;
      let detectOk = false;
      const det = detectDocument(cv, image);
      if (det && det.areaFraction < 0.97 && det.iou > 0.85) {
        autoQuad = landscapeQuad(det.quad);
        detectOk = true;
        detectNote = `কার্ড স্বয়ংক্রিয়ভাবে পাওয়া গেছে (মিল ${(det.iou * 100).toFixed(0)}%)। দরকার হলে কোণা টেনে ঠিক করুন।`;
        if (det.clipped) detectNote += ' সতর্কতা: কার্ডের অংশ ছবির কিনারা ছুঁয়ে আছে।';
      } else {
        detectNote = 'কার্ডের কিনারা নিশ্চিতভাবে পাওয়া যায়নি — পুরো ছবি ধরা হয়েছে। ছবি আগে থেকে ক্রপ করা হলে এটাই ঠিক; না হলে কোণা টেনে ঠিক করুন।';
      }
      const quad = autoQuad ?? fullImageQuad(image);
      const src: CardSource = {
        name: file.name,
        image,
        full: imageToCanvas(image),
        display: displayCanvas(image, 1400),
        autoQuad,
        detectNote,
        detectOk,
      };
      const e: CardEdit = { quad, insetPct: autoQuad ? DEFAULT_CARD_INSET_PCT : 0, roundCorners: !!autoQuad, enhance: { ...NATURAL_CARD } };
      past.current = [];
      future.current = [];
      initialEdit.current = e;
      setWarp(null);
      setWarpedCanvas(null);
      setFinalCanvas(null);
      setSource(src);
      setEdit(e);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(null);
    }
  }, []);

  const clear = useCallback(() => {
    setSource(null); setEdit(null); setWarp(null); setWarpedCanvas(null); setFinalCanvas(null);
    setError(null); setBusy(null); past.current = []; future.current = [];
  }, []);

  // ---- perspective warp when geometry changes
  const quadKey = edit ? JSON.stringify([edit.quad, edit.insetPct]) : '';
  useEffect(() => {
    if (!source || !edit) return;
    let cancelled = false;
    setBusy('কার্ড সোজা করা হচ্ছে…');
    const t = setTimeout(async () => {
      try {
        const cv = await loadOpenCV();
        if (cancelled) return;
        const w = warpCard(cv, source.image, edit.quad, edit.insetPct);
        if (cancelled) return;
        setWarp(w);
        setWarpedCanvas(imageToCanvas(w.image));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(null);
      }
    }, 30);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, quadKey]);

  // ---- enhancement when warp or appearance settings change
  const lookKey = edit ? JSON.stringify([edit.enhance, edit.roundCorners]) : '';
  useEffect(() => {
    if (!warp || !edit) return;
    let cancelled = false;
    setBusy('এনহান্স করা হচ্ছে…');
    const t = setTimeout(() => {
      try {
        const out = finishCard(warp.image, { enhance: edit.enhance, roundCorners: edit.roundCorners });
        if (cancelled) return;
        setFinalCanvas(imageToCanvas(out));
        setBusy(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(null);
      }
    }, 60);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warp, lookKey]);

  const actions = {
    load,
    clear,
    undo,
    redo,
    resetAll,
    setQuad: (q: Quad) => update((e) => ({ ...e, quad: q })),
    autoDetect: () => source?.autoQuad && update((e) => ({ ...e, quad: source.autoQuad!, insetPct: DEFAULT_CARD_INSET_PCT, roundCorners: true })),
    wholeImage: () => source && update((e) => ({ ...e, quad: fullImageQuad(source.image), insetPct: 0, roundCorners: false })),
    rotate: (k: number) => update((e) => ({ ...e, quad: rotateQuad(e.quad, k) })),
    setEnhance: (p: Partial<EnhanceParams>) => update((e) => ({ ...e, enhance: { ...e.enhance, ...p } })),
    setEnhanceAll: (p: EnhanceParams) => update((e) => ({ ...e, enhance: { ...p } })),
    setInset: (v: number) => update((e) => ({ ...e, insetPct: v })),
    setRound: (v: boolean) => update((e) => ({ ...e, roundCorners: v })),
  };

  const state: CardSideState = {
    source, edit, warp, warpedCanvas, finalCanvas, busy, error,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
  };
  return { state, actions };
}
