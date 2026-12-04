import cv2, numpy as np
def flatten_background(img, strength=1.0):
    """Shadow/illumination removal: divide by a smooth estimate of the paper
    colour. Keeps colours natural (per-channel, but background estimate is shared)."""
    h, w = img.shape[:2]
    k = max(15, (min(h, w) // 25) | 1)
    small = cv2.resize(img, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
    ks = max(5, (k // 4) | 1)
    bg = cv2.morphologyEx(small, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ks, ks)))  # remove text
    bg = cv2.medianBlur(bg, ks if ks <= 255 else 255)
    bg = cv2.GaussianBlur(bg, (0, 0), ks / 2)
    bg = cv2.resize(bg, (w, h), interpolation=cv2.INTER_CUBIC).astype(np.float32)
    # luminance of background only -> preserve paper tint ratios a bit
    f = img.astype(np.float32)
    target = 245.0
    out = f / np.maximum(bg, 1) * target
    out = strength * out + (1 - strength) * f
    return np.clip(out, 0, 255).astype(np.uint8)

def tone(img, contrast=1.08, brightness=0, gamma=1.0, saturation=1.05):
    f = img.astype(np.float32)
    f = (f - 128) * contrast + 128 + brightness
    f = np.clip(f, 0, 255)
    if gamma != 1.0: f = 255 * (f / 255) ** (1 / gamma)
    hsv = cv2.cvtColor(np.clip(f, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[..., 1] = np.clip(hsv[..., 1] * saturation, 0, 255)
    return cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)

def unsharp(img, amount=0.4, radius=1.2):
    blur = cv2.GaussianBlur(img, (0, 0), radius)
    return cv2.addWeighted(img, 1 + amount, blur, -amount, 0)

def natural(img):
    return unsharp(tone(flatten_background(img, 0.9), 1.06, 0, 1.0, 1.05), 0.35, 1.0)

def grayscale(img):
    g = cv2.cvtColor(flatten_background(img, 0.9), cv2.COLOR_BGR2GRAY)
    return cv2.cvtColor(g, cv2.COLOR_GRAY2BGR)

def bw(img):
    g = cv2.cvtColor(flatten_background(img, 1.0), cv2.COLOR_BGR2GRAY)
    b = cv2.adaptiveThreshold(g, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 12)
    return cv2.cvtColor(b, cv2.COLOR_GRAY2BGR)

def illum_poly(img, deg=2, target=242.0, strength=1.0):
    """Smooth illumination/shadow correction: fit a low-order 2D polynomial to
    the paper pixels only (bright & low-chroma), so photos, seals, dark areas
    are NOT treated as background (no washed-out photos). Also neutral white
    balance taken from the paper colour."""
    h, w = img.shape[:2]
    s = 200.0 / max(h, w)
    sm = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA).astype(np.float32)
    lab = cv2.cvtColor(sm.astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
    L = lab[..., 0]; C = np.hypot(lab[..., 1] - 128, lab[..., 2] - 128)
    # local max filter -> paper level near each pixel, then keep likely-paper samples
    mask = (L >= np.percentile(L, 40)) & (C < np.percentile(C, 70))
    ys, xs = np.nonzero(mask)
    X = xs / sm.shape[1]; Y = ys / sm.shape[0]
    terms = lambda X, Y: np.stack([X**i * Y**j for i in range(deg + 1) for j in range(deg + 1 - i)], 1)
    gains = []
    full_terms = None
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    T_full = terms((xx / w).ravel(), (yy / h).ravel())
    out = img.astype(np.float32)
    for ch in range(3):
        v = sm[..., ch][mask]
        coef = None
        # robust: two passes, drop the darkest residuals (text inside mask)
        sel = np.ones(len(v), bool)
        for _ in range(3):
            coef, *_ = np.linalg.lstsq(terms(X[sel], Y[sel]), v[sel], rcond=None)
            res = v - terms(X, Y) @ coef
            sel = res > -np.std(res[sel])
        bg = (T_full @ coef).reshape(h, w)
        g = target / np.maximum(bg, 30)
        g = 1 + strength * (g - 1)
        out[..., ch] *= g
    return np.clip(out, 0, 255).astype(np.uint8)

def natural2(img, strength=1.0):
    x = illum_poly(img, 2, 242, strength)
    x = tone(x, 1.05, 0, 1.0, 1.03)
    return unsharp(x, 0.3, 1.0)

def gray2(img):
    return cv2.cvtColor(cv2.cvtColor(illum_poly(img), cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
