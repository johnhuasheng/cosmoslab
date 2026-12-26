import numpy as np,os,sys
from PIL import Image
from concurrent.futures import ProcessPoolExecutor
O='public/tex/'
def load(n):return np.load(f'raw/{n}.npy').astype(np.float32)
def red(a,H):
    s=a.shape[1]//H
    return a if s<=1 else a.reshape(a.shape[0],H,s,H*2,s).mean((2,4))
def blur(a,s): # separable gaussian, wrap x
    from scipy.ndimage import gaussian_filter1d as g
    return g(g(a,s,axis=-1,mode='wrap'),s,axis=-2,mode='nearest')
def fill(a,valid,feather=14):
    """镜像填补没有观测覆盖的区域，并羽化接缝"""
    from scipy.ndimage import binary_erosion
    v=binary_erosion(valid,iterations=6,border_value=1)
    w=np.clip(blur(v.astype(np.float32),feather)*2-1,0,1)
    m=np.roll(a[:,::-1],a.shape[2]//3,2);mv=np.roll(v[::-1],a.shape[2]//3,1)
    mean=np.array([c[v].mean() for c in a])[:,None,None]
    mw=np.clip(blur(mv.astype(np.float32),feather)*2-1,0,1)
    f=m*mw+mean*(1-mw)
    return a*w+f*(1-w)
def save(a,n,q=88,sub=None):
    a=np.clip(a,0,255).astype(np.uint8)
    im=Image.fromarray(a[0] if a.shape[0]==1 else a.transpose(1,2,0))
    im.save(O+n,quality=q,**({'subsampling':0} if sub else {}));return os.path.getsize(O+n)//1024
def normal(h,R,n,k,ocean=None,q=90):
    H,W=h.shape;lat=(np.pi/2-(np.arange(H)+.5)/H*np.pi)[:,None]
    dx=2*np.pi*R/W*np.maximum(np.cos(lat),.03);dy=np.pi*R/H
    sx=(np.roll(h,-1,1)-np.roll(h,1,1))/(2*dx);sy=-np.gradient(h,axis=0)/dy
    if ocean is not None:sx=np.where(ocean,0,sx);sy=np.where(ocean,0,sy)
    fade=np.clip((np.pi/2-abs(lat))/np.radians(4),0,1);sx=sx*fade;sy=sy*fade
    nx=-sx*k;ny=-sy*k;l=np.sqrt(1+nx*nx+ny*ny)
    lo,hi=np.percentile(h,[.05,99.95]);hh=np.clip((h-lo)/(hi-lo),0,1)
    if ocean is not None:hh=np.where(ocean,0,.12+.88*np.sqrt(np.clip(h/7000,0,1)))
    s=save(np.stack([nx/l*127.5+127.5,ny/l*127.5+127.5,hh*255]),n+'_n.jpg',q,1);return f'{n}_n {s}KB relief {lo:.0f}..{hi:.0f}'
def tint(g,lo,hi,gain=1.):
    """灰度 → 两色渐变"""
    t=np.clip((g-g.mean())/(g.std()*5)*gain+.5,0,1)[None]
    return np.array(lo,np.float32)[:,None,None]*(1-t)+np.array(hi,np.float32)[:,None,None]*t
def moon():
    c=red(load('moon_c'),2048);c=c**.92*1.55
    c=np.concatenate([c*1.02,c*.99,c*.94]);r=save(c,'moon_c.jpg')
    h=red(load('moon_h'),2048)[0]*.5;return r,normal(h,1.7374e6,'moon',5)
def mars():
    c=red(load('mars_c'),2048);valid=c.max(0)>4;c=fill(c,valid)
    y=(.5*c[0]+.35*c[1]+.15*c[2]);y0=blur(y,1.0);
    # Viking 彩色拼图的暗区偏蓝，用亮度映射到真实色调（赭石—灰褐—浅黄），极冠保留
    t=np.clip((y-35)/115,0,1);k=[0,.25,.5,.75,1];pal=np.array([[58,44,38],[98,62,44],[158,92,56],[196,125,78],[226,176,130]],np.float32)
    out=np.stack([np.interp(t,k,pal[:,i]) for i in range(3)])
    ice=np.clip((c[2]-120)/60,0,1)*np.clip((c[1]-130)/50,0,1)
    out=out*(1-ice)+np.array([238,234,228],np.float32)[:,None,None]*ice
    r=save(out,'mars_c.jpg');h=red(load('mars_h'),2048)[0];return r,normal(h,3.3895e6,'mars',6)
def mercury():
    c=red(load('mercury_c'),2048);b=red(load('mercury_b'),2048)[0]
    y=c.mean(0);y=fill(y[None],y>3)[0];b=fill(b[None],b>3)[0]
    lum=blur(y,3)*.35+b*.75;lum=lum/lum.mean()*105
    warm=np.clip((blur(c[0],6)-blur(c[2],6))/90,-1,1)
    out=np.stack([lum*(1.04+.07*warm),lum*(.985+.01*warm),lum*(.93-.07*warm)])
    r=save(out,'mercury_c.jpg');h=red(load('mercury_h'),2048)[0];h=np.where(h<-15000,0,h);return r,normal(h,2.4397e6,'mercury',5)
def venus():
    return save(red(load('venus_c'),1024),'venus_c.jpg',86)
def colr(n,sat=.75,gain=1.):
    c=red(load(n+'_c'),1024);v=c.max(0)>3;c=fill(c,v)
    y=c.mean(0,keepdims=True);return save((y+(c-y)*sat)*gain,n+'_c.jpg',88)
def gray(n,lo,hi,g=1.,dem=None,R=1,H=1024,k=5):
    c=red(load(n+'_c'),H);v=c[0]>2;c=fill(c,v);out=tint(c[0],lo,hi,g);r=save(out,n+'_c.jpg',88)
    if dem:
        h=load(n+'_h');v=h[0]>-32000;h=np.where(v,h,0);h=fill(h,v)
        if n=='ceres':h=h-blur(h,120)
        r=(r,normal(red(h,1024)[0],R,n,k))
    return r
def earth():
    D='tg/package/example/img/'
    c=np.asarray(Image.open(D+'earth-blue-marble.jpg').convert('RGB')).astype(np.float32).transpose(2,0,1)
    c[:,:6]=c[:,6:7];c[:,:,-6:]=c[:,:,-7:-6]
    r=save(c,'earth_c.jpg',90)
    n=np.asarray(Image.open(D+'earth-night.jpg').convert('RGB')).astype(np.float32).transpose(2,0,1)
    # 去掉黑色大理石底图的蓝色地表，只保留灯光
    l=np.clip(np.maximum(n[0]-n[2]*.55-18,0)*1.7,0,255);r2=save(l[None],'earth_night.jpg',86)
    h=red(load('earth_h'),2048)[0]
    # 海洋掩膜：高程<=0 且影像偏蓝（保留低于海平面的陆地、排除湖泊误差）
    oc=(h<=0)&(c[2]>c[0]*1.08)|((c[2]>c[0]*1.7)&(h<60))
    r3=normal(np.maximum(h,0),6.371e6,'earth',7,oc)
    cl=Image.open('cl/turban_webgl-earth_master_images_fair_clouds_4k.png').convert('RGBA');a=np.asarray(cl).astype(np.float32)
    r4=save((a[...,0]*a[...,3]/255)[None],'earth_clouds.jpg',86);return r,r2,r3,r4
T={'moon':moon,'mars':mars,'mercury':mercury,'venus':venus,'earth':earth,
'io':(colr,'io',.8,1.05),'ganymede':(colr,'ganymede',.7,1.1),'triton':(colr,'triton',.35,1.15),
'europa':(gray,'europa',(112,78,56),(238,230,216),1.1),'callisto':(gray,'callisto',(38,33,29),(170,152,132),.9),
'enceladus':(gray,'enceladus',(150,160,172),(255,255,255),.9),'tethys':(gray,'tethys',(120,120,122),(246,246,244),.9),
'dione':(gray,'dione',(96,94,92),(240,238,232),.9),'rhea':(gray,'rhea',(100,96,90),(236,232,224),.9),
'iapetus':(gray,'iapetus',(60,52,44),(226,218,204),.9),
'pluto':(gray,'pluto',(74,44,32),(246,228,204),1.,1,1.1883e6,2048,6),'charon':(gray,'charon',(58,52,50),(186,178,172),1.,1,6.06e5,1024,4),
'ceres':(gray,'ceres',(38,37,36),(134,130,124),1.,1,4.73e5,1024,4),'phobos':(gray,'phobos',(44,38,34),(128,114,102),1.)}
def run(n):
    f=T[n];return n,(f[0](*f[1:]) if isinstance(f,tuple) else f())
if __name__=='__main__':
    with ProcessPoolExecutor(4) as p:
        for x in p.map(run,sys.argv[1:] or list(T)):print(x,flush=True)
