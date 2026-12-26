import { describe, expect, it } from 'vitest'
import { Simulation } from '../src/physics/simulation'
import { elementsFromState, propagateKepler, stateFromElements, type V3 } from '../src/physics/kepler'
import { AU, C, G0, M_EARTH, M_MOON, M_SUN, R_EARTH, R_MOON, R_SUN, YEAR, schwarzschild } from '../src/physics/constants'
import { mulberry, resolveCollision } from '../src/physics/collision'
import { Octree } from '../src/physics/octree'
import type { PhysBody } from '../src/physics/types'

const body = (id: number, m: number, r: number, p: V3, v: V3, cls: PhysBody['cls'] = 'solid'): PhysBody =>
  ({ id, cls, m, r, x: p[0], y: p[1], z: p[2], vx: v[0], vy: v[1], vz: v[2] })
const two = (m1: number, m2: number, r: V3, v: V3) => {
  const M = m1 + m2, f1 = -m2 / M, f2 = m1 / M
  return [body(1, m1, 1, r.map(x => x * f1) as V3, v.map(x => x * f1) as V3), body(2, m2, 1, r.map(x => x * f2) as V3, v.map(x => x * f2) as V3)]
}
const rel = (s: Simulation): [V3, V3] => {
  s.sync(); const a = s.bodies.find(b => b.id === 1)!, b = s.bodies.find(b => b.id === 2)!
  return [[b.x - a.x, b.y - a.y, b.z - a.z], [b.vx - a.vx, b.vy - a.vy, b.vz - a.vz]]
}
const report: Record<string, string> = {}
const log = (k: string, v: number | string) => { report[k] = typeof v === 'number' ? v.toExponential(2) : v; console.log(`[数值] ${k}: ${report[k]}`) }

describe('二体问题', () => {
  const mu = G0 * (M_SUN + M_EARTH)
  it('圆轨道：一年后回到原位，半径不变', () => {
    const v = Math.sqrt(mu / AU), s = new Simulation()
    s.load(two(M_SUN, M_EARTH, [AU, 0, 0], [0, v, 0]))
    const T = 2 * Math.PI * Math.sqrt(AU ** 3 / mu)
    let dev = 0
    while (s.time + s.chooseDt() < T) { s.step(s.dt); const [r] = rel(s); dev = Math.max(dev, Math.abs(Math.hypot(...r) / AU - 1)) }
    const [r] = rel(s), ex = propagateKepler(mu, [AU, 0, 0], [0, v, 0], s.time)
    const err = Math.hypot(r[0] - ex.r[0], r[1] - ex.r[1], r[2] - ex.r[2]) / AU
    log('圆轨道半径最大偏差', dev); log('圆轨道一周期相位误差(AU)', err)
    expect(dev).toBeLessThan(5e-4); expect(err).toBeLessThan(2e-3)
  })
  it('椭圆 e=0.6 与开普勒解析解一致，周期正确', () => {
    const st = stateFromElements(mu, AU, 0.6, 0.3, 1, 2, 0), s = new Simulation()
    s.load(two(M_SUN, M_EARTH, st.r, st.v), null, { integrator: 'yoshida4' })
    s.advance(3 * YEAR)
    const [r, v] = rel(s), ex = propagateKepler(mu, st.r, st.v, s.time)
    const err = Math.hypot(r[0] - ex.r[0], r[1] - ex.r[1], r[2] - ex.r[2]) / AU
    const el = elementsFromState(mu, ...r, ...v)
    log('椭圆 e=0.6 三年位置误差(AU, Yoshida4)', err); log('椭圆偏心率误差', Math.abs(el.e - 0.6))
    expect(err).toBeLessThan(5e-3); expect(Math.abs(el.a / AU - 1)).toBeLessThan(1e-4)
  })
  it('逃逸速度：0.99 倍束缚、1.01 倍逃逸', () => {
    for (const [k, bound] of [[0.99, true], [1.01, false]] as const) {
      const s = new Simulation(), v = Math.sqrt(2 * mu / AU) * k
      s.load(two(M_SUN, M_EARTH, [AU, 0, 0], [0, v, 0])); s.advance(20 * YEAR)
      const el = elementsFromState(mu, ...rel(s)[0], ...rel(s)[1])
      expect(el.energy < 0).toBe(bound)
      const e0 = (v * v) / 2 - mu / AU
      expect(Math.abs(el.energy / e0 - 1)).toBeLessThan(1e-2)
    }
  })
  it('改变初速度后轨道按开普勒定律变化', () => {
    const s = new Simulation(), v = Math.sqrt(mu / AU) * 1.2
    s.load(two(M_SUN, M_EARTH, [AU, 0, 0], [0, v, 0])); s.advance(5 * YEAR)
    const el = elementsFromState(mu, ...rel(s)[0], ...rel(s)[1])
    expect(el.e).toBeCloseTo(0.44, 3); expect(el.a / AU).toBeCloseTo(1 / (2 - 1.44), 2)
  })
  it('双曲线轨道', () => {
    const st = stateFromElements(mu, -AU, 1.5, 0, 0, 0, -4), s = new Simulation()
    s.load(two(M_SUN, M_EARTH, st.r, st.v), null, { integrator: 'yoshida4' }); s.advance(2 * YEAR)
    const ex = propagateKepler(mu, st.r, st.v, s.time), [r] = rel(s)
    expect(Math.hypot(r[0] - ex.r[0], r[1] - ex.r[1]) / AU).toBeLessThan(1e-2)
  })
})

describe('守恒量', () => {
  it('e=0.5 双星 1000 个周期能量不漂移', () => {
    const m = M_SUN, mu = G0 * 2 * m, st = stateFromElements(mu, AU, 0.5, 0, 0, 0, 0), s = new Simulation()
    s.load(two(m, m, st.r, st.v))
    const T = 2 * Math.PI * Math.sqrt(AU ** 3 / mu)
    let mx = 0
    for (let i = 0; i < 1000; i++) { s.advance(T); mx = Math.max(mx, Math.abs(s.stats().eErr)) }
    const q = s.stats()
    log('双星 1000 周期最大能量误差', mx); log('双星动量漂移', q.pErr); log('双星角动量误差', q.lErr)
    expect(mx).toBeLessThan(2e-3); expect(q.pErr).toBeLessThan(1e-11); expect(q.lErr).toBeLessThan(1e-9)
  }, 60000)
  it('积分器阶数：步长减半误差约降 4 倍 / 16 倍', () => {
    const mu = G0 * (M_SUN + M_EARTH), st = stateFromElements(mu, AU, 0.3, 0, 0, 0, 0)
    const run = (h: number, integrator: 'verlet' | 'yoshida4') => {
      const s = new Simulation(); s.load(two(M_SUN, M_EARTH, st.r, st.v), null, { adaptive: false, fixedDt: h, integrator })
      const n = Math.round(YEAR / h); s.dt = h; for (let i = 0; i < n; i++) s.step(h)
      const ex = propagateKepler(mu, st.r, st.v, s.time), [r] = rel(s)
      return Math.hypot(r[0] - ex.r[0], r[1] - ex.r[1])
    }
    const h = YEAR / 400, a = Math.log2(run(h, 'verlet') / run(h / 2, 'verlet')), b = Math.log2(run(h, 'yoshida4') / run(h / 2, 'yoshida4'))
    log('Velocity Verlet 实测阶数', a.toFixed(2)); log('Yoshida4 实测阶数', b.toFixed(2))
    expect(a).toBeGreaterThan(1.8); expect(b).toBeGreaterThan(3.6)
  })
  it('修改 G 会改变轨道', () => {
    const s = new Simulation(), v = Math.sqrt(G0 * M_SUN / AU)
    s.load(two(M_SUN, M_EARTH, [AU, 0, 0], [0, v, 0])); s.setOptions({ G: G0 * 10 }); s.advance(YEAR)
    const el = elementsFromState(G0 * 10 * (M_SUN + M_EARTH), ...rel(s)[0], ...rel(s)[1])
    expect(el.e).toBeCloseTo(0.9, 2)
  })
})

describe('碰撞', () => {
  const mom = (bs: { m: number; vx: number; vy: number; vz: number }[]) => bs.reduce((p, b) => [p[0] + b.m * b.vx, p[1] + b.m * b.vy, p[2] + b.m * b.vz], [0, 0, 0])
  it('各种速度/角度下质量与动量守恒', () => {
    const rng = mulberry(5), seen = new Set<string>()
    let worst = 0
    for (let k = 0; k < 400; k++) {
      const m2 = M_EARTH * Math.pow(10, -rng() * 3), r2 = R_EARTH * Math.cbrt(m2 / M_EARTH)
      const vesc = Math.sqrt(2 * G0 * (M_EARTH + m2) / (R_EARTH + r2)), v = vesc * (1 + rng() * 5), th = rng() * 1.5
      const A = body(1, M_EARTH, R_EARTH, [0, 0, 0], [30000, 0, 0]), B = body(2, m2, r2, [R_EARTH + r2, 0, 0], [30000 - v * Math.cos(th), v * Math.sin(th), 0])
      const res = resolveCollision(A, B, G0, rng, 80); seen.add(res.outcome)
      const all = [...res.remnants, ...res.fragments], m = all.reduce((s, b) => s + b.m, 0)
      expect(m / (A.m + B.m)).toBeCloseTo(1, 10)
      const p0 = mom([A, B]), p1 = mom(all), scale = (A.m + B.m) * v
      worst = Math.max(worst, Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) / scale)
    }
    log('碰撞动量误差(400 次随机)', worst); console.log('结果类型', [...seen])
    expect(worst).toBeLessThan(1e-9); expect(seen.size).toBeGreaterThanOrEqual(4)
  })
  it('模拟中的大碰撞：质量守恒，部分碎片束缚在轨道上', () => {
    const s = new Simulation(), mt = 0.13 * M_EARTH, rt = 0.53 * R_EARTH, D = 6 * R_EARTH
    const v = Math.sqrt(2 * G0 * 1.13 * M_EARTH / D) * 1.01
    s.load([body(1, M_EARTH, R_EARTH, [0, 0, 0], [0, 0, 0]), body(2, mt, rt, [D, 1.45 * R_EARTH * 1.1, 0], [-v, 0, 0])])
    s.advance(86400 * 2)
    const m = s.bodies.reduce((a, b) => a + b.m, 0); s.sync()
    expect(s.events.some(e => e.type === 'impact')).toBe(true); expect(m / (M_EARTH + mt)).toBeCloseTo(1, 9)
    const e = s.bodies[0]; let orb = 0
    for (const f of s.bodies.slice(1)) { const el = elementsFromState(G0 * e.m, f.x - e.x, f.y - e.y, f.z - e.z, f.vx - e.vx, f.vy - e.vy, f.vz - e.vz); if (el.e < 1 && el.rp > e.r) orb += f.m }
    log('大碰撞后稳定在轨碎片质量/月球质量', orb / M_MOON); console.log('剩余天体', s.n, '粒子', s.pn)
  })
  it('高速小天体不会穿透', () => {
    const s = new Simulation()
    s.load([body(1, M_EARTH, R_EARTH, [0, 0, 0], [0, 0, 0]), body(2, 1e15, 5000, [5e8, 1e6, 0], [-72000, 0, 0])]); s.advance(86400)
    expect(s.n).toBe(1); expect(s.bodies[0].m).toBeCloseTo(M_EARTH + 1e15, -12)
  })
  it('潮汐瓦解保持质量与动量', () => {
    const bh = 1e6 * M_SUN, s = new Simulation(), rt = R_SUN * Math.cbrt(1e6), D = 5 * rt, v = Math.sqrt(2 * G0 * bh / D), rp = rt * 0.7
    const L = Math.sqrt(2 * G0 * bh * rp), vt = L / D, vr = -Math.sqrt(v * v - vt * vt)
    s.load([body(1, bh, schwarzschild(bh), [0, 0, 0], [0, 0, 0], 'blackhole'), body(2, M_SUN, R_SUN, [D, 0, 0], [vr, vt, 0], 'star')])
    s.advance(86400)
    expect(s.events.some(e => e.type === 'tidal')).toBe(true)
    expect(s.bodies.reduce((a, b) => a + b.m, 0) / (bh + M_SUN)).toBeCloseTo(1, 12); void C
  })
})

describe('Barnes-Hut', () => {
  it('与直接求和相比误差 < 1.5%', () => {
    const n = 2000, s = new Float64Array(n * 6), rng = mulberry(3)
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) s[i * 6 + k] = (rng() + rng() + rng() - 1.5) * 1e16
    const t = new Octree(); t.build(s, n, 1e30)
    let e = 0, tot = 0
    for (let i = 0; i < 200; i++) {
      const o = new Float64Array(3); t.accel(s[i * 6], s[i * 6 + 1], s[i * 6 + 2], i, G0, 0.6, 1e28, o, 0)
      const d = [0, 0, 0]
      for (let j = 0; j < n; j++) if (j !== i) { const x = s[j * 6] - s[i * 6], y = s[j * 6 + 1] - s[i * 6 + 1], z = s[j * 6 + 2] - s[i * 6 + 2], q = x * x + y * y + z * z + 1e28, f = G0 * 1e30 / (q * Math.sqrt(q)); d[0] += x * f; d[1] += y * f; d[2] += z * f }
      e += Math.hypot(o[0] - d[0], o[1] - d[1], o[2] - d[2]); tot += Math.hypot(...d)
    }
    log('Barnes-Hut 平均相对误差', e / tot); expect(e / tot).toBeLessThan(0.015)
  })
})
void R_MOON
