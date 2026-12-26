import * as THREE from 'three'
import { eqToEcl } from '../data/solarSystem'
import { mulberry, randDir } from '../physics/collision'
import { Pass, u } from './gl'
import type { Quality } from './quality'
import { SKY } from './shaders/bake'

/** B-V 色指数 → 温度（Ballesteros 2012） */
const bvT = (bv: number) => 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62))
const FACES = [ // three.js 立方体贴图面朝向（像素坐标 → 方向）
  [0, 0, -1, 0, -1, 0, 1, 0, 0], [0, 0, 1, 0, -1, 0, -1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 1, 0],
  [1, 0, 0, 0, 0, -1, 0, -1, 0], [1, 0, 0, 0, -1, 0, 0, 0, 1], [-1, 0, 0, 0, -1, 0, 0, 0, -1],
]
const STAR_V = /* glsl */`in vec4 aCol; uniform float uPx,uGain,uFov; out vec3 vC; out float vS; uniform mat3 uRot; uniform vec4 uProj; uniform float uCube; uniform mat3 uFace;
void main(){ vec3 d; if(uCube>.5){ d=transpose(uFace)*position; vec3 e=d; gl_Position=vec4(e.xy/max(e.z,1e-5),e.z>.01?0.:2.,1.); } else { d=transpose(uRot)*position; gl_Position=vec4(d.x*uProj.x,d.y*uProj.y,-d.z*.99999,-d.z); }
 float f=aCol.a*uGain; float s=clamp(1.35+pow(f,.38)*1.05,1.35,5.5)*uPx; vS=s; gl_PointSize=s; vC=aCol.rgb*f/(s*s/(uPx*uPx))*2.1; }`
const STAR_F = /* glsl */`precision highp float; in vec3 vC; in float vS; out vec4 o; void main(){ vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.) discard; o=vec4(vC*exp(-r*3.2)*2.4,1.); }`

export class Sky {
  cube!: THREE.WebGLCubeRenderTarget
  private scene = new THREE.Scene(); private pts: THREE.Points | null = null; private mat: THREE.ShaderMaterial
  private bake: Pass; private show: Pass; private cam = new THREE.Camera()
  private raw: ArrayBuffer | null = null
  nebula = 0.35
  constructor(private r: THREE.WebGLRenderer, private q: Quality) {
    const gc = eqToEcl(266.405, -28.936), gn = eqToEcl(192.859, 27.128)
    this.bake = new Pass(SKY, { uFace: u(new THREE.Matrix3()), uGC: u(new THREE.Vector3(...gc)), uGN: u(new THREE.Vector3(...gn)), uNebula: u(0) }, 'sky')
    this.show = new Pass(`precision highp float; in vec2 vUv; out vec4 o; uniform samplerCube t; uniform mat3 uRot; uniform vec2 uTan; uniform float uGain; void main(){ vec3 d=normalize(uRot*vec3((vUv*2.-1.)*uTan,-1.)); o=vec4(textureLod(t,d,0.).rgb*uGain,1.); }`, { t: u(null), uRot: u(new THREE.Matrix3()), uTan: u(new THREE.Vector2()), uGain: u(1) })
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: STAR_V, fragmentShader: STAR_F, uniforms: { uPx: u(1), uGain: u(1), uRot: u(new THREE.Matrix3()), uProj: u(new THREE.Vector4()), uCube: u(0), uFace: u(new THREE.Matrix3()), uFov: u(1) }, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true })
  }
  async init() {
    // 星表缺失时仍用程序化暗星背景
    try { const r = await fetch(import.meta.env.BASE_URL + 'stars.bin'); if (!r.ok) throw new Error(String(r.status)); this.raw = await r.arrayBuffer() } catch (e) { console.warn('星表未载入', e); this.raw = new ArrayBuffer(0) }
    this.rebuild()
  }
  setQuality(q: Quality) { this.q = q; if (this.raw) this.rebuild() }
  private rebuild() {
    const a = new Int16Array(this.raw!), n = Math.min(this.q.stars, a.length / 4), extra = Math.round(this.q.stars * 1.2), N = n + extra
    const p = new Float32Array(N * 3), c = new Float32Array(N * 4), col = new THREE.Color(), rng = mulberry(4)
    const put = (i: number, d: number[], mag: number, T: number) => {
      p.set(d, i * 3); const f = Math.pow(10, -0.4 * (mag - 3.2)); kelvin(T, col)
      const m = Math.max(col.r, col.g, col.b); c.set([col.r / m, col.g / m, col.b / m, f], i * 4)
    }
    for (let i = 0; i < n; i++) put(i, eqToEcl((a[i * 4] + 32768) / 65535 * 360, a[i * 4 + 1] / 32767 * 90), a[i * 4 + 2] / 1000, bvT(a[i * 4 + 3] / 1000))
    // 目录之外更暗的恒星：按银道面集中度随机生成
    const gn = eqToEcl(192.859, 27.128)
    for (let i = 0; i < extra;) { const d = randDir(rng), b = Math.abs(d[0] * gn[0] + d[1] * gn[1] + d[2] * gn[2]); if (rng() > 0.16 + 0.84 * Math.exp(-b * 5.5)) continue; put(n + i, d, 7.6 + 2.1 * Math.sqrt(rng()), 3400 + 7000 * rng() ** 2); i++ }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aCol', new THREE.BufferAttribute(c, 4))
    if (this.pts) { this.scene.remove(this.pts); this.pts.geometry.dispose() }
    this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.scene.add(this.pts)
    this.bakeCube()
  }
  bakeCube() {
    this.cube?.dispose()
    const S = this.q.skySize
    this.cube = new THREE.WebGLCubeRenderTarget(S, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false })
    this.cubeStars = new THREE.WebGLCubeRenderTarget(S, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false })
    this.bake.u.uNebula.value = this.nebula
    const ac = this.r.autoClear
    for (let f = 0; f < 6; f++) {
      this.bake.u.uFace.value.fromArray(FACES[f]); this.bake.render(this.r, this.cube, f); this.bake.render(this.r, this.cubeStars, f)
      this.r.autoClear = false
      const m = this.mat.uniforms; m.uCube.value = 1; m.uFace.value.fromArray(FACES[f]); m.uPx.value = S / 1100; m.uGain.value = 1.4
      this.r.setRenderTarget(this.cubeStars, f); this.r.render(this.scene, this.cam); m.uCube.value = 0
      this.r.autoClear = ac
    }
    this.r.setRenderTarget(null)
  }
  cubeStars!: THREE.WebGLCubeRenderTarget
  draw(target: THREE.WebGLRenderTarget, rot: THREE.Matrix3, tan: THREE.Vector2, px: number, gain = 1) {
    if (!this.pts) return
    this.show.u.t.value = this.cube.texture; this.show.u.uRot.value.copy(rot); this.show.u.uTan.value.copy(tan); this.show.u.uGain.value = gain
    this.show.render(this.r, target)
    const ac = this.r.autoClear; this.r.autoClear = false
    const m = this.mat.uniforms; m.uRot.value.copy(rot); m.uProj.value.set(1 / tan.x, 1 / tan.y, 0, 0); m.uPx.value = px; m.uGain.value = gain
    this.r.render(this.scene, this.cam); this.r.autoClear = ac
  }
}

/** 黑体颜色（线性），JS 版本，与 GLSL blackbody 一致 */
export function kelvin(T: number, out = new THREE.Color()) {
  const t = Math.max(900, Math.min(45000, T)) / 100, cl = (x: number) => Math.max(0, Math.min(1, x))
  const r = t <= 66 ? 1 : cl(1.292936 * Math.pow(t - 60, -0.1332047))
  const g = t <= 66 ? cl(0.3900816 * Math.log(t) - 0.6318414) : cl(1.1298909 * Math.pow(t - 60, -0.0755148))
  const b = t >= 66 ? 1 : t <= 19 ? 0 : cl(0.5432068 * Math.log(t - 10) - 1.196254)
  const a = [r ** 2.2, g ** 2.2, b ** 2.2], l = Math.max(0.05, 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2])
  return out.setRGB(a[0] / l, a[1] / l, a[2] / l, THREE.LinearSRGBColorSpace)
}
