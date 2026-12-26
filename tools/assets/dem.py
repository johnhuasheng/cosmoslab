import urllib.request,io,numpy as np,time,math
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
z=5;n=2**z
def g(t):
    x,y=t
    for i in range(6):
        try: return x,y,np.asarray(Image.open(io.BytesIO(urllib.request.urlopen(f'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png',timeout=30).read())).convert('RGB')).astype(np.float32)
        except Exception as e: time.sleep(1)
M=np.zeros((n*256,n*256),np.float32)
for x,y,a in ThreadPoolExecutor(24).map(g,[(x,y) for x in range(n) for y in range(n)]):
    M[y*256:y*256+256,x*256:x*256+256]=a[...,0]*256+a[...,1]+a[...,2]/256-32768
H=4096;lat=np.pi/2-(np.arange(H)+.5)/H*np.pi
lat=np.clip(lat,-1.4844,1.4844)
yy=(1-np.log(np.tan(lat)+1/np.cos(lat))/np.pi)/2*n*256-.5
y0=np.clip(np.floor(yy).astype(int),0,n*256-2);f=(yy-y0)[:,None].astype(np.float32)
E=M[y0]*(1-f)+M[y0+1]*f
np.save('raw/earth_h.npy',E.astype(np.int16)[None]);print(E.shape,E.min(),E.max())
