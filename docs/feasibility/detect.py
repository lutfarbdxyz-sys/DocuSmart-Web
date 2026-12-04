"""Feasibility prototype for DocuSmart document detection.
Uses only OpenCV functions that also exist in OpenCV.js, so the same
algorithm can be ported 1:1 to the browser app.
"""
import cv2, numpy as np, sys, json

def order(pts):
    pts = np.array(pts, dtype=np.float64).reshape(4, 2)
    c = pts.mean(0)
    ang = np.arctan2(pts[:, 1] - c[1], pts[:, 0] - c[0])
    pts = pts[np.argsort(ang)]            # clockwise starting from ~ -180deg (left)
    # rotate so first is top-left (min x+y)
    i = np.argmin(pts.sum(1))
    return np.roll(pts, -i, axis=0)       # TL, TR, BR, BL

def quad_from_contour(cnt):
    hull = cv2.convexHull(cnt)
    peri = cv2.arcLength(hull, True)
    for eps in np.linspace(0.01, 0.1, 30):
        ap = cv2.approxPolyDP(hull, eps * peri, True)
        if len(ap) == 4:
            return order(ap.reshape(4, 2)), hull
    return None, hull

def refine_with_lines(quad, cnt):
    """Fit a line to the contour points of each side (ignoring the rounded
    corner zones) and intersect neighbouring lines -> sharp virtual corners."""
    pts = cnt.reshape(-1, 2).astype(np.float64)
    lines = []
    for k in range(4):
        a, b = quad[k], quad[(k + 1) % 4]
        d = b - a; L = np.linalg.norm(d); u = d / L; n = np.array([-u[1], u[0]])
        rel = pts - a
        t = rel @ u; dist = np.abs(rel @ n)
        sel = (t > 0.12 * L) & (t < 0.88 * L) & (dist < max(4, 0.02 * L))
        if sel.sum() < 10:
            return quad
        vx, vy, x0, y0 = cv2.fitLine(pts[sel].astype(np.float32), cv2.DIST_HUBER, 0, 0.01, 0.01).ravel()
        lines.append((np.array([x0, y0]), np.array([vx, vy])))
    out = []
    for k in range(4):
        (p1, d1), (p2, d2) = lines[k - 1], lines[k]
        A = np.array([d1, -d2]).T
        s = np.linalg.solve(A, p2 - p1)
        out.append(p1 + s[0] * d1)
    return order(out)

def mask_candidates(img):
    """Document = bright & low-saturation region (paper / card) vs. coloured desk."""
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    S = cv2.GaussianBlur(hsv[..., 1], (5, 5), 0)
    V = cv2.GaussianBlur(hsv[..., 2], (5, 5), 0)
    _, ms = cv2.threshold(S, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    _, mv = cv2.threshold(V, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    out = []
    for m in (ms, cv2.bitwise_and(ms, mv)):
        k = cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9))
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, k, iterations=2)
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, k)
        out.append(m)
    return out

def edge_candidates(img):
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    g = cv2.GaussianBlur(g, (5, 5), 0)
    v = np.median(g)
    e = cv2.Canny(g, int(max(0, 0.66 * v)), int(min(255, 1.33 * v)))
    e = cv2.dilate(e, np.ones((3, 3), np.uint8), iterations=2)
    return [e]

def detect(img):
    h, w = img.shape[:2]
    scale = 1000.0 / max(h, w)
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else img.copy()
    if scale >= 1: scale = 1.0
    A = small.shape[0] * small.shape[1]
    best = None
    for method, masks in (("mask", mask_candidates(small)), ("edges", edge_candidates(small))):
        for m in masks:
            cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
            for c in sorted(cnts, key=cv2.contourArea, reverse=True)[:3]:
                area = cv2.contourArea(c)
                if area < 0.15 * A: continue
                q, hull = quad_from_contour(c)
                if q is None: continue
                qa = cv2.contourArea(q.astype(np.float32))
                fill = area / max(qa, 1)            # how well the quad fits the blob
                touches = (q[:, 0].min() < 3) or (q[:, 1].min() < 3) or (q[:, 0].max() > small.shape[1] - 4) or (q[:, 1].max() > small.shape[0] - 4)
                score = fill * (qa / A) ** 0.25 * (0.5 if touches else 1.0)
                if best is None or score > best[0]:
                    best = (score, method, q, c, fill)
    if best is None:
        return None
    score, method, q, c, fill = best
    q2 = refine_with_lines(q, c)
    return dict(method=method, fill=float(fill), score=float(score),
                quad=(q2 / scale).tolist(), quad_raw=(q / scale).tolist())

def true_aspect(quad, w, h):
    """Zhang & He (whiteboard scanning) – estimate real width/height ratio of a
    rectangle seen in perspective; falls back to edge lengths."""
    tl, tr, br, bl = [np.array(p, dtype=np.float64) for p in quad]
    # paper's notation: m1=bl? use: m1 = TL, m2 = TR, m3 = BL, m4 = BR
    u0, v0 = w / 2.0, h / 2.0
    m1, m2, m3, m4 = [np.array([p[0], p[1], 1.0]) for p in (tl, tr, bl, br)]
    k2 = np.dot(np.cross(m1, m4), m3) / np.dot(np.cross(m2, m4), m3)
    k3 = np.dot(np.cross(m1, m4), m2) / np.dot(np.cross(m3, m4), m2)
    n2 = k2 * m2 - m1
    n3 = k3 * m3 - m1
    wl = np.linalg.norm(tr - tl) + np.linalg.norm(br - bl)
    hl = np.linalg.norm(bl - tl) + np.linalg.norm(br - tr)
    naive = wl / hl
    try:
        f2 = -((n2[0]*n3[0] - (n2[0]*n3[2] + n2[2]*n3[0])*u0 + n2[2]*n3[2]*u0*u0) +
               (n2[1]*n3[1] - (n2[1]*n3[2] + n2[2]*n3[1])*v0 + n2[2]*n3[2]*v0*v0)) / (n2[2]*n3[2])
        if f2 <= 0 or abs(n2[2]) < 1e-9 or abs(n3[2]) < 1e-9:
            return naive, naive, None
        f = np.sqrt(f2)
        A = np.array([[f, 0, u0], [0, f, v0], [0, 0, 1]])
        Ai = np.linalg.inv(A); B = Ai.T @ Ai
        r = np.sqrt((n2 @ B @ n2) / (n3 @ B @ n3))
        return r, naive, f
    except Exception:
        return naive, naive, None

def warp(img, quad, out_w, out_h):
    src = np.array(quad, dtype=np.float32)
    dst = np.array([[0, 0], [out_w - 1, 0], [out_w - 1, out_h - 1], [0, out_h - 1]], dtype=np.float32)
    M = cv2.getPerspectiveTransform(src, dst)
    return cv2.warpPerspective(img, M, (out_w, out_h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)

# ---------- v2: handles documents partially outside the frame ----------
def _line(p, q):
    return np.cross([p[0], p[1], 1.0], [q[0], q[1], 1.0])

def _isect(l1, l2):
    x = np.cross(l1, l2)
    return None if abs(x[2]) < 1e-9 else x[:2] / x[2]

def quad_clipped(cnt, W, H, tol=4):
    hull = cv2.convexHull(cnt).reshape(-1, 2).astype(np.float64)
    peri = cv2.arcLength(hull.astype(np.float32), True)
    def on_border(p, q):
        for ax, lim in ((0, 0), (0, W - 1), (1, 0), (1, H - 1)):
            if abs(p[ax] - lim) <= tol and abs(q[ax] - lim) <= tol:
                return True
        return False
    for eps in np.linspace(0.008, 0.08, 40):
        ap = cv2.approxPolyDP(hull.astype(np.float32), eps * peri, True).reshape(-1, 2).astype(np.float64)
        n = len(ap)
        if n < 4 or n > 8: continue
        edges = [(ap[i], ap[(i + 1) % n]) for i in range(n)]
        keep = [e for e in edges if not on_border(*e)]
        clipped = len(keep) < n
        if len(keep) != 4: continue
        # each kept edge must be reasonably long
        if min(np.linalg.norm(b - a) for a, b in keep) < 0.08 * peri: continue
        ls = [_line(a, b) for a, b in keep]
        pts = [_isect(ls[i - 1], ls[i]) for i in range(4)]
        if any(p is None for p in pts): continue
        q = order(pts)
        # sanity: corners must not be absurdly far outside the frame
        if (q[:, 0].min() < -0.25 * W or q[:, 0].max() > 1.25 * W or
            q[:, 1].min() < -0.25 * H or q[:, 1].max() > 1.25 * H): continue
        if not cv2.isContourConvex(q.astype(np.float32)): continue
        return q, clipped
    return None, False

def detect2(img):
    h, w = img.shape[:2]
    scale = min(1.0, 1000.0 / max(h, w))
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else img.copy()
    H, W = small.shape[:2]; A = W * H
    cands = []
    for method, masks in (("mask", mask_candidates(small)), ("edges", edge_candidates(small))):
        for m in masks:
            cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
            for c in sorted(cnts, key=cv2.contourArea, reverse=True)[:3]:
                area = cv2.contourArea(c)
                if area < 0.15 * A: continue
                q, clipped = quad_clipped(c, W, H)
                if q is None: continue
                # fill measured inside the frame only
                poly = np.zeros((H, W), np.uint8); cv2.fillPoly(poly, [np.round(q).astype(np.int32)], 255)
                blob = np.zeros((H, W), np.uint8); cv2.drawContours(blob, [c], -1, 255, -1)
                inter = cv2.countNonZero(cv2.bitwise_and(poly, blob)); uni = cv2.countNonZero(cv2.bitwise_or(poly, blob))
                iou = inter / max(uni, 1)
                if not clipped:  # refine sharp corners with robust line fits
                    q = refine_with_lines(q, c)
                score = iou * (inter / A) ** 0.5
                cands.append(dict(method=method, iou=iou, area=inter / A, clipped=clipped, score=score, quad=q / scale))
    if not cands: return None, []
    cands.sort(key=lambda d: -d["score"])
    return cands[0], cands

# ---------- v3: RANSAC side-lines on the blob contour ----------
def ransac_lines(pts, n_lines=6, thr=2.5, iters=400, min_inl=40, rng=np.random.default_rng(1)):
    pts = pts.copy(); lines = []
    for _ in range(n_lines):
        if len(pts) < min_inl: break
        best = None
        for _ in range(iters):
            i, j = rng.choice(len(pts), 2, replace=False)
            p, q = pts[i], pts[j]
            d = q - p; L = np.hypot(*d)
            if L < 20: continue
            n = np.array([-d[1], d[0]]) / L
            dist = np.abs((pts - p) @ n)
            inl = dist < thr
            c = inl.sum()
            if best is None or c > best[0]: best = (c, inl)
        if best is None or best[0] < min_inl: break
        P = pts[best[1]].astype(np.float32)
        vx, vy, x0, y0 = cv2.fitLine(P, cv2.DIST_L2, 0, 0.01, 0.01).ravel()
        lines.append(dict(p=np.array([x0, y0]), d=np.array([vx, vy]), n=int(best[0])))
        pts = pts[~best[1]]
    return lines

def quad_from_lines(lines, W, H):
    import itertools
    best = None
    for combo in itertools.combinations(range(len(lines)), 4):
        Ls = [lines[i] for i in combo]
        hor = [l for l in Ls if abs(l["d"][0]) > abs(l["d"][1])]
        ver = [l for l in Ls if abs(l["d"][0]) <= abs(l["d"][1])]
        if len(hor) != 2 or len(ver) != 2: continue
        hor.sort(key=lambda l: l["p"][1] + (W / 2 - l["p"][0]) * l["d"][1] / l["d"][0])
        ver.sort(key=lambda l: l["p"][0] + (H / 2 - l["p"][1]) * l["d"][0] / l["d"][1])
        T, B = hor; Lf, R = ver
        hl = lambda l: np.cross([*l["p"], 1.0], [*(l["p"] + l["d"]), 1.0])
        corners = [_isect(hl(T), hl(Lf)), _isect(hl(T), hl(R)), _isect(hl(B), hl(R)), _isect(hl(B), hl(Lf))]
        if any(c is None for c in corners): continue
        q = np.array(corners)
        if (q[:, 0].min() < -0.25 * W or q[:, 0].max() > 1.25 * W or q[:, 1].min() < -0.25 * H or q[:, 1].max() > 1.25 * H): continue
        if not cv2.isContourConvex(q.astype(np.float32)): continue
        support = sum(l["n"] for l in Ls)
        if best is None or support > best[0]: best = (support, q)
    return None if best is None else best[1]

def detect3(img):
    h, w = img.shape[:2]
    scale = min(1.0, 1000.0 / max(h, w))
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else img.copy()
    H, W = small.shape[:2]; A = W * H
    cands = []
    for method, masks in (("mask", mask_candidates(small)), ("edges", edge_candidates(small))):
        for m in masks:
            cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
            for c in sorted(cnts, key=cv2.contourArea, reverse=True)[:2]:
                if cv2.contourArea(c) < 0.15 * A: continue
                pts = c.reshape(-1, 2).astype(np.float64)
                b = 3
                inside = (pts[:, 0] > b) & (pts[:, 0] < W - 1 - b) & (pts[:, 1] > b) & (pts[:, 1] < H - 1 - b)
                pin = pts[inside]
                clipped = (~inside).mean() > 0.02
                lines = ransac_lines(pin, min_inl=int(0.04 * np.sqrt(A)))
                q = quad_from_lines(lines, W, H)
                if q is None: continue
                poly = np.zeros((H, W), np.uint8); cv2.fillPoly(poly, [np.round(q).astype(np.int32)], 255)
                blob = np.zeros((H, W), np.uint8); cv2.drawContours(blob, [c], -1, 255, -1)
                inter = cv2.countNonZero(cv2.bitwise_and(poly, blob)); uni = cv2.countNonZero(cv2.bitwise_or(poly, blob))
                # how much of the quad perimeter is supported by contour points (straight edges)
                support = sum(l["n"] for l in lines[:4]) / max(len(pts), 1)
                iou = inter / max(uni, 1)
                cands.append(dict(method=method, iou=iou, area=inter / A, clipped=bool(clipped), score=iou * (inter / A) ** 0.5, quad=order(q) / scale))
    if not cands: return None, []
    cands.sort(key=lambda d: -d["score"])
    return cands[0], cands
