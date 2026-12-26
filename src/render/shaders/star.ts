import { COLOR, LOGF, LOGF_P, LOGV, LOGV_P, NOISE } from './lib'

export const STAR_VERT = /* glsl */`${LOGV_P} out vec3 vO; void main(){ vO=position; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; ${LOGV} }`
/** 光球：米粒组织、超米粒、黑子（本影/半影）、耀斑带、临边昏暗 */
export const STAR_FRAG = /* glsl */`
precision highp float; precision highp int; ${LOGF_P}
in vec3 vO; layout(location=0) out highp vec4 fragColor; uniform vec3 uCam; uniform float uTime,uT,uPix,uAct,uGran,uGain,uSeed;
${NOISE}${COLOR}
float cells(vec3 p){ vec3 fl=floor(p); ivec3 c=ivec3(fl); vec3 r=p-fl; float a=9.,b=9.; for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ ivec3 g=ivec3(x,y,z); vec3 e=vec3(g)+h33(c+g)-r; float d=dot(e,e); if(d<a){b=a;a=d;}else if(d<b)b=d; } return sqrt(b)-sqrt(a); }
void main(){ ${LOGF}
  vec3 n=normalize(vO), V=normalize(uCam-n); float mu=max(dot(n,V),0.); float px=uPix*length(uCam-n)/max(mu,.15); float t=uTime*.02;
  vec3 w=vec3(noise(n*5.+t),noise(n*5.+9.-t),noise(n*5.+21.+t))*.13; vec3 q=n+w*.35;
  // 对流：多尺度流动
  float big=fbm(q*4.+vec3(0,0,t*1.2),5); float mid=fbm(q*15.+vec3(t*2.2,0,-t),5); float g=0.;
  float f1=smoothstep(.45,.10,px*uGran*2.); if(f1>0.) g+=(smoothstep(.0,.42,cells(q*uGran*2.+vec3(0,t*2.5,0)))-.55)*.42*f1;
  float f2=smoothstep(.45,.10,px*uGran*7.); if(f2>0.) g+=(smoothstep(.0,.40,cells(q*uGran*7.+vec3(t*5.,0,0)))-.55)*.34*f2;
  // 黑子：中低纬度活动带
  float lat=abs(n.z); float belt=smoothstep(.62,.42,lat)*smoothstep(.05,.14,lat); float sp=fbm(n*4.6+uSeed+vec3(t*.10),5)+.16*noise(n*27.+uSeed); float s=(sp-.265)*belt*uAct; float pen=smoothstep(.0,.040,s), umb=smoothstep(.040,.095,s);
  float fil=.5+.5*noise(vec3(n*70.)+w*30.);
  float fac=smoothstep(.10,.28,fbm(n*6.+uSeed*.7+t*.2,5))*belt*uAct*pow(1.-mu,.8);
  float T=uT*(1.+.060*big+.075*mid+.10*g); T*=mix(1.,.86+.05*fil,pen); T*=mix(1.,.70,umb); T*=1.+fac*.10;
  float I=pow(T/uT,5.2); // 可见光波段对温度的敏感度
  // 三色临边昏暗：边缘偏红
  vec3 ld=vec3(1.)-vec3(.46,.60,.76)*(1.-mu)-vec3(.06,.08,.08)*(1.-mu)*(1.-mu);
  float fl=pow(max(0.,noise(vec3(n*2.6+uSeed+vec3(t*1.1)))-.28),2.)*belt*smoothstep(.05,.28,fbm(n*21.+t*7.,4)+.12)*uAct*16.;
  float Tc=T*mix(.60,1.,smoothstep(6500.,11000.,uT)); vec3 c=blackbody(Tc)*I*ld; c=mix(c,c*vec3(1.05,.86,.62),clamp(.55-mid*1.1-g*.8,0.,1.)*.42*step(uT,8500.)); c+=vec3(1.,.82,.62)*fl;
  fragColor=vec4(c*uGain,1.); }
`
/** 日冕与日珥：面向相机的四边形内做体积积分，所有结构是三维方向的函数，会随视角产生视差 */
export const CORONA_VERT = /* glsl */`${LOGV_P} out vec3 vP; uniform float uSize; uniform vec3 uRight,uUp; void main(){ vP=(uRight*position.x+uUp*position.y)*uSize; vec4 mv=modelViewMatrix*vec4(vP,1.); gl_Position=projectionMatrix*mv; ${LOGV} }`
export const CORONA_FRAG = /* glsl */`
precision highp float; precision highp int; ${LOGF_P}
in vec3 vP; layout(location=0) out highp vec4 fragColor; uniform vec3 uCam; uniform float uTime,uT,uSize,uAct,uGain,uSteps,uSeed;
${NOISE}${COLOR}
void main(){ ${LOGF}
  vec3 d=normalize(vP-uCam); float b=dot(uCam,d); vec3 pc=uCam-d*b; float rp=length(pc); if(rp<.90) discard; float ph=rp<1.?1.:0.;
  float Rm=uSize*.98; float hh=Rm*Rm-rp*rp; if(hh<=0.) discard; float hs=sqrt(hh); float t0=max(-b-hs,0.), t1=-b+hs; if(ph>0.) t1=min(t1,-b-sqrt(max(1.-rp*rp,0.))); if(t1<=t0) discard;
  float t=uTime*.02; vec3 c=vec3(0); vec3 cc=mix(blackbody(uT*.85),vec3(1.),.35); float j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));
  // 沿视线以最近点为中心加密
  float tc=clamp(-b,t0,t1); float N=uSteps;
  for(float i=0.;i<N;i++){ float x=((i+j)/N)*2.-1.; float w=1.7*max(rp-1.,.0)+.22; float s=x*x*x*3.6+x*.7; float tt=tc+s*w; float dt=(10.8*x*x+.7)*w*2./N; if(tt<t0||tt>t1) continue; vec3 p=uCam+d*tt; float r=length(p); vec3 n=p/r; float h=r-1.; if(h<0.) continue;
    float st=.55+.75*fbm(n*2.6+uSeed+vec3(t*.05),3); float ray=.45+1.1*pow(max(0.,.5+.5*noise(n*9.+uSeed+vec3(0,0,r*.25-t*.3))),2.); float hole=smoothstep(1.,.72,abs(n.z)); st*=mix(.35,1.,hole);
    float e=(.040*pow(r,-9.)*3.+.018*pow(r,-3.6))*st*ray*uAct; c+=cc*e*dt;
    // 日珥：磁拱状低温等离子体
    if(h<.24){ float m=noise(n*4.2+uSeed*1.3+vec3(t*.04)); float sheet=exp(-pow(m/.05,2.)); float act=smoothstep(.10,.40,noise(n*2.4+uSeed*2.+vec3(t*.08))); float th=.035+.16*max(0.,noise(n*6.+3.)+.35); float arch=smoothstep(th,th*.45,h)*smoothstep(-.004,.02,h); vec3 q=vec3(n*26.)+vec3(0,0,h*30.-t*2.); float fi=pow(1.-abs(noise(q+noise(q*.7)*1.5)),3.); c+=vec3(1.,.30,.17)*sheet*act*arch*fi*uAct*5.5*dt; }
  }
  // 色球层薄边
  c+=vec3(1.,.36,.22)*exp(-max(rp-1.,0.)*160.)*.35*uAct*(1.-ph)*(.6+.6*noise(normalize(pc)*40.+t));
  float ed=smoothstep(uSize*.95,uSize*.35,rp); fragColor=vec4(c*uGain*ed,1.); }
`
