/** 公共 GLSL。所有噪声使用整数哈希，跨显卡结果一致。 */
export const NOISE = /* glsl */`
uvec3 h33u(uvec3 v){ v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return v; }
vec3 h33(ivec3 p){ return vec3(h33u(uvec3(p)))*(1.0/4294967295.0); }
float h13(ivec3 p){ return float(h33u(uvec3(p)).x)*(1.0/4294967295.0); }
float gdot(ivec3 i, vec3 f){ uint h=h33u(uvec3(i)).x>>28u; float u=h<8u?f.x:f.y; float v=h<4u?f.y:(h==12u||h==14u?f.x:f.z); return ((h&1u)==0u?u:-u)+((h&2u)==0u?v:-v); }
float noise(vec3 x){ vec3 fl=floor(x); ivec3 i=ivec3(fl); vec3 f=x-fl, u=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(gdot(i,f),gdot(i+ivec3(1,0,0),f-vec3(1,0,0)),u.x),mix(gdot(i+ivec3(0,1,0),f-vec3(0,1,0)),gdot(i+ivec3(1,1,0),f-vec3(1,1,0)),u.x),u.y),
             mix(mix(gdot(i+ivec3(0,0,1),f-vec3(0,0,1)),gdot(i+ivec3(1,0,1),f-vec3(1,0,1)),u.x),mix(gdot(i+ivec3(0,1,1),f-vec3(0,1,1)),gdot(i+ivec3(1,1,1),f-vec3(1,1,1)),u.x),u.y),u.z); }
const mat3 ROT=mat3(0.,.8,.6,-.8,.36,-.48,-.6,-.48,.64);
float fbm(vec3 p,int o){ float a=.5,s=0.; for(int i=0;i<o;i++){ s+=a*noise(p); p=ROT*p*2.03; a*=.5; } return s; }
float ridged(vec3 p,int o){ float a=.5,s=0.,w=1.; for(int i=0;i<o;i++){ float n=1.-abs(noise(p)); n*=n; s+=a*n*w; w=clamp(n*1.6,0.,1.); p=ROT*p*2.07; a*=.5; } return s; }
vec3 curl(vec3 p){ const float e=.02; vec3 a=vec3(noise(p),noise(p+31.7),noise(p+57.3));
  vec3 dx=vec3(noise(p+vec3(e,0,0)),noise(p+vec3(e,0,0)+31.7),noise(p+vec3(e,0,0)+57.3))-a;
  vec3 dy=vec3(noise(p+vec3(0,e,0)),noise(p+vec3(0,e,0)+31.7),noise(p+vec3(0,e,0)+57.3))-a;
  vec3 dz=vec3(noise(p+vec3(0,0,e)),noise(p+vec3(0,0,e)+31.7),noise(p+vec3(0,0,e)+57.3))-a;
  return vec3(dy.z-dz.y,dz.x-dx.z,dx.y-dy.x)/e; }
`
export const COLOR = /* glsl */`
#ifndef PI
#define PI 3.14159265359
#endif
/** 黑体色度（线性 sRGB，亮度归一），1000–40000K 近似 */
vec3 blackbody(float T){ float t=clamp(T,900.,45000.)/100.; vec3 c;
  c.r=t<=66.?1.:clamp(1.292936*pow(t-60.,-.1332047),0.,1.);
  c.g=t<=66.?clamp(.3900816*log(t)-.6318414,0.,1.):clamp(1.1298909*pow(t-60.,-.0755148),0.,1.);
  c.b=t>=66.?1.:(t<=19.?0.:clamp(.5432068*log(t-10.)-1.1962540,0.,1.));
  c=pow(c,vec3(2.2)); return c/max(dot(c,vec3(.2126,.7152,.0722)),.05); }
float luma(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
`
/** 对数深度：所有自定义材质都要包含 */
export const LOGV_P = '\n#include <common>\n#include <logdepthbuf_pars_vertex>\n'
export const LOGV = '\n#include <logdepthbuf_vertex>\n'
export const LOGF_P = '\n#include <common>\n#include <logdepthbuf_pars_fragment>\n'
export const LOGF = '\n#include <logdepthbuf_fragment>\n'
