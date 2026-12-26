import { COLOR, NOISE } from './lib'

export const BAKE_VERT = /* glsl */`out vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`
const DIR = /* glsl */`
vec3 dirOf(vec2 uv){ float lo=(uv.x-.5)*6.28318530718, la=(uv.y-.5)*3.14159265359; return vec3(cos(la)*cos(lo),cos(la)*sin(lo),sin(la)); }
`
/** 第一遍：高度、云量、遮罩（岩质天体） */
export const ROCK_HEIGHT = /* glsl */`
precision highp float; precision highp int; in vec2 vUv; out vec4 o;
uniform float uSeed,uCraters,uOcean,uClouds,uLava,uIce,uTime; uniform int uOct;
${NOISE}${DIR}
/** 陨石坑：三维元胞，坑底、坑缘、溅射毯 */
float craters(vec3 p,float dens){ float h=0.,a=1.; float f=2.2;
  for(int k=0;k<8;k++){ vec3 q=p*f+float(k)*17.3+uSeed; vec3 fl=floor(q); ivec3 c=ivec3(fl); vec3 r=q-fl; float best=0.;
    for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ ivec3 g=ivec3(x,y,z); vec3 rnd=h33(c+g); float pr=h13(c+g+ivec3(91,7,13)); if(pr>dens) continue;
      float R=.12+.33*rnd.z*rnd.z; float d=length(vec3(g)+.2+.6*rnd-r)/R; if(d>2.2) continue;
      float bowl=d<1.?(d*d*1.15-1.)*.9:0.; float rim=exp(-pow((d-1.)*4.5,2.))*.38; float ej=d>1.?exp(-(d-1.)*3.)*.12:0.; float fl2=max(bowl,-.62);
      best+=(fl2+rim+ej)*R; }
    h+=best*a; f*=2.05; a*=.52; }
  return h; }
void main(){ vec3 d=dirOf(vUv), p=d*1.6+uSeed*3.17;
  vec3 w=vec3(fbm(p*1.3+5.,4),fbm(p*1.3+19.,4),fbm(p*1.3+43.,4));
  float cont=fbm(p+w*1.1,uOct); float mount=ridged(p*2.6+w*.8+7.,uOct); float fine=fbm(p*9.+3.,uOct);
  float h=cont*.9+(mount-.45)*.42*smoothstep(-.15,.25,cont)+fine*.10;
  float mask=0.;
  if(uOcean>0.){ float lvl=mix(-.42,.42,uOcean); h=h-lvl; mask=smoothstep(.004,-.004,h); if(h<0.) h*=.25; }
  if(uCraters>0.) h+=craters(d*1.7,clamp(uCraters,0.,1.)*.75)*.62*(uOcean>0.?.2:1.);
  if(uLava>0.){ float cr=ridged(p*2.1+w*1.6,5); float net=smoothstep(.62,.93,cr)*1.0+smoothstep(.35,-.35,cont+.25-uLava*.6)*1.2; mask=clamp(net*(.5+uLava),0.,1.); h-=mask*.12; }
  if(uIce>.8){ float cr=ridged(p*3.2+w*2.2,7); h+=-smoothstep(.72,.95,cr)*.10; mask=max(mask,smoothstep(.7,.97,cr)*.8); }
  float cl=0.;
  if(uClouds>0.){ vec3 q=d*1.5+uSeed; float lat=d.z;
    // 沿涡旋场反向平流，得到气旋与锋面纹理
    for(int i=0;i<18;i++){ vec3 v=curl(q*1.35+2.)*.55+curl(q*3.1+9.)*.22; v+=cross(vec3(0,0,1),d)*sin(lat*9.+1.)*.35; q-=v*.026; }
    float band=.55+.45*cos(lat*7.5)*(.6+.4*cos(lat*3.)); float n=fbm(q*2.4,uOct)*1.15+fbm(q*vec3(7.,7.,9.)+3.,6)*.45;
    cl=smoothstep(.34-uClouds*.52,.62-uClouds*.30,n*.9+.12*band); cl*=.75+.45*fbm(q*22.,4); }
  o=vec4(h,mask,fine,clamp(cl,0.,1.)); }
`
/** 第二遍：由高度求法线并着色 */
export const ROCK_COLOR = /* glsl */`
precision highp float; in vec2 vUv; layout(location=0) out vec4 oC; layout(location=1) out vec4 oN;
uniform sampler2D tH; uniform vec2 uPx; uniform vec3 uC0,uC1,uC2; uniform float uSeed,uOcean,uIce,uLava,uCraters,uHasIceMask;
${NOISE}${DIR}
float H(vec2 u){ return texture(tH,vec2(fract(u.x),clamp(u.y,uPx.y*.5,1.-uPx.y*.5))).x; }
void main(){ vec3 d=dirOf(vUv); vec4 t=texture(tH,vUv); float cl=max(cos((vUv.y-.5)*3.14159265),.04);
  float hx=(H(vUv+vec2(uPx.x,0))-H(vUv-vec2(uPx.x,0)))/(2.*uPx.x*6.2832*cl), hy=(H(vUv+vec2(0,uPx.y))-H(vUv-vec2(0,uPx.y)))/(2.*uPx.y*3.14159);
  float polar=smoothstep(1.,.985,abs(d.z)); vec2 s=vec2(hx,hy)*.16*polar; float sea=uOcean>0.?t.y:0.; s*=1.-sea;
  vec3 n=normalize(vec3(-s,1.)); float h=t.x, slope=length(s);
  vec3 p=d*2.+uSeed; float v=fbm(p*3.+11.,6)*.8+h*1.3;
  vec3 c=mix(uC0,uC1,smoothstep(-.35,.15,v)); c=mix(c,uC2,smoothstep(.12,.62,v)); c*=1.+t.z*.55; c=mix(c,uC0*.8,smoothstep(.25,1.1,slope)*.5);
  float a=0.; float lat=abs(d.z);
  if(uOcean>0.){ float dry=fbm(p*1.7+30.,5); float trop=1.-smoothstep(.1,.45,lat); vec3 green=mix(vec3(.075,.13,.035),vec3(.14,.17,.07),smoothstep(.2,.7,lat));
    vec3 land=mix(green,c,smoothstep(-.12,.22,dry+h*.5-trop*.08)); land=mix(land,uC2*.9,smoothstep(.42,.75,h)); vec3 deep=vec3(.006,.022,.06), shal=vec3(.02,.12,.17); vec3 water=mix(shal,deep,smoothstep(0.,-.035,h));
    c=mix(land,water,sea); a=sea; }
  if(uIce>0.){ float e=1.-uIce*.42+fbm(d*7.+uSeed,5)*.14; float ice=uIce>.8?1.:smoothstep(e,e+.035,lat); if(uIce>.8){ c=mix(mix(uC1,uC2,smoothstep(-.3,.4,v)),uC0*.75,t.y*.75); } else { c=mix(c,vec3(.86,.89,.92),ice*(1.-.25*slope)); a*=1.-ice*.8; } }
  if(uLava>0.){ a=t.y; c*=1.-.6*t.y; }
  oC=vec4(sqrt(clamp(c,0.,1.)),a); oN=vec4(n.xy*.5+.5,clamp(h*.5+.5,0.,1.),t.w); }
`
/** 气态行星：把条带颜色沿纬向急流 + 旋度噪声 + 风暴涡旋反向平流 */
export const GAS = /* glsl */`
precision highp float; precision highp int; in vec2 vUv; layout(location=0) out vec4 oC; layout(location=1) out vec4 oN;
uniform float uSeed,uContrast,uTurb,uSteps; uniform sampler2D tPal; uniform int uStormN; uniform vec4 uStorm[16]; uniform vec3 uSpotCol; uniform float uSpot;
${NOISE}${DIR}
vec3 stormVel(vec3 q){ vec3 v=vec3(0); for(int i=0;i<uStormN;i++){ vec3 c=uStorm[i].xyz; float R=abs(uStorm[i].w); vec3 e=q-c; e.z*=1.75; float r=length(e)/R; if(r<3.2) v+=sign(uStorm[i].w)*cross(c,e)/R*exp(-pow(r-.55,2.)*2.2)*1.25; } return v; }
void main(){ vec3 d=dirOf(vUv), q=d; float dt=.030/uSteps*42.;
  for(float i=0.;i<uSteps;i++){ float lat=asin(clamp(q.z,-1.,1.));
    float jet=sin(lat*21.+uSeed)*.55+sin(lat*37.+uSeed*2.)*.25; float shear=.35+.65*abs(cos(lat*21.+uSeed));
    vec3 e=vec3(-q.y,q.x,0.); vec3 v=e*jet*.9;
    v+=(curl(q*6.+uSeed)*.052+curl(q*14.+uSeed*1.7)*.050+curl(q*34.+uSeed*.7)*.030)*uTurb*shear*(1.-.35*smoothstep(.6,1.1,abs(lat)));
    v+=stormVel(q)*1.3; v-=q*dot(q,v); q=normalize(q-v*dt); }
  float lat=asin(clamp(q.z,-1.,1.)); vec3 s=vec3(q.xy*2.2,q.z*13.)+uSeed;
  float w=fbm(s,6)*.016+fbm(q*vec3(24,24,60)+uSeed,5)*.008*uTurb;
  vec3 c=texture(tPal,vec2(clamp(lat/3.14159265+.5+w,0.,1.),.5)).rgb;
  float f=fbm(q*vec3(7.,7.,46.)+uSeed,7)*.8+fbm(q*vec3(38.,38.,95.),5)*.35;
  c*=1.+f*.55*uContrast; c=mix(c,c*vec3(1.09,.97,.83),smoothstep(.0,.5,f)*uContrast*.7);
  float pol=smoothstep(.95,1.35,abs(lat)); c=mix(c,vec3(luma3(c))*vec3(.80,.84,.92),pol*.55*uContrast);
  for(int i=0;i<uStormN;i++){ vec3 e=q-uStorm[i].xyz; e.z*=1.75; float r=length(e)/abs(uStorm[i].w); if(i==0&&uSpot>0.){ float m=smoothstep(1.02,.62,r); float sw=fbm(q*46.+uSeed,5); c=mix(c,uSpotCol*(1.+sw*.7)*(1.-.18*smoothstep(.45,.0,r)),m*.92); c=mix(c,c*1.28+.04,smoothstep(.22,.0,abs(r-1.22))*.55); } else if(r<1.2) c=mix(c,uStorm[i].w<0.?vec3(.93,.90,.84):c*.62,smoothstep(1.05,.45,r)*(uStorm[i].w<0.?.8:.55)*min(1.,uContrast*1.4)); }
  oC=vec4(sqrt(clamp(c,0.,1.)),0.); oN=vec4(.5,.5,clamp(luma3(c),0.,1.),0.); }
`.replace(NOISE, NOISE + 'float luma3(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }\n')

export const SKY = /* glsl */`
precision highp float; precision highp int; in vec2 vUv; out vec4 o; uniform mat3 uFace; uniform vec3 uGC,uGN; uniform float uNebula;
${NOISE}${COLOR}
void main(){ vec3 d=normalize(uFace*vec3(vUv*2.-1.,1.)); vec3 gx=uGC, gz=uGN, gy=cross(gz,gx);
  vec3 g=vec3(dot(d,gx),dot(d,gy),dot(d,gz)); float b=asin(clamp(g.z,-1.,1.)), l=atan(g.y,g.x);
  float cl=cos(l), bul=exp(-(pow(l/.42,2.)+pow(b/.19,2.)));
  vec3 q=g*3.; vec3 w=vec3(fbm(q*1.1+4.,5),fbm(q*1.1+17.,5),fbm(q*1.1+29.,5));
  float wid=.105+.05*cl+.02*fbm(q*2.,4); float band=exp(-pow(abs(b+.012*sin(l*2.))/wid,1.45));
  float clumps=.55+.9*(fbm(q*3.2+w*1.3,8)+.35); float dens=band*(.30+.42*smoothstep(-1.,1.,cl))*clumps+bul*.95;
  // 尘埃带：沿银道面的脊状暗云，向银心方向分裂（大裂隙）
  float du=ridged(q*2.3+w*1.7+8.,8); float rift=exp(-pow((b-.018*sin(l*3.+1.))/(.045+.028*cl),2.)); float dust=smoothstep(.36,.80,du*.85+rift*.40)*exp(-pow(b/(.13+.05*cl),2.));
  vec3 warm=vec3(1.,.80,.58), cool=vec3(.72,.82,1.); vec3 c=mix(cool,warm,clamp(bul*1.2+.35+.35*cl,0.,1.))*dens;
  c*=mix(vec3(1.),vec3(.10,.065,.045),dust*.93); 
  // 电离氢区与反射星云
  float hii=smoothstep(.30,.62,fbm(q*4.6+w*2.+60.,7)+.10*band)*band; c+=vec3(.95,.22,.26)*hii*.16*(1.-dust*.6);
  float ref=smoothstep(.34,.7,fbm(q*3.3+w*1.4+90.,7))*band; c+=vec3(.20,.36,.85)*ref*.10;
  // 高银纬暗弱卷云 + 可调艺术星云
  float ci=pow(max(0.,fbm(g*2.2+w*1.2+12.,7)+.12),2.); c+=vec3(.42,.5,.72)*ci*.035;
  if(uNebula>0.){ vec3 z=g*1.5+uNebula*0.+40.; vec3 k=vec3(fbm(z,5),fbm(z+9.,5),fbm(z+21.,5)); float n=fbm(z*1.4+k*2.6,9); float m=smoothstep(-.02,.65,n); float r=ridged(z*2.4+k*2.,8); vec3 col=mix(vec3(.10,.22,.52),vec3(.72,.20,.24),smoothstep(-.3,.35,k.x+k.y*.6)); col=mix(col,vec3(.85,.62,.42),smoothstep(.45,.85,m)*.6); c+=col*m*m*(.35+.9*r)*uNebula*.42*mix(1.,.25,dust); }
  o=vec4(max(c,0.)*.060+vec3(.00022,.00025,.00034),1.); }
`
