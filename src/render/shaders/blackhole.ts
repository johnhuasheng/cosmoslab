import { KERR_GLSL } from '../kerr'
import { COLOR, NOISE } from './lib'

/**
 * 黑洞分两步绘制。
 *  1. BH_TRACE：以较低分辨率逐步积分光线，输出盘的发光、透过率和光线最终方向。
 *  2. BH_FRAG：在全分辨率合成。背景按插值后的光线方向重新采样，因此星空和天体保持清晰；外围弱偏折用解析式。
 *  - 光线：克尔时空零测地线（见 ../kerr.ts），中点法逐步积分。自旋为 0 时即史瓦西黑洞。
 *    光子环、阴影的不对称形状、盘的上下弯曲像和帧拖曳都由积分得到。
 *  - 盘：内缘取最内稳定圆轨道，频移按克尔时空赤道圆轨道的公式计算。
 *  - 盘内湍流、厚度、温度与亮度分布、喷流：视觉近似，不是磁流体求解。
 */
const HEAD = /* glsl */`
precision highp float; precision highp int; in vec2 vUv; uniform vec3 uR,uU,uF; uniform vec2 uTan; uniform vec3 uPos; uniform vec3 uAx,uAy,uAz; uniform float uOut;
/** 弱场区的解析偏折。返回 1 表示光线不进入积分区，e 为最终方向（盘坐标系） */
bool weak(vec3 x,vec3 d,float R,out float al,out vec3 toC,out float b,out float s0,out float D){ b=length(cross(x,d)); s0=-dot(x,d); D=length(x); toC=normalize(-(x+d*s0)+1e-6); al=0.;
  // 近拱点在盘外的光线不必逐步积分；用守恒碰撞参数的三阶展开，与精确积分在交界处相差不到 0.01 弧度
  if(b>min(R,uOut+.7)||(D>R&&s0<0.)){ float c=max(b,.5)/sqrt(max(1.-1./D,.05)), k=1.+s0/sqrt(s0*s0+b*b); al=min(k/c*(1.+1.4726216/c+2.6666667/(c*c)),.5); return true; } return false; }
`
const TRACE = HEAD + /* glsl */`
/** 光线从半径 r 到无穷远扫过的方位角（一阶），c 为守恒碰撞参数。与 kerr.ts 的 exitDeflection 同式 */
float sweep(float c,float r){ float u=min(c*c/(r*r),.98); return asin(sqrt(u))-((2.-u)/sqrt(1.-u)-2.)/(2.*max(c,.5)); }
uniform float uTime,uIn,uBright,uTemp,uSpin,uDens,uJet,uSteps;
${NOISE}${COLOR}${KERR_GLSL}
/** T0 为到达此处的透过率：几乎看不见的样本不计算湍流 */
vec4 disk(vec3 p,float L,float T0,out float dn){ float r=sqrt(max(dot(p.xy,p.xy)-uSpin*uSpin*.25,.01)); dn=0.; if(r<uIn*.92||r>uOut) return vec4(0); float H=.028*r+.012; float zz=p.z/H; if(abs(zz)>2.4) return vec4(0);
  float edge=smoothstep(uIn*.94,uIn*1.12,r)*smoothstep(uOut,uOut*.55,r); if(edge<.002) return vec4(0); float ph=atan(p.y,p.x); float sa=uSpin*.5; float om=.70710678/(pow(r,1.5)+sa*.70710678); float P=70.; float ts=uTime*2.6;
  float vz=exp(-zz*zz)*edge; float n=0.; if(vz*T0>.025) for(int k=0;k<2;k++){ float f=fract(ts/P+float(k)*.5); float w=1.-abs(f*2.-1.); if(w<.02) continue; float a=ph-om*(f-.5)*P; vec2 c=vec2(cos(a),sin(a)); float seed=floor(ts/P+float(k)*.5)*7.3+float(k)*31.;
    float s=fbm(vec3(c*r*.62,r*2.4+seed),4)*1.25+fbm(vec3(c*r*1.9,r*7.5+seed+p.z*3.),3)*.75; n+=w*s; }
  float d=clamp(.50+n*1.5,0.,2.2); d*=d; float gap=.75+.25*sin(r*5.1+n*2.); dn=vz*d*gap*uDens;
  // 引力红移与多普勒因子（克尔赤道圆轨道）
  float ut=1./sqrt(max(1.-1./r+2.*om*sa/r-om*om*(r*r+sa*sa+sa*sa/r),.01)); float g=clamp(1./(ut*(1.+om*L)),.02,3.);
  float ref=mix(uIn,3.,.7); float x=min(ref*.86/r,1.); float T=uTemp*pow(x,.75)*pow(max(1.-sqrt(x)*.92,.02),.25)*1.75; float Tg=T*mix(1.,g,.85); float I=min(pow(ref/r,1.75),2.2)*pow(g,2.7);
  return vec4(blackbody(Tg)*I*(.35+.65*smoothstep(1500.,5200.,Tg)+.10)*uBright,1.); }
/** 逐步积分一条光线。o：盘的发光与透过率；oDir：最终方向与是否逃逸 */
void traceRay(vec2 q,out vec4 o,out vec4 oDir){
  vec3 dw=normalize(uF+uR*q.x*uTan.x+uU*q.y*uTan.y);
  mat3 M=mat3(uAx,uAy,uAz); vec3 x=-(uPos*M), d=dw*M; // 盘坐标系，单位 r_s
  float R=max(uOut*1.12,14.),al,b,s0,D; vec3 toC;
  if(weak(x,d,R,al,toC,b,s0,D)){ o=vec4(0,0,0,1); oDir=vec4(M*normalize(d*cos(al)+toC*sin(al)),1.); return; }
  if(D>R){ float c=b/sqrt(1.-1./D); vec3 er=x/D, et=normalize(d-er*dot(er,d)+1e-7); // 直接求出光线进入计算球面的位置和方向
    float ph=sweep(c,R)-sweep(c,D), sn=min(c/R,.99); vec3 e2=er*cos(ph)+et*sin(ph), t2=et*cos(ph)-er*sin(ph); x=e2*R; d=normalize(t2*sn-e2*sqrt(1.-sn*sn)); }
  float ka=-uSpin*.5; vec3 p=kLaunch(x,d,ka,b/max(length(cross(x,d)),1e-4)/sqrt(max(1.-1./D,.05))); /* 碰撞参数取相机处的值 */ float L=x.x*p.y-x.y*p.x; vec3 col=vec3(0); float T=1.; bool hit=false; float rh=.5+sqrt(max(.25-ka*ka,0.));
  float jit=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  for(float i=0.;i<uSteps;i++){ float r=kR(x,ka); if(r<rh*1.015){ hit=true; break; } if(r>R*1.02&&dot(x,d)>0.) break; if(T<.04){ T=0.; break; }
    float rho=length(x.xy); float dt=clamp(.10*(r-.55*rh),.012,3.);
    if(uBright>0.&&rho<uOut*1.05&&rho>uIn*.7){ float H=.028*rho+.012; float az=abs(x.z); dt=min(dt,max(H*.75,az*.55)); }
    vec3 v,F,v2,F2; kDeriv(x,p,ka,v,F); kDeriv(x+v*dt*.5,p+F*dt*.5,ka,v2,F2); vec3 y=x+v2*dt; p+=F2*dt; d=v2;
    vec3 mid=mix(x,y,.5+(jit-.5)*.5); // 只抖动取样位置，不改变光线路径
    if(uBright>0.){ float dn; vec4 e=disk(mid,L,T,dn); if(dn>0.){ float tau=dn*dt*length(d)/(.028*length(mid.xy)+.012)*1.05; float A=1.-exp(-tau); col+=T*e.rgb*A*1.5; T*=1.-A*.96; } }
    if(uJet>0.){ float az=abs(mid.z); float wd=.22+.085*az; float jr=length(mid.xy)/wd; if(jr<2.6&&az>.8){ float n=.6+.9*fbm(vec3(mid.xy/wd*1.2,az*.55-uTime*2.2),4); float e=exp(-jr*jr*1.6)*n*exp(-az/(R*.42))*smoothstep(.8,2.2,az); float sh=.35+.65*exp(-pow(jr-1.,2.)*5.); float be=dot(normalize(d),vec3(0,0,-sign(mid.z))); col+=T*mix(vec3(.45,.62,1.),vec3(.92,.90,1.),exp(-jr*jr*3.))*e*sh*dt*.16*uJet*(1.+.9*be); } }
    x=y; }
  if(!hit){ float r=length(x); if(r<2.2&&dot(x,d)<0.) hit=true; else d=kExit(x,p,ka); }
  if(!hit){ float b2=length(cross(x,d)); float u2=min(b2*b2/dot(x,x),.97); float al=((2.-u2)/sqrt(1.-u2)-2.)/(2.*max(b2,.5)); // kExit 的方向已含守恒碰撞参数，这里只补停止半径以外剩余的一阶偏折
    vec3 tc=normalize(-x+d*dot(x,d)+1e-6); d=normalize(d-tc*min(al,.3)); /* 守恒碰撞参数给出的局部方向比最终方向更偏向黑洞，所以是减 */ }
  o=vec4(max(col,0.),hit?0.:T); oDir=vec4(M*d,hit?0.:1.); }
`
export const BH_TRACE = TRACE + /* glsl */`layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; void main(){ traceRay(vUv*2.-1.,o0,o1); }`
export const BH_FRAG = TRACE + /* glsl */`
out vec4 o; uniform sampler2D tScene,tDepth,tCol,tDir; uniform samplerCube tSky; uniform vec2 uRes,uFull; uniform float uDist,uLogFC,uSkyGain,uSkyTexel,uRefine;
/** 背景：画面内取已渲染场景，画面外取星空立方体贴图；按光线方向的屏幕变化率选择采样范围，避免星点断成虚线 */
vec3 bg(vec3 d,vec3 dx,vec3 dy){ float fx=length(dx),fy=length(dy); float lod=log2(max(max(min(fx,fy),max(fx,fy)*.35)*uSkyTexel,1.)); vec3 sky=textureLod(tSky,d,lod).rgb*uSkyGain; float z=dot(d,uF); if(z<=.01) return sky;
  vec2 p=vec2(dot(d,uR),dot(d,uU))/(z*uTan); float k=smoothstep(1.,.93,max(abs(p.x),abs(p.y))); if(k<=0.) return sky; vec2 u=p*.5+.5;
  vec3 g=fx>fy?dx:dy; vec2 e=vec2(dot(g,uR),dot(g,uU))/(z*uTan)*.5; float l=length(e*uFull); vec3 s; if(l<1.3) s=textureLod(tScene,u,0.).rgb; else { e*=min(l,24.)/l; s=vec3(0); for(int i=0;i<6;i++) s+=min(textureLod(tScene,u+e*((float(i)+.5)/6.-.5),0.).rgb,vec3(40.)); s/=6.; } return mix(sky,s,k); }
/** 双三次放大，并限制在邻近像素范围内以避免振铃 */
vec3 upCol(vec2 st,vec3 lo,vec3 hi){ vec2 t=st+.5, c=floor(t-.5)+.5, f=t-c; vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f); vec2 w12=w1+w2,p0=(c-1.)/uRes,p3=(c+2.)/uRes,p12=(c+w2/w12)/uRes;
  vec4 s=textureLod(tCol,vec2(p12.x,p0.y),0.)*w12.x*w0.y+textureLod(tCol,vec2(p0.x,p12.y),0.)*w0.x*w12.y+textureLod(tCol,p12,0.)*w12.x*w12.y+textureLod(tCol,vec2(p3.x,p12.y),0.)*w3.x*w12.y+textureLod(tCol,vec2(p12.x,p3.y),0.)*w12.x*w3.y; float W=w12.x*w0.y+w0.x*w12.y+w12.x*w12.y+w3.x*w12.y+w12.x*w3.y; return clamp(s.rgb/W,lo,hi); }
void main(){
  vec2 q=vUv*2.-1.; vec3 dw=normalize(uF+uR*q.x*uTan.x+uU*q.y*uTan.y); vec3 org=textureLod(tScene,vUv,0.).rgb; float dep=textureLod(tDepth,vUv,0.).r; float w=exp2(dep*2./uLogFC)-1.;
  mat3 M=mat3(uAx,uAy,uAz); vec3 x=-(uPos*M), d=dw*M, toC; float R=max(uOut*1.12,14.),al,b,s0,D; bool far=weak(x,d,R,al,toC,b,s0,D);
  vec3 dir=M*normalize(d*cos(al)+toC*sin(al)), col=vec3(0); float T=1.;
  if(!far){ vec2 st=vUv*uRes-.5; ivec2 i0=ivec2(floor(st)), mx=ivec2(uRes)-1; vec2 f=st-floor(st); vec3 e=vec3(0),near=vec3(0),lo=vec3(1e9),hi=vec3(0); float bw=0.,sw=0.,mt=0.; T=0.; vec4 dd[4];
    for(int k=0;k<4;k++){ ivec2 o2=ivec2(k&1,k>>1), c=clamp(i0+o2,ivec2(0),mx); float ww=(o2.x==1?f.x:1.-f.x)*(o2.y==1?f.y:1.-f.y); vec4 a=texelFetch(tCol,c,0), g=texelFetch(tDir,c,0); dd[k]=g; lo=min(lo,a.rgb); hi=max(hi,a.rgb); T+=ww*a.a; mt=max(mt,a.a); e+=ww*g.w*g.xyz; sw+=ww*g.w; if(ww*g.w>bw){ bw=ww*g.w; near=g.xyz; } }
    col=upCol(st,lo,hi); if(bw>0.){ e=normalize(e); float s=1.; for(int k=0;k<4;k++) if(dd[k].w>.5) s=min(s,dot(dd[k].xyz,near)); dir=s>.9?e:near; } else dir=dw;
    // 光子环、阴影边缘等细于低分辨率像素的结构：只对这些像素在全分辨率重新积分
    float hl=luma(hi); bool edge=(hl>.12&&luma(lo)<hl*.3)||(mt>.05&&bw>0.&&((sw>.001&&sw<.999)||dot(dir,near)<.985));
    if(edge&&uRefine>.5&&uRes.x<uFull.x-1.&&!(dep<.9999&&w<uDist*.985)){ vec4 a,g; traceRay(q,a,g); col=a.rgb; T=a.a; if(g.w>.5) dir=g.xyz; } }
  vec3 dx=dFdx(dir), dy=dFdy(dir);
  if((dep<.9999&&w<uDist*.985)||(far&&al*1200.<.25)){ o=vec4(org,1.); return; }
  if(T>.002) col+=T*bg(dir,dx,dy); o=vec4(max(col,0.),1.); }
`
