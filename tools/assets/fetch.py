import rasterio,os,sys,math,numpy as np
from rasterio.windows import Window
from concurrent.futures import ThreadPoolExecutor
CA=os.path.expanduser('~/.ccr/ca-bundle.crt')
env=dict(CURL_CA_BUNDLE=CA,GDAL_CURL_CA_BUNDLE=CA,SSL_CERT_FILE=CA,GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_HTTP_MAX_RETRY=8,GDAL_HTTP_RETRY_DELAY=1,CPL_VSIL_CURL_CHUNK_SIZE=65536)
for k,v in env.items(): os.environ[k]=str(v)
B='/vsicurl/https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic/'
J={'moon_c':('Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif',8192),'moon_h':('Lunar_LRO_LOLA_Global_LDEM_118m_Mar2014.tif',8192),
'mars_c':('Mars_Viking_ClrMosaic_global_925m.tif',8192),'mars_h':('Mars_MGS_MOLA_DEM_mosaic_global_463m.tif',8192),
'mercury_c':('Mercury_MESSENGER_MDIS_Basemap_MD3Color_Mosaic_Global_665m.tif',8192),'mercury_b':('Mercury_MESSENGER_MDIS_Basemap_BDR_Mosaic_Global_166m.tif',8192),'mercury_h':('Mercury_Messenger_USGS_DEM_Global_665m_v2.tif',8192),
'venus_c':('Venus_Magellan_C3-MDIR_Colorized_Global_Mosaic_4641m.tif',4096),'io_c':('Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif',4096),
'europa_c':('Europa_Voyager_GalileoSSI_global_mosaic_500m.tif',4096),'ganymede_c':('Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif',4096),
'callisto_c':('Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif',4096),'enceladus_c':('Enceladus_Cassini_mosaic_global_110m.tif',4096),
'tethys_c':('Tethys_Cassini_mosaic_global_293m.tif',4096),'dione_c':('Dione_Cassini_Voyager_mosaic_global_154m.tif',4096),'rhea_c':('Rhea_Cassini_Voyager_mosaic_global_417m.tif',4096),
'iapetus_c':('Iapetus_Cassini_Voyager_mosaic_global_783m.tif',4096),'triton_c':('Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif',4096),
'pluto_c':('Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif',8192),'pluto_h':('Pluto_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif',4096),
'charon_c':('Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif',4096),'charon_h':('Charon_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif',4096),
'ceres_c':('Ceres_Dawn_FC_DLR_global_20ppd_Oct2015.tif',4096),'ceres_h':('Ceres_Dawn_FC_HAMO_DTM_DLR_Global_60ppd_Oct2016.tif',4096),
'phobos_c':('Phobos_ME_SRC_Mosaic_Global_16ppd.tif',4096)}
os.makedirs('raw',exist_ok=True)
def job(n):
    f,W=J[n];H=W//2
    if os.path.exists(f'raw/{n}.npy'):return
    with rasterio.Env(**env), rasterio.open(B+f) as d: w,h,c,dt,b,crs=d.width,d.height,d.count,d.dtypes[0],d.bounds,d.crs.to_dict()
    W=min(W,w);H=W//2
    out=np.zeros((c,H,W),dt);N=32
    def part(i):
        r0=i*H//N;r1=(i+1)*H//N
        for t in range(6):
            try:
                with rasterio.Env(**env), rasterio.open(B+f) as d:
                    out[:,r0:r1]=d.read(window=Window(0,r0*h/H,w,(r1-r0)*h/H),out_shape=(c,r1-r0,W))
                return
            except Exception as e: err=e
        print(n,i,'FAIL',err,flush=True)
    list(P2.map(part,range(N)))
    R=crs.get('R') or crs.get('a') or (b.right-b.left)/2/math.pi
    left=(crs.get('lon_0',0)+math.degrees(b.left/((b.right-b.left)/(2*math.pi))))
    sh=int(round(((left+180)%360)/360*W))%W
    out=np.roll(out,sh,2)
    np.save(f'raw/{n}.npy',out);print(n,out.shape,'left',left,'shift',sh,out.min(),out.max(),flush=True)

P2=ThreadPoolExecutor(48)
sel=sys.argv[1:] or list(J)
list(ThreadPoolExecutor(6).map(job,sel))
