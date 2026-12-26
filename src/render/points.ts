import * as THREE from 'three'
import { mulberry, randDir } from '../physics/collision'
import { u } from './gl'
import { NEB_EXT } from './shaders/nebula'
import { COLOR, LOGF, LOGF_P, LOGV, LOGV_P, NOISE } from './shaders/lib'

const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const

/** 物理测试粒子（位置来自 Worker 的积分结果）。发光粒子叠加；环粒子（种类 5）按覆盖率混合，密集处不会过亮 */
export class SimParticles {
  pts: THREE.Points; private g = new THREE.BufferGeometry(); private cap = 0; private mat: THREE.ShaderMaterial
  constructor() {
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { uOff: u(new THREE.Vector3()), uPx: u(1), uHeat: u(1), uSun: u(new THREE.Vector3()), uLit: u(1), uScale: u(1), uSunP: u(new THREE.Vector3()), uOcc: u(new THREE.Vector4()) },
      vertexShader: `${LOGV_P} in float aK; uniform vec3 uOff; uniform float uPx,uHeat,uLit,uScale; uniform vec3 uSunP; uniform vec4 uOcc; out vec3 vC; out float vA; ${NOISE.replace('mat3 ROT', 'mat3 ROT')}
void main(){ vec3 p=position*uScale+uOff; vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float r=h13(ivec3(gl_VertexID,3,7)); float k=aK; vA=0.; float s=1.6; vec3 c=vec3(.50,.43,.36)*.30;
 if(k<.5){ s=mix(1.2,2.2,r*r); c=mix(vec3(.50,.43,.36),vec3(.62,.60,.58),r)*mix(.10,.42,r*r)*uLit; }
 else if(k<1.5){ s=2.4; c=vec3(.42,.34,.27)*.16*(.4+r)*uLit+vec3(1.,.26,.06)*uHeat*.30; }
 else if(k<2.5){ s=2.0+r; c=mix(vec3(.45,.36,.28)*.2,mix(vec3(1.,.24,.05),vec3(1.,.62,.25),r)*1.5,uHeat); }
 else if(k<3.5){ s=2.2+r*1.4; c=mix(vec3(1.,.46,.20),vec3(.72,.84,1.),r*r)*.34; }
 else if(k<4.5){ s=1.5+2.4*r*r*r; c=mix(vec3(1.,.70,.46),vec3(.74,.84,1.),step(.86,r)*.9+.1*r)*(.35+3.*r*r*r*r); }
 else { s=mix(2.4,3.8,r*r*r); vec3 L=normalize(uSunP-p), d=uOcc.xyz-p; float b=dot(d,L), m=length(d-L*b); float sh=b>0.?smoothstep(.985,1.012,m/max(uOcc.w,1e-9)):1.; c=mix(vec3(.74,.70,.64),vec3(.86,.90,.95),h13(ivec3(gl_VertexID,9,1)))*.62*uLit*mix(.02,1.,sh); vA=mix(.10,.42,r*r); c*=vA; }
 gl_PointSize=s*uPx; vC=c; ${LOGV} }`,
      fragmentShader: `precision highp float; ${LOGF_P} in vec3 vC; in float vA; out vec4 o; void main(){ ${LOGF} vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.) discard; o=vec4(vC,vA)*(1.-r)*1.5; }` })
    this.pts = new THREE.Points(this.g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 5; this.pts.visible = false
  }
  /** off: 粒子锚点相对相机的位置（场景单位） */
  set(p: Float32Array | null, kind: Uint8Array | null, n: number, off: THREE.Vector3, px: number, heat: number, lit: number, scale: number, sun?: THREE.Vector3, occ?: { pos: THREE.Vector3; R: number }) {
    this.pts.visible = !!p && n > 0
    if (!p || !kind || !n) return
    if (n > this.cap) {
      this.cap = Math.ceil(n * 1.4); this.g.dispose(); this.g = new THREE.BufferGeometry()
      this.g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.cap * 3), 3).setUsage(THREE.DynamicDrawUsage)); this.g.setAttribute('aK', new THREE.BufferAttribute(new Float32Array(this.cap), 1).setUsage(THREE.DynamicDrawUsage)); this.pts.geometry = this.g
    }
    const a = this.g.getAttribute('position') as THREE.BufferAttribute, k = this.g.getAttribute('aK') as THREE.BufferAttribute
    ;(a.array as Float32Array).set(p.subarray(0, n * 3)); a.needsUpdate = true; const ka = k.array as Float32Array; for (let i = 0; i < n; i++) ka[i] = kind[i]; k.needsUpdate = true
    this.g.setDrawRange(0, n)
    const U = this.mat.uniforms; U.uOff.value.copy(off); U.uPx.value = px; U.uHeat.value = heat; U.uLit.value = lit; U.uScale.value = scale; if (sun) U.uSunP.value.copy(sun); if (occ) U.uOcc.value.set(occ.pos.x, occ.pos.y, occ.pos.z, occ.R); else U.uOcc.value.set(0, 0, 0, 0)
  }
}

/** 不可分辨天体的光点，以及恒星的眩光 */
export class Glints {
  pts: THREE.Points; private g = new THREE.BufferGeometry(); private n = 0; private p = new Float32Array(1024 * 3); private c = new Float32Array(1024 * 4)
  private mat: THREE.ShaderMaterial
  constructor(neb: Record<string, THREE.IUniform>) {
    this.g.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); this.g.setAttribute('aC', new THREE.BufferAttribute(this.c, 4))
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...ADD, uniforms: { uPx: u(1), ...neb }, vertexShader: `${LOGV_P} ${NEB_EXT} in vec4 aC; uniform float uPx; out vec3 vC; out float vS; void main(){ vec4 mv=viewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; vS=aC.a; gl_PointSize=aC.a*uPx; vC=aC.rgb*nebExt(position); ${LOGV} }`,
      fragmentShader: `precision highp float; ${LOGF_P} in vec3 vC; in float vS; out vec4 o; void main(){ ${LOGF} vec2 p=gl_PointCoord*2.-1.; float r=length(p); if(r>1.) discard; float f=vS<12.?exp(-r*r*4.):(exp(-r*r*140.)*1.4+.030/(r*r*16.+.05)*pow(1.-r,2.)+.10*exp(-r*7.)*(1.-r)); o=vec4(vC*f,1.); }` })
    this.pts = new THREE.Points(this.g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 6
  }
  begin() { this.n = 0 }
  add(x: THREE.Vector3, r: number, g: number, b: number, size: number) { if (this.n >= 1024) return; this.p.set([x.x, x.y, x.z], this.n * 3); this.c.set([r, g, b, size], this.n * 4); this.n++ }
  end(px: number) { this.g.setDrawRange(0, this.n); (this.g.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true; (this.g.getAttribute('aC') as THREE.BufferAttribute).needsUpdate = true; this.mat.uniforms.uPx.value = px; this.pts.visible = this.n > 0 }
}

/** 撞击瞬间的装饰性火花与膨胀气壳：纯视觉，不参与物理 */
export class Bursts {
  group = new THREE.Group(); private live: { m: THREE.Points; s: THREE.Mesh; born: number; id: number; off: THREE.Vector3; size: number; life: number }[] = []
  private geo: THREE.BufferGeometry; private sph = new THREE.IcosahedronGeometry(1, 24)
  constructor() {
    const n = 2600, p = new Float32Array(n * 3), r = new Float32Array(n * 2), rng = mulberry(9)
    for (let i = 0; i < n; i++) { p.set(randDir(rng), i * 3); r[i * 2] = rng(); r[i * 2 + 1] = rng() }
    this.geo = new THREE.BufferGeometry(); this.geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); this.geo.setAttribute('aR', new THREE.BufferAttribute(r, 2))
  }
  spawn(id: number, off: THREE.Vector3, dir: THREE.Vector3, size: number, now: number, power: number) {
    const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...ADD, uniforms: { uO: u(new THREE.Vector3()), uD: u(dir.clone()), uS: u(size), uA: u(0), uPx: u(1), uP: u(power) },
      vertexShader: `${LOGV_P} in vec2 aR; uniform vec3 uO,uD; uniform float uS,uA,uPx,uP; out vec3 vC; void main(){ vec3 d=normalize(position+uD*1.05); float v=mix(.25,1.7,aR.x*aR.x); float e=(1.-exp(-uA*1.5*v))*1.9*v; vec3 p=uO+d*uS*e; vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float f=exp(-uA*(.7+1.4*aR.y)); gl_PointSize=clamp(uS*.022*(.5+aR.y)*projectionMatrix[1][1]*600./max(-mv.z,1e-6),1.,9.)*uPx; vC=mix(vec3(1.,.22,.05),vec3(1.,.78,.45),f)*f*1.7*uP; ${LOGV} }`,
      fragmentShader: `precision highp float; ${LOGF_P} in vec3 vC; out vec4 o; void main(){ ${LOGF} vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.) discard; o=vec4(vC*(1.-r),1.); }` })
    const sm = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...ADD, side: THREE.DoubleSide, uniforms: { uO: u(new THREE.Vector3()), uD: u(dir.clone()), uS: u(size), uA: u(0), uP: u(power) },
      vertexShader: `${LOGV_P} uniform vec3 uO; uniform float uS,uA; out vec3 vN,vV; void main(){ vN=position; vec3 p=uO+position*uS*(1.-exp(-uA*1.1))*2.4; vV=p; vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; ${LOGV} }`,
      fragmentShader: `precision highp float; precision highp int; ${LOGF_P} ${NOISE} ${COLOR} in vec3 vN,vV; uniform vec3 uD; uniform float uA,uP; out vec4 o; void main(){ ${LOGF} float f=1.-abs(dot(normalize(vN),normalize(vV))); float n=fbm(vN*3.5+uA*.4,5)+.5; float side=smoothstep(-.75,.6,dot(vN,uD)); o=vec4(blackbody(1300.+2600.*exp(-uA*1.3))*pow(f,2.4)*n*n*side*exp(-uA*1.15)*.62*uP,1.); }` })
    const m = new THREE.Points(this.geo, mat), s = new THREE.Mesh(this.sph, sm); m.frustumCulled = s.frustumCulled = false; m.renderOrder = 7; s.renderOrder = 6
    this.group.add(m, s); this.live.push({ m, s, born: now, id, off: off.clone(), size, life: 7 })
  }
  update(now: number, px: number, where: (id: number) => THREE.Vector3 | null) {
    this.live = this.live.filter(b => {
      const a = now - b.born, p = where(b.id)
      if (a > b.life || a < 0 || !p) { this.group.remove(b.m, b.s); (b.m.material as THREE.Material).dispose(); (b.s.material as THREE.Material).dispose(); return false }
      for (const o of [b.m, b.s]) { const U = (o.material as THREE.ShaderMaterial).uniforms; U.uO.value.copy(p).add(b.off); U.uA.value = a; if (U.uPx) U.uPx.value = px }
      return true
    })
  }
  clear() { for (const b of this.live) this.group.remove(b.m, b.s); this.live = [] }
}

/** 彗尾：离子尾（背日直线）与尘埃尾（弯曲），活动强度随日心距变化 */
export class CometTail {
  pts: THREE.Points; private mat: THREE.ShaderMaterial
  constructor() {
    const n = 9000, p = new Float32Array(n * 3), rng = mulberry(12)
    for (let i = 0; i < n; i++) p.set([rng(), rng(), rng()], i * 3)
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3))
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...ADD, uniforms: { uO: u(new THREE.Vector3()), uA: u(new THREE.Vector3()), uV: u(new THREE.Vector3()), uLen: u(1), uI: u(0), uT: u(0), uPx: u(1) },
      vertexShader: `${LOGV_P} uniform vec3 uO,uA,uV; uniform float uLen,uI,uT,uPx; out vec3 vC; ${NOISE}
void main(){ vec3 q=position; bool ion=gl_VertexID%5<2; float s=fract(q.x+uT*(ion?.05:.012)); float d=ion?s:s*s; vec3 a=normalize(uA); vec3 b=normalize(cross(a,abs(a.z)<.9?vec3(0,0,1):vec3(1,0,0))), c=cross(a,b); float ph=q.y*6.2832, w=sqrt(-log(max(q.z,1e-3)))*(ion?.010+.030*d:.012+.13*d);
 vec3 p=a*d*(ion?1.:.62)+(b*cos(ph)+c*sin(ph))*w; if(!ion) p-=uV*d*d*.26; else p+=(b*noise(vec3(d*6.-uT*.4,1.,2.))+c*noise(vec3(d*6.-uT*.4,5.,2.)))*.02*d; vec4 mv=viewMatrix*vec4(uO+p*uLen,1.); gl_Position=projectionMatrix*mv; float f=pow(1.-s,1.5); vC=(ion?vec3(.28,.52,1.)*.10:vec3(1.,.86,.66)*.085)*f*uI; if(d<.02) vC+=vec3(.42,.85,.62)*.10*uI; gl_PointSize=(ion?2.6:3.4)*uPx; ${LOGV} }`,
      fragmentShader: `precision highp float; ${LOGF_P} in vec3 vC; out vec4 o; void main(){ ${LOGF} vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.) discard; o=vec4(vC*(1.-r)*(1.-r)*2.,1.); }` })
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = 5
  }
  dispose() { this.pts.geometry.dispose(); this.mat.dispose() }
  set(o: THREE.Vector3, away: THREE.Vector3, v: THREE.Vector3, len: number, inten: number, t: number, px: number) { const U = this.mat.uniforms; U.uO.value.copy(o); U.uA.value.copy(away); U.uV.value.copy(v); U.uLen.value = len; U.uI.value = inten; U.uT.value = t; U.uPx.value = px; this.pts.visible = inten > 0.003 }
}

/** 碎片：实例化不规则岩块，按热量自发光 */
export class Fragments {
  mesh: THREE.InstancedMesh; private mat: THREE.ShaderMaterial; private heat: THREE.InstancedBufferAttribute
  constructor() {
    const g = new THREE.IcosahedronGeometry(1, 4); this.heat = new THREE.InstancedBufferAttribute(new Float32Array(256 * 2), 2); g.setAttribute('aH', this.heat)
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { uL: u(new THREE.Vector3(1, 0, 0)), uC: u(new THREE.Vector3()) },
      vertexShader: `${LOGV_P} in vec2 aH; out vec3 vP; out vec3 vW; out vec2 vH; ${NOISE} void main(){ vec3 p=position; p*=1.+.55*fbm(p*1.2+aH.y*31.,3)+.22*noise(p*3.7+aH.y*17.); vP=position+aH.y*13.; vec4 w=instanceMatrix*vec4(p,1.); vW=w.xyz; vH=aH; vec4 mv=viewMatrix*w; gl_Position=projectionMatrix*mv; ${LOGV} }`,
      fragmentShader: `precision highp float; precision highp int; ${LOGF_P} ${NOISE} ${COLOR} in vec3 vP,vW; in vec2 vH; uniform vec3 uL,uC; out vec4 o; void main(){ ${LOGF} vec3 n=normalize(cross(dFdx(vW),dFdy(vW))); float h=fbm(vP*3.,5); float d=max(dot(n,uL),0.); vec3 a=mix(vec3(.10,.085,.075),vec3(.26,.22,.19),h+.5); if(vH.x<0.) a=mix(vec3(.34,.34,.35),vec3(.66,.68,.70),h+.5); vec3 c=a*uC*d+a*.004; float q=clamp(vH.x*1.35-smoothstep(-.1,.35,h)*.65,0.,1.6); c+=blackbody(900.+1900.*q)*pow(q,2.)*(vH.x>1.5?2.6:1.7); o=vec4(c,1.); }` })
    this.mesh = new THREE.InstancedMesh(g, this.mat, 256); this.mesh.frustumCulled = false; this.mesh.count = 0
  }
  set(i: number, m: THREE.Matrix4, heat: number, seed: number) { this.mesh.setMatrixAt(i, m); this.heat.setXY(i, heat, seed) }
  end(n: number, L: THREE.Vector3, C: THREE.Vector3) { this.mesh.count = n; this.mesh.visible = n > 0; this.mesh.instanceMatrix.needsUpdate = true; this.heat.needsUpdate = true; this.mat.uniforms.uL.value.copy(L); this.mat.uniforms.uC.value.copy(C) }
}

/** 靠近环面时出现的冰块（尺寸按可见性放大，仅视觉） */
export class RingRocks {
  mesh: THREE.Mesh; private mat: THREE.ShaderMaterial
  constructor() {
    const base = new THREE.IcosahedronGeometry(1, 1), g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', base.getAttribute('position')); const n = 7000, s = new Float32Array(n * 4), rng = mulberry(33)
    for (let i = 0; i < n * 4; i++) s[i] = rng(); g.setAttribute('aS', new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = n
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, uniforms: { uM: u(new THREE.Matrix3()), uCam: u(new THREE.Vector3()), uP: u(0.01), uR: u(1), uPhase: u(new THREE.Vector2()), uL: u(new THREE.Vector3()), uC: u(new THREE.Vector3()), uF: u(0), tRing: u(null), uRing: u(new THREE.Vector3()) },
      vertexShader: `${LOGV_P} in vec4 aS; uniform mat3 uM; uniform vec3 uCam,uRing; uniform float uP,uR; uniform vec2 uPhase; uniform sampler2D tRing; out vec3 vW; out float vA; ${NOISE} void main(){ vec2 q=(fract(aS.xy-uPhase)-.5)*uP; float z=(aS.z-.5)*(aS.w)*uP*.035; vec2 w=uCam.xy+q; float r=length(w); float dn=texture(tRing,vec2((r-uRing.x)/(uRing.y-uRing.x),.5)).a; float sz=uP*mix(.0010,.0062,pow(aS.w,7.)); if(aS.z*.55>dn+.05||r<uRing.x||r>uRing.y) sz=0.; vec3 k=normalize(vec3(aS.xy-.5,aS.z)+1e-3); vec3 p=position*(1.+.6*noise(position*1.6+aS.xyz*40.)); p=p*(.8+.4*dot(p,k)); vec3 l=vec3(q,z-uCam.z)+p*sz; vW=uM*l*uR; vA=smoothstep(.5,.32,length(q)/uP); vec4 mv=viewMatrix*vec4(vW,1.); gl_Position=projectionMatrix*mv; ${LOGV} }`,
      fragmentShader: `precision highp float; ${LOGF_P} in vec3 vW; in float vA; uniform vec3 uL,uC; uniform float uF; out vec4 o; void main(){ ${LOGF} vec3 n=normalize(cross(dFdx(vW),dFdy(vW))); float d=max(dot(n,uL),0.)*.9+.07; o=vec4(vec3(.80,.73,.64)*uC*d,vA*uF); }` })
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; this.mesh.visible = false
  }
  /** cam: 相机在环坐标系中的位置（行星半径单位） */
  set(cam: THREE.Vector3, X: THREE.Vector3, Y: THREE.Vector3, Z: THREE.Vector3, R: number, L: THREE.Vector3, C: THREE.Vector3, ring: THREE.Texture, def: THREE.Vector3) {
    const h = Math.abs(cam.z), P = Math.min(0.05, Math.max(0.004, h * 5)), f = Math.max(0, Math.min(1, (0.012 - h) / 0.007)); this.mesh.visible = f > 0.01
    if (!this.mesh.visible) return
    const U = this.mat.uniforms, quant = Math.pow(2, Math.round(Math.log2(P)))
    U.uM.value.set(X.x, Y.x, Z.x, X.y, Y.y, Z.y, X.z, Y.z, Z.z); U.uCam.value.copy(cam); U.uP.value = quant; U.uR.value = R; U.uPhase.value.set(cam.x / quant % 1, cam.y / quant % 1); U.uL.value.copy(L); U.uC.value.copy(C); U.uF.value = f; U.tRing.value = ring; U.uRing.value.copy(def)
  }
}
