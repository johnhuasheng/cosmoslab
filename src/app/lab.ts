import * as THREE from 'three'
import { AU, G0, luminosity, L_SUN, YEAR } from '../physics/constants'
import { SimClient } from '../physics/client'
import { STRIDE, type Frame, type FullState } from '../physics/protocol'
import { DEFAULT_OPTIONS, type PhysBody, type SimEvent } from '../physics/types'
import { makeBody, template } from '../data/bodyTypes'
import { allExperiments, cluster, setBeltCount, type Scene, type Watch } from '../data/experiments'
import { isLuminous, physClass, toPhys as phys, type BodyDef } from '../data/types'
import { avgColor } from '../render/bodyView'
import type { CamMode, D3 } from '../render/camera'
import { Engine, type LabelInfo, type ViewOptions } from '../render/engine'
import { GALAXY_SCENES, type GalaxyState } from '../render/galaxy'
import type { PostParams } from '../render/post'
import { QUALITY, type QualityName } from '../render/quality'
import { kelvin } from '../render/sky'
import { sound } from './audio'
import { dist as fDist, span, speed as fSpeed } from './format'
import { AUTO_ID, download, PREVIEW, putSave, type SaveData } from './saves'
import { Series } from './series'
import { stepSec, TOURS } from '../data/tours'
import { hadSaved, persist, setUI, toast, ui, type Draft, type Impact, type Item } from './store'

const sub = (a: D3, b: D3): D3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a: D3, b: D3): D3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a: D3, k: number): D3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: D3, b: D3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a: D3) => Math.hypot(...a), nrm = (a: D3): D3 => mul(a, 1 / (len(a) || 1)), cross = (a: D3, b: D3): D3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const OUT: Record<string, string> = { merge: '合并', accretion: '部分吸积', erosion: '被剥蚀', disruption: '瓦解', hitrun: '擦撞后分离', crater: '形成撞击坑', absorb: '被吞没', stellar: '恒星并合' }

export interface Telemetry {
  id: number; name: string; def: BodyDef; m: number; r: number; rho: number; pos: D3; vel: D3; acc: D3; speed: number; g: number; vesc: number; ke: number; pe: number
  prim?: { id: number; name: string; d: number; v: number; e: number; a: number; period: number; rp: number; ra: number; inc: number; perturb: number; circ: number }
}

/** 把物理线程、渲染引擎和界面状态连接起来 */
export class Lab {
  engine!: Engine
  client = new SimClient()
  defs = new Map<number, BodyDef>()
  watch: Watch[] = []
  watchSeries: Series[] = []
  sel: Record<'d' | 'v' | 'ke' | 'pe' | 'g' | 'com', Series> = this.newSel()
  sys = { ke: new Series('总动能', 'J'), pe: new Series('总势能', 'J'), e: new Series('总能量', 'J'), err: new Series('能量相对误差'), p: new Series('动量漂移') }
  track: { x: number; y: number }[] = []
  private trackId = 0; private trackAxes: { P: D3; Q: D3 } | null = null
  scene: Scene | null = null
  private pendingView = false
  private clock = 0
  private lastArrive = 0; private gap = 0.03
  private slow: { rate: number; until: number } | null = null
  private events: { time: number; e: SimEvent }[] = []
  private last = 0; private tickAt = 0; private sampleAt = 0
  private undoStack: { defs: BodyDef[]; state: FullState }[] = []
  private redoStack: { defs: BodyDef[]; state: FullState }[] = []
  /** 当前场景载入的时刻，用来识别场景是否已经换掉 */
  private sceneAt = 0
  private replayView = 0
  onLabels: (l: LabelInfo[]) => void = () => {}
  private bornAt = 0
  running = false; private fails = 0

  private newSel() { return { d: new Series('到主天体距离', 'm'), v: new Series('相对速度', 'm/s'), ke: new Series('动能', 'J'), pe: new Series('势能', 'J'), g: new Series('引力加速度', 'm/s²'), com: new Series('系统质心位移', 'm') } }

  async start(canvas: HTMLCanvasElement, q?: QualityName) {
    const touch = matchMedia('(pointer: coarse)').matches
    this.engine = new Engine(canvas, q ?? ui().quality)
    if (!q && !hadSaved) { const n = this.engine.rendererName; q = /SwiftShader|llvmpipe|Basic Render/i.test(n) ? 'low' : touch ? 'low' : /RTX|Radeon RX|Apple M/i.test(n) ? 'high' : 'medium' } else q ??= ui().quality
    this.engine.setQuality(q); setBeltCount(QUALITY[q].belt)
    setUI({ quality: q }); this.engine.dynamicRes = ui().dynamicRes; this.engine.view = { ...ui().view }
    const fit = () => this.engine.resize(window.innerWidth, window.innerHeight)
    fit(); window.addEventListener('resize', fit)
    this.engine.onLabels = l => this.onLabels(l)
    this.engine.rig.onKeysEnd = () => { setUI({ playing: false, cam: 'orbit' }); if (ui().recording) this.stopRecording() }
    this.client.onFrame = f => this.arrive(f)
    this.client.onEvents = (e, f) => this.handle(e, f)
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.running = false; setUI({ error: '显卡驱动重置了画面，请刷新页面。若反复出现，请降低画质等级。' }) })
    await this.engine.init()
    setUI({ ready: true }); this.running = true
    this.last = performance.now(); requestAnimationFrame(this.loop)
  }

  // ————— 场景 —————
  loadExperiment(id: string, params?: Record<string, number>) {
    this.leaveTour()
    const x = allExperiments.find(e => e.id === id); if (!x) return
    const p = Object.fromEntries(x.params.map(q => [q.key, params?.[q.key] ?? q.def])); if (params?.epoch !== undefined) p.epoch = params.epoch
    const s = x.build(p)
    setUI({ expId: id, params: p, title: x.title })
    if (s.galaxy) { this.loadGalaxy(s.galaxy); setUI({ expId: id, title: x.title }); return }
    this.loadScene(s)
  }
  loadScene(s: Scene) {
    this.scene = s
    const st: FullState = { time: 0, bodies: s.bodies.map(phys), particles: s.particles ?? null, opt: { ...DEFAULT_OPTIONS, ...s.opt } }
    this.install(s.bodies, st, s.epoch ?? null, s.watch)
    this.patchView({ trails: !!s.trails, trailFrame: s.trailFrame ?? 0 }); this.engine.clean = !!s.clean
    this.pendingView = true
    setUI({ rate: s.rate, paused: false, undo: 0, redo: 0 }); this.undoStack = []; this.redoStack = []; this.sceneAt = performance.now()
  }
  /** 用一组定义和完整物理状态替换当前世界 */
  private install(defs: BodyDef[], st: FullState, epoch: number | null, watch: Watch[] = []) {
    this.merged = []
    this.defs = new Map(defs.map(d => [d.id, { ...d }]))
    this.engine.mode = 'system'; this.engine.setDefs(this.defs, true); this.engine.clearFrame(); this.engine.G = st.opt.G
    this.engine.selected = 0; this.engine.ghost = []; this.engine.guides = this.scene?.guides ?? []; this.engine.setNebula(this.scene?.nebula ?? null); this.clock = st.time; this.slow = null; this.events = []
    this.watch = watch; this.watchSeries = watch.map(w => new Series(w.label, { distance: 'm', speed: 'm/s', ecc: '', energy: 'J', sma: 'm', gravity: 'm/s²', count: '', mass: 'kg' }[w.metric]))
    this.resetSeries()
    setUI({ mode: 'system', epoch, selected: 0, inspector: false, impacts: [], tool: 'select', draft: null, placeInfo: '', G: st.opt.G / G0, pair: 0, replay: { ...ui().replay, on: false, playing: false } })
    this.engine.pair = 0
    this.client.load(st.bodies, st.particles, st.opt, st.time)
  }
  private resetSeries() { for (const s of Object.values(this.sys)) s.clear(); this.sel = this.newSel(); this.track = [] }
  loadGalaxy(key: string, saved?: GalaxyState) {
    const g = GALAXY_SCENES[key], e = this.engine; if (!g) return
    this.leaveTour(); this.sceneAt = performance.now()
    this.pendingView = false // 上一个场景的计算结果可能晚到，不能再让它移动镜头
    e.mode = 'galaxy'; e.setNebula(null); e.galaxy.load(g, undefined, saved); e.galaxy.rate = ui().galaxyRate
    this.defs = new Map(); e.setDefs(this.defs, true); e.selected = 0; e.ghost = []
    e.post.resetExposure()
    e.rig.flyTo(1, undefined, { instant: true, dist: g.dist * 1e6, yaw: -1.1, pitch: key === 'collision' ? 0.9 : 0.75, mode: 'orbit' })
    setUI({ mode: 'galaxy', galaxyKey: key, title: g.name, expId: key === 'collision' ? 'galaxies' : '', selected: 0, inspector: false, list: [], epoch: null, paused: false, tool: 'select', draft: null, cam: 'orbit', replay: { ...ui().replay, on: false }, impacts: [] })
  }
  reset() { if (ui().mode === 'galaxy') this.loadGalaxy(ui().galaxyKey); else if (ui().expId) this.loadExperiment(ui().expId, ui().params) }

  // ————— 主循环 —————
  private arrive(f: Frame) {
    const n = performance.now(); this.gap = this.gap * 0.9 + Math.min(0.2, (n - this.lastArrive) / 1000) * 0.1; this.lastArrive = n
    if (this.pendingView && this.scene) {
      const v = this.scene.view, e = this.engine; this.pendingView = false; this.clock = f.time; e.setFrame(f)
      e.rig.second = v.dual ?? 0
      e.rig.flyTo(this.scene.focus, v.k && v.k * (innerWidth < innerHeight ? 1.5 : 1), { instant: true, dist: v.dist && v.dist * (innerWidth < innerHeight ? 1.3 : 1), yaw: v.yaw ?? this.sunYaw(this.scene.focus), pitch: v.pitch, mode: v.dual ? 'dual' : 'orbit' })
      setUI({ cam: v.dual ? 'dual' : 'orbit' }); e.post.resetExposure()
    }
    this.watchApproach(f)
  }
  /** 默认站在受光面偏侧，能同时看到明暗交界 */
  sunYaw(id: number) { const e = this.engine, p = e.pos(id); let best: D3 | null = null, L = 0; for (const [k, d] of this.defs) if (k !== id && isLuminous(d.type)) { const q = e.pos(k); if (q && d.r > L) { best = q; L = d.r } } return p && best ? Math.atan2(best[1] - p[1], best[0] - p[0]) + 0.95 : -1.2 }

  /** 有环的天体：选择能看到环受光面的俯仰角 */
  private litPitch(id: number, pitch: number) {
    const e = this.engine, d = this.defs.get(id), p = e.pos(id); if (!d?.look.ring || !p) return pitch
    const s = [...this.defs].filter(([, x]) => isLuminous(x.type)).map(([k]) => e.pos(k)).find(Boolean); if (!s) return pitch
    const a = d.axis, y = this.sunYaw(id), side = Math.sign(a[0] * (s[0] - p[0]) + a[1] * (s[1] - p[1]) + a[2] * (s[2] - p[2])) || 1
    let best = pitch, bk = -9
    for (let q = -0.9; q <= 0.9; q += 0.05) { const h = side * (a[0] * Math.cos(q) * Math.cos(y) + a[1] * Math.cos(q) * Math.sin(y) + a[2] * Math.sin(q)), k = -Math.abs(h - 0.3); if (k > bk) { bk = k; best = q } }
    return best
  }

  private get anchor() { return this.engine.rig.target }
  get effRate() { const s = ui(); if (s.paused) return 0; let r = s.rate; if (this.slow) r = Math.min(r, this.slow.rate); return Math.min(r, this.client.maxRate) }

  private loop = (now: number) => {
    if (!this.running) return
    const ms = now - this.last, dt = Math.min(0.1, Math.max(0.0005, ms / 1000)); this.last = now
    // 偶发异常跳过该帧；连续失败才停止并提示
    try { this.frame(dt, now); this.fails = 0 } catch (e) { console.error(e); if (++this.fails > 20) { this.running = false; setUI({ error: `画面循环出错：${(e as Error).message}` }); return } }
    this.engine.adapt(ms)
    requestAnimationFrame(this.loop)
  }
  /** 推进一帧；自动化测试可直接调用 */
  frame(dt: number, now = performance.now()) {
    const s = ui(), e = this.engine, H = this.client.history
    if (s.mode === 'galaxy') e.galaxy.rate = s.paused ? 0 : s.galaxyRate
    else if (s.replay.on) this.replayFrame(dt)
    else {
      if (this.slow && now > this.slow.until) { this.slow.rate *= Math.exp(dt * 1.6); if (this.slow.rate >= s.rate) this.slow = null }
      const r = this.effRate; this.client.tick(dt, r, this.anchor)
      if (H.frames.length) {
        // 显示时钟落后最新结果约一帧，在两次计算结果之间插值，画面与物理节奏互不影响
        const lag = r * this.gap * 1.3
        if (r > 0) this.clock = Math.max(this.clock, this.clock + dt * r + (H.end - lag - this.clock - dt * r) * Math.min(1, dt * 5)); else this.clock += (H.end - this.clock) * Math.min(1, dt * 14)
        if (this.clock > H.end || H.end - this.clock < r * 1e-3 + 1e-6 || r === 0 && H.end - this.clock < 1e-4 * Math.abs(H.end - H.start)) this.clock = H.end
        this.clock = Math.max(this.clock, H.start)
        const f = H.at(this.clock), L = this.client.frame
        if (f && L) this.show({ ...f, p: L.p, pk: L.pk, anchor: L.anchor, anchorId: L.anchorId })
      }
    }
    if (s.tool === 'place') this.updateGhost(now)
    e.render(dt); this.fxSound()
    if (now - this.sampleAt > 90) { this.sampleAt = now; this.sample() }
    if (now - this.tickAt > 160) { this.tickAt = now; this.publish(); this.tickTour(now); this.autosave(now) }
  }
  private show(f: Frame) {
    const e = this.engine; e.setFrame(f)
    if (f.p && f.anchorId) { const p = e.pos(f.anchorId); if (p) f.anchor = p }
  }
  private publish() {
    const s = ui(), e = this.engine, c = this.client, H = c.history, g = s.mode === 'galaxy', f = e.frame
    const list: Item[] = g || !f ? [] : [...f.ids].flatMap(id => { const d = this.defs.get(id); return d && d.type !== 'fragment' ? [{ id, name: d.name, type: d.type, parent: d.parent, color: colorOf(d) }] : [] })
    const same = list.length === s.list.length && list.every((x, i) => x.id === s.list[i].id && x.name === s.list[i].name)
    if (e.selected && !g && f && !f.ids.includes(e.selected) && performance.now() - this.bornAt > 3000) this.select(0)
    setUI({
      ...(same ? {} : { list }), frames: e.rig.frames.length, cam: e.rig.mode, fov: e.rig.fov,
      tele: { time: g ? e.galaxy.time : e.simTime, start: H.start, end: H.end, rate: this.effRate, maxRate: c.maxRate, limited: !s.paused && s.rate > c.maxRate * 1.02 && !this.slow, slow: !!this.slow, fps: e.fps, rw: e.renderW, rh: e.renderH, stats: c.stats, busy: e.lib.busy, tick: s.tele.tick + 1 },
    })
  }
  private fxSound() {
    if (!sound.on) return
    let st = 0, bh = 0; for (const [id, v] of this.engine.views) { if (!this.engine.pos(id)) continue; const k = Math.min(1, v.px / 260); if (isLuminous(v.def.type)) st = Math.max(st, k); if (v.def.type === 'blackhole') bh = Math.max(bh, k * 3) } sound.update(st, Math.min(1, bh))
  }

  // ————— 事件、自动慢动作 —————
  private handle(ev: SimEvent[], f: Frame) {
    for (const e of ev) {
      this.events.push({ time: 'time' in e ? e.time : f.time, e }); if (this.events.length > 3000) this.events.splice(0, 1000)
      this.engine.handleEvent(e)
      if (e.type === 'impact') {
        const A = this.defs.get(e.aId), B = this.defs.get(e.bId); if (!A || !B) continue
        this.engine.partHeat = 1; if (e.outcome === 'stellar') this.mergeStar(A, f, e.time)
        const scale = Math.max(A.r / Math.max(e.vImp, 1), 0.001)
        const im: Impact = { time: e.time, aId: e.aId, bId: e.bId, a: A.name, b: B.name, outcome: OUT[e.outcome] ?? e.outcome, vImp: e.vImp, angle: e.angle, energy: e.energy, scale }
        setUI(s => ({ impacts: [...s.impacts, im].slice(-20) })); sound.impact(Math.cbrt(e.energy / 1e32))
        if (B.r > A.r * 0.02) this.slowTo(scale * 0.6, 9)
        toast(`${B.name}撞上${A.name}：${im.outcome}，${fSpeed(e.vImp)}`, { label: '多视角回放', run: () => this.replayImpact(im) }, 12000)
      } else if (e.type === 'tidal') {
        const d = this.defs.get(e.id), by = this.defs.get(e.byId); if (!d || !by) continue
        this.engine.partHeat = 1; sound.impact(0.8)
        const v = Math.sqrt((2 * this.engine.G * by.m) / Math.max(1, Math.hypot(e.x - (this.engine.pos(e.byId)?.[0] ?? 0), e.y - (this.engine.pos(e.byId)?.[1] ?? 0), e.z - (this.engine.pos(e.byId)?.[2] ?? 0)))), scale = (d.r * 3) / v
        const im: Impact = { time: e.time, aId: e.byId, bId: e.id, a: by.name, b: d.name, outcome: '潮汐瓦解', vImp: v, angle: 0, energy: 0, scale }
        setUI(s => ({ impacts: [...s.impacts, im].slice(-20) })); this.slowTo(scale * 1.5, 6)
        toast(`${d.name}进入${by.name}的潮汐瓦解半径，被撕成碎片`, { label: '回放', run: () => this.replayImpact(im) }, 12000)
      }
    }
  }
  /** 恒星并合后按主序质光关系 L ∝ M^3.5 与新半径重新计算表面温度 */
  private mergeStar(A: BodyDef, f: Frame, time: number) {
    const i = f.ids.indexOf(A.id); if (i < 0 || A.type !== 'star' || !A.T) return
    const m = f.state[i * STRIDE + 9], r = f.state[i * STRIDE + 10], T = A.T * Math.pow(Math.pow(m / A.m, 3.5) * (A.r / r) ** 2, 0.25)
    this.merged.push({ time, id: A.id, m: A.m, r: A.r, T: A.T }); this.setDef(A.id, { m, r, T })
  }
  private merged: { time: number; id: number; m: number; r: number; T: number }[] = []
  private setDef(id: number, p: Partial<BodyDef>) { const d = this.defs.get(id); if (d) { this.defs.set(id, { ...d, ...p }); this.engine.setDefs(this.defs) } }
  private slowTo(rate: number, sec: number) { if (!ui().autoSlow || rate >= ui().rate) return; this.slow = { rate: Math.min(rate, this.slow?.rate ?? Infinity), until: performance.now() + sec * 1000 } }
  /** 预判即将发生的碰撞，提前放慢时间 */
  private watchApproach(f: Frame) {
    const s = ui(); if (!s.autoSlow || s.paused || s.replay.on) return
    const S = f.state, n = f.ids.length; if (n > 90) return
    for (let i = 0; i < n; i++) { if (f.frag[i]) continue; const a = i * STRIDE
      for (let j = i + 1; j < n; j++) { if (f.frag[j]) continue; const b = j * STRIDE, R = S[a + 10] + S[b + 10], big = Math.max(S[a + 10], S[b + 10])
        const d: D3 = [S[b] - S[a], S[b + 1] - S[a + 1], S[b + 2] - S[a + 2]], D = len(d); if (D > 60 * R || Math.min(S[a + 10], S[b + 10]) < big * 0.02) continue
        const w: D3 = [S[b + 3] - S[a + 3], S[b + 4] - S[a + 4], S[b + 5] - S[a + 5]], v = len(w), tc = -dot(d, w) / (v * v); if (tc <= 0) continue
        const miss = len(add(d, mul(w, tc))); if (miss > 2.6 * R) continue
        const T = big / v, want = Math.max(T * 0.6, (tc - R / v) / 2.2); if (want < Math.min(s.rate, this.slow?.rate ?? Infinity)) this.slow = { rate: want, until: performance.now() + 1500 }
      } }
  }

  // ————— 时间 —————
  setRate(r: number) { const o = ui().rate; if (r === o) return; this.slow = null; setUI({ rate: r, paused: false }); sound.rate(r > o) }
  togglePause() { const s = ui(); if (s.replay.on) { setUI({ replay: { ...s.replay, playing: !s.replay.playing } }); return } setUI({ paused: !s.paused }); sound.click() }
  step() { const s = ui(); if (s.replay.on) return; setUI({ paused: true }); if (s.mode === 'galaxy') { this.engine.galaxy.step(1); return } this.client.step(this.anchor) }
  // ————— 回放（只读取记录，不反向积分） —————
  enterReplay(t: number, speed?: number, multi = 0) { if (ui().mode === 'galaxy') return; const H = this.client.history; setUI({ replay: { on: true, t: Math.min(H.end, Math.max(H.start, t)), speed: speed ?? Math.max(this.effRate || ui().rate, 1e-9), playing: multi > 0, multi }, paused: true }); this.replayView = 0 }
  exitReplay() { this.clock = this.client.history.end; setUI({ replay: { ...ui().replay, on: false, playing: false, multi: 0 } }) }
  seek(t: number) { const r = ui().replay; if (!r.on) this.enterReplay(t); else setUI({ replay: { ...r, t } }) }
  replayImpact(im: Impact) {
    const H = this.client.history; if (im.time < H.start) { toast('这次碰撞已经超出历史记录范围'); return }
    this.enterReplay(im.time - im.scale * 7, im.scale * 0.9, 1); const g = this.engine.rig; g.second = im.bId; g.target = im.aId
    const f = H.at(ui().replay.t); if (f) this.engine.setFrame(f)
    g.setMode('dual'); g.setDist(this.engine.radius(im.aId) * 6); g.yaw = this.sunYaw(im.aId); this.mt = 0
  }
  private mt = 0
  private replayFrame(dt: number) {
    const s = ui(), r = s.replay, H = this.client.history; let t = r.t
    if (r.playing) {
      const n = Math.min(H.end, t + dt * r.speed)
      for (const x of this.events) if (x.time > t && x.time <= n) this.engine.handleEvent(x.e)
      t = n; if (n >= H.end) setUI({ replay: { ...r, t, playing: false } }); else setUI({ replay: { ...r, t } })
      if (r.multi) { this.mt += dt; const k = Math.floor(this.mt / 5); if (k !== this.replayView) { this.replayView = k; const g = this.engine.rig, y = this.sunYaw(g.target); g.flyTo(g.target, [5, 3, 9, 6][k % 4], { yaw: y + [0.9, -0.8, 2.6, 0.2][k % 4], pitch: [0.25, 0.7, -0.2, 1.2][k % 4], mode: 'orbit', T: 1.6 }) } }
    }
    const f = H.at(t); if (f) this.show(f)
  }
  /** 从历史时刻重新开始：载入最近的完整关键帧并正向积分到该时刻 */
  restartFrom(t: number) {
    const r = this.client.restartFrom(t); if (!r) return
    for (const { time, id, ...o } of this.merged.splice(0).reverse()) if (time > t) this.setDef(id, o); else this.merged.unshift({ time, id, ...o })
    this.events = this.events.filter(x => x.time <= t); this.engine.clearTrails(); this.clock = r.time; this.slow = null
    for (const x of Object.values(this.sel)) x.clear()
    setUI({ replay: { ...ui().replay, on: false, playing: false, multi: 0 }, paused: false, impacts: ui().impacts.filter(i => i.time <= t) }); toast(`已从 ${span(t)} 处重新开始计算`)
  }

  // ————— 选择与数据 —————
  select(id: number, open = true) {
    this.engine.selected = id; setUI({ selected: id, inspector: id > 0 && open })
    this.sel = this.newSel(); this.track = []; this.trackId = 0
    if (id) sound.click()
  }
  focus(id: number, k?: number) { const e = this.engine, d = this.defs.get(id); e.rig.flyTo(id, (k ?? (d?.type === 'blackhole' ? 4.4 : d && d.look.ring?.preset === 'saturn' ? 5.4 : 3.6)) * (innerWidth < innerHeight ? 1.55 : 1), { yaw: this.sunYaw(id), pitch: this.litPitch(id, 0.18) }); setUI({ cam: e.rig.mode }) }
  setPair(id: number) { this.engine.pair = id; setUI({ pair: id }); if (id) this.patchView({ distances: true }) }
  telemetry(id: number): Telemetry | null {
    const e = this.engine, def = this.defs.get(id), pos = e.pos(id), vel = e.vel(id), acc = e.acc(id), f = e.frame; if (!def || !pos || !vel || !acc || !f) return null
    const m = e.mass(id), r = e.trueRadius(id), G = e.G; let pe = 0
    f.ids.forEach((k, i) => { if (k === id) return; const o = i * STRIDE, d = Math.hypot(f.state[o] - pos[0], f.state[o + 1] - pos[1], f.state[o + 2] - pos[2]); pe -= (G * m * f.state[o + 9]) / d })
    const out: Telemetry = { id, name: def.name, def, m, r, rho: m / ((4 / 3) * Math.PI * r ** 3), pos, vel, acc, speed: len(vel), g: (G * m) / (r * r), vesc: Math.sqrt((2 * G * m) / r), ke: 0.5 * m * dot(vel, vel), pe }
    const el = e.elements(id)
    if (el) {
      const rel = sub(pos, el.primary.pos), d = len(rel), v = len(sub(vel, el.primary.vel)), a0 = mul(rel, (-G * (el.primary.m + m)) / d ** 3)
      // 扰动比例：实际相对加速度与两体加速度之差
      let ap: D3 = [0, 0, 0], M = 0; for (const k of el.primary.ids) { const a = e.acc(k), w = e.mass(k); if (a) { ap = add(ap, mul(a, w)); M += w } } ap = mul(ap, 1 / (M || 1))
      out.prim = { id: el.primary.id, name: el.primary.ids.length > 1 ? `${el.primary.ids.map(k => this.defs.get(k)?.name ?? '').slice(0, 2).join('与')}的质心` : this.defs.get(el.primary.id)?.name ?? '主天体', d, v, e: el.e, a: el.a, period: el.period, rp: el.rp, ra: el.ra, inc: (el.i * 180) / Math.PI, perturb: len(sub(sub(acc, ap), a0)) / len(a0), circ: Math.sqrt((G * (el.primary.m + m)) / d) }
    }
    return out
  }
  metric(w: Watch): number {
    const e = this.engine, f = e.frame; if (!f) return NaN
    if (w.metric === 'count') return f.ids.length
    const p = e.pos(w.id), v = e.vel(w.id); if (!p || !v) return NaN
    const rp = w.ref ? e.pos(w.ref) : null, rv = w.ref ? e.vel(w.ref) : null
    switch (w.metric) {
      case 'distance': return rp ? len(sub(p, rp)) : NaN
      case 'speed': return rv ? len(sub(v, rv)) : len(v)
      case 'mass': return e.mass(w.id)
      case 'gravity': return len(e.acc(w.id)!)
      case 'ecc': return e.elements(w.id)?.e ?? NaN
      case 'sma': return e.elements(w.id)?.a ?? NaN
      default: return this.client.stats?.e ?? NaN
    }
  }
  private sample() {
    const s = ui(), e = this.engine; if (s.mode === 'galaxy' || !e.frame || s.replay.on) return
    const t = e.simTime, st = this.client.stats
    this.watch.forEach((w, i) => this.watchSeries[i].push(t, this.metric(w)))
    if (st) { this.sys.ke.push(st.time, st.ke); this.sys.pe.push(st.time, st.pe); this.sys.e.push(st.time, st.e); this.sys.err.push(st.time, st.eErr); this.sys.p.push(st.time, st.pErr); this.sel.com.push(st.time, len(st.com)) }
    if (s.selected) {
      const q = this.telemetry(s.selected); if (!q) return
      this.sel.ke.push(t, q.ke); this.sel.pe.push(t, q.pe); this.sel.g.push(t, len(q.acc))
      if (q.prim) {
        this.sel.d.push(t, q.prim.d); this.sel.v.push(t, q.prim.v)
        if (this.trackId !== s.selected * 1e6 + q.prim.id) { const el = e.elements(s.selected)!; this.trackId = s.selected * 1e6 + q.prim.id; this.track = []; this.trackAxes = { P: el.P, Q: el.Q } }
        const pr = e.primaryOf(s.selected)!, r = sub(q.pos, pr.pos), a = this.trackAxes!, l = this.track[this.track.length - 1], x = dot(r, a.P), y = dot(r, a.Q)
        if (!l || Math.hypot(x - l.x, y - l.y) > q.prim.d * 0.004) { this.track.push({ x, y }); if (this.track.length > 2400) this.track.splice(0, 400) }
      }
    }
  }

  // ————— 编辑 —————
  private async now() { return { defs: [...this.defs.values()].map(d => ({ ...d })), state: await this.client.state() } }
  private async checkpoint() { const d = [...this.defs.values()].map(x => ({ ...x })), state = await this.client.state(); this.undoStack.push({ defs: d, state }); if (this.undoStack.length > 20) this.undoStack.shift(); this.redoStack = []; setUI({ undo: this.undoStack.length, redo: 0 }) }
  undo() { return this.travelEdit(this.undoStack, this.redoStack) }
  redo() { return this.travelEdit(this.redoStack, this.undoStack) }
  private editBusy = false
  /** 从 from 取出一个状态恢复，并把当前状态放进 to */
  private async travelEdit(from: typeof this.undoStack, to: typeof this.undoStack) {
    if (this.editBusy || !from.length || ui().mode === 'galaxy') return
    this.editBusy = true; const gen = this.sceneAt
    try {
      this.exitReplayIfNeeded(); const cur = await this.now(); if (gen !== this.sceneAt) return
      const u = from.pop(); if (!u) return; to.push(cur)
      const { epoch, paused, rate, selected } = ui(), w = this.watch, imp = ui().impacts.filter(x => x.time <= u.state.time)
      this.install(u.defs, u.state, epoch, w); setUI({ undo: this.undoStack.length, redo: this.redoStack.length, paused, rate, impacts: imp }); if (selected && this.defs.has(selected)) this.select(selected)
    } finally { this.editBusy = false }
  }
  private exitReplayIfNeeded() { if (ui().replay.on) this.exitReplay() }
  editBody(id: number, patch: Partial<BodyDef>, save = true) {
    const d = this.defs.get(id); if (!d) return; this.exitReplayIfNeeded()
    if (save) void this.checkpoint()
    const n: BodyDef = { ...d, ...(patch.type ? { j2: undefined } : {}), ...patch, look: { ...d.look, ...patch.look }, bh: patch.bh ? { ...d.bh!, ...patch.bh } : d.bh }
    this.defs.set(id, n); this.engine.setDefs(this.defs)
    const p: Partial<PhysBody> = {}; if (patch.m !== undefined) p.m = patch.m; if (patch.r !== undefined) p.r = patch.r; if (patch.type) { p.cls = physClass(patch.type); p.j2 = undefined }
    if (patch.pos) { p.x = patch.pos[0]; p.y = patch.pos[1]; p.z = patch.pos[2] } if (patch.vel) { p.vx = patch.vel[0]; p.vy = patch.vel[1]; p.vz = patch.vel[2] }
    if (Object.keys(p).length) this.client.edit(id, p)
  }
  /** 修改相对主天体的速度。k 为倍数；dv 为沿顺行、法向、径向的增量 (m/s) */
  changeVelocity(id: number, o: { k?: number; dv?: D3; preset?: 'circular' | 'retro' | 'escape' | 'stop'; speed?: number; rd?: number }) {
    const e = this.engine, pr = e.primaryOf(id), p = e.pos(id), v = e.vel(id); if (!pr || !p || !v) return
    const r = sub(p, pr.pos), w = sub(v, pr.vel); let n = nrm(cross(r, w)); if (!(len(cross(r, w)) > 1e-9 * len(r) * (len(w) + 1e-9))) n = [0, 0, 1]
    const t = nrm(cross(n, r)), vc = Math.sqrt((e.G * (pr.m + e.mass(id))) / len(r)); let q = w
    if (o.k !== undefined) q = mul(w, o.k); if (o.speed !== undefined) q = mul(len(w) > 0 ? nrm(w) : t, o.speed)
    if (o.dv) q = add(q, add(add(mul(nrm(len(w) > 0 ? w : t), o.dv[0]), mul(n, o.dv[1])), mul(nrm(r), o.dv[2])))
    if (o.preset === 'circular') q = mul(t, vc); if (o.preset === 'retro') q = mul(t, -vc); if (o.preset === 'escape') q = mul(len(w) > 0 ? nrm(w) : t, vc * Math.SQRT2 * 1.001); if (o.preset === 'stop') q = [0, 0, 0]
    const dq = sub(q, w); this.moveGroup(id, o.rd ? mul(nrm(r), o.rd - len(r)) : null, dq)
  }
  /** 卫星跟随主星一起改变速度和位置 */
  private moveGroup(id: number, dp: D3 | null, dv: D3) {
    this.exitReplayIfNeeded(); void this.checkpoint()
    const e = this.engine; for (const [k, d] of this.defs) { if (k !== id && !(d.parent === id && e.primaryOf(k)?.id === id)) continue; const p = e.pos(k), v = e.vel(k); if (!p || !v) continue; const np = dp ? add(p, dp) : p, nv = add(v, dv); this.client.edit(k, { vx: nv[0], vy: nv[1], vz: nv[2], ...(dp ? { x: np[0], y: np[1], z: np[2] } : {}) }) }
    this.engine.clearTrails()
  }
  remove(id: number) { const d = this.defs.get(id); if (!d) return; this.exitReplayIfNeeded(); void this.checkpoint(); this.client.remove(id); if (ui().selected === id) this.select(0); toast(`已删除${d.name}`, { label: '撤销', run: () => void this.undo() }) }
  duplicate(id: number) {
    const d = this.defs.get(id), p = this.engine.pos(id), v = this.engine.vel(id), pr = this.engine.primaryOf(id); if (!d || !p || !v) return; this.exitReplayIfNeeded(); void this.checkpoint()
    const nid = this.newId(); this.bornAt = performance.now(); let np = add(p, [this.engine.trueRadius(id) * 12, 0, 0]), nv = v
    if (pr) { const r = sub(p, pr.pos), w = sub(v, pr.vel), n = nrm(cross(r, w)), a = 0.35, rot = (x: D3): D3 => add(add(mul(x, Math.cos(a)), mul(cross(n, x), Math.sin(a))), mul(n, dot(n, x) * (1 - Math.cos(a)))); np = add(pr.pos, rot(r)); nv = add(pr.vel, rot(w)) }
    this.insert({ ...d, id: nid, name: `${d.name} 副本`, m: this.engine.mass(id), r: this.engine.trueRadius(id), pos: np, vel: nv }); this.select(nid); toast(`已复制${d.name}，放在同一轨道前方 20°`)
  }
  newId() { return Math.max(1000, ...this.defs.keys(), ...(this.client.frame?.ids ?? [])) + 1 }
  private insert(d: BodyDef) { this.defs.set(d.id, d); this.engine.setDefs(this.defs); this.client.add(phys(d)) }
  setG(k: number) { this.exitReplayIfNeeded(); this.engine.G = G0 * k; setUI({ G: k }); this.client.setOptions({ G: G0 * k }) }

  // ————— 创建 —————
  draftBody(d: Draft, pos: D3, vel: D3, id = this.newId()): BodyDef {
    if (d.type === 'cluster') return makeBody('blackhole', id, { name: d.name || '星团中心', m: d.m * 0.02, r: Math.max(1, d.r * 1e-9), pos, vel, bh: { ...template('blackhole').bh!, brightness: 0 } })
    const t = template(d.type), look = { ...t.look, seed: (id * 7919 + Math.round(d.m % 97)) % 997 }, lum = isLuminous(d.type) || d.type === 'blackhole'
    if (!lum) {
      if (d.useColor) { const c = new THREE.Color(d.color), hex = (k: number) => '#' + c.clone().multiplyScalar(k).getHexString(); look.c0 = hex(0.55); look.c1 = d.color; look.c2 = '#' + c.clone().lerp(new THREE.Color('#ffffff'), 0.4).getHexString(); if (look.bands) look.bands = { ...look.bands, palette: [0.55, 0.9, 1.25, 0.7, 1.4, 1, 1.5, 0.8].map(k => hex(k)) } }
      if (d.type !== 'gas') { look.ocean = d.ocean || undefined; look.clouds = d.clouds || undefined }
      look.atmo = d.atmo > 0 && !['asteroid', 'comet'].includes(d.type) ? { ...(t.look.atmo ?? template('ocean').look.atmo!) } : undefined
      if (look.atmo) { const a = look.atmo; a.rayleigh = a.rayleigh.map(v => v * d.atmo) as D3; a.mie *= d.atmo }
      if (d.ring) look.ring = { inner: 1.35, outer: 2.4, preset: 'dust' }
    }
    return makeBody(d.type, id, { name: d.name || undefined, m: d.m, r: d.r, T: d.T, spin: d.spin, pos, vel, look, ...(d.name ? {} : { name: makeBody(d.type, id).name }) })
  }
  /** 屏幕坐标投射到参考平面（过目标天体的黄道面；视线过平时改用朝向相机的平面） */
  planePoint(x: number, y: number): D3 | null {
    const e = this.engine, c = e.rig.pos, d = e.rayDir(x, y), o = e.pos(e.rig.target) ?? [0, 0, 0]; let n: D3 = [0, 0, 1]
    const view = nrm(sub(o, c)); if (Math.abs(view[2]) < 0.12) n = view
    const k = dot(d, n); let t = dot(sub(o, c), n) / k; const D = len(sub(o, c)); if (!(t > 0) || t > D * 30) t = D
    return add(c, mul(d, t))
  }
  private domAt(p: D3): { id: number; pos: D3; vel: D3; m: number } | null { const f = this.engine.frame; if (!f) return null; let b = -1, bs = 0; f.ids.forEach((_, i) => { if (f.frag[i]) return; const o = i * STRIDE, d = Math.hypot(f.state[o] - p[0], f.state[o + 1] - p[1], f.state[o + 2] - p[2]), k = f.state[o + 9] / d ** 3; if (k > bs) { bs = k; b = i } }); if (b < 0) return null; const o = b * STRIDE, S = f.state; return { id: f.ids[b], pos: [S[o], S[o + 1], S[o + 2]], vel: [S[o + 3], S[o + 4], S[o + 5]], m: S[o + 9] } }
  place: { at: D3 | null; drag: D3 | null; ref: number; rel: D3 | null } = { at: null, drag: null, ref: 0, rel: null }
  private ghostAt = 0; private ghostBusy = false
  startPlacing(d: Draft) { this.exitReplayIfNeeded(); setUI({ draft: d, tool: 'place', placeInfo: '在画面中点击放置；按住拖动可设定发射方向和速度' }); this.place = { at: null, drag: null, ref: 0, rel: null } }
  stopPlacing() { this.engine.ghost = []; this.place.at = null; setUI({ tool: 'select', placeInfo: '' }) }
  placeAt(x: number, y: number) { const p = this.planePoint(x, y); if (!p) return; const r = this.domAt(p); this.place = { at: p, drag: null, ref: r?.id ?? 0, rel: r ? sub(p, r.pos) : null } }
  placeDrag(x: number, y: number) { const p = this.planePoint(x, y), a = this.placePos(); if (p && a) this.place.drag = sub(p, a) }
  /** 放置点跟随参考天体移动，避免高倍速时漂走 */
  private placePos(): D3 | null { const q = this.place; const r = q.ref ? this.engine.pos(q.ref) : null; return r && q.rel ? add(r, q.rel) : q.at }
  private launch(d: Draft): { pos: D3; vel: D3; rel: number; ref: { id: number; pos: D3; vel: D3; m: number } | null } | null {
    const pos = this.placePos(); if (!pos) return null
    const ref = this.domAt(pos); if (!ref) return { pos, vel: [0, 0, 0], rel: 0, ref }
    const r = sub(pos, ref.pos), R = len(r), vc = Math.sqrt((this.engine.G * (ref.m + d.m)) / R), n: D3 = Math.abs(r[2]) > 0.9 * R ? [1, 0, 0] : [0, 0, 1], t = nrm(cross(n, r)), n2 = nrm(cross(r, t)); let w: D3
    if (this.place.drag && len(this.place.drag) > R * 0.02) w = mul(nrm(this.place.drag), vc * Math.min(4, (len(this.place.drag) / R) * 1.6))
    else if (d.vel === 'retro') w = mul(t, -vc); else if (d.vel === 'escape') w = mul(t, vc * Math.SQRT2 * 1.001); else if (d.vel === 'rest') w = [0, 0, 0]
    else if (d.vel === 'custom') { const a = (d.dir * Math.PI) / 180, b = (d.elev * Math.PI) / 180; w = mul(add(add(mul(t, Math.cos(a) * Math.cos(b)), mul(nrm(r), Math.sin(a) * Math.cos(b))), mul(n2, Math.sin(b))), d.speed) }
    else w = mul(t, vc)
    return { pos, vel: add(ref.vel, w), rel: len(w), ref }
  }
  private updateGhost(now: number) {
    const d = ui().draft; if (!d || this.ghostBusy || now - this.ghostAt < 110 || !this.placePos()) return
    const L = this.launch(d); if (!L) return; this.ghostAt = now; this.ghostBusy = true
    const b = this.draftBody(d, L.pos, L.vel, 999999), mu = L.ref ? this.engine.G * (L.ref.m + d.m) : 1, R = L.ref ? len(sub(L.pos, L.ref.pos)) : 1, en = (L.rel * L.rel) / 2 - mu / R, a = -mu / (2 * en)
    const hz = en < 0 ? Math.min(1.05 * 2 * Math.PI * Math.sqrt(a ** 3 / mu), 30 * 2 * Math.PI * Math.sqrt(R ** 3 / mu)) : 6 * Math.sqrt(R ** 3 / mu)
    void this.client.predict(phys(b), hz).then(p => {
      this.ghostBusy = false; if (ui().tool !== 'place') return
      const k = L.ref ? p.ids.indexOf(L.ref.id) : -1, S = p.times.length, pts: D3[] = []
      for (let i = 0; i < S; i++) { const x = p.path[i * 3]; if (!Number.isFinite(x)) break; const o = k >= 0 ? (k * S + i) * 3 : -1; pts.push(o >= 0 ? [x - p.paths[o], p.path[i * 3 + 1] - p.paths[o + 1], p.path[i * 3 + 2] - p.paths[o + 2]] : [x, p.path[i * 3 + 1], p.path[i * 3 + 2]]) }
      const hit = p.end === 'impact'; this.engine.ghost = [{ pts, color: hit ? [0.95, 0.45, 0.3] : [0.66, 0.84, 0.76], ref: k >= 0 ? L.ref!.id : undefined }]
      const nm = L.ref ? this.defs.get(L.ref.id)?.name : ''
      setUI({ placeInfo: `${nm ? `距${nm} ${fDist(R)}，` : ''}相对速度 ${fSpeed(L.rel)}，${hit ? `将撞上${this.defs.get(p.hitId)?.name ?? '其他天体'}` : en < 0 ? `椭圆轨道，周期约 ${span(2 * Math.PI * Math.sqrt(a ** 3 / mu))}` : '超过逃逸速度，轨道不闭合'}` })
    })
  }
  commitPlace(keep = false) {
    const d = ui().draft; if (!d) return 0; const L = this.launch(d); if (!L) return 0
    void this.checkpoint(); const b = this.draftBody(d, L.pos, L.vel); this.bornAt = performance.now()
    if (!d.name) { const n = d.type === 'cluster' ? '星团中心' : template(d.type).label; let k = 1; while ([...this.defs.values()].some(x => x.name === `${n} ${k}`)) k++; b.name = `${n} ${k}` }
    if (L.ref && !isLuminous(b.type) && b.type !== 'blackhole') b.parent = L.ref.id
    this.defs.set(b.id, b); this.engine.setDefs(this.defs)
    this.client.add(phys(b), d.type === 'cluster' ? cluster(d.clusterN, d.m, d.r, L.pos, L.vel, b.id) : undefined)
    sound.place(); this.place = { at: null, drag: null, ref: 0, rel: null }; this.engine.ghost = []
    if (!keep) { this.stopPlacing(); this.select(b.id) } toast(`已创建${b.name}`, { label: '撤销', run: () => void this.undo() }); return b.id
  }
  /** 直接在目标附近生成（手势与“一键放入轨道”使用） */
  spawnNear(d: Draft, k = 9) { const e = this.engine, id = e.rig.target, p = e.pos(id); if (!p) return 0; const c = nrm(sub(e.rig.pos, p)), q = add(p, mul(nrm([c[0], c[1], 0]), Math.min(e.trueRadius(id) * k, e.rig.dist * 0.5))); const r = this.domAt(q); this.place = { at: q, drag: null, ref: r?.id ?? 0, rel: r ? sub(q, r.pos) : null }; setUI({ draft: d }); return this.commitPlace() }
  replaceBody(id: number, d: Draft) { const o = this.defs.get(id), p = this.engine.pos(id), v = this.engine.vel(id); if (!o || !p || !v || d.type === 'cluster') return; const b = this.draftBody({ ...d, name: d.name || o.name }, p, v, id); b.parent = o.parent; this.editBody(id, { ...b }); this.defs.set(id, b); this.engine.setDefs(this.defs); toast(`${o.name}已替换为${b.name}（${template(b.type).label}）`, { label: '撤销', run: () => void this.undo() }) }

  // ————— 抓取与抛掷（鼠标工具与手势共用） —————
  grab: { id: number; off: D3; v0: D3; wasPaused: boolean; hist: { t: number; p: D3 }[]; at: number } | null = null
  grabStart(id: number, x: number, y: number) { const p = this.engine.pos(id), q = this.planePoint(x, y); if (!p || !q || this.grab) return; this.exitReplayIfNeeded(); void this.checkpoint(); this.grab = { id, off: sub(p, q), v0: [...this.engine.vel(id)!] as D3, wasPaused: ui().paused, hist: [], at: 0 }; if (id === this.engine.rig.target) this.engine.rig.flyTo(this.engine.primaryOf(id)?.id ?? id, undefined, { dist: this.engine.rig.dist }); this.select(id, false); setUI({ paused: true }) }
  grabMove(x: number, y: number) { const g = this.grab, q = this.planePoint(x, y), n = performance.now(); if (!g || !q) return; const p = add(q, g.off); g.hist.push({ t: n, p }); g.hist = g.hist.filter(h => n - h.t < 140); if (n - g.at > 45) { g.at = n; this.client.edit(g.id, { x: p[0], y: p[1], z: p[2] }) } }
  /** 松手：最近 0.14 秒的手部速度换算为以当地圆轨道速度为尺度的发射速度。没有甩动时保留原来的速度，只改变位置 */
  grabEnd() {
    const g = this.grab; if (!g) return; this.grab = null
    if (!g.hist.length) { setUI({ paused: g.wasPaused }); return }
    const now = performance.now(), p = g.hist[g.hist.length - 1].p, h = g.hist.filter(x => now - x.t < 200), r = this.domAt2(p, g.id); let v = g.v0
    if (h.length > 1 && r) { const a = h[0], dt = (h[h.length - 1].t - a.t) / 1000, w = mul(sub(p, a.p), 1 / Math.max(dt, 0.016)), R = len(sub(p, r.pos)), vc = Math.sqrt((this.engine.G * r.m) / R), k = len(w) / R; if (k > 0.05) v = add(r.vel, mul(nrm(w), vc * Math.min(3, k * 0.6))) }
    this.client.edit(g.id, { x: p[0], y: p[1], z: p[2], vx: v[0], vy: v[1], vz: v[2] }); setUI({ paused: g.wasPaused }); this.engine.clearTrails(); sound.place()
  }
  private domAt2(p: D3, skip: number) { const f = this.engine.frame!; let b = -1, bs = 0; f.ids.forEach((id, i) => { if (f.frag[i] || id === skip) return; const o = i * STRIDE, d = Math.hypot(f.state[o] - p[0], f.state[o + 1] - p[1], f.state[o + 2] - p[2]), k = f.state[o + 9] / d ** 3; if (k > bs) { bs = k; b = i } }); if (b < 0) return null; const o = b * STRIDE, S = f.state; return { pos: [S[o], S[o + 1], S[o + 2]] as D3, vel: [S[o + 3], S[o + 4], S[o + 5]] as D3, m: S[o + 9] } }

  // ————— 视图与摄影 —————
  patchView(p: Partial<ViewOptions>) { const v = { ...ui().view, ...p }; if (p.trails && !ui().view.trails) this.engine.clearTrails(); this.engine.view = v; setUI({ view: v }) }
  patchPost(p: Partial<PostParams>) { const v = { ...ui().post, ...p }; this.engine.postP = v; setUI({ post: v }) }
  /** save 为 false 时只临时切换，不写入用户设置（帧率测试使用） */
  setQuality(q: QualityName, save = true) { this.engine.setQuality(q); setBeltCount(QUALITY[q].belt); setUI({ quality: q }); if (save) persist() }
  setDynamic(on: boolean, save = true) { this.engine.dynamicRes = on; setUI({ dynamicRes: on }); if (save) persist() }
  setCam(m: CamMode) {
    const e = this.engine, g = e.rig; if (m === 'dual' || m === 'chase') { const s = ui().pair || (e.primaryOf(g.target)?.id ?? 0); if (!s) { toast('需要两个天体：请先在数据面板选择第二个天体'); return } g.second = s }
    if (m === 'surface') { const d = this.defs.get(g.target); if (!d || isLuminous(d.type) || d.type === 'blackhole') { toast('表面近景只适用于有表面的天体'); return } const v = e.views.get(g.target)!; const s = [...this.defs.values()].find(x => isLuminous(x.type) && e.pos(x.id)); if (s) { const l = nrm(sub(e.pos(s.id)!, e.pos(g.target)!)), x = l[0] * v.X.x + l[1] * v.X.y + l[2] * v.X.z, y = l[0] * v.Y.x + l[1] * v.Y.y + l[2] * v.Y.z; g.lon = Math.atan2(y, x) - 1.05; g.lat = 0.3 } }
    if (m === 'top') g.setDist(e.mode === 'galaxy' ? 40e6 : g.goalDist); g.setMode(m); setUI({ cam: m }); if (m === 'free') toast('自由飞行：W A S D 移动，Q E 升降，拖动转向，滚轮调速，Shift 加速')
    if (m === 'travel') toast('飞船驾驶：W 加大推力，S 减速，A D 横移，拖动转向')
  }
  setFov(v: number) { this.engine.rig.fov = v; setUI({ fov: v }) }
  addKey(dur: number) { const k = this.engine.rig.capture(dur); if (k) { this.engine.rig.frames.push(k); setUI({ frames: this.engine.rig.frames.length }); sound.click() } }
  clearKeys() { this.engine.rig.frames = []; setUI({ frames: 0 }) }
  playKeys(record = false) { const g = this.engine.rig; if (g.frames.length < 2) { toast('至少需要两个关键帧'); return } g.loop = ui().loop && !record; if (record) this.startRecording(); g.play(); setUI({ playing: true, cam: 'keys' }) }
  stopKeys() { this.engine.rig.playT = -1; this.setCam('orbit'); setUI({ playing: false }) }
  async screenshot(w: number, h: number) { try { const b = await this.engine.screenshot(w, h); download(b, `cosmoslab-${w}x${h}-${Date.now()}.png`); toast(`已导出 ${w}×${h} 截图`) } catch (e) { toast(`截图失败：${(e as Error).message}`) } }
  private rec: MediaRecorder | null = null
  startRecording(mbps = 40) {
    if (PREVIEW) { toast('预览页不支持导出视频，请使用电脑版'); return }
    if (this.rec) return
    const type = ['video/mp4;codecs=avc1.640033', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)); if (!type) { toast('当前浏览器不支持录制视频'); return }
    const chunks: Blob[] = [], r = new MediaRecorder(this.engine.canvas.captureStream(60), { mimeType: type, videoBitsPerSecond: mbps * 1e6 })
    r.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }; r.onstop = () => { const b = new Blob(chunks, { type }); if (PREVIEW) return; download(b, `cosmoslab-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`); toast(`视频已保存，${(b.size / 1e6).toFixed(1)} MB`) }
    r.start(1000); this.rec = r; setUI({ recording: true })
  }
  stopRecording() { this.rec?.stop(); this.rec = null; setUI({ recording: false }) }

  // ————— 存档 —————
  async capture(name: string, kind: SaveData['kind']): Promise<SaveData> {
    const s = ui(), g = this.engine.rig, gal = s.mode === 'galaxy', galaxy = gal ? { key: s.galaxyKey, rate: s.galaxyRate, state: await this.engine.galaxy.save() } : undefined, state = gal ? { ...EMPTY_STATE, time: galaxy!.state.time } : await this.client.state(); let thumb: Blob | undefined; if (kind !== 'auto') try { thumb = await this.engine.screenshot(320, 180) } catch { /* 缩略图可缺省 */ }
    return { name, date: Date.now(), kind, title: s.title, expId: s.expId, params: s.params, epoch: s.epoch, rate: s.rate, G: s.G, defs: [...this.defs.values()].map(d => ({ ...d })), state, focus: g.target, cam: { yaw: g.yaw, pitch: g.pitch, dist: g.dist }, view: { ...s.view }, frames: g.frames, thumb, ...(galaxy ? { galaxy } : {}) }
  }
  /** run 为 true 时载入后立即继续运行 */
  restore(d: SaveData, run = false) {
    this.leaveTour()
    if (d.galaxy) {
      const g = d.galaxy; setUI({ galaxyRate: g.rate }); this.loadGalaxy(g.key, g.state); this.engine.rig.flyTo(1, undefined, { instant: true, dist: d.cam.dist, yaw: d.cam.yaw, pitch: d.cam.pitch, mode: 'orbit' })
      this.engine.rig.frames = d.frames ?? []; setUI({ title: d.title, paused: !run }); toast(run ? `已接着“${d.title}”继续` : `已载入“${d.name}”，当前为暂停状态`); return
    }
    const alive = new Set(d.state.bodies.map(b => b.id)), x = allExperiments.find(e => e.id === d.expId), org = x && d.expId !== 'galaxies' ? x.build(Object.fromEntries(x.params.map(q => [q.key, d.params[q.key] ?? q.def]))) : null; this.scene = { guides: org?.guides, nebula: org?.nebula, bodies: [], rate: d.rate, focus: d.focus, view: { dist: d.cam.dist, yaw: d.cam.yaw, pitch: d.cam.pitch }, watch: [] }
    this.install(d.defs, d.state, d.epoch, org ? org.watch.filter(w => w.metric === 'count' || alive.has(w.id)) : []); this.pendingView = true; this.undoStack = []; this.redoStack = []; this.sceneAt = performance.now()
    this.engine.rig.frames = d.frames ?? []; this.patchView(d.view as Partial<ViewOptions>); setUI({ expId: d.expId, params: d.params, title: d.title, rate: d.rate, paused: !run, undo: 0, redo: 0 }); toast(run ? `已接着“${d.title}”继续` : `已载入“${d.name}”，当前为暂停状态`)
  }
  // ————— 自动保存 —————
  private savedAt = 0; private savedTime = NaN
  /** 每分钟把当前场景写进同一个位置。星系的状态在显存里，数据较大，改为每两分钟一次 */
  private autosave(now: number) {
    const s = ui(), gal = s.mode === 'galaxy', T = gal ? this.engine.galaxy.time : this.engine.simTime; if (now - this.savedAt < (gal ? 120000 : 60000) || now - this.sceneAt < 45000 || s.replay.on || s.tour || s.bench || this.pendingView || T === this.savedTime) return
    this.savedAt = now; const gen = this.sceneAt, t = T
    void this.capture(s.title, 'auto').then(d => { if (gen === this.sceneAt) { this.savedTime = t; return putSave({ ...d, id: AUTO_ID }) } }).catch(e => console.warn('自动保存失败', e))
  }

  // ————— 日期 —————
  /** 以指定日期的行星位置重新开始标准太阳系 */
  jumpDate(ms: number) { const p = ui().expId === 'solar' ? ui().params : {}; this.loadExperiment('solar', { ...p, epoch: ms }) }

  // ————— 讲解导览 —————
  private touring = false; private stepAt = 0; private stepGen = 0; private tourTick = 0
  private leaveTour() { if (!this.touring && ui().tour) setUI({ tour: null }) }
  startTour(id: string) { if (!TOURS.some(t => t.id === id)) return; setUI({ panel: null, hideUI: false, welcome: false, tool: 'select', tour: { id, i: 0, auto: true, f: 0 } }); this.engine.ghost = []; void this.tourStep(0, true) }
  exitTour() { this.stepGen++; setUI({ tour: null }) }
  tourGo(d: number) { const t = ui().tour, x = t && TOURS.find(q => q.id === t.id); if (!t || !x) return; const i = t.i + d; if (i < 0) return; if (i >= x.steps.length) { this.exitTour(); toast(`“${x.title}”已结束，可以自由探索了`); return } void this.tourStep(i) }
  /** 用户自己操作画面时停止自动前进 */
  tourHold() { const t = ui().tour; if (t?.auto) setUI({ tour: { ...t, auto: false } }) }
  tourAuto(on: boolean) { const t = ui().tour; if (t) { this.stepAt = performance.now(); setUI({ tour: { ...t, auto: on, f: 0 } }) } }
  private async tourStep(i: number, reload = false) {
    const t = ui().tour, s = TOURS.find(q => q.id === t?.id)?.steps[i]; if (!t || !s) return
    const gen = ++this.stepGen; setUI({ tour: { ...t, i, f: 0 } }); this.stepAt = Infinity
    let fresh = false; this.touring = true
    try {
      if (s.galaxy) { if (reload || ui().mode !== 'galaxy' || ui().galaxyKey !== s.galaxy) { this.loadGalaxy(s.galaxy); fresh = true } }
      else if (s.exp && (reload || ui().mode === 'galaxy' || ui().expId !== s.exp)) { this.loadExperiment(s.exp, s.params); fresh = true }
    } finally { this.touring = false }
    for (let k = 0; k < 400 && this.pendingView; k++) await new Promise(r => setTimeout(r, 25))
    if (gen !== this.stepGen || !ui().tour) return
    this.select(0); if (ui().replay.on) this.exitReplay()
    if (s.rate) setUI({ rate: s.rate }); setUI({ paused: false })
    if (s.focus !== undefined && this.engine.pos(s.focus)) {
      const narrow = innerWidth < innerHeight ? 1.45 : 1
      this.engine.rig.flyTo(s.focus, s.k && s.k * narrow, { yaw: s.yaw ?? this.sunYaw(s.focus), pitch: s.pitch ?? 0.18, dist: s.dist && s.dist * narrow, T: s.fly ?? 3.4, instant: fresh, mode: 'orbit' }); setUI({ cam: 'orbit' })
    }
    this.stepAt = performance.now()
  }
  private tickTour(now: number) {
    // 载入贴图等造成的停顿不计入停留时间，否则讲解还没看完就会跳走
    const gap = now - this.tourTick; this.tourTick = now; if (gap > 500) this.stepAt += Math.min(gap - 500, Math.max(0, now - this.stepAt))
    const t = ui().tour; if (!t || !t.auto) return
    const s = TOURS.find(q => q.id === t.id)!.steps[t.i], f = Math.min(1, Math.max(0, (now - this.stepAt) / 1000 / stepSec(s)))
    if (f >= 1) this.tourGo(1); else if (Math.abs(f - t.f) > 0.004) setUI({ tour: { ...t, f } })
  }

  exportBodies(): string {
    const s = ui(), st = this.client.stats
    return JSON.stringify({ app: 'CosmosLab', title: s.title, epoch: s.epoch ? new Date(s.epoch).toISOString() : null, simTimeSeconds: this.engine.simTime, G: this.engine.G, frame: 'J2000 黄道坐标，SI 单位', stats: st, bodies: s.list.map(i => { const t = this.telemetry(i.id); if (!t) return null; const { def, prim, ...o } = t; return { ...o, type: def.type, orbit: prim } }).filter(Boolean) }, null, 2)
  }
}
const EMPTY_STATE: FullState = { bodies: [], particles: null, opt: {} as FullState['opt'], time: 0 } as unknown as FullState
export function colorOf(d: BodyDef) { if (d.type === 'blackhole') return '#e8b48a'; if (isLuminous(d.type)) { const c = kelvin(d.T ?? 5772).clone(); c.lerp(new THREE.Color('#fff'), 0.25); const m = Math.max(c.r, c.g, c.b); return '#' + c.multiplyScalar(1 / m).getHexString() } return avgColor(d) }
export const lumText = (d: BodyDef, r: number) => luminosity(r, d.T ?? 0) / L_SUN
export { AU, YEAR }
export const lab = new Lab()
