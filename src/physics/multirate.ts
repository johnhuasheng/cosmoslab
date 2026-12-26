import type { Simulation } from './simulation'

/** 外层步长相对普通步长系数的比例：外层越小，行星轨道的相位越准 */
const OUTER = 1 / 3
/** 外层步长最多为统一步长的多少倍，避免组间踢动过疏 */
const OUTER_RATIO = 128
/** 组内用四阶辛格式 PEFRL（Omelyan 等，2002）：每步四次受力，精度远高于同等计算量的 Verlet */
const XI = 0.1786178958448091, LA = -0.2123418310626054, CH = -0.06626458266981849
const PQ = [XI, CH, 1 - 2 * (CH + XI), CH, XI], PV = [(1 - 2 * LA) / 2, LA, LA, (1 - 2 * LA) / 2]
/** 超过 300 倍半径时扁率的影响可以忽略 */
export const J2_RANGE2 = 300 * 300

interface Group { host: number; idx: number[]; k: number; calm: number; tMin: number; tFly: number }

/**
 * 分组多步长积分（脉冲式可逆参考系传播子，RESPA）。
 *
 * 卫星绕行星几小时一圈，行星绕恒星几年一圈。如果全部天体共用最短的步长，绝大部分计算都是浪费。
 * 这里把“行星 + 它的卫星”编成一组：组内引力用小步长，组与组之间的引力用大步长，
 *   半步组间踢动 → 每组各自用小步长走完大步 → 重新计算组间引力 → 半步组间踢动。
 * 每一对天体的引力都恰好计入一次，每一步仍是辛的，动量守恒；分组只影响精度，不影响受力是否完整。
 * 组内即将发生碰撞或潮汐瓦解时退回整体小步长，由 Simulation 原有的流程处理。
 */
export class MultiRate {
  groups: Group[] = []
  private gOf = new Int32Array(0); private slow = new Int32Array(0); private A = new Float64Array(0)
  /** 组内最短时标（秒），以及分组是否真能省计算 */
  private tIn = Infinity; private use = false
  private valid = false; private age = 0
  private tMin = 0; private tFly = Infinity; private calm = 0; private near = false
  dt = 0
  private sX = new Float64Array(0); private sV = new Float64Array(0); private sK = new Float64Array(0)
  private q = new Float64Array(0); private v = new Float64Array(0); private a = new Float64Array(0); private q0 = new Float64Array(0)

  /** 天体被编辑、增删或由整体步长推进过之后调用 */
  invalidate() { this.valid = false }
  reset() { this.valid = false; this.groups = []; this.dt = 0; this.calm = 0; this.age = 0; this.use = false; this.gOf = new Int32Array(0) }

  /** 找出处在行星引力范围内的卫星。范围取希尔半径的 0.6 倍 */
  regroup(s: Simulation) {
    const { X, M, n } = s, hill = new Float64Array(n).fill(Infinity), host = new Int32Array(n).fill(-1)
    const D = (i: number, j: number) => Math.hypot(X[i * 3] - X[j * 3], X[i * 3 + 1] - X[j * 3 + 1], X[i * 3 + 2] - X[j * 3 + 2])
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) if (M[k] > M[j]) hill[j] = Math.min(hill[j], D(j, k) * Math.cbrt(M[j] / (3 * M[k])))
    // 没有更重天体的是中心天体，它的伴星不编组
    for (let i = 0; i < n; i++) { let best = 0; for (let j = 0; j < n; j++) if (M[j] > M[i] && hill[j] < Infinity && D(i, j) < 0.6 * hill[j] && M[j] > best) { best = M[j]; host[i] = j } }
    const root = (i: number) => { let r = i; for (let k = 0; k < 8 && host[r] >= 0; k++) r = host[r]; return r }
    const g = new Int32Array(n); for (let i = 0; i < n; i++) g[i] = root(i)
    // 组间时标明显长于组内时标时分组才划算，例如恒星团里的双星就不值得
    let a = Infinity, b = Infinity; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const t = D(i, j) ** 3 / (s.opt.G * (M[i] + M[j])); if (g[i] === g[j]) a = Math.min(a, t); else b = Math.min(b, t) }
    this.tIn = Math.sqrt(a); this.use = Math.sqrt(b) * OUTER > 2 * this.tIn
    if (g.length === this.gOf.length && g.every((v, i) => v === this.gOf[i])) return
    this.gOf = g; this.groups = []; this.valid = false
    for (let h = 0; h < n; h++) { const idx = [h]; for (let i = 0; i < n; i++) if (i !== h && g[i] === h) idx.push(i); if (idx.length > 1 && g[h] === h) this.groups.push({ host: h, idx, k: 0, calm: 0, tMin: 0, tFly: 0 }) }
    const p: number[] = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (g[i] !== g[j]) p.push(i, j)
    this.slow = Int32Array.from(p); this.A = new Float64Array(n * 3)
    const m = Math.max(0, ...this.groups.map(x => x.idx.length)) * 3
    this.q = new Float64Array(m); this.v = new Float64Array(m); this.a = new Float64Array(m); this.q0 = new Float64Array(m)
    this.sX = new Float64Array(n * 3); this.sV = new Float64Array(n * 3); this.sK = new Float64Array(n * 3)
  }

  private slowForces(s: Simulation) {
    const { X, V, M, n, L } = s, A = this.A, P = this.slow, G = s.opt.G, thr = s.thr; A.fill(0); this.near = false
    let tm = Infinity, tv = Infinity
    for (let c = 0; c < P.length; c += 2) {
      const i = P[c] * 3, j = P[c + 1] * 3, dx = X[j] - X[i], dy = X[j + 1] - X[i + 1], dz = X[j + 2] - X[i + 2], d2 = dx * dx + dy * dy + dz * dz, inv = G / (d2 * Math.sqrt(d2)), fj = M[P[c + 1]] * inv, fk = M[P[c]] * inv
      A[i] += dx * fj; A[i + 1] += dy * fj; A[i + 2] += dz * fj; A[j] -= dx * fk; A[j + 1] -= dy * fk; A[j + 2] -= dz * fk
      const t = 1 / (fj + fk); if (t < tm) tm = t
      const wx = V[j] - V[i], wy = V[j + 1] - V[i + 1], wz = V[j + 2] - V[i + 2], f = d2 / (wx * wx + wy * wy + wz * wz + 1e-20); if (f < tv) tv = f
      if (d2 < thr[P[c] * n + P[c + 1]]) this.near = true
      if (d2 < L[P[c]]) oblate(s, P[c], P[c + 1], dx, dy, dz, d2, A, P[c], P[c + 1])
      if (d2 < L[P[c + 1]]) oblate(s, P[c + 1], P[c], -dx, -dy, -dz, d2, A, P[c + 1], P[c])
    }
    this.tMin = Math.sqrt(tm); this.tFly = Math.sqrt(tv); this.valid = true
  }

  /** 组内受力，坐标相对主星 */
  private inner(s: Simulation, g: Group) {
    const { M, L } = s, { idx } = g, G = s.opt.G, { q, a } = this, k = idx.length; a.fill(0, 0, k * 3); let tm = Infinity
    for (let x = 0; x < k; x++) for (let y = x + 1; y < k; y++) {
      const i = x * 3, j = y * 3, dx = q[j] - q[i], dy = q[j + 1] - q[i + 1], dz = q[j + 2] - q[i + 2], d2 = dx * dx + dy * dy + dz * dz, inv = G / (d2 * Math.sqrt(d2)), fj = M[idx[y]] * inv, fk = M[idx[x]] * inv
      a[i] += dx * fj; a[i + 1] += dy * fj; a[i + 2] += dz * fj; a[j] -= dx * fk; a[j + 1] -= dy * fk; a[j + 2] -= dz * fk
      const t = 1 / (fj + fk); if (t < tm) tm = t
      if (d2 < L[idx[x]]) oblate(s, idx[x], idx[y], dx, dy, dz, d2, a, x, y)
      if (d2 < L[idx[y]]) oblate(s, idx[y], idx[x], -dx, -dy, -dz, d2, a, y, x)
    }
    g.tMin = Math.sqrt(tm)
  }
  /** 本步内是否有组内天体相撞或越过洛希极限 */
  private hit(s: Simulation, g: Group, h: number) {
    const { idx } = g, { q, v } = this, n = s.n, k = idx.length; let tv = Infinity, hit = false
    for (let x = 0; x < k; x++) for (let y = x + 1; y < k; y++) {
      const i = x * 3, j = y * 3, dx = q[j] - q[i], dy = q[j + 1] - q[i + 1], dz = q[j + 2] - q[i + 2], wx = v[j] - v[i], wy = v[j + 1] - v[i + 1], wz = v[j + 2] - v[i + 2], d2 = dx * dx + dy * dy + dz * dz, w2 = wx * wx + wy * wy + wz * wz
      if (d2 < tv * w2) tv = d2 / w2
      const p = Math.min(idx[x], idx[y]), r = Math.max(idx[x], idx[y]); if (d2 >= s.thr[p * n + r]) continue
      const t = w2 > 0 ? Math.max(-h, Math.min(0, -(dx * wx + dy * wy + dz * wz) / w2)) : 0, m2 = (dx + wx * t) ** 2 + (dy + wy * t) ** 2 + (dz + wz * t) ** 2
      if ((s.opt.collisions && m2 < s.contact(p, r) ** 2) || (s.opt.tidal && d2 < s.roche(p, r) ** 2)) hit = true
    }
    g.tFly = Math.sqrt(tv); return hit
  }

  /** 组内推进 H 秒。返回 false 表示遇到碰撞或瓦解 */
  private runGroup(s: Simulation, g: Group, H: number): boolean {
    const { X, V, K, M } = s, { idx } = g, { q, v, a, q0 } = this, k = idx.length, h3 = g.host * 3; let m = 0, cx = 0, cy = 0, cz = 0
    for (const i of idx) { m += M[i]; cx += M[i] * V[i * 3]; cy += M[i] * V[i * 3 + 1]; cz += M[i] * V[i * 3 + 2] } cx /= m; cy /= m; cz /= m; const c = [cx, cy, cz]
    for (let x = 0; x < k; x++) for (let w = 0; w < 3; w++) { const i = idx[x] * 3 + w; q0[x * 3 + w] = q[x * 3 + w] = X[i] - X[h3 + w] + (K[i] - K[h3 + w]); v[x * 3 + w] = V[i] - c[w] }
    this.inner(s, g); if (this.hit(s, g, 0)) return false
    // 小步长也量化为 2 的幂并带滞回：立刻变小，缓慢变大
    const want = Math.min(g.tMin * s.opt.eta * 4, 0.2 * g.tFly), e = 2 ** Math.floor(Math.log2(want))
    if (!(g.k > 0 && e > g.k && ++g.calm < 300)) { g.k = e; g.calm = 0 }
    const N = Math.max(1, H / g.k), h = H / N
    for (let t = 0; t < N; t++) {
      for (let u = 0; u < 5; u++) {
        const dq = PQ[u] * h, dv = u < 4 ? PV[u] * h : 0; for (let z = 0; z < k * 3; z++) q[z] += v[z] * dq
        if (u < 4) { this.inner(s, g); for (let z = 0; z < k * 3; z++) v[z] += a[z] * dv }
      }
      if (this.hit(s, g, h)) return false
    }
    for (let x = 0; x < k; x++) for (let w = 0; w < 3; w++) { const i = idx[x] * 3 + w; add(X, K, i, q[x * 3 + w] - q0[x * 3 + w] + c[w] * H); V[i] = v[x * 3 + w] + c[w] }
    return true
  }

  /** 选择外层步长；返回 0 表示此刻不适合分组推进 */
  choose(s: Simulation, limit: number) {
    if (++this.age >= 32 || !this.gOf.length || this.gOf.length !== s.n) { this.age = 0; this.regroup(s) }
    if (!this.groups.length || !this.use) return 0
    if (!this.valid) this.slowForces(s); if (this.near) { this.use = false; return 0 }
    const h = 2 ** Math.floor(Math.log2(Math.min(this.tMin * s.opt.eta * OUTER, 0.1 * this.tFly, this.tIn * s.opt.eta * OUTER_RATIO)))
    // 步长立刻变小，连续多步都允许才变大；请求时长的限制不影响这个记录
    if (!(this.dt > 0 && h > this.dt && ++this.calm < 500)) { this.dt = h; this.calm = 0 }
    return Math.min(this.dt, 2 ** Math.floor(Math.log2(limit)))
  }

  step(s: Simulation, H: number): boolean {
    const { X, V, K, n } = s, A = this.A, g = this.gOf; this.sX.set(X); this.sV.set(V); this.sK.set(K)
    for (let i = 0; i < n * 3; i++) V[i] += A[i] * H * 0.5
    for (let i = 0; i < n; i++) if (g[i] === i && !this.groups.some(q => q.host === i)) for (let w = 0; w < 3; w++) add(X, K, i * 3 + w, V[i * 3 + w] * H)
    for (const q of this.groups) if (!this.runGroup(s, q, H)) { X.set(this.sX); V.set(this.sV); K.set(this.sK); return false }
    this.slowForces(s); for (let i = 0; i < n * 3; i++) V[i] += A[i] * H * 0.5
    return true
  }
}

/** 补偿累加：残差留在 K 中，下一步再加回 */
function add(X: Float64Array, K: Float64Array, k: number, d: number) { const y = d + K[k], s = X[k], t = s + y; K[k] = Math.abs(s) >= Math.abs(y) ? (s - t) + y : (y - t) + s; X[k] = t }

/**
 * 扁球引力（J2 项）。o 是扁球，b 是另一个天体，(x,y,z) 由 o 指向 b；p、q 是二者在 A 中的编号。
 * 反作用力按牛顿第三定律加在扁球上。自转轴视为固定，不计算岁差。
 */
export function oblate(s: Simulation, o: number, b: number, x: number, y: number, z: number, d2: number, A: Float64Array, p: number, q: number) {
  const R = s.R[o], N = s.N
  const nx = N[o * 3], ny = N[o * 3 + 1], nz = N[o * 3 + 2], u = x * nx + y * ny + z * nz, f = (1.5 * s.J[o] * R * R * s.opt.G) / (d2 * d2 * Math.sqrt(d2)), k = (5 * u * u) / d2 - 1
  const ax = f * (x * k - 2 * u * nx), ay = f * (y * k - 2 * u * ny), az = f * (z * k - 2 * u * nz), mo = s.M[o], mb = s.M[b]
  A[q * 3] += ax * mo; A[q * 3 + 1] += ay * mo; A[q * 3 + 2] += az * mo; A[p * 3] -= ax * mb; A[p * 3 + 1] -= ay * mb; A[p * 3 + 2] -= az * mb
}
