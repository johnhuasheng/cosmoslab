import * as THREE from 'three'
import { C, G0, SIGMA_SB, L_SUN } from '../physics/constants'
import { elementsFromState } from '../physics/kepler'
import { STRIDE, type Frame } from '../physics/protocol'
import type { SimEvent } from '../physics/types'
import { isLuminous, type BodyDef } from '../data/types'
import { SurfaceLibrary } from './assets'
import { avgColor, BodyView, type FrameCtx, type LightInfo } from './bodyView'
import { CameraRig, type D3, type World } from './camera'
import { Pass, PASS_GEO, u } from './gl'
import { template } from '../data/bodyTypes'
import { LineBatch } from './lines'
import { Bursts, CometTail, Fragments, Glints, RingRocks, SimParticles } from './points'
import { DEFAULT_POST, Post, type PostParams } from './post'
import { QUALITY, type Quality, type QualityName } from './quality'
import { isco } from './kerr'
import { BH_FRAG, BH_TRACE } from './shaders/blackhole'
import { kelvin, Sky } from './sky'
import { GalaxyView } from './galaxy'
import { NebulaView, type NebulaDef } from './nebula'

/** 场景单位：10⁶ 米。所有几何都以相机为原点 */
export const U = 1e-6
export interface ViewOptions {
  scaleMode: 'real' | 'enhanced'; enhance: number; orbits: boolean; trails: boolean; velocity: boolean; gravity: boolean; labels: boolean; distances: boolean; trailFrame: number; ringRocks: boolean
}
export interface LabelInfo { id: number; name: string; x: number; y: number; r: number; d: number; show: boolean; sel: boolean; color: string; major: boolean }
interface Rec { t: number; m: Map<number, D3> }
export interface GhostLine { pts: D3[]; color: [number, number, number]; ref?: number; close?: boolean }

export class Engine implements World {
  r: THREE.WebGLRenderer
  scene = new THREE.Scene()
  cam = new THREE.PerspectiveCamera(42, 1, 1e-5, 1e12)
  rig: CameraRig
  lib: SurfaceLibrary; sky: Sky; post: Post
  lines = new LineBatch(); glints!: Glints; nebula: NebulaView; parts = new SimParticles(); bursts = new Bursts(); frags = new Fragments(); rocks = new RingRocks()
  views = new Map<number, BodyView>()
  tails = new Map<number, CometTail>()
  defs = new Map<number, BodyDef>()
  frame: Frame | null = null
  private idx = new Map<number, number>()
  q: Quality = QUALITY.high; qName: QualityName = 'high'
  view: ViewOptions = { scaleMode: 'enhanced', enhance: 1, orbits: true, trails: false, velocity: false, gravity: false, labels: true, distances: false, trailFrame: 0, ringRocks: true }
  postP: PostParams = { ...DEFAULT_POST }
  selected = 0; hover = 0; pair = 0
  labels: LabelInfo[] = []
  ghost: GhostLine[] = []; guides: { ref: number; r: number; n: D3 }[] = []
  mode: 'system' | 'galaxy' = 'system'
  galaxy: GalaxyView
  t = 0; dt = 0.016
  /** 两个黑洞通道共用的视角参数 */
  private bhView = { uR: u(new THREE.Vector3()), uU: u(new THREE.Vector3()), uF: u(new THREE.Vector3()), uTan: u(new THREE.Vector2()), uPos: u(new THREE.Vector3()), uAx: u(new THREE.Vector3()), uAy: u(new THREE.Vector3()), uAz: u(new THREE.Vector3()), uOut: u(12), uTime: u(0), uIn: u(3), uBright: u(1), uTemp: u(6500), uSpin: u(0), uDens: u(1), uJet: u(0), uSteps: u(200) }
  private bhTrace = new Pass(BH_TRACE, { ...this.bhView }, 'blackholeTrace')
  private bh = new Pass(BH_FRAG, { ...this.bhView, tScene: u(null), tDepth: u(null), tCol: u(null), tDir: u(null), tSky: u(null), uRes: u(new THREE.Vector2()), uFull: u(new THREE.Vector2()), uDist: u(1), uLogFC: u(1), uSkyGain: u(1), uSkyTexel: u(1), uRefine: u(1) }, 'blackhole')
  private bhRT: THREE.WebGLRenderTarget | null = null; private bhS = 0
  /** 近看时按画质降低积分分辨率；黑洞在画面中较小时用全分辨率，带滞后以免反复重建 */
  private bhTarget(W: number, H: number, rpx: number) {
    const near = rpx > (this.bhS === 1 ? 260 : 200); this.bhS = near ? this.q.bhScale : 1
    const w = Math.max(8, Math.round(W * this.bhS)), h = Math.max(8, Math.round(H * this.bhS))
    if (this.bhRT && this.bhRT.width === w && this.bhRT.height === h) return this.bhRT
    this.bhRT?.dispose(); const t = this.bhRT = new THREE.WebGLRenderTarget(w, h, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    t.textures[1].type = THREE.FloatType; t.textures[1].minFilter = t.textures[1].magFilter = THREE.NearestFilter // 方向需要更高精度
    return t
  }
  private trail: Rec[] = []; private trailStep = 0
  private heat = new Map<number, number>()
  private prevRot = new THREE.Matrix3(); private prevPos: D3 | null = null
  private dynScale = 1; private slow = 0; private fast = 0
  dynamicRes = true
  gpuMs = 0; fps = 60
  renderW = 0; renderH = 0
  simTime = 0; private lastSim = 0; visTime = 0
  private transCam = new THREE.Vector3()
  G = G0
  onLabels: (l: LabelInfo[]) => void = () => {}
  ready = false

  constructor(public canvas: HTMLCanvasElement, q: QualityName = 'high') {
    this.r = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance', preserveDrawingBuffer: false, alpha: false })
    this.r.outputColorSpace = THREE.LinearSRGBColorSpace; this.r.toneMapping = THREE.NoToneMapping; this.r.autoClear = true; this.r.setPixelRatio(1); this.r.info.autoReset = false
    this.q = QUALITY[q]; this.qName = q
    this.rig = new CameraRig(this); this.lib = new SurfaceLibrary(this.r, this.q); this.sky = new Sky(this.r, this.q); this.post = new Post(this.r)
    this.galaxy = new GalaxyView(this.r, this.q); this.nebula = new NebulaView(this.r, this.q); this.glints = new Glints(this.nebula.ext)
    this.scene.matrixWorldAutoUpdate = true
    this.scene.add(this.lines.mesh, this.glints.pts, this.parts.pts, this.bursts.group, this.frags.mesh, this.rocks.mesh)
    this.cam.matrixAutoUpdate = false
  }
  async init() { await Promise.all([this.sky.init(), this.warm()]); this.ready = true }
  private warmed: BodyView[] = []; private warmedNeb: NebulaView | null = null
  /** 启动时在后台并行编译耗时的着色器。否则首次看到行星、土星或黑洞时才编译，画面会冻结数秒。结果会写入缓存，之后启动很快；注意 compileAsync 完成的程序不会进缓存，所以这里逐个同步收尾 */
  private async warm() {
    const s = new THREE.Scene(), t0 = performance.now()
    const def = (type: BodyDef['type'], look: Omit<BodyDef['look'], 'seed'>) => ({ id: -1, name: '', type, m: 1, r: 1, T: template(type).T, pos: [0, 0, 0], vel: [0, 0, 0], spin: 0, axis: [0, 0, 1], w0: 0, look: { ...look, seed: 1 } }) as BodyDef
    // 保留这些对象：释放后着色器程序会被一并删除
    this.warmed = [def('star', template('star').look), def('gas', { ...template('gas').look, ring: { inner: 1.2, outer: 2.3, preset: 'saturn' } }), def('ocean', template('ocean').look)].map(d => new BodyView(d))
    for (const v of this.warmed) { v.group.visible = true; s.add(v.group) }
    const neb = this.warmedNeb = new NebulaView(this.r, { ...this.q, nebVol: 8, nebScale: 1 })
    for (const p of [...this.lib.passes, this.bh, this.bhTrace, ...neb.passes]) { const m = new THREE.Mesh(PASS_GEO, p.mat); m.frustumCulled = false; s.add(m) }
    this.r.setRenderTarget(this.post.main ?? null)
    this.r.compile(s, this.cam); this.r.setRenderTarget(null)
    await new Promise(r => setTimeout(r, 60)) // 先让加载画面显示出来
    for (const p of this.r.info.programs ?? []) { (p as unknown as { getUniforms(): void }).getUniforms(); await new Promise(r => setTimeout(r, 0)) }
    // 显卡驱动在第一次绘制时才完成本机编译，这里各画一次极小的画面
    const mk = (count: number) => new THREE.WebGLRenderTarget(8, 8, { count, type: THREE.HalfFloatType, depthBuffer: false }), one = mk(1), one2 = mk(1), two = mk(2)
    const flush = async (t: THREE.WebGLRenderTarget) => { this.r.readRenderTargetPixels(t, 0, 0, 1, 1, new Uint16Array(4)); await new Promise(r => setTimeout(r, 0)) }
    const [height, color, gas] = this.lib.passes
    for (const [p, t] of [[height, one], [color, two], [gas, two], [this.bhTrace, two], [this.bh, one]] as const) { p.render(this.r, t); await flush(t) }
    neb.set({ center: [0, 0, 0], radius: 1, seed: 1, density: 1, glow: 1, open: [1, 0, 0] }); neb.prepare([0, 0, 0], [], 1)
    for (let i = 0; i < 2; i++) { neb.render(one, one2, null, new THREE.Matrix3(), new THREE.Vector2(1, 1), 1, 8, 8); await flush(one2) } // 第二次走重投影分支
    neb.set(null)
    for (const o of [...s.children]) if (o instanceof THREE.Mesh) s.remove(o) // 全屏通道已单独画过，这里只画天体
    this.r.setRenderTarget(one); this.r.render(s, this.cam); await flush(one); this.r.setRenderTarget(null); one.dispose(); one2.dispose(); two.dispose()
    this.warmMs = performance.now() - t0
  }
  warmMs = 0
  setQuality(n: QualityName) { this.qName = n; this.q = QUALITY[n]; this.dynScale = 1; this.lib.setQuality(this.q); this.sky.setQuality(this.q); this.galaxy.setQuality(this.q); this.nebula.setQuality(this.q); this.resize() }
  get rendererName() { const gl = this.r.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : 'WebGL2' }

  private cw = 0; private ch = 0
  resize(w = this.cw, h = this.ch) {
    this.cw = w; this.ch = h; if (!w || !h) return
    const pr = Math.min(this.q.pixelRatio, Math.max(1, (globalThis.devicePixelRatio || 1)) * Math.min(1, this.q.pixelRatio)) * this.dynScale
    const W = Math.max(16, Math.round(w * pr)), H = Math.max(16, Math.round(h * pr))
    this.r.setSize(W, H, false); this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px'
    this.renderW = W; this.renderH = H; this.post.resize(W, H, this.q)
  }

  // ————— World 接口（相机使用） —————
  pos(id: number): D3 | null { if (this.mode === 'galaxy') return this.galaxy.focus(id); const i = this.idx.get(id); if (i === undefined || !this.frame) return null; const o = i * STRIDE, s = this.frame.state; return [s[o], s[o + 1], s[o + 2]] }
  vel(id: number): D3 | null { const i = this.idx.get(id); if (i === undefined || !this.frame) return null; const o = i * STRIDE + 3, s = this.frame.state; return [s[o], s[o + 1], s[o + 2]] }
  acc(id: number): D3 | null { const i = this.idx.get(id); if (i === undefined || !this.frame) return null; const o = i * STRIDE + 6, s = this.frame.state; return [s[o], s[o + 1], s[o + 2]] }
  mass(id: number) { const i = this.idx.get(id); return i === undefined || !this.frame ? 0 : this.frame.state[i * STRIDE + 9] }
  trueRadius(id: number) { const i = this.idx.get(id); return i === undefined || !this.frame ? 1 : this.frame.state[i * STRIDE + 10] }
  radius(id: number) {
    if (this.mode === 'galaxy') return this.galaxy.focusRadius()
    const d = this.defs.get(id), r = this.trueRadius(id)
    return d?.type === 'blackhole' ? r * (d.bh ? Math.max(4, d.bh.outer * 0.42) : 4) : r
  }
  axis(id: number): D3 { return this.defs.get(id)?.axis ?? [0, 0, 1] }
  bodyDir(id: number, lat: number, lon: number): D3 { const v = this.views.get(id); if (!v) return [1, 0, 0]; const c = Math.cos(lat), x = c * Math.cos(lon), y = c * Math.sin(lon), z = Math.sin(lat); return [v.X.x * x + v.Y.x * y + v.Z.x * z, v.X.y * x + v.Y.y * y + v.Z.y * z, v.X.z * x + v.Y.z * y + v.Z.z * z] }
  interesting() { if (this.mode === 'galaxy') return [1]; return [...this.idx.keys()].filter(i => { const d = this.defs.get(i); return d && d.type !== 'fragment' && (d.r > 1e5 || this.defs.size < 6) }) }

  cloud() { return this.mode === 'system' ? this.nebula.def?.radius ?? 0 : 0 }

  // ————— 数据输入 —————
  setDefs(defs: Map<number, BodyDef>, reset = false) {
    this.defs = defs
    if (reset) { this.trail = []; this.trailStep = 0; this.heat.clear(); this.bursts.clear(); this.post.resetExposure(); this.lastSim = 0; this.simTime = 0 }
    for (const [id, v] of this.views) if (!defs.has(id) || reset || v.def !== defs.get(id)) { this.scene.remove(v.group); v.dispose(); if (!defs.has(id) || reset) this.views.delete(id); else { const n = new BodyView(defs.get(id)!); n.hits = v.hits; n.molten = v.molten; n.spinAngle = v.spinAngle; this.views.set(id, n); this.scene.add(n.group) } }
    for (const [id, d] of defs) if (d.type !== 'fragment' && !this.views.has(id)) { const v = new BodyView(d); this.views.set(id, v); this.scene.add(v.group) }
    for (const [id, t] of this.tails) if (!defs.get(id)?.comet) { this.scene.remove(t.pts); t.dispose(); this.tails.delete(id) }
    for (const [id, d] of defs) if (d.comet && !this.tails.has(id)) { const t = new CometTail(); this.tails.set(id, t); this.scene.add(t.pts) }
  }
  setFrame(f: Frame) {
    this.frame = f; this.idx.clear(); f.ids.forEach((id, i) => this.idx.set(id, i)); this.simTime = f.time
    if (this.view.trails || this.trail.length < 2) {
      const last = this.trail[this.trail.length - 1]
      if (last && f.time < last.t) this.trail = this.trail.filter(r => r.t <= f.time)
      if (!last || f.time - last.t >= this.trailStep) {
        const m = new Map<number, D3>(); f.ids.forEach((id, i) => { if (!f.frag[i]) m.set(id, [f.state[i * STRIDE], f.state[i * STRIDE + 1], f.state[i * STRIDE + 2]]) })
        this.trail.push({ t: f.time, m })
        if (this.trail.length > 900) { this.trail = this.trail.filter((_, i) => i % 2 === 0 || i > 700); this.trailStep = Math.max(this.trailStep, (f.time - this.trail[0].t) / 900) }
      }
    }
  }
  clearFrame() { this.frame = null; this.idx.clear() }
  clearTrails() { this.trail = []; this.trailStep = 0 }

  /** 场景要求隐藏轨道线（不改变用户的显示设置） */
  clean = false
  setNebula(d: NebulaDef | null) { this.nebula.set(d) }

  /** 碰撞等事件 → 视觉效果 */
  handleEvent(e: SimEvent) {
    if (e.type === 'add') { this.heat.set(e.id, e.hot); return }
    if (e.type === 'impact') {
      const v = this.views.get(e.aId), p = this.pos(e.aId); if (!v || !p) return
      const R = this.trueRadius(e.aId), d = new THREE.Vector3(e.x, e.y, e.z), old = this.lastPos.get(e.aId) ?? p
      const n = d.sub(new THREE.Vector3(...old)).normalize(); const mE = this.mass(e.aId)
      const spec = e.energy / Math.max(mE, 1), star = isLuminous(v.def.type), bh = v.def.type === 'blackhole'
      const sz = Math.min(2.2, Math.max(0.03, 3.2 * Math.cbrt(e.energy / (0.6 * this.G * mE * mE / R + 1)) + (e.radius / R) * 1.2))
      if (!bh) {
        if (!star) {
          const o = new THREE.Vector3(n.dot(v.X), n.dot(v.Y), n.dot(v.Z)); v.hits.unshift({ dir: o, size: Math.min(1.6, sz * 0.6), born: this.t, heat: 1, energy: Math.min(1, sz * 1.4) }); v.hits.length = Math.min(4, v.hits.length)
          if (spec > 1e5) v.molten = Math.min(1, v.molten + spec / 1.6e6)
        }
        if (e.outcome !== 'crater' || sz > 0.05 || e.energy > 1e22) this.bursts.spawn(e.aId, n.clone().multiplyScalar(R * U * 1.002), n, Math.max(R * U * 0.16, R * U * Math.min(1.5, sz)), this.t, Math.min(1.6, 0.5 + sz))
        this.flash = Math.max(this.flash, Math.min(1, sz * 0.8)); this.flashAt = { id: e.aId, off: n.multiplyScalar(R * 1.02) }
        this.rig.shake = Math.min(1, sz)
      } else { this.flash = 0.8; this.flashAt = { id: e.aId, off: new THREE.Vector3() } }
    }
  }
  flash = 0; private flashAt: { id: number; off: THREE.Vector3 } | null = null
  private lastPos = new Map<number, D3>()

  /** 确定轨道的参考主天体：按 m/d³（潮汐强度）选择，并把紧邻主天体的伴星并入质心 */
  primaryOf(id: number): { ids: number[]; id: number; m: number; pos: D3; vel: D3 } | null {
    const f = this.frame, i = this.idx.get(id); if (!f || i === undefined) return null
    const s = f.state, a = i * STRIDE, m = s[a + 9]; let best = -1, bs = 0
    for (let j = 0; j < f.ids.length; j++) { if (j === i || f.frag[j]) continue; const o = j * STRIDE, mj = s[o + 9]; if (mj < m || (mj === m && f.ids[j] > id)) continue; const d = Math.hypot(s[o] - s[a], s[o + 1] - s[a + 1], s[o + 2] - s[a + 2]); const k = mj / (d * d * d); if (k > bs) { bs = k; best = j } }
    if (best < 0) return null
    const b = best * STRIDE, D = Math.hypot(s[b] - s[a], s[b + 1] - s[a + 1], s[b + 2] - s[a + 2]); let M = 0; const p: D3 = [0, 0, 0], v: D3 = [0, 0, 0], ids: number[] = []
    for (let j = 0; j < f.ids.length; j++) { if (j === i || f.frag[j]) continue; const o = j * STRIDE, mj = s[o + 9]; if (j !== best && (mj < 0.02 * s[b + 9] || Math.hypot(s[o] - s[b], s[o + 1] - s[b + 1], s[o + 2] - s[b + 2]) > 0.35 * D)) continue; M += mj; ids.push(f.ids[j]); for (let k = 0; k < 3; k++) { p[k] += mj * s[o + k]; v[k] += mj * s[o + 3 + k] } }
    for (let k = 0; k < 3; k++) { p[k] /= M; v[k] /= M }
    return { ids, id: f.ids[best], m: M, pos: p, vel: v }
  }
  elements(id: number) { const p = this.primaryOf(id), x = this.pos(id), v = this.vel(id); if (!p || !x || !v) return null; return { ...elementsFromState(this.G * (p.m + this.mass(id)), x[0] - p.pos[0], x[1] - p.pos[1], x[2] - p.pos[2], v[0] - p.vel[0], v[1] - p.vel[1], v[2] - p.vel[2]), primary: p } }

  private rgb(id: number): [number, number, number] { const d = this.defs.get(id); if (!d) return [0.5, 0.5, 0.5]; const c = isLuminous(d.type) ? kelvin(d.T ?? 5772) : new THREE.Color(d.type === 'blackhole' ? '#ffb27a' : avgColor(d)); const m = Math.max(c.r, c.g, c.b, 0.01); return [c.r / m * 0.62 + 0.10, c.g / m * 0.62 + 0.10, c.b / m * 0.62 + 0.10] }

  private drawOrbit(id: number, cam: D3, alpha: number, disp: number) {
    const el = this.elements(id); if (!el || !Number.isFinite(el.a)) return
    const [r, g, b] = this.rgb(id), P = el.P, Q = el.Q, e = el.e, a = el.a, c = el.primary.pos, N = 220
    const at = (E: number): D3 => { let x, y; if (e < 1) { x = a * (Math.cos(E) - e); y = a * Math.sqrt(1 - e * e) * Math.sin(E) } else { const A = -a; x = A * (e - Math.cosh(E)); y = A * Math.sqrt(e * e - 1) * Math.sinh(E) } return [(c[0] - cam[0] + P[0] * x + Q[0] * y) * U, (c[1] - cam[1] + P[1] * x + Q[1] * y) * U, (c[2] - cam[2] + P[2] * x + Q[2] * y) * U] }
    const E0 = e < 1 ? Math.atan2(Math.sqrt(1 - e * e) * Math.sin(el.nu), e + Math.cos(el.nu)) : Math.asinh((Math.sqrt(e * e - 1) * Math.sin(el.nu)) / (1 + e * Math.cos(el.nu)))
    let prev = at(E0); const span = e < 1 ? Math.PI * 2 : 7
    for (let k = 1; k <= N; k++) {
      const s = k / N, E = e < 1 ? E0 - span * Math.pow(s, 1.25) : E0 + (s < 0.5 ? -(Math.pow(s * 2, 1.6)) * 5 : Math.pow(s * 2 - 1, 1.6) * 5); const p = at(E)
      if (e >= 1 && k === Math.floor(N / 2) + 1) { prev = at(E0) }
      const f = e < 1 ? 1 - s * 0.82 : 1 - Math.abs(s < 0.5 ? s * 2 : s * 2 - 1); const near = Math.hypot(p[0], p[1], p[2])
      // 穿过天体自身的部分隐藏
      const w = Math.hypot(p[0] - at(E0)[0], p[1] - at(E0)[1], p[2] - at(E0)[2]) < disp * U * 1.25 ? 0 : 1; void near
      this.lines.seg(prev[0], prev[1], prev[2], p[0], p[1], p[2], r, g, b, alpha * w, f, f); prev = p
    }
  }

  render(dt: number, out: THREE.WebGLRenderTarget | null = null) {
    this.dt = dt; this.t += dt; this.r.info.reset()
    this.rig.update(dt)
    const R = this.r, W = out ? out.width : this.renderW, H = out ? out.height : this.renderH; if (!W || !H) return
    const tan = new THREE.Vector2(Math.tan((this.rig.fov * Math.PI) / 360) * W / H, Math.tan((this.rig.fov * Math.PI) / 360))
    if (W < H) { tan.x = Math.tan((this.rig.fov * Math.PI) / 360) * 0.72; tan.y = tan.x * H / W }
    const cam = this.cam; cam.fov = Math.atan(tan.y) * 360 / Math.PI; cam.aspect = W / H; cam.updateProjectionMatrix()
    const cp: D3 = [...this.rig.pos]
    if (this.rig.shake > 0.001) { const s = this.rig.shake * this.rig.focusDist * 0.012; cp[0] += Math.sin(this.t * 71) * s; cp[1] += Math.sin(this.t * 83 + 1) * s; cp[2] += Math.sin(this.t * 67 + 2) * s; this.rig.shake *= Math.exp(-dt * 2.4) }
    cam.matrix.compose(new THREE.Vector3(), this.rig.q, new THREE.Vector3(1, 1, 1)); cam.matrixWorld.copy(cam.matrix); cam.matrixWorldInverse.copy(cam.matrixWorld).invert()
    const rot = new THREE.Matrix3().setFromMatrix4(cam.matrixWorld), fc = 2 / (Math.log(cam.far + 1) / Math.LN2)
    const px = Math.max(0.75, H / 1080), pix = (2 * tan.y) / H
    this.lib.tick(dt * 1000)
    if (this.mode === 'galaxy') { this.galaxy.render(this, dt, cam, rot, tan, cp, px, pix, fc, out); return }
    const f = this.frame, ds = this.simTime - this.lastSim; this.lastSim = this.simTime
    if (!f) { this.sky.draw(this.post.main, rot, tan, px); this.post.run(this.post.main, { ...this.postP }, this.q, { fc, dt, time: this.t, tan, out }); return }
    this.visTime += Math.min(dt, 0.1) * (ds > 0 ? 1 : 0.25)

    // —— 位置与显示半径 ——
    const right = new THREE.Vector3(1, 0, 0).applyMatrix3(rot), up = new THREE.Vector3(0, 1, 0).applyMatrix3(rot), fwd = new THREE.Vector3(0, 0, -1).applyMatrix3(rot)
    const lights: LightInfo[] = [], occ: { pos: THREE.Vector3; R: number; id: number }[] = [], S = f.state, enh = this.view.scaleMode === 'enhanced'
    const disp = new Map<number, number>()
    for (let i = 0; i < f.ids.length; i++) {
      const v = this.views.get(f.ids[i]); if (!v) continue
      const o = i * STRIDE, d = v.def, r = S[o + 10]
      v.pos.set((S[o] - cp[0]) * U, (S[o + 1] - cp[1]) * U, (S[o + 2] - cp[2]) * U)
      const cd = v.pos.length() / U; let Rd = r
      if (enh && d.type !== 'blackhole') { const k = (isLuminous(d.type) ? 0.0125 : d.type === 'gas' ? 0.0092 : d.r > 2e6 ? 0.0068 : d.r > 2e5 ? 0.0036 : 0.0014) * this.view.enhance; Rd = Math.max(r, Math.min(cd * k, r * 4000)) }
      disp.set(f.ids[i], Rd); v.R = Rd * U; v.visible = true
      if (isLuminous(d.type)) { const T = d.T ?? 5772, c = kelvin(Math.min(T, 30000)), L = (4 * Math.PI * r * r * SIGMA_SB * T ** 4) / L_SUN, w = 0.45; lights.push({ id: d.id, pos: v.pos, color: new THREE.Vector3(1 + (c.r - 1) * w, 1 + (c.g - 1) * w, 1 + (c.b - 1) * w), lum: Math.max(L, 1e-6) * 2.238e10, radius: r * U }) }
      else if (d.type === 'blackhole' && d.bh && d.bh.brightness > 0) { const c = kelvin(d.bh.temperature); const rs = r * U; lights.push({ id: d.id, pos: v.pos, color: new THREE.Vector3((c.r + 1) / 2, (c.g + 1) / 2, (c.b + 1) / 2), lum: d.bh.brightness * (rs * 60) ** 2, radius: rs * d.bh.outer }) }
      if (!isLuminous(d.type) && d.type !== 'blackhole') occ.push({ pos: v.pos, R: r * U, id: d.id })
      // 自转：高倍速下限制每帧转角，避免频闪
      if (d.spin) { const tru = d.w0 + (this.simTime / d.spin) * Math.PI * 2, step = (ds / d.spin) * Math.PI * 2; if (Math.abs(step) < 0.35) v.spinAngle = tru % (Math.PI * 2); else v.spinAngle = (v.spinAngle + Math.sign(step) * 1.6 * Math.min(dt, 0.05)) % (Math.PI * 2) }
      if (v.molten > 0) v.molten = Math.max(0, v.molten - dt * 0.0015 - Math.max(0, ds) / (86400 * 365 * 200))
      this.lastPos.set(f.ids[i], [S[o], S[o + 1], S[o + 2]])
    }
    if (enh) for (const [id, v] of this.views) { // 卫星若被放大后的主星吞没则隐藏
      const d = v.def; if (!d.parent || isLuminous(d.type)) continue; const p = this.pos(d.parent), x = this.pos(id); if (!p || !x) continue
      const D = Math.hypot(p[0] - x[0], p[1] - x[1], p[2] - x[2]), pr = disp.get(d.parent) ?? 0
      if (pr > D * 0.55 && pr > this.trueRadius(d.parent) * 1.02 && id !== this.selected) v.visible = false
    }
    const ctx: FrameCtx = { t: this.t, dt, simTime: this.simTime, pix, q: this.q, lib: this.lib, lights, right, up, ambient: 0.0035, exposureHint: 1, visTime: this.visTime }
    for (const [id, v] of this.views) { if (!this.idx.has(id)) { v.group.visible = false; continue } v.update(ctx, occ.filter(o => o.id !== id)) }

    // —— 星云光照 ——
    const neb = this.nebula.def
    if (neb) this.nebula.prepare(cp, lights.map(l => ({ pos: l.pos, lum: l.lum, color: l.color })), U)
    // 光年尺度上单颗恒星的照度极低，按星云半径处最亮恒星的照度归一，相当于长曝光
    const gain = neb && lights.length ? 0.16 * (neb.radius * U) ** 2 / Math.max(...lights.map(l => l.lum)) : 1

    // —— 光点 ——
    this.glints.begin()
    for (const [id, v] of this.views) {
      if (!this.idx.has(id) || !v.visible) continue
      const d = v.def, dl = v.pos.length()
      if (isLuminous(d.type)) {
        const T = d.T ?? 5772, c = kelvin(T), L = (4 * Math.PI * d.r ** 2 * SIGMA_SB * T ** 4) / L_SUN, F = gain * L * 2.238e10 / (dl * dl), g = Math.min(4, 0.9 * Math.pow(F, 0.3)), w = 0.5
        const near = Math.max(0, Math.min(1, 1.25 - v.px / 90))
        if (near > 0) this.glints.add(v.pos, (1 + (c.r - 1) * w) * g * near, (1 + (c.g - 1) * w) * g * near, (1 + (c.b - 1) * w) * g * near, Math.max(14, Math.min(420, 150 * Math.pow(Math.max(F, 1e-6), 0.16) + v.px * 2)))
      } else if (v.px < 2.6 && d.type !== 'blackhole') {
        const c = new THREE.Color(avgColor(d)), l = lights[0], F = l ? l.lum / l.pos.distanceToSquared(v.pos) : 0, k = Math.min(1, (2.6 - v.px) / 1.5) * (0.10 + 0.55 * Math.pow(F, 0.22)) * Math.min(1, Math.max(0.16, Math.pow((d.r * U / dl) / 4e-6, 0.28)))
        this.glints.add(v.pos, c.r * k * 2.2, c.g * k * 2.2, c.b * k * 2.2, d.r > 2e6 ? 4.6 : 3.2)
      }
    }
    if (this.flash > 0.01 && this.flashAt) { const p = this.pos(this.flashAt.id); if (p) { const q = new THREE.Vector3((p[0] + this.flashAt.off.x - cp[0]) * U, (p[1] + this.flashAt.off.y - cp[1]) * U, (p[2] + this.flashAt.off.z - cp[2]) * U); this.glints.add(q, 14 * this.flash, 10 * this.flash, 6.4 * this.flash, 90 + 420 * this.flash) } this.flash *= Math.exp(-dt * 2.2) }
    this.glints.end(px)

    // —— 粒子、碎片、火花、彗尾、环冰块 ——
    const lit = lights.length ? 1 : 0.15
    const an = f.anchor; this.parts.set(f.p, f.pk, f.p ? f.p.length / 3 : 0, new THREE.Vector3((an[0] - cp[0]) * U, (an[1] - cp[1]) * U, (an[2] - cp[2]) * U), px, this.partHeat, lit, U, lights[0]?.pos, occ.reduce<(typeof occ)[0] | undefined>((a, b) => (!a || b.R > a.R ? b : a), undefined))
    this.partHeat = Math.max(0.12, this.partHeat - dt * 0.02)
    let nf = 0; const mm = new THREE.Matrix4(), qq = new THREE.Quaternion(), ax = new THREE.Vector3(), minR = pix * 1.15
    for (let i = 0; i < f.ids.length && nf < 256; i++) { if (!f.frag[i]) continue; const o = i * STRIDE, id = f.ids[i], p = new THREE.Vector3((S[o] - cp[0]) * U, (S[o + 1] - cp[1]) * U, (S[o + 2] - cp[2]) * U); let h = this.heat.get(id) ?? 0.4; if (h >= 0) h = Math.max(h > 1.5 ? 1.7 : 0, h - dt * 0.018 - Math.max(0, ds) / (86400 * 90)); this.heat.set(id, h)
      ax.set(Math.sin(id * 3.1), Math.cos(id * 1.7), Math.sin(id * 0.7)).normalize(); qq.setFromAxisAngle(ax, id + this.visTime * (0.1 + (id % 7) * 0.05)); const r = Math.max(S[o + 10] * U, p.length() * minR); mm.compose(p, qq, new THREE.Vector3(r, r, r)); this.frags.set(nf++, mm, h, id % 97) }
    const L0 = lights[0]
    this.frags.end(nf, L0 && nf ? this.dirTo(L0.pos, new THREE.Vector3((S[(f.ids.length - 1) * STRIDE] - cp[0]) * U, (S[(f.ids.length - 1) * STRIDE + 1] - cp[1]) * U, (S[(f.ids.length - 1) * STRIDE + 2] - cp[2]) * U)) : new THREE.Vector3(1, 0, 0), L0 ? new THREE.Vector3(1.4, 1.35, 1.25) : new THREE.Vector3(0.05, 0.05, 0.05))
    this.bursts.update(this.t, px, id => { const p = this.pos(id); return p ? new THREE.Vector3((p[0] - cp[0]) * U, (p[1] - cp[1]) * U, (p[2] - cp[2]) * U) : null })
    for (const [id, t] of this.tails) { const v = this.views.get(id); if (!v || !this.idx.has(id) || !L0) { t.pts.visible = false; continue } const s = lights.reduce((a, b) => (b.lum / b.pos.distanceToSquared(v.pos) > a.lum / a.pos.distanceToSquared(v.pos) ? b : a)); const away = new THREE.Vector3().subVectors(v.pos, s.pos), D = away.length() / 1.495978707e5, act = Math.min(1.8, Math.pow(1.6 / Math.max(D, 0.2), 1.9)); const w = this.vel(id)!, vv = new THREE.Vector3(...w).normalize(); t.set(v.pos, away.normalize(), vv, 0.32 * 1.495978707e5 * Math.min(1.4, 1.1 / Math.max(D, 0.35)), D > 6 ? 0 : act * 0.7, this.visTime, px) }
    this.rocks.mesh.visible = false
    if (this.view.ringRocks) for (const [, v] of this.views) { const g = v.def.look.ring; if (!g || v.px < 300 || !L0) continue; const c = v.pos.clone().multiplyScalar(-1 / v.R), cam2 = new THREE.Vector3(c.dot(v.X), c.dot(v.Y), c.dot(v.Z)), rr = Math.hypot(cam2.x, cam2.y); if (rr < g.inner - 0.05 || rr > g.outer + 0.05) continue; const def = new THREE.Vector3(g.inner, g.outer, 1); this.rocks.set(cam2, v.X, v.Y, v.Z, v.R, this.dirTo(L0.pos, v.pos), new THREE.Vector3(1.1, 1.05, 0.95), this.lib.ring(g), def) }

    this.drawLines(cp, disp, f, S)
    this.lines.end(W, H, 1.15 * px)

    // —— 绘制 ——
    this.sky.draw(this.post.main, rot, tan, px, this.skyGain)
        let src: THREE.WebGLRenderTarget = this.post.main
    const bhs = [...this.views.values()].filter(v => v.def.type === 'blackhole' && this.idx.has(v.def.id)).map(v => ({ v, d: v.pos.length(), rs: this.trueRadius(v.def.id) * U })).filter(b => b.rs / b.d / pix > 0.02).sort((a, b) => b.d - a.d).slice(-4)
    // 轨道线是标注而不是实物，画面中有黑洞时在透镜之后叠加，避免被引力透镜扭曲
    const over = bhs.some(b => b.rs / b.d / pix > 1.5); if (over) this.lines.mesh.visible = false
    // 星云中的恒星眩光单独计算消光，在星云之后叠加
    if (neb) this.glints.pts.visible = false
    R.autoClear = false; R.setRenderTarget(this.post.main); R.clearDepth(); R.render(this.scene, cam)
    if (neb) { const [A, B] = this.post.pair(), dst = src === A ? B : A; this.nebula.render(src, dst, this.post.main.depthTexture, rot, tan, fc, W, H); src = dst; this.glints.pts.visible = true; R.setRenderTarget(src); R.render(this.glints.pts, cam) }
    for (const b of bhs) {
      const [A, B] = this.post.pair(), dst = src === A ? B : A, d = b.v.def, k = d.bh!, P = this.bh.u, V = this.bhView, z = new THREE.Vector3(...d.axis).normalize(), x = new THREE.Vector3(1, 0, 0).cross(z).normalize(), y = z.clone().cross(x)
      const chi = Math.min(0.998, Math.max(0, k.spin))
      P.tScene.value = src.texture; P.tDepth.value = this.post.main.depthTexture; P.tSky.value = this.sky.cubeStars.texture; V.uR.value.copy(right); V.uU.value.copy(up); V.uF.value.copy(fwd); V.uTan.value.copy(tan); V.uPos.value.copy(b.v.pos).multiplyScalar(1 / b.rs); V.uAx.value.copy(x); V.uAy.value.copy(y); V.uAz.value.copy(z)
      P.uDist.value = b.v.pos.dot(fwd); P.uLogFC.value = fc; V.uOut.value = Math.max(k.outer, 4); V.uTime.value = this.visTime; V.uIn.value = isco(chi); V.uBright.value = k.brightness; V.uTemp.value = k.temperature; V.uSpin.value = chi; V.uDens.value = k.density; V.uJet.value = k.jets
      const rpx = b.rs * k.outer / b.d / pix, rt = this.bhTarget(W, H, rpx); V.uSteps.value = Math.min(this.q.bhSteps, 60 + rpx * 2.2); this.bhTrace.render(R, rt)
      P.tCol.value = rt.textures[0]; P.tDir.value = rt.textures[1]; P.uRes.value.set(rt.width, rt.height); P.uFull.value.set(W, H); P.uSkyTexel.value = this.q.skySize * 0.64; this.bh.render(R, dst); src = dst
    }
    if (over) { this.lines.mesh.visible = true; R.setRenderTarget(src); R.render(this.lines.mesh, cam) }
    R.autoClear = true
    // —— 后期 ——
    const pr = this.prevPos, rel = new THREE.Matrix3().copy(this.prevRot).transpose().multiply(rot), tg = this.pos(this.rig.target); let mv = new THREE.Vector3()
    if (pr && tg && this.lastT) { const a: D3 = [cp[0] - tg[0], cp[1] - tg[1], cp[2] - tg[2]]; mv = new THREE.Vector3((a[0] - this.lastT[0]) * U, (a[1] - this.lastT[1]) * U, (a[2] - this.lastT[2]) * U).applyMatrix3(new THREE.Matrix3().copy(rot).transpose()) }
    this.lastT = tg ? [cp[0] - tg[0], cp[1] - tg[1], cp[2] - tg[2]] : null; this.prevRot.copy(rot); this.prevPos = cp
    const p = { ...this.postP, fade: this.postP.fade * (this.rig.mode === 'cinema' ? Math.max(0, this.rig.fade) : 1) }; if (p.focus <= 0) p.focus = this.rig.focusDist * U
    this.post.run(src, p, this.q, { fc, dt, time: this.t, tan, rot: rel, mv, out })
    R.setRenderTarget(null)
    this.project(cam, tan, W, H, S, f)
  }
  partHeat = 0.12
  skyGain = 1.7
  private lastT: D3 | null = null
  private dirTo(a: THREE.Vector3, b: THREE.Vector3) { return new THREE.Vector3().subVectors(a, b).normalize() }

  private drawLines(cp: D3, disp: Map<number, number>, f: Frame, S: Float64Array) {
    const L = this.lines; L.begin(); const V = this.view
    const seg = (a: D3, b: D3, c: [number, number, number], al: number, e0 = 1, e1 = 1) => L.seg((a[0] - cp[0]) * U, (a[1] - cp[1]) * U, (a[2] - cp[2]) * U, (b[0] - cp[0]) * U, (b[1] - cp[1]) * U, (b[2] - cp[2]) * U, c[0], c[1], c[2], al, e0, e1)
    const tv = this.views.get(this.rig.target), closeUp = tv ? Math.min(1, Math.max(0, (tv.px * 2 / this.renderH - 0.06) / 0.22)) : 0
    if (V.orbits && !this.clean) for (const [id, v] of this.views) {
      if (!this.idx.has(id) || (!v.visible && id !== this.selected) || v.def.type === 'fragment') continue
      const p = this.primaryOf(id); if (!p) continue
      const x = this.pos(id)!, D = Math.hypot(x[0] - p.pos[0], x[1] - p.pos[1], x[2] - p.pos[2]), cd = Math.hypot(p.pos[0] - cp[0], p.pos[1] - cp[1], p.pos[2] - cp[2]), ang = D / Math.max(cd, D * 0.2)
      const own = Math.hypot(x[0] - cp[0], x[1] - cp[1], x[2] - cp[2]) / (disp.get(id) ?? 1)
      let al = Math.min(1, Math.max(0, (ang - 0.012) / 0.05)) * Math.min(1, Math.max(0, (own - 9) / 60)); if (id === this.selected) al = Math.max(al, Math.min(0.6, own / 20)); else al *= 0.55; al *= 1 - 0.8 * closeUp; if (al > 0.01) this.drawOrbit(id, cp, al * 0.62, disp.get(id) ?? 0)
    }
    if (V.trails && this.trail.length > 1) {
      const T = this.trail, ref = V.trailFrame, now = ref ? this.pos(ref) : null
      for (const [id, v] of this.views) { if (!this.idx.has(id) || id === ref || (!v.visible && id !== this.selected)) continue; const c = this.rgb(id); let prev: D3 | null = this.pos(id); const st = Math.max(1, Math.floor((T.length * Math.min(this.views.size, 60)) / 14000))
        for (let k = T.length - 1; k >= 0; k -= st) { const q = T[k].m.get(id); if (!q) break; let p = q; if (now) { const r = T[k].m.get(ref); if (!r) break; p = [q[0] - r[0] + now[0], q[1] - r[1] + now[1], q[2] - r[2] + now[2]] } if (prev) { const a = Math.pow(k / T.length, 0.8); seg(prev, p, c, 0.75, a, a) } prev = p } }
    }
    const arrow = (a: D3, d: D3, len: number, c: [number, number, number]) => { const n = Math.hypot(...d) || 1, u1: D3 = [d[0] / n, d[1] / n, d[2] / n], e: D3 = [a[0] + u1[0] * len, a[1] + u1[1] * len, a[2] + u1[2] * len]; seg(a, e, c, 0.95, 0.4, 1); const cam2: D3 = [cp[0] - e[0], cp[1] - e[1], cp[2] - e[2]]; let s: D3 = [u1[1] * cam2[2] - u1[2] * cam2[1], u1[2] * cam2[0] - u1[0] * cam2[2], u1[0] * cam2[1] - u1[1] * cam2[0]]; const sl = Math.hypot(...s) || 1; s = [s[0] / sl, s[1] / sl, s[2] / sl]; for (const k of [1, -1]) seg(e, [e[0] - u1[0] * len * 0.16 + s[0] * k * len * 0.07, e[1] - u1[1] * len * 0.16 + s[1] * k * len * 0.07, e[2] - u1[2] * len * 0.16 + s[2] * k * len * 0.07], c, 0.95) }
    if (V.velocity || V.gravity) for (const [id, v] of this.views) { const i = this.idx.get(id); if (i === undefined || !v.visible) continue; const o = i * STRIDE, a: D3 = [S[o], S[o + 1], S[o + 2]], cd = v.pos.length() / U, base = Math.max((disp.get(id) ?? 0) * 1.5, cd * 0.035)
      if (V.velocity) { const p = this.primaryOf(id), w: D3 = [S[o + 3] - (p?.vel[0] ?? 0), S[o + 4] - (p?.vel[1] ?? 0), S[o + 5] - (p?.vel[2] ?? 0)], sp = Math.hypot(...w); arrow(a, w, base + cd * 0.05 * Math.min(2, sp / 3e4), [0.40, 0.85, 0.62]) }
      if (V.gravity) { const g: D3 = [S[o + 6], S[o + 7], S[o + 8]], gm = Math.hypot(...g); if (gm > 0) arrow(a, g, base + cd * 0.02 * Math.min(3, Math.max(0, Math.log10(gm) + 6) / 2), [0.95, 0.58, 0.36]) } }
    if (V.distances && this.selected && this.pair) { const a = this.pos(this.selected), b = this.pos(this.pair); if (a && b) for (let k = 0; k < 40; k += 2) seg([a[0] + (b[0] - a[0]) * k / 40, a[1] + (b[1] - a[1]) * k / 40, a[2] + (b[2] - a[2]) * k / 40], [a[0] + (b[0] - a[0]) * (k + 1) / 40, a[1] + (b[1] - a[1]) * (k + 1) / 40, a[2] + (b[2] - a[2]) * (k + 1) / 40], [0.9, 0.88, 0.8], 0.7) }
    if (V.orbits) for (const g of this.guides) {
      const o = this.pos(g.ref); if (!o) continue
      const z = new THREE.Vector3(...g.n), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x)
      for (let k = 0; k < 180; k += 2) { const p = [k, k + 1].map(i => { const a = i / 180 * Math.PI * 2, c = Math.cos(a) * g.r, s = Math.sin(a) * g.r; return [o[0] + x.x * c + y.x * s, o[1] + x.y * c + y.y * s, o[2] + x.z * c + y.z * s] as D3 }); seg(p[0], p[1], [0.95, 0.62, 0.36], 0.55) }
    }
    for (const g of this.ghost) { const r = g.ref ? this.pos(g.ref) : null; for (let k = 1; k < g.pts.length; k++) { const a = g.pts[k - 1], b = g.pts[k], e0 = 1 - 0.75 * (k - 1) / g.pts.length, e1 = 1 - 0.75 * k / g.pts.length; if (r) seg([a[0] + r[0], a[1] + r[1], a[2] + r[2]], [b[0] + r[0], b[1] + r[1], b[2] + r[2]], g.color, 0.95, e0, e1); else seg(a, b, g.color, 0.95, e0, e1) } }
  }

  /** 星云场景里恒星太多，只标出最亮的几颗 */
  private quiet(d: BodyDef) { return this.clean && d.id !== this.selected && d.id !== this.hover && d.m < 3.4e31 }
  private project(cam: THREE.PerspectiveCamera, tan: THREE.Vector2, W: number, H: number, S: Float64Array, f: Frame) {
    const out: LabelInfo[] = [], v3 = this.transCam
    for (const [id, v] of this.views) { if (!this.idx.has(id)) continue; v3.copy(v.pos).applyMatrix4(cam.matrixWorldInverse); const z = -v3.z; const d = v.def; let show = z > 0 && (v.visible || id === this.selected); if (show) for (const w of this.views.values()) { if (w === v || w.px < 24 || !this.idx.has(w.def.id) || w.pos.lengthSq() >= v.pos.lengthSq()) continue; const c = w.pos.dot(v.pos) / v.pos.length(); if (c > 0 && w.pos.lengthSq() - c * c < w.R * w.R * 0.98) { show = false; break } } const x = v3.x / (z * tan.x), y = v3.y / (z * tan.y); if (!show || Math.abs(x) > 1.05 || Math.abs(y) > 1.05) { if (id !== this.selected) continue }
      out.push({ id, name: d.name, x: (x * 0.5 + 0.5) * this.cw, y: (0.5 - y * 0.5) * this.ch, r: (v.px / H) * this.ch, d: v.pos.length() / U, show: show && !this.quiet(d) && Math.abs(x) <= 1.05 && Math.abs(y) <= 1.05, sel: id === this.selected, color: isLuminous(d.type) ? '#ffe9c2' : avgColor(d), major: d.r > 2.2e6 || isLuminous(d.type) || d.type === 'blackhole' || d.parent === undefined }) }
    void S; void f; void W
    this.labels = out; this.onLabels(out)
  }

  /** 屏幕坐标（CSS 像素）→ 世界方向 */
  rayDir(x: number, y: number): D3 { const t = new THREE.Vector3((x / this.cw * 2 - 1) * Math.tan(this.cam.fov * Math.PI / 360) * this.cam.aspect, (1 - y / this.ch * 2) * Math.tan(this.cam.fov * Math.PI / 360), -1).normalize().applyMatrix4(new THREE.Matrix4().extractRotation(this.cam.matrixWorld)); return [t.x, t.y, t.z] }
  pick(x: number, y: number, tol = 16): number { let best = 0, bd = Infinity; for (const l of this.labels) { if (!l.show) continue; const d = Math.hypot(l.x - x, l.y - y) - l.r; const k = Math.max(d, 0) + l.d * 1e-16; if (d < tol && k < bd) { bd = k; best = l.id } } return best }

  /** 按帧时间调整内部分辨率 */
  adapt(ms: number) {
    this.fps = this.fps * 0.95 + (1000 / Math.max(ms, 1)) * 0.05
    // 切换窗口、最小化或加载造成的异常长帧不代表显卡跟不上
    if (!this.dynamicRes || this.lib.busy || ms > 250 || document.hidden) return
    if (ms > 24) { this.slow++; this.fast = 0 } else if (ms < 13) { this.fast++; this.slow = Math.max(0, this.slow - 1) } else { this.slow = Math.max(0, this.slow - 1); this.fast = Math.max(0, this.fast - 1) }
    if (this.slow > 45 && this.dynScale > 0.5) { this.dynScale = Math.max(0.5, this.dynScale - 0.1); this.slow = 0; this.resize() }
    else if (this.fast > 200 && this.dynScale < 1) { this.dynScale = Math.min(1, this.dynScale + 0.1); this.fast = 0; this.resize() }
  }
  get dyn() { return this.dynScale }

  /** 以指定分辨率离屏渲染一帧并返回 PNG */
  async screenshot(w: number, h: number): Promise<Blob> {
    const o = [this.cw, this.ch], keep = this.dynScale; this.post.resize(w, h, this.q)
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false }), lab = this.onLabels; this.onLabels = () => {}
    const p0 = this.postP; this.postP = { ...p0, mblur: 0 }
    this.post.resetExposure(); this.render(0, rt); this.render(0, rt)
    const px = new Uint8Array(w * h * 4); this.r.readRenderTargetPixels(rt, 0, 0, w, h, px); rt.dispose()
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!, im = g.createImageData(w, h)
    for (let y = 0; y < h; y++) im.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4)
    for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255
    g.putImageData(im, 0, 0); this.postP = p0; this.onLabels = lab; this.dynScale = keep; this.resize(o[0], o[1])
    return c.convertToBlob({ type: 'image/png' })
  }
}
void C
