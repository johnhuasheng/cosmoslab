import type { Frame, FromWorker, FullState, ToWorker } from './protocol'
import { STRIDE } from './protocol'
import type { ParticleSet, PhysBody, SimEvent, SimOptions, SimStats } from './types'
import Worker from './worker?worker'

export interface Prediction { path: Float64Array; ids: Int32Array; paths: Float64Array; times: Float64Array; end: 'ok' | 'impact'; hitId: number }

/** 主线程侧的模拟客户端：发出推进请求，接收状态帧，维护历史 */
export class SimClient {
  private w: Worker
  private pending = false
  private gen = 0
  private wait = new Map<number, (v: never) => void>()
  private tok = 1
  frame: Frame | null = null
  stats: SimStats | null = null
  /** 实测可达的最大时间倍率（模拟秒 / 真实秒） */
  maxRate = Infinity
  limited = false
  loadMs = 0
  history = new History()
  onEvents: (e: SimEvent[], f: Frame) => void = () => {}
  onFrame: (f: Frame) => void = () => {}
  private acc = 0
  private lastKey = -Infinity

  constructor() {
    this.w = new Worker()
    this.w.onmessage = (e: MessageEvent<FromWorker>) => this.recv(e.data)
    this.w.onerror = e => console.error('物理线程错误', e.message)
  }
  private send(m: ToWorker, tr: Transferable[] = []) { this.w.postMessage(m, tr) }

  load(bodies: PhysBody[], particles: ParticleSet | null, opt?: Partial<SimOptions>, time = 0, forward = 0) {
    this.gen++; this.pending = false; this.acc = 0; this.frame = null; this.stats = null; this.maxRate = Infinity; this.limited = false; this.lastKey = -Infinity
    this.history.clear()
    this.send({ t: 'load', bodies, particles, opt, time, forward })
    this.poll()
  }
  /** 请求当前状态但不推进 */
  poll(anchor = 0) { this.pending = true; this.send({ t: 'advance', dt: 0, budget: 1, anchorId: anchor, gen: this.gen }) }

  /** 每帧调用：累计需要推进的模拟时间，上一批结果返回后再发下一批 */
  tick(dtReal: number, rate: number, anchor: number) {
    this.acc += dtReal * rate
    if (this.pending) { this.acc = Math.min(this.acc, rate * 0.1); return }
    if (rate <= 0) return
    this.pending = true
    const now = performance.now(), key = now - this.lastKey > 2500
    if (key) this.lastKey = now
    this.send({ t: 'advance', dt: this.acc, budget: 28, anchorId: anchor, gen: this.gen, key })
    this.asked = this.acc; this.acc = 0
  }
  private asked = 0
  step(anchor: number) { if (!this.pending) { this.pending = true; this.send({ t: 'step', anchorId: anchor, gen: this.gen }) } }

  private recv(m: FromWorker) {
    if (m.t === 'frame') {
      if (m.gen !== this.gen) return
      this.pending = false
      this.frame = m.frame; this.stats = m.stats; this.loadMs = this.loadMs * 0.9 + m.cost * 0.1
      if (m.asked > 0) {
        const lag = m.asked - m.achieved
        // 未完成的部分：若只是不足一个固定步长则留到下一帧，否则说明算力不足
        if (lag > 0 && lag <= m.stats.dt * 1.001) { this.acc += lag; this.limited = false }
        else this.limited = lag > m.asked * 0.12
        if (m.cost > 3 && m.achieved > 0) { const r = (m.achieved / m.cost) * 1000 * 0.85; this.maxRate = this.maxRate === Infinity ? r : this.maxRate * 0.85 + r * 0.15 }
        else if (m.cost < 1.5) this.maxRate = Math.max(this.maxRate === Infinity ? 0 : this.maxRate, (m.achieved / Math.max(0.2, m.cost)) * 850)
      }
      this.history.push(m.frame, m.key)
      if (m.events.length) this.onEvents(m.events, m.frame)
      this.onFrame(m.frame)
    } else { this.wait.get(m.token)?.(m as never); this.wait.delete(m.token) }
  }
  add(body: PhysBody, particles?: ParticleSet) { this.send({ t: 'add', body, particles }); this.refresh() }
  remove(id: number) { this.send({ t: 'remove', id }); this.refresh() }
  edit(id: number, patch: Partial<PhysBody>) { this.send({ t: 'edit', id, patch }); this.refresh() }
  setOptions(opt: Partial<SimOptions>) { this.send({ t: 'opt', opt }); this.refresh() }
  private refresh() { this.lastKey = -Infinity; if (!this.pending) this.poll() }
  predict(body: PhysBody, horizon: number, samples = 240, replaceId?: number): Promise<Prediction> {
    const token = this.tok++
    return new Promise(res => { this.wait.set(token, res as (v: never) => void); this.send({ t: 'predict', body, horizon, samples, token, replaceId }) })
  }
  state(): Promise<FullState> { const token = this.tok++; return new Promise(res => { this.wait.set(token, ((m: { state: FullState }) => res(m.state)) as (v: never) => void); this.send({ t: 'state', token }) }) }

  /** 从历史时刻重新开始：载入最近的完整关键帧，再用物理引擎正向积分到目标时刻 */
  restartFrom(time: number): { key: FullState; time: number } | null {
    const k = this.history.keyBefore(time)
    if (!k) return null
    const h = this.history
    this.load(k.bodies, k.particles, k.opt, k.time, Math.max(0, time - k.time)); void h
    return { key: k, time }
  }
}

/** 状态历史：逐帧记录质点状态，约每 2.5 秒记录一次包含粒子的完整关键帧 */
export class History {
  frames: Frame[] = []
  keys: FullState[] = []
  max = 5000
  /** 历史中粒子位置允许占用的字节数，超出后把较早的一半抽稀 */
  maxBytes = 96e6
  private bytes = 0
  clear() { this.frames = []; this.keys = []; this.bytes = 0 }
  get start() { return this.frames[0]?.time ?? 0 }
  get end() { return this.frames[this.frames.length - 1]?.time ?? 0 }
  push(f: Frame, key?: FullState) {
    const l = this.frames[this.frames.length - 1]
    if (l && f.time <= l.time) { if (f.time === l.time) this.frames[this.frames.length - 1] = f; if (key) this.addKey(key); return }
    // 粒子位置较大，只每 6 帧保留一次
    const keep = ++this.count % 6 === 1
    this.frames.push(keep ? f : { ...f, p: null, pk: null }); if (keep && f.p) this.bytes += f.p.byteLength * 1.09
    if (key) this.addKey(key)
    // 较早的一半隔一帧删一帧；带粒子的帧留给 thin 处理，保证任何时段都有粒子可回放
    if (this.frames.length > this.max) { const half = this.max >> 1; this.frames = this.frames.filter((q, i) => i >= half || i % 2 === 0 || q.p) }
    if (keep && (this.bytes > this.maxBytes || this.count % 600 === 1)) this.thin()
  }
  private count = 0
  /** 粒子记录超出容量（字节数或 900 份）时，均匀地只留下约六成 */
  private thin() {
    const own = this.frames.flatMap((q, i) => (q.p ? [i] : [])), room = Math.min(900, own.length * (this.maxBytes / this.bytes)); if (own.length <= room) return
    const gap = this.frames.length / (room * 0.6); let last = -Infinity
    for (const i of own) { if (i - last >= gap) { last = i; continue } const q = this.frames[i]; this.bytes -= q.p!.byteLength * 1.09; q.p = q.pk = null }
  }
  private addKey(k: FullState) { this.keys.push(k); if (this.keys.length > (k.particles && k.particles.s.length > 48000 ? 48 : 80)) this.keys = this.keys.filter((_, i) => i % 2 === 0 || i > this.keys.length / 2) }
  keyBefore(t: number) { let r: FullState | null = null; for (const k of this.keys) if (k.time <= t + 1e-6) r = k; return r ?? this.keys[0] ?? null }
  private find(t: number) { let a = 0, b = this.frames.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (this.frames[m].time <= t) a = m; else b = m } return a }
  /** 两个记录帧之间用 Hermite 插值（使用记录的位置和速度） */
  at(t: number): Frame | null {
    const F = this.frames
    if (!F.length) return null
    if (F.length === 1 || t <= F[0].time) return F[0]
    const i = this.find(t), a = F[i], b = F[Math.min(i + 1, F.length - 1)], h = b.time - a.time
    // 就近找有粒子记录的帧；历史较早的部分记录得更稀疏
    let pi = i; while (pi > 0 && !F[pi].p && i - pi < 120) pi--
    const pf = F[pi]
    if (h <= 0 || a.ids.length !== b.ids.length) return { ...a, p: pf.p, pk: pf.pk, anchor: pf.p ? pf.anchor : a.anchor }
    const s = Math.min(1, Math.max(0, (t - a.time) / h)), s2 = s * s, s3 = s2 * s, st = a.state.slice()
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2
    for (let k = 0; k < a.ids.length; k++) {
      if (a.ids[k] !== b.ids[k]) continue
      const o = k * STRIDE, v = Math.hypot(a.state[o + 3], a.state[o + 4], a.state[o + 5]), d = Math.hypot(b.state[o] - a.state[o], b.state[o + 1] - a.state[o + 1], b.state[o + 2] - a.state[o + 2])
      const smooth = d > v * h * 0.5 // 记录间隔远小于轨道周期时才用三次插值
      for (let q = 0; q < 3; q++) {
        st[o + q] = smooth ? h00 * a.state[o + q] + h10 * h * a.state[o + 3 + q] + h01 * b.state[o + q] + h11 * h * b.state[o + 3 + q] : a.state[o + q] * (1 - s) + b.state[o + q] * s
        st[o + 3 + q] = a.state[o + 3 + q] * (1 - s) + b.state[o + 3 + q] * s
      }
    }
    return { ...a, time: t, state: st, p: pf.p, pk: pf.pk, anchor: pf.p ? pf.anchor : a.anchor }
  }
}
