import * as THREE from 'three'
import { Pass, u } from './gl'
import type { Quality } from './quality'
import { COPY, DOF, DOWN, EXPO, FINAL, FXAA, MBLUR, UP } from './shaders/post'

export interface PostParams { bloom: number; exposure: number; auto: boolean; dof: boolean; focus: number; aperture: number; mblur: number; vignette: number; grain: number; saturation: number; contrast: number; fade: number }
export const DEFAULT_POST: PostParams = { bloom: 0.055, exposure: 1, auto: true, dof: false, focus: 10, aperture: 0.5, mblur: 0, vignette: 0.35, grain: 0.018, saturation: 1.12, contrast: 1.1, fade: 1 }

export class Post {
  main!: THREE.WebGLRenderTarget
  private a!: THREE.WebGLRenderTarget; private b!: THREE.WebGLRenderTarget; private ldr!: THREE.WebGLRenderTarget
  private mips: THREE.WebGLRenderTarget[] = []; private ups: THREE.WebGLRenderTarget[] = []
  private ex: THREE.WebGLRenderTarget[]; private exi = 0; private first = true
  private down = new Pass(DOWN, { t: u(null), px: u(new THREE.Vector2()), first: u(0) }); private up = new Pass(UP, { t: u(null), b: u(null), px: u(new THREE.Vector2()), k: u(0.6) })
  private expo = new Pass(EXPO, { t: u(null), p: u(null), dt: u(0), ev: u(1), lo: u(0.35), hi: u(2), instant: u(1) })
  private dof = new Pass(DOF, { t: u(null), d: u(null), fc: u(1), focus: u(1), ap: u(0), mx: u(10), N: u(40), px: u(new THREE.Vector2()) })
  private mb = new Pass(MBLUR, { t: u(null), d: u(null), fc: u(1), amt: u(0), N: u(8), tn: u(new THREE.Vector2()), rot: u(new THREE.Matrix3()), mv: u(new THREE.Vector3()) })
  private fin = new Pass(FINAL, { t: u(null), b: u(null), x: u(null), bloom: u(0), vig: u(0), grain: u(0), time: u(0), sat: u(1), contrast: u(1), fade: u(1), res: u(new THREE.Vector2()) })
  private fx = new Pass(FXAA, { t: u(null), px: u(new THREE.Vector2()) }); private copy = new Pass(COPY, { t: u(null) })
  w = 0; h = 0
  constructor(private r: THREE.WebGLRenderer) {
    this.ex = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }))
  }
  resize(w: number, h: number, q: Quality) {
    if (w === this.w && h === this.h && this.main?.samples === q.msaa) return
    this.w = w; this.h = h; this.first = true
    for (const t of [this.main, this.a, this.b, this.ldr, ...this.mips, ...this.ups]) t?.dispose()
    const half = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }
    const depth = new THREE.DepthTexture(w, h, THREE.FloatType)
    this.main = new THREE.WebGLRenderTarget(w, h, { ...half, depthBuffer: true, depthTexture: depth, samples: q.msaa })
    this.a = new THREE.WebGLRenderTarget(w, h, half); this.b = new THREE.WebGLRenderTarget(w, h, half)
    this.ldr = new THREE.WebGLRenderTarget(w, h, { ...half, type: THREE.UnsignedByteType })
    this.mips = []; this.ups = []
    let x = w, y = h
    for (let i = 0; i < 7 && Math.min(x, y) > 6; i++) { x = Math.max(2, x >> 1); y = Math.max(2, y >> 1); this.mips.push(new THREE.WebGLRenderTarget(x, y, half)); this.ups.push(new THREE.WebGLRenderTarget(x, y, half)) }
  }
  resetExposure() { this.first = true }
  /** 供黑洞通道使用的乒乓缓冲 */
  pair() { return [this.a, this.b] as const }

  run(src: THREE.WebGLRenderTarget, p: PostParams, q: Quality, o: { fc: number; dt: number; time: number; tan: THREE.Vector2; rot?: THREE.Matrix3; mv?: THREE.Vector3; out: THREE.WebGLRenderTarget | null }) {
    const r = this.r, depth = this.main.depthTexture
    const other = () => (src === this.a ? this.b : this.a)
    if (p.mblur > 0 && o.rot && o.mv) {
      const U = this.mb.u, t = other(); U.t.value = src.texture; U.d.value = depth; U.fc.value = o.fc; U.amt.value = p.mblur; U.N.value = q.mblur; U.tn.value.copy(o.tan); U.rot.value.copy(o.rot); U.mv.value.copy(o.mv); this.mb.render(r, t); src = t
    }
    if (p.dof) {
      const U = this.dof.u, t = other(); U.t.value = src.texture; U.d.value = depth; U.fc.value = o.fc; U.focus.value = p.focus; U.ap.value = p.aperture; U.mx.value = this.h * 0.022; U.N.value = q.dof; U.px.value.set(1 / this.w, 1 / this.h); this.dof.render(r, t); src = t
    }
    let s = src
    this.mips.forEach((m, i) => { const U = this.down.u; U.t.value = s.texture; U.px.value.set(1 / s.width, 1 / s.height); U.first.value = i === 0 ? 1 : 0; this.down.render(r, m); s = m })
    const E = this.expo.u, em = this.mips[Math.min(3, this.mips.length - 1)], cur = this.ex[this.exi], nx = this.ex[1 - this.exi]
    E.t.value = em.texture; E.p.value = cur.texture; E.dt.value = o.dt; E.ev.value = p.exposure; E.lo.value = p.auto ? 0.09 : 1; E.hi.value = p.auto ? 1.1 : 1; E.instant.value = this.first ? 1 : 0; this.first = false
    this.expo.render(r, nx); this.exi = 1 - this.exi
    let hi: THREE.WebGLRenderTarget = this.mips[this.mips.length - 1]
    for (let i = this.mips.length - 2; i >= 0; i--) { const U = this.up.u; U.t.value = hi.texture; U.b.value = this.mips[i].texture; U.px.value.set(1 / hi.width, 1 / hi.height); U.k.value = 0.62; this.up.render(r, this.ups[i]); hi = this.ups[i] }
    const F = this.fin.u; F.t.value = src.texture; F.b.value = hi.texture; F.x.value = nx.texture; F.bloom.value = p.bloom; F.vig.value = p.vignette; F.grain.value = p.grain; F.time.value = o.time; F.sat.value = p.saturation; F.contrast.value = p.contrast; F.fade.value = p.fade
    if (q.fxaa) { this.fin.render(r, this.ldr); this.fx.u.t.value = this.ldr.texture; this.fx.u.px.value.set(1 / this.w, 1 / this.h); this.fx.render(r, o.out) }
    else this.fin.render(r, o.out)
    void this.copy
  }
}
