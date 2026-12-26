import { COLOR, NOISE } from './lib'

/**
 * 立体星云。
 *  - NEB_DENS：把气体与尘埃的密度烘焙成三维纹理（分形噪声 + 恒星吹出的空腔 + 指向恒星的尘柱）
 *  - NEB_SHADOW：从每个体素向每颗亮星步进，得到该处能看到的星光比例。遮挡形成真实的光柱与阴影
 *  - NEB_MARCH：低分辨率视线积分，逐步累加散射光、电离气体的发光和尘埃的消光
 *  - NEB_HIST：镜头平稳时每帧只积分四分之一的像素，其余像素按云的平均距离从上一帧重投影
 *  - NEB_COMP：放大并与场景合成；尘埃对蓝光的消光更强，透过尘埃的星光会变红
 * 气体形状和发光公式是视觉近似，没有求解流体与辐射转移方程；光的遮挡、平方反比衰减和消光是逐点计算的。
 */
const H = 'precision highp float; precision highp int; precision highp sampler3D; in vec2 vUv;\n'
export const NEB_DENS = H + /* glsl */`out vec4 o; uniform float uZ,uSeed; uniform vec3 uOpen; ${NOISE}
void main(){ vec3 p=vec3(vUv,uZ)*2.-1.; vec3 S=vec3(uSeed*7.31,uSeed*3.17,-uSeed*5.77); vec3 w=p*1.5+S;
  vec3 wp=.20*vec3(noise(w),noise(w+19.1),noise(w+47.7))+.09*vec3(noise(w*2.9+3.),noise(w*2.9+23.),noise(w*2.9+53.)); vec3 q=p+wp;
  float r=length(p); vec3 d=p/max(r,1e-4); float n=fbm(q*2.3+S,8), n2=fbm(q*1.25-S*.7,6), g=ridged(q*1.8+S*1.3,7);
  // 恒星诞生在分子云边缘：一侧是厚实的云壁，另一侧敞开
  float side=dot(q,uOpen), wall=smoothstep(.10,-.20,side+.62*n2+.22*n), env=1.-smoothstep(.50,.92,r+.55*n2+.18*n);
  float cav=.31+.13*fbm(d*1.5+S,4), bowl=smoothstep(cav-.015,cav+.05,r+.17*n);
  float v=wall*bowl*(.16+1.05*smoothstep(-.10,.32,n)+.35*smoothstep(.72,1.05,g));
  v+=bowl*.16*smoothstep(.70,1.02,g)*smoothstep(-.28,.22,n)*(1.-.5*wall);
  // 尘柱：迎向恒星的致密团块挡住了身后的气体，留下长长的柱体
  vec3 qp=p+wp*.42+.034*vec3(noise(p*9.+S),noise(p*9.+S+7.),noise(p*9.+S+13.));
  for(int i=0;i<7;i++){ vec3 h=h33(ivec3(i,int(uSeed),5))*2.-1., k=h33(ivec3(i,int(uSeed),9)); vec3 b=normalize(-uOpen*.95+h*.95); vec3 tip=b*(.20+.17*k.x), ax=normalize(b+(k.zyx-.5)*.5); vec3 e=qp-tip; float s1=dot(e,ax), l=length(e-ax*s1);
    float wd=mix(.55,1.25,k.y)*(.020+.10*pow(clamp(s1/.60,0.,1.),.85))*(1.+.8*noise(vec3(s1*11.,float(i)*3.,S.x))+1.1*fbm(qp*7.+S,4)); v=max(v,1.45*smoothstep(wd,wd*.45,l+.05*n*wd)*smoothstep(-.012,.012,s1)*smoothstep(.75,.45,s1)); }
  v=v*env+(1.-smoothstep(.45,.98,r+.3*n2))*(.005+.012*smoothstep(-.3,.4,n));
  o=vec4(sqrt(clamp(v*.55,0.,1.)),clamp(.5+fbm(q*1.2-S,4),0.,1.),0.,1.); }`
/** 可平铺的细节噪声，用来在近处补充烘焙纹理分辨不出的结构 */
export const NEB_DETAIL = H + /* glsl */`out vec4 o; uniform float uZ; ${NOISE}
float pd(ivec3 i,vec3 f,int m){ i=ivec3((i.x%m+m)%m,(i.y%m+m)%m,(i.z%m+m)%m); return gdot(i+91,f); }
float pn(vec3 x,int m){ vec3 fl=floor(x); ivec3 i=ivec3(fl); vec3 f=x-fl,u=f*f*f*(f*(f*6.-15.)+10.); float r=0.; for(int k=0;k<8;k++){ ivec3 c=ivec3(k&1,(k>>1)&1,(k>>2)&1); vec3 w=mix(1.-u,u,vec3(c)); r+=w.x*w.y*w.z*pd(i+c,f-vec3(c),m); } return r; }
void main(){ vec3 p=vec3(vUv,uZ); float s=0.,a=.5; int m=4; for(int k=0;k<4;k++){ s+=a*(1.-2.*abs(pn(p*float(m),m))); a*=.55; m*=2; } o=vec4(clamp(s*.75+.1,0.,1.)); }`
const FIELD = /* glsl */`
uniform sampler3D tDens; uniform float uSigma;
float dens0(vec3 p){ float d=textureLod(tDens,p*.5+.5,0.).r; return d*d*1.8; }
`
export const NEB_SHADOW = H + FIELD + /* glsl */`out vec4 o; uniform float uZ; uniform vec4 uStar[4];
void main(){ vec3 p=vec3(vUv,uZ)*2.-1.; vec4 T=vec4(0); for(int i=0;i<4;i++){ if(uStar[i].w<=0.) continue; vec3 d=uStar[i].xyz-p; float L=length(d), t=0.; for(int k=0;k<40;k++){ float s=(float(k)+.5)/40.; t+=dens0(p+d*s); } T[i]=exp(-t*L/40.*uSigma); } o=sqrt(T); }`
export const NEB_MARCH = H + FIELD + COLOR + /* glsl */`layout(location=0) out vec4 o; layout(location=1) out vec4 oD; uniform vec4 uGrid; uniform vec2 uSize; uniform float uSeq; uniform sampler3D tShadow,tDetail; uniform sampler2D tDepth; uniform vec4 uStar[4]; uniform vec3 uStarC[4];
uniform mat3 uRot; uniform vec2 uTan; uniform vec3 uCam; uniform float uInvR,uLogFC,uSteps,uGain,uGlow;
float hg(float c,float g){ return (1.-g*g)/pow(1.+g*g-2.*g*c,1.5); }
void main(){ vec2 id=floor(gl_FragCoord.xy)*uGrid.z+uGrid.xy, uv=uGrid.z>1.?(id+.5)/uSize:vUv; vec3 rd=vec3((uv*2.-1.)*uTan,-1.); float zl=length(rd); rd=normalize(uRot*rd); o=vec4(0,0,0,1); oD=vec4(1.,0,0,1);
  // 与单位球求交
  float b=dot(uCam,rd), c=dot(uCam,uCam)-1., h=b*b-c; if(h<=0.) return; h=sqrt(h); float t0=max(-b-h,0.), t1=-b+h; if(t1<=0.) return;
  float dep=textureLod(tDepth,uv,0.).r; if(dep<.9999){ float w=(exp2(dep*2./uLogFC)-1.)*zl*uInvR; t1=min(t1,w); if(t1<=t0) return; }
  float ins=c<0.?1.7:1., L=t1-t0, j=fract(52.9829189*fract(dot(id,vec2(.06711056,.00583715)))+uSeq*.61803399), T=1., pv=t0, ws=0., wd=0.; vec3 C=vec3(0); oD.x=t0+.5*L;
  float N=clamp(uSteps*(.35+.65*L/1.6),16.,uSteps);
  for(float i=0.;i<N;i++){ float s=(i+1.)/N, te=t0+L*pow(s,ins), dt=te-pv, t=pv+dt*j; pv=te; vec3 p=uCam+rd*t, u=p*.5+.5;
    vec4 tx=textureLod(tDens,u,0.); float n=tx.r*tx.r*1.8; if(n<.004) continue;
    bool thin=n<.03; // 稀薄处看不出细节和自阴影，跳过这部分取样
    if(!thin){ float e=textureLod(tDetail,p*2.3,0.).r*.60+textureLod(tDetail,p*6.1+.37,0.).r*.40, er=(1.-e)*.78*smoothstep(.03,.10,n); n=max((n-er*min(1.,.25+n*.5))/(1.-er*.45),n*.06)*(.55+.9*e); }
    vec4 S=textureLod(tShadow,u,0.); S*=S; vec3 E=vec3(0); float U=0.;
    // 光照体积分辨率有限，朝主星再取两点，补上小尺度的自阴影
    if(!thin){ vec3 l0=normalize(uStar[0].xyz-p); S*=exp(-uSigma*(dens0(p+l0*.010)*.012+dens0(p+l0*.030)*.024)*1.1); }
    for(int k=0;k<4;k++){ if(uStar[k].w<=0.) continue; vec3 d=uStar[k].xyz-p; float d2=dot(d,d)+.0012; float q=uStar[k].w/d2; float t1=S[k]; vec3 tr=vec3(mix(sqrt(t1),t1,.6),t1,t1*mix(1.,t1,.33)); E+=uStarC[k]*tr*q*(.55*hg(dot(rd,-d)/sqrt(d2),.45)+.45); U+=q*S[k]; }
    float x=U/(U+n*7.+.6), front=x*(1.-x)*4.;
    // 电离氢的红光、内侧双电离氧的青光、电离边界上硫和氮的暖光
    float o3=smoothstep(.9,7.5,U)*mix(.35,1.5,tx.g)*(1.-.85*smoothstep(.06,.38,n));
    vec3 em=(mix(vec3(1.,.21,.21),vec3(.20,.62,.66),clamp(o3,0.,.92))*x+vec3(1.,.46,.18)*front*.60)*n*(.035+n)/(1.+5.*n*n)*(.22+.9*min(U*.16,2.2))*uGlow*8.5;
    em+=vec3(.13,.62,.66)*o3*n*(1.-smoothstep(.02,.22,n))*uGlow*.62;
    vec3 sc=E*n*vec3(.72,.84,1.)*.050*smoothstep(.0,.14,n+.004);
    vec3 amb=vec3(.020,.024,.036)*n;
    float a=n*uSigma, tt=exp(-a*dt); C+=T*(em+sc+amb)*uGain*(1.-tt)/max(a,1e-4)*4.1; float w=T*(1.-tt); ws+=w; wd+=w*t; T*=tt; if(T<.004){ T=0.; break; } }
  o=vec4(C,T); if(ws>1e-3) oD.x=wd/ws; }`
/** tNew 为本帧积分的四分之一像素，uOff 是它在 2×2 小块中的位置 */
export const NEB_HIST = H + /* glsl */`layout(location=0) out vec4 o; layout(location=1) out vec4 oD; uniform sampler2D tNew,tNewD,tOld; uniform mat3 uRot,uPrevRot; uniform vec2 uTan,uPrevTan,uOff,uSize; uniform vec3 uMove; uniform float uKeep;
void main(){ vec2 px=floor(gl_FragCoord.xy); ivec2 q=ivec2(px)/2, m=textureSize(tNew,0)-1; bool hit=all(equal(px-vec2(q*2),uOff));
  // 本像素周围四个新样本：既用于补空，也限定历史颜色的范围，避免拖影
  vec2 g=(px-uOff)*.5; ivec2 g0=ivec2(floor(g)); vec2 f=g-vec2(g0); vec4 lo=vec4(1e9), hi=vec4(-1e9), av=vec4(0); float D=0.;
  for(int k=0;k<4;k++){ ivec2 c=ivec2(k&1,k>>1), p=clamp(g0+c,ivec2(0),m); vec4 s=texelFetch(tNew,p,0); vec2 w2=mix(1.-f,f,vec2(c)); float w=w2.x*w2.y; av+=s*w; D+=texelFetch(tNewD,p,0).x*w; lo=min(lo,s); hi=max(hi,s); }
  for(int k=0;k<4;k++){ ivec2 p=clamp(q+ivec2(k==0?-1:k==1?1:0,k==2?-1:k==3?1:0),ivec2(0),m); vec4 s=texelFetch(tNew,p,0); lo=min(lo,s); hi=max(hi,s); }
  vec4 cur=hit?texelFetch(tNew,min(q,m),0):av; o=cur; oD=vec4(D,0,0,1); if(uKeep<=0.) return;
  vec3 rd=normalize(uRot*vec3(((px+.5)/uSize*2.-1.)*uTan,-1.)), v=(rd*D+uMove)*uPrevRot; if(v.z>-1e-5) return; vec2 u=v.xy/-v.z/uPrevTan*.5+.5; if(any(lessThan(u,vec2(0)))||any(greaterThan(u,vec2(1)))) return;
  // 镜头不动时按像素取回，避免反复插值变糊
  vec2 t=u*uSize-.5; vec4 h=all(lessThan(abs(t-px),vec2(.02)))?texelFetch(tOld,ivec2(px),0):textureLod(tOld,u,0.); vec4 pad=(hi-lo)*.25+.002; h=clamp(h,lo-pad,hi+pad);
  o=mix(h,cur,hit?.3:.04); }`
export const NEB_COMP = H + /* glsl */`out vec4 o; uniform sampler2D tScene,tLow; uniform vec2 uPx;
void main(){ vec4 n=textureLod(tLow,vUv,0.)*.6; for(int i=0;i<9;i++) n+=textureLod(tLow,vUv+vec2(i%3-1,i/3-1)*uPx,0.); n/=9.6; vec3 s=textureLod(tScene,vUv,0.).rgb; o=vec4(s*pow(vec3(max(n.a,0.)),vec3(.78,1.,1.3))+n.rgb,1.); }`
/** 恒星光点穿过尘埃时的减弱，在顶点着色器里沿视线积分 */
export const NEB_EXT = /* glsl */`
uniform highp sampler3D tDens; uniform float uSigma,uInvR; uniform vec3 uCam;
vec3 nebExt(vec3 v){ if(uSigma<=0.) return vec3(1); vec3 d=v*uInvR; float L=length(d), t=0.; for(int k=0;k<32;k++){ vec3 p=uCam+d*((float(k)+.5)/32.); if(dot(p,p)<1.){ float n=textureLod(tDens,p*.5+.5,0.).r; t+=n*n*1.8; } } return exp(-t*L/32.*uSigma*vec3(.78,1.,1.3)); }
`
