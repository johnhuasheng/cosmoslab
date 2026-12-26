import { COLOR, LOGF, LOGF_P, LOGV, LOGV_P, NOISE } from './lib'

export const PLANET_VERT = /* glsl */`
${LOGV_P}
out vec3 vObj; uniform float uIrr,uIrrSeed;
${NOISE}
void main(){ vec3 p=position; vObj=p; if(uIrr>0.){ p*=1.+uIrr*(fbm(p*1.1+uIrrSeed,3)*2.2)+uIrr*.25*fbm(p*4.+uIrrSeed,3); }
 vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; ${LOGV} }
`
/** 光照公共块：多光源、日食半影、行星环阴影。全部在天体局部坐标系（半径=1）中计算 */
export const LIGHT = /* glsl */`
#define ML 4
uniform int uLN; uniform vec3 uLDir[ML]; uniform vec3 uLCol[ML]; uniform float uLAng[ML];
uniform int uON; uniform vec4 uOcc[4]; uniform float uOccLight[4];
uniform sampler2D tRing; uniform vec3 uRing; // inner, outer, opacity
float eclipse(vec3 p,int li){ float s=1.; vec3 L=uLDir[li]; float a=max(uLAng[li],1e-4);
  for(int i=0;i<uON;i++){ vec3 d=uOcc[i].xyz-p; float t=dot(d,L); if(t<=0.) continue; float b=uOcc[i].w/t, e=length(d-L*t)/t; float k=clamp((a+b-e)/(2.*min(a,b)),0.,1.); k=k*k*(3.-2.*k); s*=1.-k*min(1.,(b*b)/(a*a)); }
  return s; }
float ringShadow(vec3 p,vec3 L){ if(uRing.z<=0.||abs(L.z)<1e-4) return 1.; float t=-p.z/L.z; if(t<=0.) return 1.; float r=length(p.xy+L.xy*t); if(r<uRing.x||r>uRing.y) return 1.; float a=texture(tRing,vec2((r-uRing.x)/(uRing.y-uRing.x),.5)).a*uRing.z; return exp(-a*2.6/max(abs(L.z),.12)*.45); }
`
export const PLANET_FRAG = /* glsl */`
precision highp float; precision highp int; ${LOGF_P}
in vec3 vObj; layout(location=0) out highp vec4 fragColor;
uniform sampler2D tC,tC0,tN,tNight,tCloud; uniform vec3 uCam,uBase,uAmb; uniform float uMix,uTime,uMode,uSRGB,uNStr,uClouds,uCloudRot,uCity,uCap,uLava,uGas,uPix,uDust,uMolten,uTint,uHasN,uIrr,uIrrSeed,uAirless,uFlow; uniform vec3 uTauR; uniform vec3 uCloudCol;
uniform vec4 uHit[4]; uniform vec4 uHitP[4];
${NOISE}${COLOR}${LIGHT}
vec2 uvOf(vec3 d){ return vec2(atan(d.y,d.x)*.15915494309+.5, asin(clamp(d.z,-1.,1.))*.31830988618+.5); }
vec4 eq(sampler2D t,vec3 d){ vec2 u=uvOf(d); vec2 dx=dFdx(u), dy=dFdy(u); dx.x-=round(dx.x); dy.x-=round(dy.x); return textureGrad(t,u,dx,dy); }
vec3 toLin(vec3 c){ return uSRGB>.5?pow(c,vec3(2.2)):c*c; }
vec3 rotz(vec3 p,float a){ float c=cos(a),s=sin(a); return vec3(c*p.x-s*p.y,s*p.x+c*p.y,p.z); }
float cloudAt(vec3 d){ vec3 q=rotz(d,-uCloudRot); float c=uMode>.5?eq(tCloud,q).r:eq(tN,q).a; return c; }
/** 近距离细节：按像素尺度淡入的多层噪声 */
vec4 detail(vec3 n,float px){ vec3 g=vec3(0); float v=0., f=260., a=1.; for(int i=0;i<6;i++){ float w=smoothstep(.55,.16,px*f); if(w<=0.) break; float e=.35; vec3 p=n*f; float c=noise(p); g+=(vec3(noise(p+vec3(e,0,0)),noise(p+vec3(0,e,0)),noise(p+vec3(0,0,e)))-c)/e*a*w; v+=c*a*w; f*=2.9; a*=.72; } return vec4(g,v); }
float ggx(float nh,float r){ float a=r*r, d=nh*nh*(a*a-1.)+1.; return a*a/(PI*d*d); }
void main(){ ${LOGF}
  vec3 n=normalize(vObj), V=normalize(uCam-n); float nv=max(dot(n,V),0.);
  float px=uPix*length(uCam-n)/max(nv,.12);
  vec3 east=normalize(vec3(-n.y,n.x,1e-7)), north=cross(n,east);
  vec3 alb; float mask=0., ht=.5; vec3 N=n;
  if(uGas>.5){ // 两相位流动贴图：纬向急流使云带持续流动而不无限剪切
    float lat=asin(n.z), jet=sin(lat*21.+uFlow)*.55+sin(lat*37.+uFlow*2.)*.25; float T=uTime*.012; float p0=fract(T),p1=fract(T+.5); float k=abs(p0*2.-1.);
    vec3 a=eq(tC,rotz(n,-jet*(p0-.5)*.055)).rgb, b=eq(tC,rotz(n,-jet*(p1-.5)*.055)).rgb; alb=toLin(mix(a,b,k)); if(uMix<1.) alb=mix(toLin(eq(tC0,n).rgb),alb,uMix);
    float h0=luma(alb); if(px<.004){ vec4 d=detail(n*vec3(1.,1.,2.),px*2.); alb*=1.+d.w*.10; }
    ht=h0;
  } else { vec4 c=eq(tC,n); if(uMix<1.) c=mix(eq(tC0,n),c,uMix); alb=toLin(c.rgb)*mix(vec3(1.),uBase,uTint); if(uMode<.5&&uSRGB<.5) mask=c.a; }
  vec4 nm=vec4(.5,.5,.5,0.);
  if(uHasN>.5){ nm=eq(tN,n); vec2 s=(nm.xy*2.-1.)*uNStr; N=normalize(n*sqrt(max(1.-dot(s,s),.05))+east*s.x+north*s.y); ht=nm.z; }
  else if(uGas<.5&&uHasN<.5&&uIrr<=0.){ // 无高程数据的卫星：用亮度梯度给出微弱起伏
    float e=.0022; float l0=luma(alb), lx=luma(toLin(eq(tC,normalize(n+east*e)).rgb)), ly=luma(toLin(eq(tC,normalize(n+north*e)).rgb)); N=normalize(n-(east*(lx-l0)+north*(ly-l0))*1.1); }
  if(uIrr>0.){ float e=.03; vec3 q=n; vec3 a=n, b=normalize(n+east*e), c=normalize(n+north*e);
    a*=1.+uIrr*fbm(a*1.1+uIrrSeed,3)*2.2; b*=1.+uIrr*fbm(b*1.1+uIrrSeed,3)*2.2; c*=1.+uIrr*fbm(c*1.1+uIrrSeed,3)*2.2; vec3 g=normalize(cross(b-a,c-a)); N=normalize(g+(N-n)); }
  float sea=0.;
  if(uMode>.5){ // 地球：由高程贴图的零值识别海洋
    sea=smoothstep(.045,.015,nm.z)*step(abs(n.z),.985); vec3 deep=vec3(.0035,.0135,.040); float sh=smoothstep(.02,.16,alb.b); alb=mix(alb*1.18,deep+vec3(.004,.030,.044)*sh,sea);
    float ice=smoothstep(.955,.972,n.z+fbm(n*14.,5)*.035); alb=mix(alb,vec3(.78,.83,.88)*(1.+.25*fbm(n*90.,4)),ice); sea*=1.-ice; }
  else if(uLava<=0.) sea=mask;
  if(uGas<.5&&px<.0035){ vec4 d=detail(n,px); vec3 g=d.xyz-n*dot(d.xyz,n); N=normalize(N-g*(sea>.5?.05:.34)); alb*=1.+d.w*(sea>.5?.0:.34); }
  if(uMode<.5&&uDust>0.){ float dd=smoothstep(.08,.62,fbm(rotz(n,uTime*.004)*2.3+vec3(0,0,uTime*.006),6)+.10); alb=mix(alb,vec3(.55,.30,.155),dd*uDust*.62); }
  // 云层：视线与云高球面求交得到视差
  float cl=0.; vec3 cd=n;
  if(uClouds>0.){ float R=1.0035; float b=dot(n,V); float t=-b+sqrt(max(b*b+R*R-1.,0.)); cd=normalize(n+V*t); cl=cloudAt(cd); if(px<.003) { float d=fbm(cd*420.,5); cl=clamp(cl+d*.55*cl*(1.4-cl),0.,1.);} cl=clamp(cl*uClouds,0.,1.); }
  vec3 col=vec3(0); vec3 night=vec3(0);
  float dayMax=0.;
  for(int i=0;i<uLN;i++){ vec3 L=uLDir[i]; float g=dot(n,L), nl=dot(N,L); float sh=eclipse(n,i)*ringShadow(n,L); float ang=uLAng[i];
    float term=smoothstep(-ang-.006,ang+.006,g); vec3 E=uLCol[i]*sh;
    // 掠射时大气消光：晨昏线泛红
    vec3 tr=exp(-uTauR*(1./(max(g,0.)+.06)-.6)); vec3 Es=E*tr;
    float csh=1.; if(uClouds>0.){ vec3 q=normalize(n+L*.0035/max(g,.16)); csh=1.-.72*cloudAt(q)*uClouds; }
    float dif;
    if(uAirless>.5){ // Lommel-Seeliger / Lambert 混合：无大气天体的平坦满月外观
      float m0=max(nl,0.); dif=m0*mix(1.,1.7/(m0+nv+.18),.55); }
    else dif=max(nl,0.);
    dif*=term; if(uGas>.5) dif=pow(max(g+.02,0.)/1.02,.88)*mix(1.,pow(nv+.02,.35),.55);
    vec3 c=alb*dif*csh;
    if(uGas<.5&&sea>0.){ vec3 W=n; float wv=smoothstep(.6,.15,px*900.); if(wv>0.){ vec3 q=n*900.+uTime*.05; W=normalize(n+vec3(noise(q),noise(q+7.),noise(q+13.))*.05*wv); } /* 波浪小于像素时改由粗糙度表示 */ vec3 h=normalize(L+V); float nh=max(dot(W,h),0.), F=.02+.98*pow(1.-max(dot(h,V),0.),5.); float r=mix(.25,.20,wv); float sp=ggx(nh,r)*F*.25/max(max(dot(W,L),0.)*nv,.10)*max(g,0.); c+=vec3(1.,.96,.9)*min(sp,14.)*sea*term*csh; }
    if(cl>0.){ float cg=dot(cd,L); float e=.004; vec3 t1=normalize(cd+L*e*2.); float relief=clamp(1.+(cl-cloudAt(t1)*uClouds)*1.1,.45,1.5); float cdiff=smoothstep(-.09,.55,cg)*.92; float fw=pow(max(dot(V,-L),0.),6.)*.35; c=mix(c,uCloudCol*(cdiff*relief+fw*max(cg+.1,0.))*.92,cl); }
    col+=c*Es; dayMax=max(dayMax,smoothstep(-.02,.14,g)*sh*min(1.,luma(uLCol[i])*4.)); }
  col+=alb*uAmb*(1.-cl*.4)+uCloudCol*uAmb*cl*.6;
  if(uCity>0.){ float c=eq(tNight,n).r; if(px<.002) c*=.55+1.5*max(0.,noise(n*5200.)+.15); vec3 lc=mix(vec3(1.,.50,.18),vec3(1.,.80,.52),c); night+=lc*pow(c,1.2)*1.5*(1.-dayMax)*(1.-cl*.78)*uCity; }
  if(uLava>0.){ float f=mask*(.75+.35*fbm(n*26.+uTime*.05,4)); night+=blackbody(900.+1500.*f)*pow(f,2.2)*1.5; }
  // 撞击：熔融坑与扩散激波
  for(int i=0;i<4;i++){ if(uHit[i].w<=0.) continue; float d=acos(clamp(dot(n,uHit[i].xyz),-1.,1.)), sz=uHit[i].w, age=uHitP[i].x, heat=uHitP[i].y; float rr=d/sz+fbm(n*22./max(sz,.05)*.12+float(i)*9.,5)*.55; float core=smoothstep(1.,.25,rr); float ej=smoothstep(3.4,.9,rr);
    float ray=.5+.5*fbm(vec3(normalize(n-uHit[i].xyz*dot(n,uHit[i].xyz)+1e-5)*7.),4); alb=mix(alb,vec3(.03,.025,.022),ej*.7); col*=1.-ej*.72*(.6+.4*ray);
    float T=heat*(core*2300.+ej*ray*900.); night+=blackbody(max(T,900.))*pow(clamp(T/2300.,0.,1.),3.)*2.6;
    float wave=uHitP[i].z; if(wave>0.) night+=vec3(1.,.52,.24)*exp(-pow((d-wave)/(.035+wave*.05),2.))*uHitP[i].w*1.1; }
  if(uMolten>0.){ float q=ridged(n*3.4+uTime*.01,7), z=fbm(n*8.+uTime*.012,6); float crust=smoothstep(.30,.82,q+z*.5+(1.-uMolten)*.55); col*=mix(1.,.16,uMolten); float T=mix(2500.,850.,crust*(1.35-uMolten*.5)); night+=blackbody(T)*pow(clamp((T-700.)/1800.,0.,1.),2.4)*2.4*min(1.,uMolten*1.6); }
  col+=night; fragColor=vec4(max(col,0.),1.); }
`

/** 大气：在单位球局部坐标中逐步积分单次散射，太阳方向光学厚度用 Chapman 近似 */
export const ATMO_VERT = /* glsl */`${LOGV_P} out vec3 vP; uniform float uShell; void main(){ vP=position*uShell; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; ${LOGV} }`
export const ATMO_FRAG = /* glsl */`
precision highp float; precision highp int; ${LOGF_P}
in vec3 vP; layout(location=0) out highp vec4 fragColor; uniform vec3 uCam,uTauR,uMieCol,uAbs; uniform float uTauM,uH,uG,uTop,uTime,uAurora,uSteps,uFade; uniform vec3 uMag;
${NOISE}${COLOR}${LIGHT}
vec2 sph(vec3 o,vec3 d,float r){ float b=dot(o,d); float c=(length(o)-r)*(length(o)+r); float h=b*b-c; if(h<0.) return vec2(1e9,-1e9); h=sqrt(h); return vec2(-b-h,-b+h); }
/** 沿 mu 方向到大气顶的归一化光学厚度（垂直=1） */
float chap(float r,float mu,float H){ float X=r/H; float c=sqrt(1.5707963*X); float e=exp(-(r-1.)/H); if(mu>=0.) return e*c/((c-1.)*mu+1.); float st=sqrt(max(1.-mu*mu,0.)); float rt=r*st; if(rt<1.) return 1e6*(1.-smoothstep(.9985,1.,rt))+2.*sqrt(1.5707963*rt/H)*exp(-(max(rt,1.)-1.)/H); return 2.*sqrt(1.5707963*rt/H)*exp(-(rt-1.)/H)-e*c/((c-1.)*(-mu)+1.); }
void main(){ ${LOGF}
  vec3 d=normalize(vP-uCam); vec2 a=sph(uCam,d,uTop); if(a.y<=max(a.x,0.)) discard; vec2 s=sph(uCam,d,1.); float t0=max(a.x,0.), t1=a.y; bool ground=s.x>0.&&s.x<s.y; if(ground) t1=min(t1,s.x);
  float len=t1-t0; vec3 sum=vec3(0); vec3 od=vec3(0); vec3 beR=uTauR/uH; float beM=uTauM/(uH*.45); vec3 beA=uAbs/uH; float g=uG; vec3 au=vec3(0);
  float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  float N=uSteps;
  // 采样点按靠近最低点加密
  float tm=clamp(-dot(uCam,d),t0,t1); 
  float ta=t0;
  for(float i=0.;i<N;i++){ float u=(i+1.)/N; float x=u*2.-1.; float w=.5+.5*sign(x)*pow(abs(x),1.8); float tb; { float lo=t0, hi=t1; float q=(tm-lo)/max(hi-lo,1e-9); float y=ground?1.-pow(1.-u,1.9):(u<q?q*(1.-pow(1.-u/max(q,1e-4),1.7)):q+(1.-q)*pow((u-q)/max(1.-q,1e-4),1.7)); tb=mix(lo,hi,y); }
    float dt=tb-ta; vec3 p=uCam+d*mix(ta,tb,.5+(jit-.5)*.35); ta=tb; float r=length(p), al=max(r-1.,0.); float dR=exp(-al/uH), dM=exp(-al/(uH*.45)); vec3 ext=beR*dR+beM*dM*1.1+beA*dR; vec3 od2=od+ext*dt*.5; od+=ext*dt; vec3 Tv=exp(-od2);
    vec3 up=p/r;
    for(int l=0;l<uLN;l++){ vec3 L=uLDir[l]; float mu=dot(up,L); float cR=chap(r,mu,uH), cM=chap(r,mu,uH*.45); vec3 Ts=exp(-(uTauR+uAbs)*min(cR,1e4)-uTauM*1.1*min(cM,1e4)); float nu=dot(d,L); float pR=.0596831*(1.+nu*nu); float pM=.1193662*(1.-g*g)*(1.+nu*nu)/((2.+g*g)*pow(max(1.+g*g-2.*g*nu,1e-3),1.5));
      vec3 E=uLCol[l]*(i==0.||uON==0?1.:eclipse(p,l))*ringShadow(p,L)*2.3;
      vec3 S=beR*dR*pR+beM*dM*pM*uMieCol; vec3 ms=(beR*dR+beM*dM*uMieCol)*.0795775*exp(-(uTauR+uAbs)*2.*max(0.,1.-mu)-.2)*smoothstep(-.18,.25,mu)*.30; sum+=Tv*E*(S*Ts+ms)*dt; }
    if(uAurora>0.&&al>uH*2.&&al<uH*12.){ float ml=abs(dot(up,uMag)); float ov=exp(-pow((ml-.925)/.017,2.)); if(ov>.01){ vec3 q=up*13.; float cu=noise(vec3(q.xy,uTime*.05)+noise(q*1.7+uTime*.03)*1.6); float cur=pow(1.-min(abs(cu),1.),6.)*smoothstep(-.35,.45,noise(up*5.+uTime*.02)); float hh=(al/uH-2.)/10.; float day=1.; for(int l=0;l<uLN;l++) day*=1.-smoothstep(-.12,.12,dot(up,uLDir[l]))*min(1.,luma(uLCol[l])*5.); au+=Tv*mix(vec3(.10,1.,.42),vec3(.75,.12,.42),smoothstep(.30,.9,hh))*ov*cur*exp(-hh*2.6)*dt/uH*.026*day; } } }
  vec3 T=exp(-od); float tr=dot(T,vec3(.3333)); fragColor=vec4((sum+au*uAurora)*uFade,mix(1.,tr,uFade)); }
`

export const RING_VERT = /* glsl */`${LOGV_P} out vec3 vP; void main(){ vP=position; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; ${LOGV} }`
export const RING_FRAG = /* glsl */`
precision highp float; precision highp int; ${LOGF_P}
in vec3 vP; layout(location=0) out highp vec4 fragColor; uniform vec3 uCam,uPlanet; uniform float uPix,uTime,uOb;
${NOISE}${COLOR}${LIGHT}
void main(){ ${LOGF}
  float r=length(vP.xy); if(r<uRing.x||r>uRing.y) discard; vec3 V=uCam-vP; float dist=length(V); V/=dist;
  float px=uPix*dist/max(abs(V.z),.05);
  float f=0.,fr=900.,am=.5; for(int i=0;i<4;i++){ float w=smoothstep(.5,.12,px*fr); f+=am*noise(vec3(r*fr,float(i)*7.,3.))*w; fr*=3.1; am*=.75; }
  float grain=1.+f*.9;
  // 近看时显现单个冰块聚团
  if(px<.00025){ vec2 q=vP.xy*3800.; float g=noise(vec3(q,1.))+.6*noise(vec3(q*2.7,4.)); grain*=1.+g*.9*smoothstep(.00025,.00005,px); }
  // 细环窄于像素：在像素覆盖的半径范围内分别计算 5 处的亮度和透过率再平均，避免断成虚线
  float dr=min(fwidth(r)*1.5,.12), lod=log2(max(dr*.2/(uRing.y-uRing.x)*4096.,1.)); vec3 c=vec3(0); float mv=max(abs(V.z),.03), Tr=0.; vec4 t5[5]; for(int j=0;j<5;j++) t5[j]=textureLod(tRing,vec2((r+dr*(float(j)-2.)*.2-uRing.x)/(uRing.y-uRing.x),.5),lod);
  for(int i=0;i<uLN;i++){ vec3 L=uLDir[i]; float ml=max(abs(L.z),.02); vec3 P=vec3(vP.xy,0.);
    // 行星在环上的影子（椭球）
    vec3 pp=vec3(P.xy,0.), l2=normalize(vec3(L.xy,L.z/(1.-uOb))); float b=dot(pp,l2); float h=dot(pp,pp)-b*b; float sh=b>0.?1.:smoothstep(.992,1.008,sqrt(max(h,0.))); 
    float nu=dot(-V,L); bool same=sign(V.z)==sign(L.z); vec3 pl=uPlanet*luma(uLCol[i])*.02, el=uLCol[i]*sh*eclipse(P,i)*1.5;
    for(int j=0;j<5;j++){ float tau=max(t5[j].a*uRing.z*3.2*grain,0.), e=exp(-tau); float q=ml-mv; q=abs(q)<1e-3?1e-3:q;
      float lit=same?ml/(ml+mv)*(1.-exp(-tau*(1./ml+1./mv))):ml/abs(q)*abs(exp(-tau/ml)-exp(-tau/mv));
      float ms=ml*(1.-e)*(same?.30:.30*exp(-tau*.55)); // 冰粒之间的多次散射（近似）
      float hg=.5+.35*nu*nu+2.6*pow(max(nu,0.),10.)*e+.55*pow(max(-nu,0.),18.); c+=t5[j].rgb*(el*(lit*hg+ms)+pl*(1.-e))*.2; } }
  for(int j=0;j<5;j++) Tr+=exp(-max(t5[j].a*uRing.z*3.2*grain,0.)/mv)*.2;
  fragColor=vec4(c,Tr); }
`
