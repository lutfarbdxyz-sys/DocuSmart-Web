import cv2, numpy as np, json
from detect import *
res={}
for f in ["nid_front","nid_back","marksheet","birth"]:
    img=cv2.imread(f+".png"); h,w=img.shape[:2]
    d,c=detect3(img)
    for x in c: print("   cand",x["method"],"iou %.3f area %.3f clipped %s score %.3f"%(x["iou"],x["area"],x["clipped"],x["score"]))
    q=d["quad"]; r,naive,foc=true_aspect(q,w,h)
    tl,tr,br,bl=q
    ang=np.degrees(np.arctan2(tr[1]-tl[1],tr[0]-tl[0]))
    print(f, d["method"], "clipped",d["clipped"], "quad", np.round(q,1).tolist())
    print("   naive ratio %.4f est true ratio %.4f focal %s tilt %.2f"%(naive,r,None if foc is None else round(foc),ang))
    pad=150; vis=cv2.copyMakeBorder(img,pad,pad,pad,pad,cv2.BORDER_CONSTANT,value=(60,60,60))
    qq=(np.array(q)+pad).astype(np.int32)
    cv2.polylines(vis,[qq],True,(0,0,255),3)
    for p in qq: cv2.circle(vis,tuple(int(v) for v in p),10,(255,0,0),-1)
    cv2.imwrite(f"det3_{f}.jpg",cv2.resize(vis,None,fx=0.45,fy=0.45))
    res[f]=dict(quad=np.array(q).tolist(),ratio=float(r),naive=float(naive),clipped=d["clipped"])
json.dump(res,open("res3.json","w"),indent=1)
