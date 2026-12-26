import * as THREE from 'three'
import { isLuminous, type BodyDef } from '../data/types'
import { spinBasis } from '../data/solarSystem'
import { polarSphere, u } from './gl'
import type { SurfaceLibrary } from './assets'
import type { Quality } from './quality'
import { ATMO_FRAG, ATMO_VERT, PLANET_FRAG, PLANET_VERT, RING_FRAG, RING_VERT } from './shaders/planet'
import { CORONA_FRAG, CORONA_VERT, STAR_FRAG, STAR_VERT } from './shaders/star'

export interface LightInfo { id: number; pos: THREE.Vector3; color: THREE.Vector3; lum: number; radius: number }
/** 每帧共享信息（长度单位均为场景单位 = 10⁶ m，相机位于原点） */
export interface FrameCtx {
  t: number; dt: number; simTime: number; pix: number; q: Quality; lib: SurfaceLibrary
  lights: LightInfo[]; right: THREE.Vector3; up: THREE.Vector3; ambient: number; exposureHint: number; visTime: number
}
export interface Hit { dir: THREE.Vector3; size: number; born: number; heat: number; energy: number }

const geoCache = new Map<number, THREE.BufferGeometry>()
const sphere = (n: number) => { let g = geoCache.get(n); if (!g) { g = polarSphere(n, n / 2); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e12); geoCache.set(n, g) } return g }
const quad = new THREE.PlaneGeometry(2, 2)

const HDR_BLEND = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const
const lightUniforms = () => ({
  uLN: u(0), uLDir: u(Array.from({ length: 4 }, () => new THREE.Vector3(1, 0, 0))), uLCol: u(Array.from({ length: 4 }, () => new THREE.Vector3())), uLAng: u([0, 0, 0, 0]),
  uON: u(0), uOcc: u(Array.from({ length: 4 }, () => new THREE.Vector4())), uOccLight: u([0, 0, 0, 0]), tRing: u<THREE.Texture | null>(null), uRing: u(new THREE.Vector3(0, 0, 0)),
})
const M = new THREE.Matrix4(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3()

export class BodyView {
  group = new THREE.Group()
  pos = new THREE.Vector3()       // 相机相对位置
  R = 1                           // 显示半径
  px = 0                          // 屏幕半径（像素）
  X = new THREE.Vector3(); Y = new THREE.Vector3(); Z = new THREE.Vector3()
  hits: Hit[] = []
  molten = 0; private lo: { color: THREE.Texture } | null = null; private loAt = 0
  spinAngle: number
  private surf: THREE.Mesh | null = null
  private atmo: THREE.Mesh | null = null
  private ring: THREE.Mesh | null = null
  private corona: THREE.Mesh | null = null
  private L = lightUniforms()
  visible = true

  constructor(public def: BodyDef) {
    this.group.matrixAutoUpdate = false
    this.spinAngle = def.w0
    this.build()
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material, order: number) {
    const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = order; this.group.add(o); return o
  }

  build() {
    this.dispose(); this.group.clear()
    this.surf = this.atmo = this.ring = this.corona = null
    const d = this.def, l = d.look
    if (d.type === 'blackhole') return
    if (isLuminous(d.type)) {
      const gran = d.type === 'redgiant' ? 3.2 : 22
      const c = { uCam: u(new THREE.Vector3()), uTime: u(0), uT: u(d.T ?? 5772), uAct: u(d.type === 'star' || d.type === 'redgiant' ? 1 : 0.15), uGain: u(1), uSeed: u((l.seed * 1.7) % 50) }
      this.surf = this.mesh(sphere(96), new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, uniforms: { ...c, uPix: u(0), uGran: u(gran) } }), 0)
      this.corona = this.mesh(quad, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: CORONA_VERT, fragmentShader: CORONA_FRAG, uniforms: { ...c, uCam: u(new THREE.Vector3()), uSize: u(4.5), uSteps: u(40), uRight: u(new THREE.Vector3()), uUp: u(new THREE.Vector3()) }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), 3)
      return
    }
    const earth = l.tex === 'earth'
    this.surf = this.mesh(sphere(96), new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PLANET_VERT, fragmentShader: PLANET_FRAG, uniforms: {
      ...this.L, tC0: u(null), uMix: u(1), tC: u(null), tN: u(null), tNight: u(null), tCloud: u(null), uCam: u(new THREE.Vector3()), uBase: u(new THREE.Vector3(1, 1, 1)), uAmb: u(new THREE.Vector3()), uTime: u(0),
      uMode: u(earth ? 1 : 0), uSRGB: u(0), uNStr: u(l.tex ? 0.75 : 1), uClouds: u(l.clouds ?? 0), uCloudRot: u(0), uCity: u(l.city ?? 0), uCap: u(0), uLava: u(l.lava ?? 0), uGas: u(l.bands ? 1 : 0), uPix: u(0), uDust: u(l.dust ?? 0), uMolten: u(0), uTint: u(0),
      uHasN: u(0), uIrr: u(l.irregular ?? 0), uIrrSeed: u(l.seed), uAirless: u(l.atmo ? 0 : 1), uFlow: u(l.seed * 1.37), uTauR: u(new THREE.Vector3(...(l.atmo ? l.atmo.rayleigh.map((x, i) => x + l.atmo!.absorb[i] * 0.4) : [0, 0, 0]) as [number, number, number])),
      uCloudCol: u(l.cloudColor ? new THREE.Vector3(...new THREE.Color(l.cloudColor).toArray()) : new THREE.Vector3(1, 1, 1)), uHit: u(Array.from({ length: 4 }, () => new THREE.Vector4())), uHitP: u(Array.from({ length: 4 }, () => new THREE.Vector4())),
    } }), 0)
    if (l.atmo) {
      const a = l.atmo
      this.atmo = this.mesh(sphere(96), new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: ATMO_VERT, fragmentShader: ATMO_FRAG, ...HDR_BLEND, uniforms: {
        ...this.L, uCam: u(new THREE.Vector3()), uTauR: u(new THREE.Vector3(...a.rayleigh)), uMieCol: u(new THREE.Vector3(...a.mieColor)), uAbs: u(new THREE.Vector3(...a.absorb)), uTauM: u(a.mie), uH: u(a.h), uG: u(a.g), uTop: u(1 + a.h * 9), uShell: u(1),
        uTime: u(0), uAurora: u(l.aurora ?? 0), uSteps: u(14), uFade: u(1), uMag: u(new THREE.Vector3(0.12, -0.13, 0.984).normalize()),
      } }), 2)
    }
    if (l.ring) {
      const g = new THREE.RingGeometry(l.ring.inner * 0.998, l.ring.outer * 1.004, 256, 1)
      this.ring = this.mesh(g, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: RING_VERT, fragmentShader: RING_FRAG, ...HDR_BLEND, side: THREE.DoubleSide, uniforms: { ...this.L, uCam: u(new THREE.Vector3()), uPlanet: u(new THREE.Vector3(1, 0.9, 0.7)), uPix: u(0), uTime: u(0), uOb: u(l.oblate ?? 0) } }), 2.5)
    }
  }

  update(c: FrameCtx, occ: { pos: THREE.Vector3; R: number }[]) {
    const d = this.def, dist = this.pos.length(), b = spinBasis(d.axis)
    this.px = this.R / Math.max(dist, this.R * 1.0001) / c.pix
    const s = Math.sin(this.spinAngle), k = Math.cos(this.spinAngle)
    this.Z.set(...d.axis).normalize()
    this.X.set(b.x[0] * k + b.y[0] * s, b.x[1] * k + b.y[1] * s, b.x[2] * k + b.y[2] * s)
    this.Y.crossVectors(this.Z, this.X)
    const R = this.R, ob = d.look.oblate ?? 0
    this.group.visible = this.visible && this.px > 0.35
    if (!this.group.visible || d.type === 'blackhole') { this.group.visible = false; return }
    M.set(this.X.x * R, this.Y.x * R, this.Z.x * R * (1 - ob), this.pos.x, this.X.y * R, this.Y.y * R, this.Z.y * R * (1 - ob), this.pos.y, this.X.z * R, this.Y.z * R, this.Z.z * R * (1 - ob), this.pos.z, 0, 0, 0, 1)
    this.group.matrix.copy(M); this.group.matrixWorldNeedsUpdate = true
    const obj = (v: THREE.Vector3, o: THREE.Vector3) => o.set(v.dot(this.X), v.dot(this.Y), v.dot(this.Z))
    const cam = obj(v1.copy(this.pos).multiplyScalar(-1 / R), new THREE.Vector3()); cam.z /= 1 - ob
    const n = this.px > 220 ? c.q.sphere : this.px > 40 ? 96 : 32

    if (this.corona) { // 恒星
      const m = this.surf!.material as THREE.ShaderMaterial, cm = this.corona.material as THREE.ShaderMaterial
      this.surf!.geometry = sphere(n)
      const T = d.T ?? 5772, gain = 4.2 * Math.min(1.6, Math.pow(T / 5772, 0.6))
      m.uniforms.uCam.value.copy(cam); m.uniforms.uTime.value = c.visTime; m.uniforms.uPix.value = c.pix; m.uniforms.uT.value = T; m.uniforms.uGain.value = gain
      const show = this.px > 1.2
      this.corona.visible = show
      if (show) {
        const f = v2.copy(this.pos).normalize(), r = new THREE.Vector3().crossVectors(f, c.up).normalize(), up = new THREE.Vector3().crossVectors(r, f)
        const U = cm.uniforms, size = 4.6
        U.uCam.value.copy(cam); obj(r, U.uRight.value); obj(up, U.uUp.value); U.uTime.value = c.visTime; U.uT.value = T; U.uGain.value = gain * (d.type === 'neutron' ? 0.4 : 1) ; U.uSize.value = size; U.uSteps.value = c.q.coronaSteps
        cm.depthTest = cam.length() > size * 1.05
      }
      return
    }

    // 光源（取最亮的 4 个）
    const L = this.L, ls = c.lights.filter(l => l.id !== d.id).map(l => { const dv = new THREE.Vector3().subVectors(l.pos, this.pos), q = dv.length(); return { l, dv, q, F: l.lum / (q * q) } }).sort((a, z) => z.F - a.F).slice(0, 4)
    const Ft = ls.reduce((a, x) => a + x.F, 0), comp = Ft > 0 ? 1.55 * Math.pow(Ft, 0.25) / Ft : 0 // 亮度压缩：保留远近差异但不至于看不见外行星
    L.uLN.value = ls.length
    ls.forEach((x, i) => { obj(x.dv.multiplyScalar(1 / x.q), L.uLDir.value[i]).normalize(); L.uLCol.value[i].copy(x.l.color).multiplyScalar(x.F * comp); L.uLAng.value[i] = Math.min(0.5, x.l.radius / x.q) })
    // 食：挑选投影会落到本天体上的遮挡者
    let on = 0
    if (ls[0]) {
      const ld = v2.copy(ls[0].dv)
      const cand: { p: THREE.Vector3; R: number; k: number }[] = []
      for (const o of occ) {
        const p = new THREE.Vector3().subVectors(o.pos, this.pos), t = p.dot(ld)
        if (t <= 0 || t > ls[0].q) continue
        const e = Math.sqrt(Math.max(0, p.lengthSq() - t * t)), pen = o.R + t * L.uLAng.value[0]
        const reach = R * (d.look.ring ? d.look.ring.outer : 1.02)
        if (e < pen + reach) cand.push({ p, R: o.R, k: o.R / t })
      }
      cand.sort((a, z) => z.k - a.k)
      for (const o of cand.slice(0, 4)) { const q = L.uOcc.value[on]; const w = obj(o.p.multiplyScalar(1 / R), new THREE.Vector3()); q.set(w.x, w.y, w.z, o.R / R); on++ }
    }
    L.uON.value = on
    const rg = d.look.ring
    if (rg) { L.tRing.value = c.lib.ring(rg); L.uRing.value.set(rg.inner, rg.outer, rg.opacity ?? 1) } else L.tRing.value = c.lib.black

    const m = this.surf!.material as THREE.ShaderMaterial, U = m.uniforms
    this.surf!.geometry = sphere(n)
    if (this.px > 3) {
      let s = c.lib.get(d, this.px > 45, c.t)
      if (!s.ready && !d.look.tex && this.px > 45) { const lo = c.lib.get(d, false, c.t); if (lo.ready) { s = lo; this.lo = lo; this.loAt = c.t } }
      // 高清贴图就绪后在 0.4 秒内淡入
      const k = this.lo && s !== this.lo && s.ready ? Math.min(1, (c.t - this.loAt) / 0.4) : 1; U.tC0.value = this.lo && k < 1 ? this.lo.color : c.lib.white; U.uMix.value = k; if (k >= 1 && s !== this.lo) this.lo = null
      U.tC.value = s.color; U.tN.value = s.normal ?? c.lib.flat; U.uHasN.value = s.normal && !d.look.bands ? 1 : 0; U.uSRGB.value = s.srgb ? 1 : 0; U.tNight.value = s.night ?? c.lib.black; U.tCloud.value = s.cloud ?? c.lib.black
      U.uMode.value = d.look.tex === 'earth' && s.ready ? 1 : 0; U.uGas.value = d.look.bands ? 1 : 0; U.uTint.value = s.ready ? 0 : 1
    } else { U.tC.value = c.lib.white; U.uHasN.value = 0; U.uTint.value = 1; U.uMode.value = 0; U.uMix.value = 1; U.tC0.value = c.lib.white }
    U.uBase.value.set(...new THREE.Color(avgColor(d)).toArray()).multiplyScalar(1.6)
    U.uCam.value.copy(cam); U.uTime.value = c.visTime; U.uPix.value = c.pix; U.uAmb.value.setScalar(c.ambient)
    U.uCloudRot.value = (c.visTime * 0.0011) % 6.2832; U.uMolten.value = this.molten
    for (let i = 0; i < 4; i++) {
      const h = this.hits[i], a = U.uHit.value[i] as THREE.Vector4, p = U.uHitP.value[i] as THREE.Vector4
      if (!h) { a.w = 0; continue }
      const age = c.t - h.born
      a.set(h.dir.x, h.dir.y, h.dir.z, h.size); p.set(age, h.heat * Math.exp(-age / (14 + 40 * h.size)), Math.min(3.3, age * (0.10 + 0.5 * h.size)), h.energy * Math.exp(-age * 0.55))
    }
    if (this.atmo) {
      const am = this.atmo.material as THREE.ShaderMaterial, A = am.uniforms, top = A.uTop.value as number, cl = cam.length(), inside = cl < top * 1.002
      const inner = 1.0 / Math.cos(Math.PI / n) // 补偿多面体内缩
      this.atmo.geometry = sphere(n); this.atmo.matrix.makeScale(top * inner, top * inner, top * inner); this.atmo.matrixWorldNeedsUpdate = true
      am.side = inside ? THREE.BackSide : THREE.FrontSide; am.depthTest = !inside
      A.uShell.value = top * inner; A.uCam.value.copy(cam); A.uTime.value = c.visTime; A.uSteps.value = this.px < 30 ? 6 : c.q.atmoSteps; A.uFade.value = Math.min(1, Math.max(0, this.px - 2) / 6) * (1 - this.molten * 0.7)
      this.atmo.visible = A.uFade.value > 0
    }
    if (this.ring) { const Q = (this.ring.material as THREE.ShaderMaterial).uniforms; Q.uCam.value.copy(cam); Q.uPix.value = c.pix; Q.uTime.value = c.visTime; this.ring.scale.set(1, 1, 1); this.ring.visible = this.px > 1.2; this.ring.matrix.makeScale(1, 1, 1 / (1 - ob)) }
  }
  /** 光环的几何体按行星单独生成，要一起释放；球体和方片是共用的 */
  dispose() { for (const c of this.group.children as THREE.Mesh[]) { (c.material as THREE.Material).dispose(); if (c.geometry instanceof THREE.RingGeometry) c.geometry.dispose() } }
}

const AVG: Record<string, string> = { earth: '#5b7699', moon: '#8f8b84', mars: '#b0714a', mercury: '#8a8178', io: '#c9b465', europa: '#c4b7a4', ganymede: '#8d8276', callisto: '#6b6157', enceladus: '#e6eaee', tethys: '#cfcfce', dione: '#c2bfb9', rhea: '#bdb8ae', iapetus: '#9d9284', triton: '#c9c0b8', pluto: '#c2a588', charon: '#8f8985', ceres: '#5d5a56', phobos: '#6f6258', venus: '#e6d6b0' }
export function avgColor(d: BodyDef): string {
  if (d.look.tex) return AVG[d.look.tex] ?? '#999999'
  if (d.look.bands) return d.look.bands.palette[Math.floor(d.look.bands.palette.length / 2)]
  if ((d.look.ocean ?? 0) > 0.3) return '#54708f'
  return d.look.c1 ?? '#8a7c6e'
}
