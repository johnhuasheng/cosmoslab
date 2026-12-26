import { C, density } from './constants'
import { mulberry, randDir, resolveCollision, type Rng } from './collision'
import { J2_RANGE2, MultiRate, oblate } from './multirate'
import { Octree } from './octree'
import { DEFAULT_OPTIONS, type ParticleSet, type PhysBody, type SimEvent, type SimOptions, type SimStats } from './types'

const MAX_FRAG = 220
/** 冰粒低速碰撞的恢复系数，取实验室测量的中间值 */
const RESTITUTION = 0.4

/**
 * N 体引力模拟核心，与渲染完全解耦，可在 Worker 或 Node 中运行。
 *  - 有质量天体：直接求和 O(N²)，Velocity Verlet(KDK) 或四阶 Yoshida 辛积分
 *  - 有卫星系统时按行星分组，组内小步长、组间大步长（见 multirate.ts）
 *  - 行星扁率（J2）可选，自转轴固定
 *  - 碎片：与主要天体双向作用，碎片之间忽略相互引力
 *  - 测试粒子：只受力；带质量的星团粒子通过 Barnes-Hut 计算自引力
 *  - 位置使用 Float64 + Neumaier 补偿累加，避免小步长叠加到 10¹² m 坐标时丢位
 */
export class Simulation {
  opt: SimOptions = { ...DEFAULT_OPTIONS }
  time = 0
  steps = 0
  dt = 0
  bodies: PhysBody[] = []
  events: SimEvent[] = []
  dissipated = 0
  nextId = 1
  private rng: Rng = mulberry(20260101)

  n = 0
  // SoA
  X = new Float64Array(0); V = new Float64Array(0); A = new Float64Array(0); K = new Float64Array(0)
  M = new Float64Array(0); R = new Float64Array(0); F = new Uint8Array(0)
  /** 扁率系数 J2（以天体半径为参考）与自转轴 */
  J = new Float64Array(0); /** 扁率作用距离的平方，球体为 0 */ L = new Float64Array(0); N = new Float64Array(0); private flat = false
  thr = new Float64Array(0)
  private multi = new MultiRate(); private fineUntil = -Infinity; private stale = false
  private tMin = 0
  private tFly = Infinity
  private calm = 0
  private near: number[] = []

  // 粒子
  P: ParticleSet | null = null
  pn = 0
  pA = new Float64Array(0)
  /** 有质量粒子（星团）对主要天体的反作用加速度 */
  private bA = new Float64Array(0)
  private sA = new Float64Array(0)
  private pT = 0          // 粒子状态对应的时刻
  private pDt = 0; private pWant = Infinity
  private tree = new Octree()
  private treeDirty = true

  private e0 = 0; private p0 = [0, 0, 0]; private l0 = [0, 0, 0]
  unstable = false

  load(bodies: PhysBody[], particles: ParticleSet | null = null, opt: Partial<SimOptions> = {}, time = 0) {
    this.opt = { ...this.opt, ...opt }
    this.fineUntil = -Infinity; this.time = time; this.steps = 0; this.calm = 0; this.dissipated = 0
    this.events = []; this.unstable = false; this.dt = 0
    this.bodies = bodies.map(b => ({ ...b }))
    this.nextId = Math.max(0, ...bodies.map(b => b.id), this.nextId - 1) + 1
    this.setParticles(particles)
    this.rebuild()
    this.baseline()
  }

  setParticles(p: ParticleSet | null) {
    this.P = p; this.pn = p ? p.s.length / 6 : 0
    this.pA = new Float64Array(this.pn * 3)
    this.pT = this.time; this.pDt = 0; this.treeDirty = true
  }

  addParticles(p: ParticleSet) {
    if (!p.s.length) return
    if (!this.P || !this.pn) return this.setParticles(p)
    // 自引力星团与无质量粒子不混合：加入星团时替换原有粒子，加入尘埃时沿用现有设定
    if (p.mass > 0 && this.P.mass === 0) { this.setParticles(p); this.particleForces(); return }
    this.syncParticles()
    const s = new Float64Array(this.pn * 6 + p.s.length); s.set(this.P.s.subarray(0, this.pn * 6)); s.set(p.s, this.pn * 6)
    const k = new Uint8Array(this.pn + p.kind.length); k.set(this.P.kind.subarray(0, this.pn)); k.set(p.kind, this.pn)
    this.setParticles({ ...this.P, s, kind: k })
    this.particleForces()
  }

  /** 从 bodies 重建 SoA（结构变化后调用） */
  rebuild() {
    this.bodies.sort((a, b) => (a.cls === 'fragment' ? 1 : 0) - (b.cls === 'fragment' ? 1 : 0))
    const n = (this.n = this.bodies.length)
    this.X = new Float64Array(n * 3); this.V = new Float64Array(n * 3); this.A = new Float64Array(n * 3); this.K = new Float64Array(n * 3)
    this.M = new Float64Array(n); this.R = new Float64Array(n); this.F = new Uint8Array(n); this.J = new Float64Array(n); this.L = new Float64Array(n); this.N = new Float64Array(n * 3); this.multi.reset()
    this.thr = new Float64Array(n * n)
    this.bodies.forEach((b, i) => {
      this.X.set([b.x, b.y, b.z], i * 3); this.V.set([b.vx, b.vy, b.vz], i * 3)
      this.M[i] = b.m; this.R[i] = b.r; this.F[i] = b.cls === 'fragment' ? 1 : 0
      if (b.j2 && b.ax) { this.J[i] = b.j2; this.L[i] = b.r * b.r * J2_RANGE2; this.N.set(b.ax, i * 3) }
    })
    this.flat = this.J.some(j => j > 0)
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let t = 4 * (this.contact(i, j))
      if (this.opt.tidal) t = Math.max(t, this.roche(i, j) * 1.2)
      this.thr[i * n + j] = t * t
    }
    this.forces()
    if (this.pn) this.particleForces()
  }

  /** SoA → bodies 对象 */
  sync() {
    for (let i = 0; i < this.n; i++) {
      const b = this.bodies[i], k = i * 3
      b.x = this.X[k]; b.y = this.X[k + 1]; b.z = this.X[k + 2]
      b.vx = this.V[k]; b.vy = this.V[k + 1]; b.vz = this.V[k + 2]
    }
  }

  contact(i: number, j: number) {
    const a = this.bodies[i], b = this.bodies[j]
    // 黑洞：2 r_s 是边缘束缚轨道半径，低于它的抛物线轨道必然落入
    if (a.cls === 'blackhole' && b.cls === 'blackhole') return a.r + b.r
    if (a.cls === 'blackhole') return Math.max(2 * a.r, b.r * 0.5)
    if (b.cls === 'blackhole') return Math.max(2 * b.r, a.r * 0.5)
    return a.r + b.r
  }

  /** 洛希/潮汐瓦解距离；流体取 2.44（恒星取潮汐半径），固体取 1.26 */
  roche(i: number, j: number) {
    const a = this.bodies[i], b = this.bodies[j]
    const [big, sm] = a.m >= b.m ? [a, b] : [b, a]
    if (sm.cls === 'blackhole' || sm.cls === 'compact' || sm.cls === 'fragment' || sm.m > big.m * 0.3) return 0
    if (sm.r < 2e5) return 0 // 小天体由材料强度维持
    const k = sm.cls === 'star' ? 1.0 : sm.cls === 'gas' ? 1.6 : 1.26
    const d = k * sm.r * Math.cbrt(big.m / sm.m)
    return d > this.contact(i, j) ? d : 0
  }

  /** 直接求和引力；同时得到最短动力学时标与近距对列表 */
  private forces() {
    const { X, V, A, M, F, n, thr } = this, G = this.opt.G, near = this.near
    A.fill(0); near.length = 0
    let tm = Infinity, tv = Infinity
    for (let i = 0; i < n; i++) {
      const i3 = i * 3, xi = X[i3], yi = X[i3 + 1], zi = X[i3 + 2], mi = M[i], fi = F[i]
      let axi = 0, ayi = 0, azi = 0
      for (let j = i + 1; j < n; j++) {
        if (fi && F[j]) break // 碎片都排在末尾
        const j3 = j * 3
        const dx = X[j3] - xi, dy = X[j3 + 1] - yi, dz = X[j3 + 2] - zi
        const d2 = dx * dx + dy * dy + dz * dz
        const d = Math.sqrt(d2), mj = M[j]
        const inv = G / (d2 * d), fj = mj * inv, fk = mi * inv
        axi += dx * fj; ayi += dy * fj; azi += dz * fj
        A[j3] -= dx * fk; A[j3 + 1] -= dy * fk; A[j3 + 2] -= dz * fk
        const t = 1 / (fj + fk)
        if (t < tm) tm = t
        const wx = V[j3] - V[i3], wy = V[j3 + 1] - V[i3 + 1], wz = V[j3 + 2] - V[i3 + 2]
        const f = d2 / (wx * wx + wy * wy + wz * wz + 1e-20)
        if (f < tv) tv = f
        if (d2 < thr[i * n + j]) near.push(i, j)
      }
      A[i3] += axi; A[i3 + 1] += ayi; A[i3 + 2] += azi
    }
    if (this.flat) for (let i = 0; i < n; i++) if (this.J[i] > 0) for (let j = 0; j < n; j++) if (j !== i) {
      const x = X[j * 3] - X[i * 3], y = X[j * 3 + 1] - X[i * 3 + 1], z = X[j * 3 + 2] - X[i * 3 + 2], d2 = x * x + y * y + z * z; if (d2 < this.L[i]) oblate(this, i, j, x, y, z, d2, A, i, j)
    }
    this.tMin = Math.sqrt(tm); this.tFly = Math.sqrt(tv); this.stale = false
  }

  /** 选择步长。量化为 2 的幂并带滞回，尽量保持辛积分的长期性质 */
  chooseDt(limit = Infinity) {
    const o = this.opt
    if (!o.adaptive) return (this.dt = o.fixedDt)
    let want = Math.min(this.tMin * o.eta * (o.integrator === 'yoshida4' ? 2.2 : 1), 0.1 * this.tFly)
    if (!isFinite(want)) want = 86400 * 5
    // 不超过本次请求推进的时长，慢速播放时画面才会连续
    want = Math.min(want, 86400 * 365, limit)
    const q = Math.pow(2, Math.floor(Math.log2(want)))
    // 步长只在需要时立刻变小；要连续数千步都允许更大步长才会变大。
    // 这样偏心轨道会一直使用近心点步长，等价于固定步长，能量不会长期漂移。
    if (this.dt > 0 && q > this.dt && ++this.calm < 4000) return this.dt
    if (q !== this.dt || this.calm >= 4000) this.calm = 0
    return (this.dt = q)
  }

  private drift(h: number) {
    const { X, V, K, n } = this
    for (let k = 0; k < n * 3; k++) {
      const y = V[k] * h + K[k], s = X[k], t = s + y
      K[k] = Math.abs(s) >= Math.abs(y) ? (s - t) + y : (y - t) + s
      X[k] = t
    }
  }
  private kick(h: number) {
    const { V, A, n } = this
    for (let k = 0; k < n * 3; k++) V[k] += A[k] * h
  }

  private verlet(h: number) {
    this.kick(h / 2); this.drift(h); this.forces(); this.kick(h / 2)
  }

  step(h: number) {
    if (this.opt.integrator === 'yoshida4') {
      const c = Math.cbrt(2), w1 = 1 / (2 - c), w0 = -c * w1
      this.verlet(w1 * h); this.verlet(w0 * h); this.verlet(w1 * h)
    } else this.verlet(h)
    if (this.opt.gwBoost > 0) this.gravWave(h)
    this.time += h; this.steps++
    if (this.near.length) this.handleNear(h)
    if (this.pn) this.stepParticles()
  }

  /** 引力波耗散：以 Peters 四极辐射功率等效为沿相对速度的阻力（只作用于致密双星） */
  private gravWave(h: number) {
    const { bodies: B, X, V, M, n } = this, G = this.opt.G
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const ok = (c: string) => c === 'blackhole' || c === 'compact'
      if (!ok(B[i].cls) || !ok(B[j].cls)) continue
      const a = i * 3, b = j * 3, mt = M[i] + M[j], mu = (M[i] * M[j]) / mt
      const d = Math.hypot(X[b] - X[a], X[b + 1] - X[a + 1], X[b + 2] - X[a + 2])
      const wx = V[b] - V[a], wy = V[b + 1] - V[a + 1], wz = V[b + 2] - V[a + 2], v2 = wx * wx + wy * wy + wz * wz
      const power = (6.4 * G ** 4 * (M[i] * M[j]) ** 2 * mt) / (C ** 5 * d ** 5)
      const k = Math.min(0.05, (this.opt.gwBoost * power * h) / (mu * v2))
      const fi = (k * M[j]) / mt, fj = (k * M[i]) / mt
      V[a] += wx * fi; V[a + 1] += wy * fi; V[a + 2] += wz * fi
      V[b] -= wx * fj; V[b + 1] -= wy * fj; V[b + 2] -= wz * fj
      this.dissipated += mu * v2 * k
    }
  }

  private handleNear(h: number) {
    const { X, V, near } = this
    for (let q = 0; q < near.length; q += 2) {
      const i = near[q], j = near[q + 1], a = i * 3, b = j * 3
      const dx = X[b] - X[a], dy = X[b + 1] - X[a + 1], dz = X[b + 2] - X[a + 2]
      const wx = V[b] - V[a], wy = V[b + 1] - V[a + 1], wz = V[b + 2] - V[a + 2]
      const w2 = wx * wx + wy * wy + wz * wz, rv = dx * wx + dy * wy + dz * wz
      const c = this.contact(i, j)
      // 扫掠检测：用本步相对直线运动求最近点，防止高速穿透
      const s = w2 > 0 ? Math.max(-h, Math.min(0, -rv / w2)) : 0
      const mx = dx + wx * s, my = dy + wy * s, mz = dz + wz * s
      const dm = Math.sqrt(mx * mx + my * my + mz * mz)
      if (this.opt.collisions && dm < c) { this.collide(i, j, s, h); return }
      if (this.opt.tidal) {
        const ro = this.roche(i, j)
        if (ro > 0 && dx * dx + dy * dy + dz * dz < ro * ro) { this.disrupt(i, j); return }
      }
    }
  }

  private collide(i: number, j: number, s: number, h: number) {
    this.syncParticles(); this.sync()
    const A = this.bodies[i], B = this.bodies[j]
    const eBefore = this.energy().e
    // 回退到首次接触附近
    const c = this.contact(i, j)
    const dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z, wx = B.vx - A.vx, wy = B.vy - A.vy, wz = B.vz - A.vz
    const w2 = wx * wx + wy * wy + wz * wz, rv = dx * wx + dy * wy + dz * wz, q = rv * rv - w2 * (dx * dx + dy * dy + dz * dz - c * c)
    let back = s
    if (q > 0 && w2 > 0) back = Math.max(-h, Math.min(0, (-rv - Math.sqrt(q)) / w2))
    const a = { ...A, x: A.x + A.vx * back, y: A.y + A.vy * back, z: A.z + A.vz * back }
    const b = { ...B, x: B.x + B.vx * back, y: B.y + B.vy * back, z: B.z + B.vz * back }
    const fragNow = this.bodies.reduce((k, o) => k + (o.cls === 'fragment' ? 1 : 0), 0)
    const res = resolveCollision(a, b, this.opt.G, this.rng, Math.max(0, MAX_FRAG - fragNow))
    const big = a.m >= b.m ? a : b, sm = big === a ? b : a
    const nl = Math.hypot(sm.x - big.x, sm.y - big.y, sm.z - big.z) || 1
    const px = big.x + ((sm.x - big.x) / nl) * big.r, py = big.y + ((sm.y - big.y) / nl) * big.r, pz = big.z + ((sm.z - big.z) / nl) * big.r
    this.bodies = this.bodies.filter(o => o !== A && o !== B)
    // 半步回退引入的位置差前推回当前时刻，保持质心
    for (const r of res.remnants) this.bodies.push({ ...r, x: r.x - r.vx * back, y: r.y - r.vy * back, z: r.z - r.vz * back })
    const keep = new Set(res.remnants.map(r => r.id))
    for (const o of [A, B]) if (!keep.has(o.id)) this.events.push({ type: 'remove', id: o.id, into: res.remnants[0].id })
    this.events.push({
      type: 'impact', time: this.time, aId: big.id, bId: sm.id, outcome: res.outcome, x: px, y: py, z: pz,
      vx: (a.vx * a.m + b.vx * b.m) / (a.m + b.m), vy: (a.vy * a.m + b.vy * b.m) / (a.m + b.m), vz: (a.vz * a.m + b.vz * b.m) / (a.m + b.m),
      vImp: res.vImp, vEsc: res.vEsc, angle: res.angle, energy: res.energy, mLargest: res.remnants[0].m, mDebris: res.mDebris, radius: Math.max(sm.r, big.r * 0.02),
    })
    for (const f of res.fragments) {
      const id = this.nextId++
      this.bodies.push({ ...f, id, x: f.x - f.vx * back, y: f.y - f.vy * back, z: f.z - f.vz * back })
      this.events.push({ type: 'add', id, parentId: big.id, cls: 'fragment', hot: 1 })
    }
    if (sm.cls !== 'fragment') this.ejecta(res, big, sm, px, py, pz)
    this.rebuild()
    const eAfter = this.energy().e
    this.dissipated += eBefore - eAfter
    this.baseline()
  }

  /** 抛射物：无质量测试粒子，仍受真实引力场积分，用于显示尘埃幕、回落与成环 */
  private ejecta(res: ReturnType<typeof resolveCollision>, T: PhysBody, S: PhysBody, px: number, py: number, pz: number) {
    if (T.cls === 'blackhole' || S.cls === 'blackhole' || (this.P && this.P.mass > 0)) return
    const rem = res.remnants[0], big = res.mDebris > 0
    const n = big ? 5000 : 2200
    const s = new Float64Array(n * 6), kind = new Uint8Array(n), rng = this.rng
    let nx = px - T.x, ny = py - T.y, nz = pz - T.z
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl
    const wx = S.vx - T.vx, wy = S.vy - T.vy, wz = S.vz - T.vz, vn = wx * nx + wy * ny + wz * nz
    let tx = wx - vn * nx, ty = wy - vn * ny, tz = wz - vn * nz
    const tl = Math.hypot(tx, ty, tz) || 1e-9; tx /= tl; ty /= tl; tz /= tl
    const b = Math.sin(res.angle), ve = Math.sqrt((2 * this.opt.G * rem.m) / rem.r)
    for (let i = 0; i < n; i++) {
      const q = randDir(rng), k = i * 6
      const sp = big ? 1.3 : 0.55
      let dx = nx + q[0] * sp + tx * b * 0.8, dy = ny + q[1] * sp + ty * b * 0.8, dz = nz + q[2] * sp + tz * b * 0.8
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l
      // 抛射速度幂律：多数回落，少数逃逸
      const v = ve * Math.min(2.2, (big ? 0.42 : 0.25) * Math.pow(1 - rng() * 0.985, -0.42))
      const r0 = big ? rem.r * (1.03 + 0.5 * rng()) : rem.r * 1.004
      const cxp = big ? rem.x + dx * r0 : px + q[0] * Math.min(S.r * 3, T.r * 0.2) + nx * T.r * 0.01
      const cyp = big ? rem.y + dy * r0 : py + q[1] * Math.min(S.r * 3, T.r * 0.2) + ny * T.r * 0.01
      const czp = big ? rem.z + dz * r0 : pz + q[2] * Math.min(S.r * 3, T.r * 0.2) + nz * T.r * 0.01
      const sw = big ? b * 0.75 * Math.sqrt((this.opt.G * rem.m) / r0) * (0.7 + 0.6 * rng()) : 0
      s[k] = cxp; s[k + 1] = cyp; s[k + 2] = czp
      s[k + 3] = rem.vx + dx * v + tx * sw; s[k + 4] = rem.vy + dy * v + ty * sw; s[k + 5] = rem.vz + dz * v + tz * sw
      kind[i] = T.cls === 'star' ? 3 : rng() < 0.5 ? 2 : 1
    }
    this.addParticles({ s, kind, mass: 0, eps: 0 })
  }

  /**
   * 环粒子之间的非弹性碰撞（直接模拟蒙特卡洛的简化形式）。
   * 每步把粒子放进空间网格，同一格内的粒子两两配对；若相对于局部圆轨道的速度差使它们互相接近，
   * 就沿连线交换大小相等、方向相反的冲量。冲量沿连线，因此动量和角动量都守恒，只有动能减少。
   */
  private ringCollisions(h: number) {
    const c = this.bodies.findIndex(b => b.id === this.opt.ringOf); if (c < 0) return
    const { X, V, M, pn, rng } = this, s = this.P!.s, kind = this.P!.kind, G = this.opt.G, cx = X[c * 3], cy = X[c * 3 + 1], cz = X[c * 3 + 2], ux = V[c * 3], uy = V[c * 3 + 1], uz = V[c * 3 + 2], mu = G * M[c]
    let lx = 0, ly = 0, lz = 0, rm = 0, k5 = 0
    for (let i = 0; i < pn; i++) {
      if (kind[i] !== 5) continue
      const k = i * 6, x = s[k] - cx, y = s[k + 1] - cy, z = s[k + 2] - cz, a = s[k + 3] - ux, b = s[k + 4] - uy, d = s[k + 5] - uz
      lx += y * d - z * b; ly += z * a - x * d; lz += x * b - y * a; rm += Math.sqrt(x * x + y * y + z * z); k5++
    }
    if (k5 < 2) return
    const l = Math.hypot(lx, ly, lz) || 1; lx /= l; ly /= l; lz /= l; rm /= k5
    const cell = rm * 0.02, chance = Math.min(1, h * Math.sqrt(mu / rm ** 3) * 1.6), grid = this.ringGrid; grid.clear()
    for (let i = 0; i < pn; i++) {
      if (kind[i] !== 5 || rng() > chance) continue
      const k = i * 6, x = s[k] - cx, y = s[k + 1] - cy, z = s[k + 2] - cz
      const key = (Math.floor(x / cell) + 4096) * 67108864 + (Math.floor(y / cell) + 4096) * 8192 + Math.floor(z / cell) + 4096, j = grid.get(key)
      if (j === undefined) { grid.set(key, i); continue }
      grid.delete(key)
      const q = j * 6, X2 = s[q] - cx, Y2 = s[q + 1] - cy, Z2 = s[q + 2] - cz
      let nx = X2 - x, ny = Y2 - y, nz = Z2 - z; const n = Math.sqrt(nx * nx + ny * ny + nz * nz); if (!(n > 0)) continue; nx /= n; ny /= n; nz /= n
      // 局部圆轨道速度：L×r / r^1.5。扣除后剩下的才是随机运动，否则网格大小本身会产生虚假的摩擦
      const f1 = Math.sqrt(mu / Math.pow(x * x + y * y + z * z, 1.5)), f2 = Math.sqrt(mu / Math.pow(X2 * X2 + Y2 * Y2 + Z2 * Z2, 1.5))
      const wx = s[q + 3] - s[k + 3] - ((ly * Z2 - lz * Y2) * f2 - (ly * z - lz * y) * f1), wy = s[q + 4] - s[k + 4] - ((lz * X2 - lx * Z2) * f2 - (lz * x - lx * z) * f1), wz = s[q + 5] - s[k + 5] - ((lx * Y2 - ly * X2) * f2 - (lx * y - ly * x) * f1)
      const vn = wx * nx + wy * ny + wz * nz; if (vn >= 0) continue
      const J = vn * 0.5 * (1 + RESTITUTION)
      s[k + 3] += nx * J; s[k + 4] += ny * J; s[k + 5] += nz * J; s[q + 3] -= nx * J; s[q + 4] -= ny * J; s[q + 5] -= nz * J
    }
  }
  private ringGrid = new Map<number, number>()

  /** 潮汐瓦解：天体替换为同质量、同动量的碎片云，之后的拉伸完全由引力产生 */
  private disrupt(i: number, j: number) {
    this.syncParticles(); this.sync()
    const [big, sm] = this.M[i] >= this.M[j] ? [this.bodies[i], this.bodies[j]] : [this.bodies[j], this.bodies[i]]
    const eB = this.energy().e, rng = this.rng, star = sm.cls === 'star'
    const ring = this.opt.ringOf === big.id && !star, nF = ring ? 90 : 48, m = sm.m / nF, rho = density(sm.m, sm.r)
    this.bodies = this.bodies.filter(o => o !== sm)
    this.events.push({ type: 'tidal', time: this.time, id: sm.id, byId: big.id, x: sm.x, y: sm.y, z: sm.z, radius: sm.r })
    const pts: number[][] = []
    let ax = 0, ay = 0, az = 0
    for (let k = 0; k < nF; k++) {
      const d = randDir(rng), r = sm.r * Math.cbrt(rng()) * 0.95
      pts.push([d[0] * r, d[1] * r, d[2] * r]); ax += d[0] * r; ay += d[1] * r; az += d[2] * r
    }
    for (const p of pts) {
      const id = this.nextId++
      this.bodies.push({ id, cls: 'fragment', m, r: Math.cbrt((3 * m) / (4 * Math.PI * rho)) * (star ? 0.3 : 0.7),
        x: sm.x + p[0] - ax / nF, y: sm.y + p[1] - ay / nF, z: sm.z + p[2] - az / nF, vx: sm.vx, vy: sm.vy, vz: sm.vz })
      this.events.push({ type: 'add', id, parentId: sm.id, cls: 'fragment', hot: star ? 2 : ring ? -1 : 0.7 })
    }
    this.events.push({ type: 'remove', id: sm.id })
    if (!(this.P && this.P.mass > 0)) {
      const n = star ? 9000 : ring ? 16000 : 4000, s = new Float64Array(n * 6), kind = new Uint8Array(n)
      for (let k = 0; k < n; k++) {
        const d = randDir(rng), r = sm.r * Math.cbrt(rng())
        s.set([sm.x + d[0] * r, sm.y + d[1] * r, sm.z + d[2] * r, sm.vx, sm.vy, sm.vz], k * 6)
        kind[k] = star ? 3 : ring ? 5 : rng() < 0.4 ? 2 : 1
      }
      this.addParticles({ s, kind, mass: 0, eps: 0 })
    }
    this.rebuild()
    this.dissipated += eB - this.energy().e
    this.baseline()
  }

  // ———————————————— 粒子 ————————————————
  private particleForces() {
    const { X, M, F, n, pn, pA } = this, P = this.P!, G = this.opt.G, s = P.s
    let nm = n
    while (nm > 0 && F[nm - 1]) nm--
    pA.fill(0)
    const massive = P.mass > 0, soft = massive ? P.eps * P.eps : 1, gp = G * P.mass
    if (this.bA.length !== n * 3) this.bA = new Float64Array(n * 3); else this.bA.fill(0)
    const bA = this.bA
    // 环所绕行星的扁率：让各圈轨道以不同速度进动
    const o = this.flat && this.opt.ringOf > 0 ? this.bodies.findIndex(b => b.id === this.opt.ringOf) : -1, jf = o >= 0 ? 1.5 * this.J[o] * this.R[o] ** 2 * G * M[o] : 0, ox = o * 3, nx = jf ? this.N[ox] : 0, ny = jf ? this.N[ox + 1] : 0, nz = jf ? this.N[ox + 2] : 0
    let tm = Infinity
    for (let i = 0; i < pn; i++) {
      const k = i * 6, x = s[k], y = s[k + 1], z = s[k + 2]
      let ax = 0, ay = 0, az = 0
      for (let j = 0; j < nm; j++) {
        const j3 = j * 3, dx = X[j3] - x, dy = X[j3 + 1] - y, dz = X[j3 + 2] - z
        const d2 = dx * dx + dy * dy + dz * dz + soft, w = 1 / (d2 * Math.sqrt(d2)), f = G * M[j] * w
        ax += dx * f; ay += dy * f; az += dz * f
        if (massive) { const q = gp * w; bA[j3] -= dx * q; bA[j3 + 1] -= dy * q; bA[j3 + 2] -= dz * q }
        const t = 1 / f
        if (t < tm) tm = t
      }
      if (jf) { const dx = x - X[ox], dy = y - X[ox + 1], dz = z - X[ox + 2], d2 = dx * dx + dy * dy + dz * dz, u = dx * nx + dy * ny + dz * nz, f = jf / (d2 * d2 * Math.sqrt(d2)), c = (5 * u * u) / d2 - 1; ax += f * (dx * c - 2 * u * nx); ay += f * (dy * c - 2 * u * ny); az += f * (dz * c - 2 * u * nz) }
      pA[i * 3] = ax; pA[i * 3 + 1] = ay; pA[i * 3 + 2] = az
    }
    if (P.mass > 0) {
      this.tree.build(s, pn, P.mass)
      const e2 = P.eps * P.eps
      const self = this.sA.length === pn * 3 ? this.sA.fill(0) : (this.sA = new Float64Array(pn * 3)), mean = [0, 0, 0]
      for (let i = 0; i < pn; i++) this.tree.accel(s[i * 6], s[i * 6 + 1], s[i * 6 + 2], i, G, 0.65, e2, self, i * 3)
      // 树近似不满足牛顿第三定律，扣除净内力，使星团总动量严格守恒
      for (let q = 0; q < pn * 3; q++) mean[q % 3] += self[q] / pn
      for (let q = 0; q < pn * 3; q++) pA[q] += self[q] - mean[q % 3]
      tm = Math.min(tm, (P.eps ** 3 / (G * P.mass)) * 0.02)
    }
    this.treeDirty = false
    this.pWant = Math.max(this.opt.particleMinDt, 0.06 * Math.sqrt(tm)); this.pDt = Math.max(this.dt, this.pWant)
  }

  private stepParticles() {
    if (this.time - this.pT < this.pDt) return
    this.advanceParticles(this.time - this.pT)
  }

  /** 与粒子的半步踢动成对施加，使星团与天体之间的动量严格守恒 */
  private kickBodies(h: number) {
    if (!(this.P!.mass > 0)) return
    const { V, bA } = this; for (let q = 0; q < bA.length && q < V.length; q++) V[q] += bA[q] * h
  }

  private advanceParticles(h: number) {
    const { pA } = this, s = this.P!.s
    this.kickBodies(h / 2)
    for (let i = 0; i < this.pn; i++) {
      const k = i * 6, a = i * 3
      s[k + 3] += pA[a] * h / 2; s[k + 4] += pA[a + 1] * h / 2; s[k + 5] += pA[a + 2] * h / 2
      s[k] += s[k + 3] * h; s[k + 1] += s[k + 4] * h; s[k + 2] += s[k + 5] * h
    }
    this.absorbParticles()
    this.particleForces()
    this.kickBodies(h / 2)
    for (let i = 0; i < this.pn; i++) {
      const k = i * 6, a = i * 3
      s[k + 3] += pA[a] * h / 2; s[k + 4] += pA[a + 1] * h / 2; s[k + 5] += pA[a + 2] * h / 2
    }
    if (this.opt.ringOf > 0) this.ringCollisions(h)
    this.pT = this.time
  }

  /** 把粒子推进到当前时刻（结构变化前调用） */
  private syncParticles() {
    if (this.pn && this.time > this.pT) this.advanceParticles(this.time - this.pT)
  }

  private absorbParticles() {
    const { X, V, M, R, F, n, bodies } = this, P = this.P!, s = P.s
    for (let i = this.pn - 1; i >= 0; i--) {
      const k = i * 6
      for (let j = 0; j < n && !F[j]; j++) {
        const j3 = j * 3, dx = X[j3] - s[k], dy = X[j3 + 1] - s[k + 1], dz = X[j3 + 2] - s[k + 2]
        const r = bodies[j].cls === 'blackhole' ? 2 * R[j] : R[j] * 0.995
        if (dx * dx + dy * dy + dz * dz < r * r) {
          if (P.mass > 0) { // 被吞没的恒星把质量和动量交给天体
            const m = M[j], t = m + P.mass
            for (let c = 0; c < 3; c++) V[j3 + c] = (V[j3 + c] * m + s[k + 3 + c] * P.mass) / t
            if (bodies[j].cls === 'blackhole') { R[j] *= t / m; bodies[j].r = R[j] }
            M[j] = bodies[j].m = t
          }
          const l = --this.pn
          s.copyWithin(k, l * 6, l * 6 + 6); P.kind[i] = P.kind[l]
          break
        }
      }
    }
  }

  // ———————————————— 推进与诊断 ————————————————
  /** 推进 dtSim 秒，超出 budgetMs 时提前返回；返回实际推进的时间 */
  advance(dtSim: number, budgetMs = Infinity, now: () => number = () => performance.now()): number {
    if (this.unstable || !(dtSim > 0)) return 0
    const t0 = this.time, end = this.time + dtSim, start = now()
    let k = 0
    for (;;) {
      const H = this.multiDt(dtSim)
      if (H > 0) {
        if (this.time + H > end) break
        if (this.multi.step(this, H)) { this.dt = H; this.stale = true; this.time += H; this.steps++; if (this.pn) this.stepParticles() }
        else { this.fineUntil = this.time + 2 * H; this.forces(); this.multi.invalidate() }
      } else {
        if (this.stale) { this.forces(); this.dt = 0 }
        const h = this.chooseDt(dtSim)
        if (this.time + h > end) break
        this.step(h); this.multi.invalidate()
      }
      if ((++k & 7) === 0 && now() - start > budgetMs) break
      if (this.events.length > 4000) break
    }
    if (this.stale) this.forces() // 显示和单步推进需要完整的加速度
    const X = this.X
    for (let q = 0; q < this.n * 3; q++) if (!Number.isFinite(X[q])) { this.unstable = true; break }
    return this.time - t0
  }

  /** 分组推进的外层步长；0 表示使用整体步长 */
  private multiDt(limit: number) {
    const o = this.opt
    if (!o.multirate || !o.adaptive || o.integrator !== 'verlet' || o.gwBoost > 0 || this.n < 3 || this.F[this.n - 1] || (this.P && this.pn && this.P.mass > 0) || this.time < this.fineUntil) return 0
    return this.multi.choose(this, this.pn ? Math.min(limit, this.pWant) : limit)
  }

  energy() {
    const { X, V, M, F, n } = this, G = this.opt.G
    let ke = 0, pe = 0
    for (let i = 0; i < n; i++) {
      const a = i * 3
      ke += 0.5 * M[i] * (V[a] ** 2 + V[a + 1] ** 2 + V[a + 2] ** 2)
      for (let j = i + 1; j < n; j++) {
        if (F[i] && F[j]) break
        const b = j * 3
        const x = X[b] - X[a], y = X[b + 1] - X[a + 1], z = X[b + 2] - X[a + 2], d = Math.hypot(x, y, z)
        pe -= (G * M[i] * M[j]) / d
        if (this.flat) for (const o of [i, j]) if (this.J[o] > 0 && d < 300 * this.R[o]) { const u = (x * this.N[o * 3] + y * this.N[o * 3 + 1] + z * this.N[o * 3 + 2]) / d; pe += (G * M[i] * M[j] * this.J[o] * this.R[o] ** 2 * (3 * u * u - 1)) / (2 * d ** 3) }
      }
    }
    return { ke, pe, e: ke + pe }
  }

  private momenta() {
    const { X, V, M, n } = this
    const p = [0, 0, 0], l = [0, 0, 0], c = [0, 0, 0]
    let ps = 0, mt = 0
    for (let i = 0; i < n; i++) {
      const a = i * 3, m = M[i]
      p[0] += m * V[a]; p[1] += m * V[a + 1]; p[2] += m * V[a + 2]
      ps += m * Math.hypot(V[a], V[a + 1], V[a + 2])
      l[0] += m * (X[a + 1] * V[a + 2] - X[a + 2] * V[a + 1])
      l[1] += m * (X[a + 2] * V[a] - X[a] * V[a + 2])
      l[2] += m * (X[a] * V[a + 1] - X[a + 1] * V[a])
      c[0] += m * X[a]; c[1] += m * X[a + 1]; c[2] += m * X[a + 2]; mt += m
    }
    const P = this.P
    if (P && P.mass > 0) for (let i = 0; i < this.pn; i++) {
      const k = i * 6, s = P.s, m = P.mass
      for (let q = 0; q < 3; q++) { p[q] += m * s[k + 3 + q]; c[q] += m * s[k + q]; l[q] += m * (s[k + (q + 1) % 3] * s[k + 3 + (q + 2) % 3] - s[k + (q + 2) % 3] * s[k + 3 + (q + 1) % 3]) }
      ps += m * Math.hypot(s[k + 3], s[k + 4], s[k + 5]); mt += m
    }
    if (mt > 0) { c[0] /= mt; c[1] /= mt; c[2] /= mt }
    return { p, l, c, ps }
  }

  /** 重新设定守恒量基准（载入、用户编辑、碰撞之后系统本身发生了改变） */
  baseline() {
    this.e0 = this.energy().e
    const m = this.momenta(); this.p0 = m.p; this.l0 = m.l
  }

  stats(): SimStats {
    const { ke, pe, e } = this.energy(), { p, l, c, ps } = this.momenta()
    const dl = Math.hypot(l[0] - this.l0[0], l[1] - this.l0[1], l[2] - this.l0[2]), L = Math.hypot(this.l0[0], this.l0[1], this.l0[2])
    return {
      time: this.time, dt: this.dt, steps: this.steps, ke, pe, e,
      energyValid: !(this.pn > 0 && this.P!.mass > 0),
      eErr: this.opt.gwBoost > 0 || (this.pn > 0 && this.P!.mass > 0) ? 0 : (e - this.e0) / (Math.abs(this.e0) || 1),
      pErr: Math.hypot(p[0] - this.p0[0], p[1] - this.p0[1], p[2] - this.p0[2]) / (ps || 1),
      lErr: L > 0 ? dl / L : 0,
      com: [c[0], c[1], c[2]], dissipated: this.dissipated, n: this.n, nParticles: this.pn, stable: !this.unstable,
    }
  }

  /** 粒子外推到时刻 t 的位置（用于显示，粒子步长可能远大于主体步长） */
  particlePositions(out: Float32Array, ox: number, oy: number, oz: number) {
    const s = this.P?.s, h = this.time - this.pT, a = this.pA
    if (!s) return
    const q = 0.5 * h * h
    for (let i = 0; i < this.pn; i++) {
      const k = i * 6, j = i * 3
      out[j] = s[k] - ox + s[k + 3] * h + a[j] * q
      out[j + 1] = s[k + 1] - oy + s[k + 4] * h + a[j + 1] * q
      out[j + 2] = s[k + 2] - oz + s[k + 5] * h + a[j + 2] * q
    }
  }

  // ———————————————— 编辑 ————————————————
  add(b: Omit<PhysBody, 'id'> & { id?: number }) {
    this.sync()
    const id = b.id ?? this.nextId++
    this.nextId = Math.max(this.nextId, id + 1)
    this.bodies.push({ ...b, id }); this.rebuild(); this.baseline()
    return id
  }
  remove(id: number) { this.sync(); this.bodies = this.bodies.filter(b => b.id !== id); this.rebuild(); this.baseline() }
  edit(id: number, patch: Partial<PhysBody>) {
    this.sync()
    const b = this.bodies.find(o => o.id === id)
    if (!b) return
    Object.assign(b, patch); this.rebuild(); this.baseline(); this.unstable = false
  }
  setOptions(o: Partial<SimOptions>) {
    this.sync(); this.opt = { ...this.opt, ...o }; this.dt = 0; this.rebuild(); this.baseline()
  }

  /** 复制有质量天体（不含粒子），用于预测轨道 */
  clone(): Simulation {
    this.sync()
    const s = new Simulation()
    s.load(this.bodies, null, { ...this.opt }, this.time)
    return s
  }
}
