import type { ImpactOutcome, PhysBody } from './types'
import { density } from './constants'

/**
 * 简化碰撞模型。参考 Leinhardt & Stewart (2012) 的引力主导碰撞标度律：
 *  - 比较撞击比能 Q_R 与灾变破碎阈值 Q*_RD，得到最大残骸质量
 *  - 区分并合、部分吸积、侵蚀、灾变、擦碰（hit-and-run）
 * 质量、动量严格守恒（碎片速度抽样后由残骸承担反冲）。不求解流体与状态方程。
 */
export interface CollisionResult {
  outcome: ImpactOutcome
  /** 残骸；第一个沿用较大天体 id，hitrun 时第二个沿用较小天体 id */
  remnants: PhysBody[]
  fragments: Omit<PhysBody, 'id'>[]
  vImp: number
  vEsc: number
  /** 撞击角，0 为正撞，π/2 为掠撞 */
  angle: number
  energy: number
  mDebris: number
}

export type Rng = () => number
export function mulberry(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export function randDir(rng: Rng): [number, number, number] {
  const z = rng() * 2 - 1, p = rng() * Math.PI * 2, s = Math.sqrt(1 - z * z)
  return [s * Math.cos(p), s * Math.sin(p), z]
}

export function catastrophicQ(mt: number, mp: number, rhoT: number, rhoP: number, b: number, G: number) {
  const M = mt + mp, g = mp / mt, mu = (mt * mp) / M
  const cstar = 1.9, muBar = 0.36, rho1 = 1000
  const RC1 = Math.cbrt((3 * M) / (4 * Math.PI * rho1))
  const q1 = cstar * 0.8 * Math.PI * rho1 * G * RC1 * RC1
  let q = q1 * Math.pow(((g + 1) * (g + 1)) / (4 * g), 2 / (3 * muBar) - 1)
  // 斜撞：只有与靶体重叠的弹体部分参与
  const Rt = Math.cbrt((3 * mt) / (4 * Math.PI * rhoT)), Rp = Math.cbrt((3 * mp) / (4 * Math.PI * rhoP))
  const B = (Rt + Rp) * b, l = Math.min(2 * Rp, Math.max(0, Rt + Rp - B))
  const alpha = Math.max(0.02, (3 * Rp * l * l - l * l * l) / (4 * Rp * Rp * Rp))
  const muA = (alpha * mp * mt) / (alpha * mp + mt)
  q *= Math.pow(mu / muA, 2 - (3 * muBar) / 2)
  return q
}

export function resolveCollision(A: PhysBody, B: PhysBody, G: number, rng: Rng, fragBudget: number): CollisionResult {
  const [T, P] = A.m >= B.m ? [A, B] : [B, A]
  const M = T.m + P.m, mu = (T.m * P.m) / M
  const cx = (T.x * T.m + P.x * P.m) / M, cy = (T.y * T.m + P.y * P.m) / M, cz = (T.z * T.m + P.z * P.m) / M
  const ux = (T.vx * T.m + P.vx * P.m) / M, uy = (T.vy * T.m + P.vy * P.m) / M, uz = (T.vz * T.m + P.vz * P.m) / M
  let nx = P.x - T.x, ny = P.y - T.y, nz = P.z - T.z
  const d = Math.hypot(nx, ny, nz) || 1
  nx /= d; ny /= d; nz /= d
  const wx = P.vx - T.vx, wy = P.vy - T.vy, wz = P.vz - T.vz
  const v = Math.hypot(wx, wy, wz) || 1e-9
  const vn = wx * nx + wy * ny + wz * nz
  const cosT = Math.min(1, Math.abs(vn) / v), b = Math.sqrt(1 - cosT * cosT), angle = Math.acos(cosT)
  const vEsc = Math.sqrt((2 * G * M) / (T.r + P.r))
  const energy = 0.5 * mu * v * v
  const base = { vImp: v, vEsc, angle, energy }
  const vol = T.r ** 3 + P.r ** 3
  const mk = (id: number, m: number, r: number, cls = T.cls): PhysBody =>
    ({ id, cls, m, r, x: cx, y: cy, z: cz, vx: ux, vy: uy, vz: uz })

  // —— 致密天体与恒星 ——
  if (T.cls === 'blackhole' || P.cls === 'blackhole') {
    const m = M, r = (T.cls === 'blackhole' ? T.r / T.m : P.r / P.m) * m
    return { ...base, outcome: 'absorb', remnants: [mk(T.cls === 'blackhole' ? T.id : P.id, m, r, 'blackhole')], fragments: [], mDebris: 0 }
  }
  if (T.cls === 'compact') {
    return { ...base, outcome: 'absorb', remnants: [mk(T.id, M, T.r)], fragments: [], mDebris: 0 }
  }
  if (P.cls === 'compact' || (T.cls === 'star' && P.cls !== 'star')) {
    return { ...base, outcome: 'absorb', remnants: [mk(T.id, M, T.r)], fragments: [], mDebris: 0 }
  }

  const frag = T.cls === 'fragment' || P.cls === 'fragment'
  const g = P.m / T.m
  let outcome: ImpactOutcome = 'merge', mDebris = 0
  if (T.cls === 'star') {
    // 双星并合：抛出百分之几的质量（量级取自公共包层/并合观测与 SPH 结果）
    outcome = 'stellar'
    mDebris = M * Math.min(0.08, 0.02 + 0.02 * (v / vEsc) ** 2) * Math.min(1, g * 4)
  } else if (frag || g < 1e-5) {
    outcome = 'crater'
  } else {
    const Q = (0.5 * mu * v * v) / M
    const Qs = catastrophicQ(T.m, P.m, density(T.m, T.r), density(P.m, P.r), b, G)
    const bcrit = T.r / (T.r + P.r)
    if (v < 1.1 * vEsc && b < bcrit) {
      outcome = 'merge'
      // 即使是低速并合，斜撞也会把少量地幔物质抛入轨道（大碰撞形成月球的情形）
      mDebris = M * Math.min(0.025, 0.05 * b * g)
    } else if (b >= bcrit && v > 1.15 * vEsc && Q < Qs) {
      outcome = 'hitrun'
      mDebris = Math.min(0.3 * P.m, M * 0.3 * (Q / Qs) + 0.01 * P.m)
    } else {
      const x = Q / Qs
      const f = x < 1.8 ? 1 - 0.5 * x : 0.1 * Math.pow(x / 1.8, -1.5)
      mDebris = M * Math.min(0.995, Math.max(0.05 * b * g, 1 - f))
      outcome = f > 1 - g / (1 + g) ? 'accretion' : f > 0.5 ? 'erosion' : 'disruption'
    }
  }
  const nf = mDebris > 0 ? Math.max(0, Math.min(fragBudget, Math.round(12 + 60 * Math.pow(mDebris / M, 0.4)))) : 0
  if (nf < 4) mDebris = 0
  const rho = density(M, Math.cbrt(vol))
  const fragments: CollisionResult['fragments'] = []
  const hr = outcome === 'hitrun'
  const mr = M - mDebris
  const remnants = hr
    ? [mk(T.id, T.m, T.r), mk(P.id, P.m - mDebris, P.r * Math.cbrt((P.m - mDebris) / P.m), P.cls)]
    : [mk(T.id, mr, T.r * Math.cbrt((mr / M) * (vol / T.r ** 3)))]
  const R = Math.cbrt(vol)

  // 切向（保留角动量方向的）单位矢量
  let tx = wx - vn * nx, ty = wy - vn * ny, tz = wz - vn * nz
  const tl = Math.hypot(tx, ty, tz)
  if (tl > 1e-6 * v) { tx /= tl; ty /= tl; tz /= tl }
  else { const q = randDir(rng); const k = q[0] * nx + q[1] * ny + q[2] * nz; tx = q[0] - k * nx; ty = q[1] - k * ny; tz = q[2] - k * nz; const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l }

  if (hr) {
    // 擦碰：切向速度保留大部分，法向动量大部分耗散
    const vt = tl * 0.88, vo = Math.max(0.12 * Math.abs(vn), 0.05 * vEsc)
    const sep = (T.r + P.r) * 1.03, mp = remnants[1].m, ms = T.m + mp
    const a = remnants[0], c = remnants[1]
    a.x = cx - nx * sep * mp / ms; a.y = cy - ny * sep * mp / ms; a.z = cz - nz * sep * mp / ms
    c.x = cx + nx * sep * T.m / ms; c.y = cy + ny * sep * T.m / ms; c.z = cz + nz * sep * T.m / ms
    const rx = tx * vt + nx * vo, ry = ty * vt + ny * vo, rz = tz * vt + nz * vo
    a.vx = ux - rx * mp / ms; a.vy = uy - ry * mp / ms; a.vz = uz - rz * mp / ms
    c.vx = ux + rx * T.m / ms; c.vy = uy + ry * T.m / ms; c.vz = uz + rz * T.m / ms
  }

  if (nf >= 4 && mDebris > 0) {
    // 碎片质量服从幂律
    const w: number[] = []
    let sw = 0
    for (let i = 0; i < nf; i++) { const q = Math.pow(0.08 + 0.92 * rng(), 2.2); w.push(q); sw += q }
    const ve = Math.sqrt((2 * G * M) / R)
    const violent = Math.min(2.2, Math.max(0.0, v / vEsc - 1))
    const stellar = outcome === 'stellar'
    for (let i = 0; i < nf; i++) {
      const m = (mDebris * w[i]) / sw
      const q = randDir(rng)
      // 抛射方向：接触点附近外法向 + 切向 + 随机
      const spread = outcome === 'disruption' ? 1.6 : 0.75
      let dx = nx * 0.55 + tx * (0.3 + b) + q[0] * spread
      let dy = ny * 0.55 + ty * (0.3 + b) + q[1] * spread
      let dz = nz * 0.55 + tz * (0.3 + b) + q[2] * spread
      const l = Math.hypot(dx, dy, dz) || 1
      dx /= l; dy /= l; dz /= l
      const dist = R * (hr ? 1.9 : 1.25 + 1.6 * rng())
      const vcirc = Math.sqrt((G * M) / dist)
      // 切向分量：绕角动量轴旋转，使一部分碎片具有入轨所需角动量
      const Lx = ny * tz - nz * ty, Ly = nz * tx - nx * tz, Lz = nx * ty - ny * tx
      let ox = Ly * dz - Lz * dy, oy = Lz * dx - Lx * dz, oz = Lx * dy - Ly * dx
      const ol = Math.hypot(ox, oy, oz) || 1; ox /= ol; oy /= ol; oz /= ol
      const swirl = (stellar ? 0.9 : 0.35 + 0.65 * b) * vcirc * (0.75 + 0.45 * rng())
      const out = ve * (outcome === 'disruption' ? 0.35 + 0.55 * rng() + 0.5 * violent * rng() : 0.12 + 0.55 * rng() * (0.6 + violent))
      const fr = Math.cbrt((3 * m) / (4 * Math.PI * rho))
      fragments.push({
        cls: 'fragment', m, r: fr,
        x: cx + dx * dist, y: cy + dy * dist, z: cz + dz * dist,
        vx: ux + dx * out + ox * swirl, vy: uy + dy * out + oy * swirl, vz: uz + dz * out + oz * swirl,
      })
    }
    // 动能上限：碎片在质心系的动能不超过可用能量（撞击动能 + 部分结合能）的 60%
    const avail = 0.6 * (energy + (0.6 * G * T.m * P.m) / R)
    let k = 0
    for (const f of fragments) k += 0.5 * f.m * ((f.vx - ux) ** 2 + (f.vy - uy) ** 2 + (f.vz - uz) ** 2)
    const s = k > avail ? Math.sqrt(avail / k) : 1
    let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0
    for (const f of fragments) {
      f.vx = ux + (f.vx - ux) * s; f.vy = uy + (f.vy - uy) * s; f.vz = uz + (f.vz - uz) * s
      px += f.m * (f.vx - ux); py += f.m * (f.vy - uy); pz += f.m * (f.vz - uz)
      qx += f.m * (f.x - cx); qy += f.m * (f.y - cy); qz += f.m * (f.z - cz)
    }
    // 反冲：残骸整体承担 -p，并平移以保持质心
    let mrTot = 0
    for (const r of remnants) mrTot += r.m
    for (const r of remnants) {
      r.vx -= px / mrTot; r.vy -= py / mrTot; r.vz -= pz / mrTot
      r.x -= qx / mrTot; r.y -= qy / mrTot; r.z -= qz / mrTot
    }
  }
  return { ...base, outcome, remnants, fragments, mDebris }
}
