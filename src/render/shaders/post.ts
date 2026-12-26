import { COLOR, NOISE } from './lib'
const H = 'precision highp float; precision highp int; in vec2 vUv; out vec4 o;\n'
export const DOWN = H + /* glsl */`uniform sampler2D t; uniform vec2 px; uniform float first; ${COLOR}
vec3 s(vec2 d){ return min(textureLod(t,vUv+d*px,0.).rgb,vec3(400.)); } float w(vec3 c){ return first>.5?1./(1.+luma(c)):1.; }
void main(){ vec3 a=s(vec2(-2,2)),b=s(vec2(0,2)),c=s(vec2(2,2)),d=s(vec2(-2,0)),e=s(vec2(0)),f=s(vec2(2,0)),g=s(vec2(-2,-2)),h=s(vec2(0,-2)),i=s(vec2(2,-2)),j=s(vec2(-1,1)),k=s(vec2(1,1)),l=s(vec2(-1,-1)),m=s(vec2(1,-1));
 vec3 q0=(j+k+l+m)*.25,q1=(a+b+d+e)*.25,q2=(b+c+e+f)*.25,q3=(d+e+g+h)*.25,q4=(e+f+h+i)*.25; float w0=.5*w(q0),w1=.125*w(q1),w2=.125*w(q2),w3=.125*w(q3),w4=.125*w(q4);
 o=vec4(max((q0*w0+q1*w1+q2*w2+q3*w3+q4*w4)/(w0+w1+w2+w3+w4),0.),1.); }`
export const UP = H + /* glsl */`uniform sampler2D t,b; uniform vec2 px; uniform float k; vec3 s(vec2 d){ return textureLod(t,vUv+d*px,0.).rgb; }
void main(){ vec3 c=s(vec2(0))*4.+(s(vec2(-1,0))+s(vec2(1,0))+s(vec2(0,-1))+s(vec2(0,1)))*2.+s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1)); o=vec4(mix(textureLod(b,vUv,0.).rgb,c/16.,k),1.); }`
/** 自动曝光：只统计有内容的像素，避免纯黑太空把曝光推得过高 */
export const EXPO = H + /* glsl */`uniform sampler2D t,p; uniform float dt,ev,lo,hi,instant; ${COLOR}
void main(){ float s=0.,w=0.,mx=0.; for(int y=0;y<14;y++)for(int x=0;x<24;x++){ vec2 u=(vec2(x,y)+.5)/vec2(24,14); float l=luma(textureLod(t,u,0.).rgb); float k=smoothstep(.004,.05,l)*(1.-.45*length(u-.5)); s+=log2(l+1e-4)*k; w+=k; mx=max(mx,l); }
 float cover=w/336.; float avg=w>.01?exp2(s/w):.18; float e=clamp(mix(.35,.17,smoothstep(.7,2.5,avg))/max(avg,1e-3),lo,hi); e=mix(1.,e,smoothstep(.0,.10,cover)); e*=ev; float q=texture(p,vec2(.5)).r; if(instant>.5||!(q>0.)) q=e; o=vec4(exp2(mix(log2(q),log2(e),1.-exp(-dt*(e<q?2.6:1.1)))),avg,cover,1.); }`
export const DOF = H + /* glsl */`uniform sampler2D t,d; uniform float fc,focus,ap,mx,N; uniform vec2 px; float z(vec2 u){ return exp2(textureLod(d,u,0.).r*2./fc)-1.; } float coc(float w){ return clamp(ap*(1.-focus/max(w,1e-6)),-1.,1.)*mx; }
void main(){ float c0=coc(z(vUv)); vec3 s=textureLod(t,vUv,0.).rgb; float W=1.; float R=mx; for(float i=1.;i<N;i++){ float r=sqrt(i/N)*R, a=i*2.39996323; vec2 u=vUv+vec2(cos(a),sin(a))*r*px; float c=coc(z(u)); float k=c<0.?abs(c):min(abs(c),max(abs(c0),0.)+.5); float w=smoothstep(r-1.,r+1.,k); vec3 q=min(textureLod(t,u,0.).rgb,60.); s+=q*w; W+=w; } o=vec4(s/W,1.); }`
export const MBLUR = H + /* glsl */`uniform sampler2D t,d; uniform float fc,amt,N; uniform vec2 tn; uniform mat3 rot; uniform vec3 mv; 
void main(){ float dep=textureLod(d,vUv,0.).r; float w=exp2(dep*2./fc)-1.; vec2 q=vUv*2.-1.; vec3 p=vec3(q*tn,-1.)*min(w,1e9); vec3 v=rot*(p+(dep>.9999?vec3(0):mv)); vec2 u=v.z<0.?(v.xy/-v.z/tn)*.5+.5:vUv; vec2 e=(u-vUv)*amt; float l=length(e); if(l>.06) e*=.06/l; if(l<.0004){ o=textureLod(t,vUv,0.); return; } vec3 s=vec3(0); float j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))); for(float i=0.;i<N;i++) s+=textureLod(t,vUv+e*((i+j)/N-.5),0.).rgb; o=vec4(s/N,1.); }`
/** 合成：曝光 → 泛光 → AgX 色调映射 → 调色 → 暗角/颗粒/抖动 */
export const FINAL = H + /* glsl */`uniform sampler2D t,b,x; uniform float bloom,vig,grain,time,sat,contrast,fade; uniform vec2 res; ${COLOR}
vec3 agx(vec3 v){ const mat3 A=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104);
 v=A*v; v=clamp((log2(max(v,1e-10))+12.47393)/(4.026069+12.47393),0.,1.); vec3 x2=v*v,x4=x2*x2; return 15.5*x4*x2-40.14*x4*v+31.96*x4-6.868*x2*v+.4298*x2+.1191*v-.00232; }
vec3 agxE(vec3 v){ const mat3 I=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116); return pow(max(I*v,0.),vec3(2.2)); }
void main(){ float e=texture(x,vec2(.5)).r; vec3 c=textureLod(t,vUv,0.).rgb; c=mix(c,textureLod(b,vUv,0.).rgb,bloom); c*=e; vec2 q=vUv-.5; c*=mix(1.,smoothstep(.95,.25,length(q*vec2(1.,.82))),vig);
 c=agx(c); float l=luma(c); c=l+(c-l)*sat; c=pow(max(c,0.),vec3(contrast)); c=agxE(c); c=pow(clamp(c,0.,1.),vec3(1./2.2)); float n=fract(sin(dot(gl_FragCoord.xy+fract(time)*vec2(37.,91.),vec2(12.9898,78.233)))*43758.5453); float n2=fract(sin(dot(gl_FragCoord.yx+fract(time)*vec2(17.,53.),vec2(39.346,11.135)))*43758.5453); c+=(n+n2-1.)*(grain*(1.-l)*.9+1./255.); o=vec4(c*fade,1.); }`
export const FXAA = H + /* glsl */`uniform sampler2D t; uniform vec2 px; float L(vec3 c){ return dot(c,vec3(.299,.587,.114)); }
void main(){ vec3 m=textureLod(t,vUv,0.).rgb; float a=L(textureLod(t,vUv+px*vec2(-1,-1),0.).rgb),b=L(textureLod(t,vUv+px*vec2(1,-1),0.).rgb),c=L(textureLod(t,vUv+px*vec2(-1,1),0.).rgb),d=L(textureLod(t,vUv+px*vec2(1,1),0.).rgb),e=L(m); float lo=min(e,min(min(a,b),min(c,d))),hi=max(e,max(max(a,b),max(c,d))); if(hi-lo<max(.03,hi*.10)){ o=vec4(m,1.); return; }
 vec2 g=vec2(-((a+b)-(c+d)),(a+c)-(b+d)); float r=max((a+b+c+d)*.03125,.0078125),k=1./(min(abs(g.x),abs(g.y))+r); g=clamp(g*k,-8.,8.)*px; vec3 A=.5*(textureLod(t,vUv+g*(1./3.-.5),0.).rgb+textureLod(t,vUv+g*(2./3.-.5),0.).rgb); vec3 B=A*.5+.25*(textureLod(t,vUv-g*.5,0.).rgb+textureLod(t,vUv+g*.5,0.).rgb); float l=L(B); o=vec4(l<lo||l>hi?A:B,1.); }`
export const COPY = H + 'uniform sampler2D t; void main(){ o=textureLod(t,vUv,0.); }'
void NOISE
