import cv2, numpy as np, json
from detect import warp
from enhance import *
res=json.load(open("res3.json"))
A4=210/297; CARD=85.6/54
out={}
for f,r in res.items():
    img=cv2.imread(f+".png"); q=np.array(r["quad"])
    tl,tr,br,bl=q
    wpx=max(np.linalg.norm(tr-tl),np.linalg.norm(br-bl)); hpx=max(np.linalg.norm(bl-tl),np.linalg.norm(br-tr))
    naive=wpx/hpx
    if f.startswith("nid"): ratio=CARD; kind="card 85.6x54 (fixed)"
    elif abs(naive/A4-1)<0.08 or abs(r["ratio"]/A4-1)<0.08: ratio=A4; kind="A4 snapped"
    else: ratio=naive; kind="measured"
    # never downsample: keep the larger measured dimension
    if wpx/ratio>=hpx: W=int(round(wpx)); H=int(round(wpx/ratio))
    else: H=int(round(hpx)); W=int(round(hpx*ratio))
    wimg=warp(img,q,W,H)
    cv2.imwrite(f"warp_{f}.png",wimg)
    for name,fn in (("natural",natural),("gray",grayscale),("bw",bw)):
        cv2.imwrite(f"enh_{name}_{f}.png",fn(wimg))
    e=cv2.imread(f"enh_natural_{f}.png")
    g0=cv2.cvtColor(wimg,cv2.COLOR_BGR2GRAY); g1=cv2.cvtColor(e,cv2.COLOR_BGR2GRAY)
    def stats(g):
        return dict(p5=float(np.percentile(g,5)),p50=float(np.percentile(g,50)),p95=float(np.percentile(g,95)), bg_std=float(g[g>np.percentile(g,60)].std()))
    out[f]=dict(kind=kind,naive=round(naive,4),out_px=(W,H),orig=stats(g0),enh=stats(g1))
    print(f,kind,"naive %.3f"%naive,"out",W,H,"\n   orig",stats(g0),"\n   enh ",stats(g1))
json.dump(out,open("warp.json","w"),indent=1)
