import * as THREE from 'three'
import type { BodyDef, Look } from '../data/types'
import { template } from '../data/bodyTypes'
import { mulberry } from '../physics/collision'
import { Pass, u } from './gl'
import type { Quality } from './quality'
import { GAS, ROCK_COLOR, ROCK_HEIGHT } from './shaders/bake'

export interface Surface { color: THREE.Texture; normal: THREE.Texture | null; night?: THREE.Texture; cloud?: THREE.Texture; srgb: boolean; ready: boolean; key: string; dispose(): void }
const base = import.meta.env.BASE_URL
const lin = (hex: string) => { const c = new THREE.Color(hex); return new THREE.Vector3(c.r, c.g, c.b) }

interface Job { run(): boolean; begun?: boolean; /** 必须连续执行的任务数（含自身） */ tail?: number }

/** 贴图加载 + 程序化烘焙。烘焙按条带分帧执行，避免卡顿 */
export class SurfaceLibrary {
  private jobs: Job[] = []
  private cache = new Map<string, { s: Surface; used: number }>()
  private ringCache = new Map<string, THREE.DataTexture>()
  private texCache = new Map<string, Promise<THREE.Texture>>()
  private height: Pass; private color: Pass; private gas: Pass
  readonly white: THREE.DataTexture; readonly black: THREE.DataTexture; readonly flat: THREE.DataTexture
  constructor(private r: THREE.WebGLRenderer, private q: Quality) {
    const px = (a: number[]) => { const t = new THREE.DataTexture(new Uint8Array(a), 1, 1); t.needsUpdate = true; return t }
    this.white = px([180, 180, 180, 0]); this.black = px([0, 0, 0, 0]); this.flat = px([128, 128, 128, 0])
    this.height = new Pass(ROCK_HEIGHT, { uSeed: u(0), uCraters: u(0), uOcean: u(0), uClouds: u(0), uLava: u(0), uIce: u(0), uTime: u(0), uOct: u(9) }, 'bakeHeight')
    this.color = new Pass(ROCK_COLOR, { tH: u(null), uPx: u(new THREE.Vector2()), uC0: u(new THREE.Vector3()), uC1: u(new THREE.Vector3()), uC2: u(new THREE.Vector3()), uSeed: u(0), uOcean: u(0), uIce: u(0), uLava: u(0), uCraters: u(0), uHasIceMask: u(0) }, 'bakeColor')
    this.gas = new Pass(GAS, { uSeed: u(0), uContrast: u(1), uTurb: u(1), uSteps: u(40), tPal: u(null), uStormN: u(0), uStorm: u(Array.from({ length: 16 }, () => new THREE.Vector4())), uSpotCol: u(new THREE.Vector3()), uSpot: u(0) }, 'bakeGas')
  }
  setQuality(q: Quality) { this.q = q; this.jobs = []; for (const c of this.cache.values()) c.s.dispose(); this.cache.clear(); this.texCache.clear() }
  /** 供启动时预编译 */
  get passes() { return [this.height, this.color, this.gas] }
  loading = 0
  get busy() { return this.jobs.length > 0 || this.loading > 0 }

  private budget = 2
  /** 每帧推进烘焙。按上一帧耗时调整条带数：流畅时加快，吃力时减慢 */
  tick(ms: number) { if (this.jobs.length) this.budget = ms < 12 ? Math.min(10, this.budget + 1) : ms > 20 ? Math.max(1, this.budget - 1) : this.budget; const strips = this.budget; for (let i = 0; i < strips && this.jobs.length; i++) { const j = this.jobs[0]; j.begun = true; if (j.run()) { this.jobs.shift(); if (j.tail === 2 && this.jobs[0]) this.jobs[0].begun = true } } }

  private load(name: string, srgb: boolean): Promise<THREE.Texture> {
    let p = this.texCache.get(name)
    if (!p) {
      p = (async () => {
        const blob = await (await fetch(`${base}tex/${name}.jpg`)).blob()
        const probe = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
        let bmp = probe
        if (probe.width > this.q.texMax) { bmp = await createImageBitmap(probe, { resizeWidth: this.q.texMax, resizeHeight: this.q.texMax / 2, resizeQuality: 'high' }); probe.close() }
        const t = new THREE.Texture(bmp as unknown as HTMLImageElement)
        t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter
        t.anisotropy = Math.min(this.q.aniso, this.r.capabilities.getMaxAnisotropy()); t.needsUpdate = true
        void srgb
        return t
      })()
      this.texCache.set(name, p)
    }
    return p
  }

  private keyOf(d: BodyDef) { const l = d.look; return l.tex ? 'tex:' + l.tex : JSON.stringify([d.type, l.seed, l.c0, l.c1, l.c2, l.ocean, l.clouds, l.iceCap, l.craters, l.lava, l.bands]) }

  /** 新任务排在正在进行的任务之后、其他等待任务之前：先处理眼前的天体，且小图先于大图完成 */
  private push(...j: Job[]) { this.jobs.splice(this.jobs.length ? this.jobs[0].begun ? this.jobs[0].tail ?? 1 : 0 : 0, 0, ...j) }

  /** 返回当前可用的表面（可能尚未就绪）；big=false 时用小尺寸 */
  get(d: BodyDef, big: boolean, now: number): Surface {
    const size = big ? this.q.bake : 512, key = d.look.tex ? this.keyOf(d) : this.keyOf(d) + size
    const hit = this.cache.get(key)
    if (hit) { hit.used = now; return hit.s }
    const s: Surface = { color: this.white, normal: null, srgb: false, ready: false, key, dispose: () => {} }
    this.cache.set(key, { s, used: now })
    if (d.look.tex) this.loadTex(d.look, s); else this.bake(d, size, s)
    if (this.cache.size > 40) { // 淘汰最久未用
      const old = [...this.cache.entries()].filter(([k, v]) => !k.startsWith('tex:') && v.s.ready).sort((a, b) => a[1].used - b[1].used)[0]
      if (old && now - old[1].used > 10) { old[1].s.dispose(); this.cache.delete(old[0]) }
    }
    return s
  }

  private async loadTex(l: Look, s: Surface) {
    const n = l.tex!
    this.loading++
    try {
      const [c, nm, ni, cl] = await Promise.all([this.load(n + '_c', true), l.dem ? this.load(n + '_n', false) : null, n === 'earth' ? this.load('earth_night', true) : null, n === 'earth' ? this.load('earth_clouds', true) : null])
      s.color = c; s.normal = nm; s.night = ni ?? undefined; s.cloud = cl ?? undefined; s.srgb = true; s.ready = true
      s.dispose = () => { c.dispose(); nm?.dispose(); ni?.dispose(); cl?.dispose() }
    } catch (e) { console.warn('贴图加载失败', n, e) } finally { this.loading-- }
  }

  private target(w: number, h: number, count: number, type: THREE.TextureDataType) {
    const t = new THREE.WebGLRenderTarget(w, h, { count, type, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping })
    return t
  }

  private bake(d: BodyDef, W: number, s: Surface) {
    const l = d.look, H = W / 2, out = this.target(W, H, 2, THREE.UnsignedByteType)
    const strip = Math.max(16, Math.min(H, Math.round(65536 / W) * 2))
    const strips = (pass: Pass, target: THREE.WebGLRenderTarget, setup: () => void, done: () => void): Job => {
      let y = 0
      return { run: () => {
        setup()
        if (y + strip >= H && target === out) for (const t of out.textures) { t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = Math.min(this.q.aniso, this.r.capabilities.getMaxAnisotropy()) }
        const ac = this.r.autoClear; this.r.autoClear = false
        target.scissorTest = true; target.scissor.set(0, y, W, strip); target.viewport.set(0, 0, W, H)
        pass.render(this.r, target); this.r.setRenderTarget(null); this.r.autoClear = ac
        y += strip
        if (y >= H) { done(); return true }
        return false
      } }
    }
    const finish = () => { s.color = out.textures[0]; s.normal = out.textures[1]; s.ready = true; s.dispose = () => out.dispose() }
    if (l.bands) {
      const b = l.bands, rng = mulberry(l.seed * 9973 + 7), P = 512, data = new Uint8Array(P * 4)
      // 调色板 → 纬向一维色带（带边界抖动）
      const cols = b.palette.map(lin), edges: number[] = []
      if (b.edges) edges.push(0, ...b.edges.map(x => x / 180 + 0.5), 1); else for (let i = 0; i <= cols.length; i++) edges.push(i / cols.length + (i && i < cols.length ? (rng() - 0.5) * 0.45 / cols.length : 0))
      const mean = cols.reduce((a, c) => a.add(c), new THREE.Vector3()).multiplyScalar(1 / cols.length)
      for (let i = 0; i < P; i++) {
        const x = (i + 0.5) / P; let k = 0
        while (k < cols.length - 1 && x > edges[k + 1]) k++
        const c = cols[k].clone(), e = 0.007
        if (k < cols.length - 1 && edges[k + 1] - x < e) c.lerp(cols[k + 1], 0.5 - (edges[k + 1] - x) / e / 2)
        if (k > 0 && x - edges[k] < e) c.lerp(cols[k - 1], 0.5 - (x - edges[k]) / e / 2)
        const j = 1 + (Math.sin(i * 1.7) * 0.5 + rng() - 0.5) * 0.07 * b.contrast
        c.lerp(mean, 1 - Math.min(1, 0.35 + b.contrast * 0.65)).multiplyScalar(j)
        data.set([c.x * 255, c.y * 255, c.z * 255, 255].map(v => Math.max(0, Math.min(255, v))), i * 4)
      }
      const pal = new THREE.DataTexture(data, P, 1); pal.minFilter = pal.magFilter = THREE.LinearFilter; pal.needsUpdate = true
      const storms: THREE.Vector4[] = [], D = Math.PI / 180
      const at = (la: number, lo: number, w: number) => storms.push(new THREE.Vector4(Math.cos(la * D) * Math.cos(lo * D), Math.cos(la * D) * Math.sin(lo * D), Math.sin(la * D), w))
      if (b.spot) at(b.spot.lat, b.spot.lon, b.spot.size)
      for (let i = 0; i < Math.min(15, b.storms ?? 0); i++) {
        const south = rng() < 0.6, pearl = i < 6 && (b.storms ?? 0) > 8
        at(pearl ? -40 + rng() * 3 : (south ? -1 : 1) * (14 + rng() * 48), pearl ? i * 34 + rng() * 14 + 60 : rng() * 360, (rng() < 0.7 ? -1 : 1) * (0.022 + rng() * 0.030))
      }
      this.push(strips(this.gas, out, () => {
        const U = this.gas.u; U.uSeed.value = l.seed * 1.37; U.uContrast.value = b.contrast; U.uTurb.value = b.turb; U.uSteps.value = W <= 512 ? 26 : this.q.gasSteps; U.tPal.value = pal
        U.uStormN.value = storms.length; storms.forEach((v, i) => U.uStorm.value[i].copy(v)); U.uSpot.value = b.spot ? 1 : 0; if (b.spot) U.uSpotCol.value = lin(b.spot.color)
      }, () => { pal.dispose(); finish() }))
      return
    }
    const h = this.target(W, H, 1, THREE.HalfFloatType), t = template(d.type).look
    const seed = (l.seed * 0.731) % 61
    const first = strips(this.height, h, () => {
      const U = this.height.u; U.uSeed.value = seed; U.uCraters.value = l.craters ?? 0; U.uOcean.value = l.ocean ?? 0; U.uClouds.value = l.clouds ?? 0; U.uLava.value = l.lava ?? 0; U.uIce.value = l.iceCap ?? 0; U.uOct.value = W <= 512 ? 7 : this.q.octaves
    }, () => {})
    first.tail = 2
    this.push(first, strips(this.color, out, () => {
      const U = this.color.u; U.tH.value = h.texture; U.uPx.value.set(1 / W, 1 / H); U.uC0.value = lin(l.c0 ?? t.c0 ?? '#5b5048'); U.uC1.value = lin(l.c1 ?? t.c1 ?? '#8a7c6e'); U.uC2.value = lin(l.c2 ?? t.c2 ?? '#b9ab9a')
      U.uSeed.value = seed; U.uOcean.value = l.ocean ?? 0; U.uIce.value = l.iceCap ?? 0; U.uLava.value = l.lava ?? 0; U.uCraters.value = l.craters ?? 0
    }, () => { h.dispose(); finish() }))
  }

  /** 行星环径向剖面。土星按卡西尼观测的主要结构：C 环、B 环、卡西尼缝、A 环、恩克缝、F 环 */
  ring(def: NonNullable<Look['ring']>): THREE.DataTexture {
    const key = JSON.stringify(def), old = this.ringCache.get(key)
    if (old) return old
    const N = 4096, d = new Uint8Array(N * 4), rng = mulberry(77)
    const lattice = Array.from({ length: 9000 }, () => rng() * 2 - 1)
    const n1 = (x: number) => { const i = Math.floor(x), f = x - i, s = f * f * (3 - 2 * f); return lattice[((i % 9000) + 9000) % 9000] * (1 - s) + lattice[(((i + 1) % 9000) + 9000) % 9000] * s }
    const f1 = (x: number, o: number) => { let a = 0.5, s = 0; for (let k = 0; k < o; k++) { s += a * n1(x + k * 131); x *= 2.17; a *= 0.62 } return s }
    const ss = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
    for (let i = 0; i < N; i++) {
      const r = def.inner + (def.outer - def.inner) * (i + 0.5) / N
      let tau = 0, c = [0.80, 0.70, 0.56]
      if (def.preset === 'saturn') {
        const w = f1(r * 90, 7), fine = f1(r * 420 + 50, 5)
        if (r < 1.527) { tau = 0.07 + 0.09 * ss(1.24, 1.5, r) + 0.09 * Math.max(0, w) + 0.05 * Math.max(0, fine); c = [0.46, 0.41, 0.35] }
        else if (r < 1.951) { tau = 0.62 + 0.55 * ss(1.55, 1.75, r) + 0.42 * w + 0.22 * fine; const k = 0.5 + w * 0.6; c = [0.95 + 0.05 * k, 0.80 + 0.10 * k, 0.61 + 0.13 * k] }
        else if (r < 2.027) { tau = 0.055 + 0.06 * Math.max(0, w + 0.2) + 0.06 * Math.exp(-(((r - 1.99) / 0.008) ** 2)); c = [0.50, 0.46, 0.41] }
        else if (r < 2.269) { tau = 0.42 + 0.10 * w + 0.07 * fine + 0.12 * ss(2.1, 2.03, r); c = [0.84, 0.74, 0.60]; tau *= 1 - Math.exp(-(((r - 2.214) / 0.0030) ** 4)); tau *= 1 - 0.95 * Math.exp(-(((r - 2.263) / 0.0010) ** 2)) }
        else tau = 0.35 * Math.exp(-(((r - 2.326) / 0.0016) ** 2))
        for (const e of [1.527, 1.951, 2.027, 2.269]) void e
      } else if (def.preset === 'uranus') {
        c = [0.34, 0.33, 0.32]
        for (const [p, wd, t] of [[1.637, .0012, .3], [1.652, .0012, .3], [1.666, .0012, .3], [1.75, .0016, .5], [1.786, .0018, .5], [1.834, .001, .3], [1.863, .0014, .4], [1.9, .0014, .4], [2.0, .0042, 1.1]]) tau += t * Math.exp(-(((r - p) / wd) ** 2))
        tau += 0.004
      } else if (def.preset === 'neptune') {
        c = [0.30, 0.28, 0.27]; tau = 0.004
        for (const [p, wd, t] of [[1.692, .02, .02], [2.148, .003, .12], [2.31, .05, .012], [2.54, .003, .16]]) tau += t * Math.exp(-(((r - p) / wd) ** 2))
      } else {
        const x = (r - def.inner) / (def.outer - def.inner), w = f1(x * 60 + 9, 7)
        tau = Math.max(0, (0.45 + w * 0.9) * ss(0, 0.08, x) * ss(1, 0.7, x)) * (1 - 0.8 * Math.exp(-(((x - 0.62) / 0.02) ** 2))); c = def.tint ?? [0.72, 0.64, 0.54]
      }
      const g = 0.92 + f1(r * 300 + 7, 4) * 0.35
      d.set([c[0] * g * 255, c[1] * g * 255, c[2] * g * 255, Math.min(255, Math.max(0, tau) * 170)].map(v => Math.max(0, Math.min(255, v))), i * 4)
    }
    const t = new THREE.DataTexture(d, N, 1); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true
    this.ringCache.set(key, t)
    return t
  }
}
