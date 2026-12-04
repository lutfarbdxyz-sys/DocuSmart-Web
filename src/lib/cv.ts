/**
 * Lazy loader for OpenCV.js. The ~10 MB opencv.js file is served from our own
 * site (bundled as a static asset by Vite) — it is NOT fetched from any CDN,
 * and no image data ever leaves the browser.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

let loading: Promise<CV> | null = null;

export function loadOpenCV(): Promise<CV> {
  if (loading) return loading;
  loading = (async () => {
    const { default: url } = await import('@techstark/opencv-js/dist/opencv.js?url');
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('OpenCV লোড করা যায়নি'));
      document.head.appendChild(s);
    });
    const w = window as unknown as { cv: CV };
    return await waitReady(w.cv);
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/**
 * The Emscripten module is "thenable" and resolves to itself, so it must NOT be
 * passed to resolve() directly (that would recurse forever). We box it, and
 * use whichever readiness signal arrives first (onRuntimeInitialized, then(),
 * or polling for cv.Mat) because their behaviour differs between environments.
 */
export function waitReady(cvModule: CV, timeoutMs = 60000): Promise<CV> {
  return new Promise<{ cv: CV }>((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      stripThen();
      clearInterval(poll);
      clearTimeout(timer);
      resolve({ cv: cvModule });
    };
    // Once ready, remove the self-resolving then() so the module can be safely
    // returned from async functions (otherwise await loops forever).
    const stripThen = () => { try { delete cvModule.then; } catch { cvModule.then = undefined; } };
    const isReady = () => !!(cvModule && cvModule.Mat && cvModule.getBuildInformation);
    if (isReady()) { done = true; stripThen(); resolve({ cv: cvModule }); return; }
    const prev = cvModule.onRuntimeInitialized;
    cvModule.onRuntimeInitialized = () => { if (typeof prev === 'function') prev(); finish(); };
    const poll = setInterval(() => { if (isReady()) finish(); }, 100);
    const timer = setTimeout(() => {
      if (!done) { done = true; clearInterval(poll); reject(new Error('OpenCV চালু হতে বেশি সময় লাগছে')); }
    }, timeoutMs);
  }).then((box) => box.cv);
}
