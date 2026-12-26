import * as THREE from 'three'
import { mulberry, randDir } from '../physics/collision'
import type { D3 } from './camera'
import type { Engine } from './engine'
import { Pass, u } from './gl'
import type { Quality } from './quality'
import { LOGF, LOGF_P, LOGV, LOGV_P, NOISE } from './shaders/lib'

export type GalaxyType = 'spiral' | 'barred' | 'elliptical' | 'irregular'
export interface GalaxyDef { type: GalaxyType; mass: number; rd: number; pos: D3; vel: D3; axis: D3; arms: number; pitch: number; share: number; hue: number }
export interface GalaxyScene { name: string; galaxies: GalaxyDef[]; note: string; dist: number }
/** 星系存档：粒子状态从显存读回 */
export interface GalaxyState { tex: number; pos: Float32Array; vel: Float32Array; core: { p: D3; v: D3 }[]; time: number; phase: number; armFade: number; merged: boolean; history: { t: number; d: number }[] }
/** 单位：kpc、Myr、M☉ */
export const GK = 4.30091e-6 * (1.02271e-3) ** 2
const KMS = 1.02271e-3
const base = (o: Partial<GalaxyDef>): GalaxyDef => ({ type: 'spiral', mass: 1.1e12, rd: 3.2, pos: [0, 0, 0], vel: [0, 0, 0], axis: [0, 0, 1], arms: 2, pitch: 0.27, share: 1, hue: 0, ...o })
const N3 = (v: D3): D3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l] }
export const GALAXY_SCENES: Record<string, GalaxyScene> = {
  spiral: { name: '旋涡星系', galaxies: [base({})], dist: 34, note: '两条主旋臂由旋转的密度波势维持。蓝色年轻恒星与粉色电离氢区集中在旋臂内侧，尘埃带位于旋臂前缘。' },
  barred: { name: '棒旋星系', galaxies: [base({ type: 'barred', pitch: 0.24 })], dist: 34, note: '中央棒是旋转的四极势，棒的两端衔接旋臂。银河系就是这种类型。' },
  elliptical: { name: '椭圆星系', galaxies: [base({ type: 'elliptical', mass: 2.4e12, rd: 4 })], dist: 38, note: '以年老的红色恒星为主，几乎没有气体和新恒星形成；恒星轨道方向随机，由速度弥散支撑。' },
  irregular: { name: '不规则星系', galaxies: [base({ type: 'irregular', mass: 6e10, rd: 1.5, arms: 1 })], dist: 15, note: '类似大麦哲伦云，结构不对称，恒星形成活跃。' },
  collision: { name: '双星系碰撞', galaxies: [
    base({ pos: [-26, -9, 2], vel: [105 * KMS, 38 * KMS, 0], axis: N3([0.25, 0.2, 0.95]), share: 0.55 }),
    base({ pos: [26, 9, -2], vel: [-105 * KMS, -38 * KMS, 0], axis: N3([-0.55, 0.45, 0.7]), mass: 9e11, rd: 2.8, share: 0.45, hue: 1, type: 'barred' })], dist: 95, note: '两个星系以接近抛物线的轨道相遇。潮汐力拉出长长的潮汐尾与星桥，动力学摩擦使两个核心最终并合。' },
}

const GRAV = /* glsl */`
uniform int uN; uniform vec4 uP[2]; uniform vec4 uAx[2]; uniform vec4 uXx[2]; uniform vec4 uShape[2]; uniform float uGK,uT;
/** 盘(Miyamoto-Nagai) + 核球(Plummer) + 暗晕(Plummer) + 旋转密度波/棒 */
vec3 acc(vec3 p,float gid){ vec3 A=vec3(0); for(int i=0;i<uN;i++){ vec3 d=p-uP[i].xyz; float M=uP[i].w, rd=uShape[i].x; vec3 ax=uAx[i].xyz; float z=dot(d,ax); vec3 rv=d-ax*z; float r2=dot(d,d);
  float s=sqrt(z*z+.09*rd*rd*.1), q=rd*1.05+s; float md=M*.055, k=uGK*md*pow(dot(rv,rv)+q*q,-1.5); A-=k*(rv+ax*z*q/s);
  float hb=.22*rd; A-=d*uGK*M*.014*pow(r2+hb*hb,-1.5); float hh=4.6*rd; A-=d*uGK*M*.93*pow(r2+hh*hh,-1.5);
  float amp=uShape[i].y; if(amp>0.&&abs(gid-float(i))<.5){ float R=length(rv)+1e-4; vec3 X=uXx[i].xyz, Y=cross(ax,X); float th=atan(dot(rv,Y),dot(rv,X)); float m=uAx[i].w, bar=uXx[i].w; float g=uShape[i].z; float sp=smoothstep(.35*rd,1.3*rd,R)*exp(-R/(3.6*rd)), br=bar*exp(-pow(R/(1.15*rd),4.)); float v2=uGK*M*.075/rd;
    float ph=m*(th-uShape[i].w*uT)+m*log(R/rd)/tan(g); vec3 er=rv/R, et=cross(ax,er); float F=amp*v2/R; A+=F*sp*(-m*sin(ph)*et*.5-(m/tan(g))*sin(ph)*er*.5);
    if(br>.001){ float p2=2.*(th-uShape[i].w*uT); A+=br*v2/R*amp*2.6*(-2.*sin(p2)*et-.6*cos(p2)*er); } } }
 return A; }
`
const SIM = /* glsl */`precision highp float; in vec2 vUv; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; uniform sampler2D tP,tV; uniform float uDt; ${GRAV}
void main(){ ivec2 c=ivec2(gl_FragCoord.xy); vec4 p=texelFetch(tP,c,0), v=texelFetch(tV,c,0); float g=floor(v.w); vec3 a=acc(p.xyz,g); vec3 vh=v.xyz+a*uDt*.5; vec3 x=p.xyz+vh*uDt; o0=vec4(x,p.w); o1=vec4(vh+acc(x,g)*uDt*.5,v.w); }`
const VERT = /* glsl */`${LOGV_P} precision highp sampler2D; uniform sampler2D tP,tV; uniform int uTex; uniform vec3 uCam; uniform float uSide,uK,uPx,uFoc,uMode,uKeep,uArmV; uniform vec4 uP[2]; uniform vec4 uAx[2]; uniform vec4 uXx[2]; uniform vec4 uShape[2]; uniform float uT,uHue[2]; out vec3 vC; out float vK; ${NOISE}
/** uMode：0 恒星与电离氢区（全分辨率）；1 尘埃消光；2 气体与未分辨恒星的弥散光。后两者是柔和的大光斑，抽取 uKeep 比例的粒子、按比例补偿亮度，画在低分辨率图层里 */
void main(){ ivec2 c=ivec2(gl_VertexID%uTex,gl_VertexID/uTex); vec4 p=texelFetch(tP,c,0); float vw=texelFetch(tV,c,0).w; int g=int(vw); float k=floor(p.w), r=fract(p.w), s=fract(vw); vec3 ax=uAx[g].xyz; vec3 rel=p.xyz-uP[g].xyz;
 bool dust=k>3.5&&k<4.5, gas=k>4.5, soft=uMode>.5; gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=1.; vC=vec3(0); vK=k; if((uMode>.5&&uMode<1.5)!=dust||(gas&&!soft)) return; bool halo=soft&&k<2.5; if(soft&&k>2.5&&k<3.5) return;
 if(soft&&float((gl_VertexID*61)%1000)>=uKeep*(halo?.8:1.)*1000.) return;
 float side=sign(dot(rel,ax))*sign(dot(uCam-uP[g].xyz,ax)); if(uSide!=0.&&side*uSide<0.) return;
 vec4 mv=viewMatrix*vec4(p.xyz-uCam,1.); float d=max(-mv.z,1e-3); vec4 gp=projectionMatrix*mv;
 float z=dot(rel,ax); vec3 rv=rel-ax*z; float R=length(rv), rd=uShape[g].x; vec3 X=uXx[g].xyz, Y=cross(ax,X); float th=atan(dot(rv,Y),dot(rv,X)), m=uAx[g].w; float ph=m*(th-uShape[g].w*uT)+m*log(max(R,.05)/rd)/tan(uShape[g].z); float amp=step(.001,uShape[g].y)*uArmV; float w=.5+.5*cos(ph+noise(rel*.9)*1.5); float arm=mix(1.,.10+1.9*pow(w,2.2),amp*smoothstep(.45*rd,1.25*rd,R)); float hue=uHue[g];
 float size=.06, L=1.; vec3 col;
 if(k<.5){ col=mix(vec3(1.,.62,.34),vec3(1.,.78,.54),s); L=.62*mix(1.,arm,.55); size=.05; }
 else if(k<1.5){ col=mix(vec3(.30,.52,1.),vec3(.62,.78,1.),s); L=2.1*arm*(s>.985?9.:1.); size=.045; }
 else if(k<2.5){ col=mix(vec3(1.,.60,.32),vec3(1.,.78,.52),s); L=.55; size=.05; }
 else if(k<3.5){ col=mix(vec3(1.,.20,.32),vec3(1.,.42,.50),s); L=11.*pow(w,4.)*mix(.35,1.,amp)*(.3+s); size=.16; }
 else if(k<4.5){ float da=mix(.35,pow(.5+.5*cos(ph+1.05+noise(rel*1.6)*2.0),3.)*1.9,amp*smoothstep(.3*rd,.9*rd,R)); L=da*(.55+.7*noise(rel*2.7)+.3); size=.34+.42*s; col=vec3(.42,.66,.92); }
 else { col=mix(vec3(.34,.50,1.),vec3(.95,.62,.62),smoothstep(.6,1.,s)); L=1.3*arm; size=.75+.8*s; }
 if(hue>.5) col=mix(col,col.bgr*vec3(.9,.95,1.05)*.0+col*vec3(1.08,.95,.86),.55);
 if(halo){ size=(k>1.5?.20+.22*R:.32+.045*R)*(.7+.6*s); L=min(L,3.)*.72/.8; } else if(k<2.5) L*=.34; if(soft) L/=uKeep;
 float px=size*uFoc/d; float mn=soft?2.:1.15*uPx; float sz=clamp(px,mn,soft?64.:(k>2.5?14.*uPx:2.1*uPx)); gl_PointSize=sz; gl_Position=gp;
 if(dust){ vC=col*clamp(L*uKeep,0.,1.4)/uKeep*uK*.30*min(1.,px/mn)*smoothstep(.15,1.2,d); }
 else { float area=soft?max(sz*sz,px*px)*.55:sz*sz; float f=L*uK*uFoc*uFoc/(d*d)/area; vC=col*(soft?f*smoothstep(.3,2.,d):min(f,k>2.5?.8:1.)); }
 vec4 mvPosition=mv; ${LOGV} }`
const FRAG = /* glsl */`precision highp float; ${LOGF_P} in vec3 vC; in float vK; out vec4 o; uniform float uMode; void main(){ ${LOGF} vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.) discard; float a=vK>2.5||uMode>.5?exp(-r*3.)*(1.-r):exp(-r*2.2); o=vec4(vC*a,1.); }`

export class GalaxyView {
  scene: GalaxyScene | null = null
  time = 0          // Myr
  rate = 30         // Myr / s
  count = 0
  separation: number[] = []; history: { t: number; d: number }[] = []
  dustAmount = 1
  private a!: THREE.WebGLRenderTarget; private b!: THREE.WebGLRenderTarget; private tex = 0
  private sim: Pass; private pts: THREE.Points; private mat: THREE.ShaderMaterial; private s3 = new THREE.Scene(); private g = new THREE.BufferGeometry()
  private core: { p: D3; v: D3 }[] = []
  private soft: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null
  private mix = new Pass(`precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D tS,tD,tG; void main(){ vec3 T=textureLod(tD,vUv,0.).rgb; o=vec4(textureLod(tS,vUv,0.).rgb*T+textureLod(tG,vUv,0.).rgb*mix(vec3(1.),T,.6),1.); }`, { tS: u(null), tD: u(null), tG: u(null) }, 'galaxyMix')
  private deep: Pass; private phase = 0; private gal: GalaxyDef[] = []
  merged = false; private armFade = 1
  constructor(private r: THREE.WebGLRenderer, private q: Quality) {
    const pot = () => ({ uN: u(1), uP: u([new THREE.Vector4(), new THREE.Vector4()]), uAx: u([new THREE.Vector4(0, 0, 1, 2), new THREE.Vector4(0, 0, 1, 2)]), uXx: u([new THREE.Vector4(1, 0, 0, 0), new THREE.Vector4(1, 0, 0, 0)]), uShape: u([new THREE.Vector4(), new THREE.Vector4()]), uGK: u(GK), uT: u(0) })
    this.sim = new Pass(SIM, { tP: u(null), tV: u(null), uDt: u(1), ...pot() }, 'galaxySim')
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, uniforms: { tP: u(null), tV: u(null), uTex: u(1), uCam: u(new THREE.Vector3()), uSide: u(0), uK: u(1), uPx: u(1), uFoc: u(1000), uMode: u(0), uKeep: u(1), uArmV: u(1), uHue: u([0, 0]), ...pot() } })
    this.pts = new THREE.Points(this.g, this.mat); this.pts.frustumCulled = false; this.s3.add(this.pts)
    this.deep = new Pass(`precision highp float; precision highp int; in vec2 vUv; out vec4 o; uniform mat3 uRot; uniform vec2 uTan; ${NOISE}
void main(){ vec3 d=normalize(uRot*vec3((vUv*2.-1.)*uTan,-1.)); vec3 c=vec3(.0006,.0007,.0010); for(int k=0;k<3;k++){ float f=k==0?14.:(k==1?31.:70.); vec3 q=d*f; vec3 fl=floor(q); for(int i=0;i<8;i++){ ivec3 g=ivec3(fl)+ivec3(i&1,(i>>1)&1,(i>>2)&1); vec3 h=h33(g+k*91); if(h.x>.24) continue; vec3 s=normalize((vec3(g)+h33(g+17)-.5)); vec3 e=(d-s)*f; vec3 ax=normalize(h33(g+5)-.5); float l=dot(e,ax); float rr=dot(e,e)+l*l*(3.+9.*h.y); float sz=.0022+.010*h.z*h.z; c+=mix(vec3(1.,.72,.48),vec3(.66,.80,1.),h.y)*exp(-sqrt(rr/sz)*2.2)*.055*(.2+h.z); } } o=vec4(c,1.); }`, { uRot: u(new THREE.Matrix3()), uTan: u(new THREE.Vector2()) })
  }
  setQuality(q: Quality) { this.q = q; if (this.scene) this.load(this.scene) }
  focus(_id: number): D3 | null { const c = this.core; if (!c.length) return [0, 0, 0]; let m = 0; const p: D3 = [0, 0, 0]; this.gal.forEach((g, i) => { m += g.mass; for (let k = 0; k < 3; k++) p[k] += g.mass * c[i].p[k] }); return [p[0] / m * 1e6, p[1] / m * 1e6, p[2] / m * 1e6] }
  focusRadius() { return 0.6e6 }

  private vc2(g: GalaxyDef, R: number) { // 圆轨道速度平方（盘面内）
    const rd = g.rd, M = g.mass, q = rd * 1.05 + Math.sqrt(0.009 * rd * rd), a = GK * M * (0.055 * (R * R + q * q) ** -1.5 + 0.014 * (R * R + (0.22 * rd) ** 2) ** -1.5 + 0.93 * (R * R + (4.6 * rd) ** 2) ** -1.5)
    return a * R * R
  }

  /** 异步读回显存中的粒子，不阻塞画面。两次读取在同一时刻发出，位置与速度对应同一步 */
  async save(): Promise<GalaxyState> {
    const T = this.tex, rd = (k: number) => { const o = new Float32Array(T * T * 4); return this.r.readRenderTargetPixelsAsync(this.a!, 0, 0, T, T, o, undefined, k).then(() => o) }
    const p = rd(0), v = rd(1), meta = { core: structuredClone(this.core), time: this.time, phase: this.phase, armFade: this.armFade, merged: this.merged, history: [...this.history] }
    return { tex: T, pos: await p, vel: await v, ...meta }
  }
  private upload(T: number, P: Float32Array, V: Float32Array) {
    this.a?.dispose(); this.b?.dispose()
    const mk = () => new THREE.WebGLRenderTarget(T, T, { count: 2, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false })
    this.a = mk(); this.b = mk()
    const tp = new THREE.DataTexture(P, T, T, THREE.RGBAFormat, THREE.FloatType), tv = new THREE.DataTexture(V, T, T, THREE.RGBAFormat, THREE.FloatType); tp.needsUpdate = tv.needsUpdate = true
    const init = new Pass('precision highp float; layout(location=0) out vec4 o0; layout(location=1) out vec4 o1; uniform sampler2D tP,tV; void main(){ ivec2 c=ivec2(gl_FragCoord.xy); o0=texelFetch(tP,c,0); o1=texelFetch(tV,c,0); }', { tP: u(tp), tV: u(tv) })
    init.render(this.r, this.a); this.r.setRenderTarget(null); tp.dispose(); tv.dispose(); init.mat.dispose()
    this.g.dispose(); this.g = new THREE.BufferGeometry(); this.g.setDrawRange(0, T * T); this.pts.geometry = this.g
    this.gal.forEach((g, k) => { this.mat.uniforms.uHue.value[k] = g.hue })
  }
  load(s: GalaxyScene, count = this.q.galaxy, saved?: GalaxyState) {
    this.scene = s; this.time = 0; this.phase = 0; this.history = []; this.merged = false; this.armFade = 1; this.gal = s.galaxies.map(g => ({ ...g })); this.core = this.gal.map(g => ({ p: [...g.pos] as D3, v: [...g.vel] as D3 }))
    if (saved) {
      this.tex = saved.tex; this.count = saved.tex ** 2; this.core = structuredClone(saved.core); this.upload(saved.tex, saved.pos, saved.vel)
      this.time = saved.time; this.phase = saved.phase; this.armFade = saved.armFade; this.merged = saved.merged; this.history = [...saved.history]; return
    }
    const T = (this.tex = Math.ceil(Math.sqrt(count))), N = (this.count = T * T), P = new Float32Array(N * 4), V = new Float32Array(N * 4), rng = mulberry(2024)
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(6.2832 * rng())
    const share = this.gal.reduce((a, g) => a + g.share, 0); let i = 0
    this.gal.forEach((g, gi) => {
      const n = gi === this.gal.length - 1 ? N - i : Math.round((N * g.share) / share), ax = N3(g.axis), X = N3(Math.abs(ax[2]) < 0.99 ? [ax[1], -ax[0], 0] : [1, 0, 0]), Y: D3 = [ax[1] * X[2] - ax[2] * X[1], ax[2] * X[0] - ax[0] * X[2], ax[0] * X[1] - ax[1] * X[0]]
      const disc = g.type !== 'elliptical', irr = g.type === 'irregular', clump = Array.from({ length: 26 }, () => [g.rd * 1.6 * Math.sqrt(rng()) * (0.4 + rng()), rng() * 6.28, 0.12 + rng() * 0.4])
      for (let k = 0; k < n; k++, i++) {
        const h = rng(); let kind: number, x = 0, y = 0, z = 0, vx = 0, vy = 0, vz = 0
        if (!disc) kind = 2; else if (irr) kind = h < 0.34 ? 0 : h < 0.74 ? 1 : h < 0.76 ? 3 : h < 0.80 ? 4 : h < 0.83 ? 5 : 0; else kind = h < 0.36 ? 0 : h < 0.68 ? 1 : h < 0.84 ? 2 : h < 0.852 ? 3 : h < 0.955 ? 4 : h < 0.975 ? 5 : 0
        if (kind === 2) {
          const as = disc ? g.rd * 0.20 : g.rd * 0.55; let q = rng() * 0.93; q = Math.sqrt(q); const r = Math.min((as * q) / (1 - q), g.rd * 9), d = randDir(rng), f = disc ? 0.72 : 0.74
          x = d[0] * r; y = d[1] * r * (disc ? 1 : 0.88); z = d[2] * r * f; const sg = Math.sqrt(this.vc2(g, r + 0.02)) * 0.56, c = Math.min(1, 1.35 * 1.6 / 1.0)
          vx = gauss() * sg * c * 0.75; vy = gauss() * sg * c * 0.75; vz = gauss() * sg * c * 0.62
          if (disc) { const vr = Math.sqrt(this.vc2(g, r + 0.02)) * 0.45, l = Math.hypot(x, y) + 1e-6; vx += (-y / l) * vr; vy += (x / l) * vr }
        } else {
          let R = 0; const sc = kind === 0 ? 1.05 : kind === 4 ? 1.05 : 1.2
          do { R = -g.rd * sc * Math.log(1 - rng() * 0.995) - (0) ; R = Math.sqrt(R * -g.rd * sc * Math.log(1 - rng() * 0.995)) * 1.32 } while (R > g.rd * 5.6 || (kind !== 0 && R < g.rd * (irr ? 0 : 0.42)))
          let th = rng() * 6.2832; if (irr && kind !== 0 && rng() < 0.75) { const c = clump[Math.floor(rng() * 26)]; const px = c[0] * Math.cos(c[1]) + gauss() * c[2] + g.rd * 0.4, py = c[0] * Math.sin(c[1]) + gauss() * c[2]; R = Math.hypot(px, py); th = Math.atan2(py, px) }
          const hz = (kind === 0 ? 0.085 : kind === 4 ? 0.022 : 0.032) * g.rd * (irr ? 2.6 : 1); x = R * Math.cos(th); y = R * Math.sin(th); z = hz * gauss()
          const v = Math.sqrt(this.vc2(g, R)), dv = v * (kind === 0 ? 0.12 : 0.045) * (irr ? 2 : 1), vt = v * (kind === 0 ? 0.985 : 1) + gauss() * dv * 0.7, vr = gauss() * dv
          vx = -Math.sin(th) * vt + Math.cos(th) * vr; vy = Math.cos(th) * vt + Math.sin(th) * vr; vz = gauss() * dv * 0.35
        }
        const o = i * 4
        for (let c = 0; c < 3; c++) { P[o + c] = g.pos[c] + X[c] * x + Y[c] * y + ax[c] * z; V[o + c] = g.vel[c] + X[c] * vx + Y[c] * vy + ax[c] * vz }
        P[o + 3] = kind + rng() * 0.999; V[o + 3] = gi + rng() * 0.999
      }
    })
    this.upload(T, P, V)
    // 让密度波响应充分发展后再展示
    if (this.gal.length === 1 && this.gal[0].type !== 'elliptical') for (let k = 0; k < 90; k++) this.step(1.6)
    this.time = 0
  }

  /** 星系核心：扩展质量分布的相互引力 + 动力学摩擦近似 */
  private stepCores(dt: number) {
    const c = this.core, g = this.gal; if (c.length < 2) return
    const acc = () => { const d = [0, 1, 2].map(k => c[1].p[k] - c[0].p[k]), r2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2, r = Math.sqrt(r2) + 1e-6; const e = 4.6 * (g[0].rd + g[1].rd) * 0.5; const f = GK * (r2 + e * e * 0.55) ** -1.5; const w = [0, 1, 2].map(k => c[1].v[k] - c[0].v[k]), v = Math.hypot(...w) + 1e-9
      const m = g[0].mass + g[1].mass; const rho = (3 * m) / (4 * Math.PI * e ** 3) * (1 + r2 / (e * e)) ** -2.5; const fr = Math.min(0.03, (4 * Math.PI * GK * GK * 0.5 * m * rho * 2.4) / (v * v * v + 0.0022)); return [0, 1].map(i => [0, 1, 2].map(k => (i ? -1 : 1) * g[1 - i].mass * f * d[k] + (i ? -1 : 1) * fr * w[k] * (g[1 - i].mass / m))) }
    let a = acc(); for (const i of [0, 1]) for (let k = 0; k < 3; k++) { c[i].v[k] += a[i][k] * dt / 2; c[i].p[k] += c[i].v[k] * dt } a = acc(); for (const i of [0, 1]) for (let k = 0; k < 3; k++) c[i].v[k] += a[i][k] * dt / 2
    const d = Math.hypot(...[0, 1, 2].map(k => c[1].p[k] - c[0].p[k])); this.separation = [d]
    if (!this.history.length || this.time - this.history[this.history.length - 1].t > 6) this.history.push({ t: this.time, d })
    if (d < 1.2 && this.time > 100) this.merged = true
    if (d < 22) this.armFade = Math.max(0, this.armFade - dt / 260)
  }
  private setPot(U: Record<string, THREE.IUniform>) {
    U.uN.value = this.gal.length; U.uT.value = this.phase
    this.gal.forEach((g, i) => { const ax = N3(g.axis), X = N3(Math.abs(ax[2]) < 0.99 ? [ax[1], -ax[0], 0] : [1, 0, 0]); U.uP.value[i].set(...this.core[i].p, g.mass); U.uAx.value[i].set(...ax, g.arms); U.uXx.value[i].set(...X, g.type === 'barred' ? 1 : 0)
      const om = Math.sqrt(this.vc2(g, g.rd * 2.6)) / (g.rd * 2.6); U.uShape.value[i].set(g.rd, g.type === 'elliptical' ? 0 : g.type === 'irregular' ? 0.02 : 0.055 * this.armFade, g.pitch, om) })
  }
  step(dt: number) { this.stepCores(dt); this.phase += dt; this.time += dt; const S = this.sim.u; this.setPot(S); S.tP.value = this.a.textures[0]; S.tV.value = this.a.textures[1]; S.uDt.value = dt; this.sim.render(this.r, this.b); [this.a, this.b] = [this.b, this.a] }

  render(e: Engine, dt: number, cam: THREE.PerspectiveCamera, rot: THREE.Matrix3, tan: THREE.Vector2, cp: D3, px: number, pix: number, fc: number, out: THREE.WebGLRenderTarget | null) {
    const r = this.r, post = e.post; if (!this.scene) return
    if (this.rate > 0 && dt > 0) { const adv = this.rate * Math.min(dt, 0.05), n = Math.min(4, Math.max(1, Math.ceil(adv / 1.2))); for (let i = 0; i < n; i++) this.step(Math.min(2, adv / n)) }
    const [A, B] = post.pair(), W = A.width, H = A.height, s = Math.min(1, 720 / H), w = Math.round(W * s), h = Math.round(H * s) // 星系没有硬边，不用多重采样
    if (!this.soft || this.soft[0].width !== w || this.soft[0].height !== h) { this.soft?.forEach(t => t.dispose()); const mk = () => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }); this.soft = [mk(), mk()] }
    this.deep.u.uRot.value.copy(rot); this.deep.u.uTan.value.copy(tan); this.deep.render(r, A)
    const U = this.mat.uniforms; this.setPot(U); U.tP.value = this.a.textures[0]; U.tV.value = this.a.textures[1]; U.uTex.value = this.tex; U.uCam.value.set(cp[0] * 1e-6, cp[1] * 1e-6, cp[2] * 1e-6); U.uPx.value = px; U.uArmV.value = this.armFade
    const m = this.mat, ac = r.autoClear; r.autoClear = false
    const K = (0.0011 * 500000) / this.count
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha(), keep = Math.min(1, 300000 / this.count)
    const pass = (t: THREE.WebGLRenderTarget, side: number, mode: 0 | 1 | 2) => { const dust = mode === 1; r.setRenderTarget(t); if (mode) { r.setClearColor(dust ? 0xffffff : 0, 1); r.clear(true, false, false) } U.uFoc.value = mode ? s / pix : 1 / pix; U.uKeep.value = mode ? keep : 1; U.uSide.value = side; U.uMode.value = mode; U.uK.value = dust ? Math.min(3, 500000 / this.count) * this.dustAmount * 1.5 : K; if (dust) { m.blendSrc = THREE.ZeroFactor; m.blendDst = THREE.OneMinusSrcColorFactor } else { m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor } r.render(this.s3, cam) }
    pass(A, -1, 0); pass(this.soft[0], 0, 1); pass(this.soft[1], 0, 2); r.setClearColor(cc, ca)
    const M = this.mix.u; M.tS.value = A.texture; M.tD.value = this.soft[0].texture; M.tG.value = this.soft[1].texture; this.mix.render(r, B); pass(B, 1, 0)
    r.autoClear = ac
    post.run(B, { ...e.postP, bloom: Math.max(e.postP.bloom, 0.07), exposure: e.postP.exposure * 0.62, dof: false, fade: e.postP.fade }, this.q, { fc, dt, time: e.t, tan, out }); r.setRenderTarget(null); e.labels = []; e.onLabels([])
  }
}
