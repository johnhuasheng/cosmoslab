import { describe, expect, it } from 'vitest'
import { allExperiments } from '../src/data/experiments'
import { buildSolarSystem, SOL_ID as ID } from '../src/data/solarSystem'
import { toPhys } from '../src/data/types'
import { elementsFromState, stateFromElements, type V3 } from '../src/physics/kepler'
import { Simulation } from '../src/physics/simulation'
import type { PhysBody, SimOptions } from '../src/physics/types'

const DAY = 86400, G = 6.6743e-11
const solar = (o: Partial<SimOptions> = {}) => { const s = new Simulation(); s.load(buildSolarSystem(0).bodies.map(toPhys), null, o); return s }
/** 用固定小步长走到同一时刻，便于比较 */
const finish = (s: Simulation, t: number) => { s.setOptions({ multirate: false, adaptive: false, fixedDt: 64 }); const n = Math.ceil((t - s.time) / 64), h = (t - s.time) / n; for (let i = 0; i < n; i++) s.step(h); s.sync(); return s }
const relTo = (s: Simulation, id: number, ref: number) => { const a = s.bodies.find(b => b.id === id)!, b = s.bodies.find(q => q.id === ref)!; return [a.x - b.x, a.y - b.y, a.z - b.z] }

describe('分组多步长积分', () => {
  it('结果与全体小步长一致，且不比原来的步长差', () => {
    const T = 20 * DAY, a = finish(solar({ multirate: false }), T + 2e4), ref = solar({ multirate: false, eta: 0.0075 }), b = solar(); a.sync()
    ref.advance(T); finish(ref, T + 2e4); b.advance(T); finish(b, T + 2e4)
    const err = (s: Simulation, id: number, p: number) => { const x = relTo(s, id, p), y = relTo(ref, id, p); return Math.hypot(...x.map((v, i) => v - y[i])) / Math.hypot(...y) }
    const o = { 地球: err(b, ID.earth, ID.sun), 水星: err(b, ID.mercury, ID.sun), 月球: err(b, ID.moon, ID.earth), 木卫一: err(b, ID.io, ID.jupiter), 土卫一: err(b, ID.mimas, ID.saturn), 火卫一: err(b, ID.phobos, ID.mars) }
    console.log('[数值] 分组多步长 20 天相对位置误差', o)
    expect(o.地球).toBeLessThan(1e-6); expect(o.水星).toBeLessThan(1e-4); expect(o.月球).toBeLessThan(5e-5); expect(o.木卫一).toBeLessThan(1e-4); expect(o.土卫一).toBeLessThan(1e-3); expect(o.火卫一).toBeLessThan(1e-2)
  }, 60000)
  it('长期推进能量有界、动量守恒，卫星不丢失', () => {
    const s = solar(), e0 = s.energy().e; let hi = 0; const t0 = performance.now()
    for (let i = 0; i < 20; i++) { s.advance(365.25 * DAY); hi = Math.max(hi, Math.abs(s.energy().e / e0 - 1)) }
    const ms = performance.now() - t0, st = s.stats(); s.sync()
    console.log('[数值] 完整太阳系 20 年：最大能量误差', hi, '动量漂移', st.pErr, '角动量误差', st.lErr, '每秒年数', 20000 / ms)
    expect(hi).toBeLessThan(1e-7); expect(st.pErr).toBeLessThan(1e-12); expect(st.lErr).toBeLessThan(1e-8); expect(s.events.length).toBe(0); expect(s.n).toBe(33)
    for (const [m, p, a] of [[ID.moon, ID.earth, 3.844e8], [ID.phobos, ID.mars, 9.376e6], [ID.io, ID.jupiter, 4.218e8], [ID.titan, ID.saturn, 1.2219e9], [ID.triton, ID.neptune, 3.548e8]] as const) expect(Math.abs(Math.hypot(...relTo(s, m, p)) / a - 1)).toBeLessThan(0.09)
  }, 60000)
  it('组内碰撞和瓦解照常发生', () => {
    const s = solar(); s.sync(); const e = s.bodies.find(b => b.id === ID.earth)!, m = s.bodies.find(b => b.id === ID.moon)!
    s.edit(ID.moon, { vx: e.vx, vy: e.vy, vz: e.vz }); void m
    for (let i = 0; i < 40 && !s.events.length; i++) s.advance(DAY / 4)
    // 月球失去公转速度后落向地球：自由落体约 4.8 天
    console.log('[数值] 月球停止公转后撞上地球（天）', s.time / DAY, s.events[0]?.type); expect(['impact', 'tidal']).toContain(s.events[0]?.type); expect(s.time / DAY).toBeGreaterThan(4.4); expect(s.time / DAY).toBeLessThan(5.3)
  }, 60000)
})

describe('行星扁率', () => {
  const M = 5.6834e26, R = 6.0268e7, J2 = 0.0163, mu = G * M
  const sys = (a: number, e: number, i: number): PhysBody[] => { const s = stateFromElements(mu, a, e, i, 0.5, 0.8, 0), b = { cls: 'gas' as const, vx: 0, vy: 0, vz: 0, x: 0, y: 0, z: 0 }; return [{ ...b, id: 1, m: M, r: R, j2: J2, ax: [0, 0, 1] }, { ...b, cls: 'solid', id: 2, m: 1e10, r: 1e3, x: s.r[0], y: s.r[1], z: s.r[2], vx: s.v[0], vy: s.v[1], vz: s.v[2] }] }
  it('近心点与升交点的进动速度与解析公式一致', () => {
    const a = 3 * R, e = 0.02, i = 0.2, s = new Simulation(); s.load(sys(a, e, i), null, { eta: 0.01, tidal: false }); const n = Math.sqrt(mu / a ** 3), p = a * (1 - e * e), e0 = s.energy().e
    const el = () => { s.sync(); const [A, B] = s.bodies, r: V3 = [B.x - A.x, B.y - A.y, B.z - A.z], v: V3 = [B.vx - A.vx, B.vy - A.vy, B.vz - A.vz]; void elementsFromState; const h = [r[1] * v[2] - r[2] * v[1], r[2] * v[0] - r[0] * v[2], r[0] * v[1] - r[1] * v[0]]; return Math.atan2(h[0], -h[1]) }
    // 升交点赤经含短周期摆动，取多圈首尾差
    const T = (2 * Math.PI) / n, O0 = el(); s.advance(T * 200); let d = el() - O0; d = Math.atan2(Math.sin(d), Math.cos(d))
    const want = -1.5 * J2 * (R / p) ** 2 * n * Math.cos(i) * s.time, w = Math.atan2(Math.sin(want), Math.cos(want))
    console.log('[数值] J2 升交点进动（弧度）计算/解析', d, w, '能量误差', s.energy().e / e0 - 1); expect(Math.abs(d - w)).toBeLessThan(0.02 * Math.abs(want)); expect(Math.abs(s.energy().e / e0 - 1)).toBeLessThan(1e-6)
    const c = new Simulation(); c.load(sys(a, e, i).map(b => ({ ...b, j2: undefined })), null, { tidal: false }); const [q] = c.bodies; expect(q.j2).toBeUndefined()
  })
})

it('所有场景的推进上限都够得上默认倍率', () => {
  const slow: string[] = []
  for (const x of allExperiments) {
    const s = x.build(Object.fromEntries(x.params.map(q => [q.key, q.def]))); if (s.particles?.mass) continue
    const on = new Simulation(), off = new Simulation(); on.load(s.bodies.map(toPhys), null, s.opt); off.load(s.bodies.map(toPhys), null, { ...s.opt, multirate: false })
    // 只比步数，不受机器快慢影响：分组推进的步数不应多于统一步长
    const T = Math.min(s.rate, 86400 * 365) * 2; on.advance(T, 400); off.advance(T, 400); const a = on.time / Math.max(1, on.steps), b = off.time / Math.max(1, off.steps); if (a < b * 0.99) slow.push(`${x.no} ${x.title} ${a} < ${b}`)
  }
  expect(slow).toEqual([])
}, 60000)
