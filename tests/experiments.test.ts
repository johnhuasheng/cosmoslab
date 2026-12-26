import { describe, expect, it } from 'vitest'
import { EXPERIMENTS, SHOWCASE, type Scene } from '../src/data/experiments'
import { AU, DAY, M_EARTH, M_SUN, YEAR } from '../src/physics/constants'
import { elementsFromState } from '../src/physics/kepler'
import { Simulation } from '../src/physics/simulation'
import type { SimEvent } from '../src/physics/types'
import { toPhys } from '../src/data/types'
import { EVENTS } from '../src/data/dates'
import { TOURS } from '../src/data/tours'
import { buildSolarSystem, SOL_ID as ID } from '../src/data/solarSystem'

const GALAXY_KEYS = ['spiral', 'barred', 'elliptical', 'irregular', 'collision']

const run = (id: string, p: Record<string, number> = {}) => {
  const x = [...EXPERIMENTS, ...SHOWCASE].find(e => e.id === id)!, s = x.build({ ...Object.fromEntries(x.params.map(q => [q.key, q.def])), ...p })
  const sim = new Simulation(); sim.load(s.bodies.map(toPhys), id === 'cluster' ? s.particles! : null, s.opt)
  return { sim, s }
}
const B = (s: Simulation, id: number) => { s.sync(); return s.bodies.find(b => b.id === id)! }
const D = (s: Simulation, a: number, b: number) => { const p = B(s, a), q = B(s, b); return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) }
const el = (s: Simulation, a: number, b: number) => { const p = B(s, a), q = B(s, b); return elementsFromState(s.opt.G * (p.m + q.m), p.x - q.x, p.y - q.y, p.z - q.z, p.vx - q.vx, p.vy - q.vy, p.vz - q.vz) }
const log = (k: string, v: unknown) => console.log('[数值]', k, v)
/** 推进到出现某类事件为止 */
const until = (s: Simulation, type: SimEvent['type'], max: number, step: number) => { const all: SimEvent[] = []; while (s.time < max) { s.advance(step); all.push(...s.events); s.events = []; if (all.some(e => e.type === type)) break } return all }
const SUN = 1, EARTH = 4, MOON = 11, JUP = 6

describe('二十个实验：结果来自积分，并与理论预期比较', () => {
  it('编号完整，说明齐全', () => { expect(EXPERIMENTS.map(e => e.no)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1)); for (const e of EXPERIMENTS) for (const k of ['intro', 'init', 'physics', 'expect', 'limits'] as const) expect(e[k].length).toBeGreaterThan(10) })
  it('每个场景都能载入并稳定推进', () => { for (const e of EXPERIMENTS) { if (e.id === 'galaxies') continue; const { sim, s } = run(e.id) as { sim: Simulation; s: Scene }; sim.advance(s.rate * 1.5, 1200); expect(sim.unstable, e.id).toBe(false); expect(sim.steps, e.id).toBeGreaterThan(0) } }, 60000)
  it('1 标准太阳系：一年内地球绕日一周，月球绕地约 13.4 周', () => {
    const { sim } = run('solar'); let turns = 0, moon = 0, pa = NaN, pm = NaN, t1 = 0
    const ang = (a: number, b: number) => { const p = B(sim, a), q = B(sim, b); return Math.atan2(p.y - q.y, p.x - q.x) }, wrap = (x: number) => ((x + 3 * Math.PI) % (2 * Math.PI)) - Math.PI
    sim.bodies = sim.bodies.filter(b => [SUN, 3, EARTH, MOON, JUP, 7].includes(b.id)); sim.rebuild(); sim.baseline()
    for (let i = 0; i <= 365.256 / 2; i++) { const a = ang(EARTH, SUN), m = ang(MOON, EARTH); if (i) { turns += wrap(a - pa); moon += wrap(m - pm) } pa = a; pm = m; t1 = sim.time; sim.advance(2 * DAY * (i + 1) - sim.time) } // 按绝对时刻推进，每次不足一步的余量不会累积
    const yr = (x: number) => (x / 2 / Math.PI) * ((365.256 * DAY) / t1)
    log('一年内地球公转圈数', yr(turns)); log('一年内月球公转圈数', yr(moon)); log('能量误差', sim.stats().eErr)
    expect(yr(turns)).toBeCloseTo(1, 3); expect(yr(moon)).toBeGreaterThan(13.2); expect(yr(moon)).toBeLessThan(13.6); expect(Math.abs(sim.stats().eErr)).toBeLessThan(1e-7)
  }, 60000)
  it('2 移除太阳：地球近似匀速直线离开', () => { const { sim } = run('nosun'), a = { ...B(sim, EARTH) }; sim.bodies = sim.bodies.filter(b => [EARTH, MOON, JUP].includes(b.id)); sim.rebuild(); sim.advance(100 * DAY); const b = B(sim, EARTH), d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), v = Math.hypot(a.vx, a.vy, a.vz); log('移除太阳后 100 天位移/惯性预测', d / (v * sim.time)); expect(d / (v * sim.time)).toBeCloseTo(1, 2); expect(D(sim, EARTH, MOON)).toBeLessThan(4.2e8) }, 60000)
  it('3 等质量黑洞：地球轨道不变', () => { const { sim } = run('sunbh'), e = el(sim, EARTH, SUN); log('换成黑洞后偏心率', e.e); expect(e.e).toBeLessThan(0.025) })
  it('4 速度 1.5 倍：双曲线，偏心率约 1.25', () => { const { sim } = run('fast'), e = el(sim, EARTH, SUN); log('1.5 倍速偏心率', e.e); expect(e.e).toBeGreaterThan(1.15); expect(e.e).toBeLessThan(1.35) })
  it('5 停止公转：约 64.6 天坠入太阳', () => { const { sim } = run('stop'); sim.bodies = sim.bodies.filter(b => [SUN, EARTH].includes(b.id)); sim.rebuild(); const e = until(sim, 'impact', 100 * DAY, DAY / 4).find(x => x.type === 'impact'); const t = e && 'time' in e ? e.time / DAY : NaN; log('坠落时间（天）', t); if (e?.type === 'impact') log('撞击速度 km/s', e.vImp / 1000); expect(t).toBeGreaterThan(60); expect(t).toBeLessThan(67) }, 60000)
  it('6 月球消失：地球轨道偏心率几乎不变', () => { const { sim } = run('nomoon'); const e0 = el(sim, EARTH, SUN).e; sim.advance(200 * DAY); log('偏心率变化', el(sim, EARTH, SUN).e - e0); expect(Math.abs(el(sim, EARTH, SUN).e - e0)).toBeLessThan(2e-3) }, 60000)
  it('8 双太阳：默认参数行星 5 年内稳定', () => { const { sim } = run('twosun'); let lo = Infinity, hi = 0; for (let i = 0; i < 200; i++) { sim.advance((5 * YEAR) / 200); const p = B(sim, 3), r = Math.hypot(p.x, p.y, p.z) / AU; lo = Math.min(lo, r); hi = Math.max(hi, r) } log('行星到质心距离 AU', [lo, hi]); expect(lo).toBeGreaterThan(0.9); expect(hi).toBeLessThan(1.7) }, 60000)
  it('9 八字形三体解：一个周期后回到起点', () => { const { sim } = run('threebody'), a = B(sim, 1), x0 = a.x, y0 = a.y, T = 6.32591398 * Math.sqrt(AU ** 3 / (sim.opt.G * M_SUN)); sim.opt.collisions = false; sim.advance(T); const b = B(sim, 1), d = Math.hypot(b.x + b.vx * (T - sim.time) - x0, b.y + b.vy * (T - sim.time) - y0) / AU; log('八字形一个周期后的偏差 AU', d); expect(d).toBeLessThan(0.01) }, 60000)
  it('11 大碰撞：质量守恒并产生碎片', () => { const { sim } = run('impact'), m0 = sim.bodies.reduce((s, b) => s + b.m, 0); const ev = until(sim, 'impact', 5 * DAY, 200), im = ev.find(e => e.type === 'impact'); expect(im).toBeTruthy(); const m1 = sim.bodies.reduce((s, b) => s + b.m, 0); if (im?.type === 'impact') log('大碰撞', { 速度: im.vImp, 角度: (im.angle * 180) / Math.PI, 结果: im.outcome, 碎片质量_地球: im.mDebris / M_EARTH }); log('碎片数', sim.bodies.filter(b => b.cls === 'fragment').length); expect(Math.abs(m1 / m0 - 1)).toBeLessThan(1e-12) }, 60000)
  it('13 恒星潮汐瓦解：进入潮汐半径后解体', () => { const { sim } = run('tde'); const ev = until(sim, 'tidal', 20 * DAY, 200); expect(ev.some(e => e.type === 'tidal')).toBe(true); sim.advance(DAY / 2, 8000); const bh = B(sim, 1), f = sim.bodies.filter(b => b.cls === 'fragment'), un = f.filter(b => ((b.vx - bh.vx) ** 2 + (b.vy - bh.vy) ** 2 + (b.vz - bh.vz) ** 2) / 2 - (sim.opt.G * bh.m) / Math.hypot(b.x - bh.x, b.y - bh.y, b.z - bh.z) > 0).length; log('瓦解后未束缚碎片比例', `${un}/${f.length}`); expect(f.length).toBeGreaterThan(10) }, 60000)
  it('14 双黑洞：衰减时间与 Peters 公式一致', () => { const { sim } = run('twobh'), a0 = D(sim, 1, 2), m1 = B(sim, 1).m, m2 = B(sim, 2).m, T = (5 / 256) * (299792458 ** 5 * a0 ** 4) / (sim.opt.G ** 3 * m1 * m2 * (m1 + m2)); const e = until(sim, 'impact', T * 3, T / 200); const t = e.find(x => x.type === 'impact'); log('并合时间/Peters', t && 'time' in t ? t.time / T : NaN); expect(t).toBeTruthy(); if (t && 'time' in t) { expect(t.time / T).toBeGreaterThan(0.8); expect(t.time / T).toBeLessThan(1.15) } }, 60000)
  it('15 恒星合并：剩一颗恒星', () => { const { sim } = run('merge'); until(sim, 'impact', 10 * DAY, 200); sim.advance(DAY / 4, 5000); expect(sim.bodies.filter(b => b.cls === 'star').length).toBe(1) }, 60000)
  it('17 G×10：偏心率约 0.9', () => { const { sim } = run('G10'), e = el(sim, EARTH, SUN).e; log('G×10 偏心率', e); expect(e).toBeCloseTo(0.9, 1) })
  it('18 引力弹弓：后方掠过加速，前方掠过减速', () => { const f = (b: number) => { const { sim } = run('sling', { b }), v = () => { const p = B(sim, 60), s = B(sim, SUN); return Math.hypot(p.vx - s.vx, p.vy - s.vy, p.vz - s.vz) / 1000 }, a = v(); sim.advance(70 * DAY, 9000); return [a, v()] }, p = f(20), m = f(-20); log('弹弓 b=+20', p); log('弹弓 b=−20', m); expect(p[1]).toBeGreaterThan(p[0] + 2); expect(m[1]).toBeLessThan(p[1] - 2) }, 60000)
  it('19 同点不同速度：偏心率符合 |k²−1|', () => { const { sim } = run('fan'); for (let i = 0; i < 9; i++) { const k = 0.6 + (0.9 * i) / 8; expect(el(sim, 60 + i, SUN).e).toBeCloseTo(Math.abs(k * k - 1), 2) } })
  it('20 拉格朗日点：L4 天体 300 年内留在木星前方', () => { const { sim } = run('lagrange'); let lo = Infinity, hi = 0; for (let i = 0; i < 300; i++) { sim.advance(YEAR); const d = D(sim, 60, JUP) / AU; lo = Math.min(lo, d); hi = Math.max(hi, d) } log('L4 附近天体到木星距离 AU', [lo, hi]); expect(lo).toBeGreaterThan(2); expect(hi).toBeLessThan(9.5) }, 60000)
  it('23 卫星瓦解成环：洛希极限决定是否瓦解，碎屑铺满一圈并变薄', () => {
    const far = run('rings', { q: 1.05 }).sim; far.advance(20 * 3600 * 5); expect(far.events.some(e => e.type === 'tidal')).toBe(false); expect(far.pn).toBe(0)
    const { sim } = run('rings'), T0 = 5 * 3600; until(sim, 'tidal', 20 * 3600, 600); expect(sim.pn).toBe(16000)
    const look = () => {
      const c = B(sim, 2), s = sim.P!.s, n = [0.18, -0.34, 0.92], l = Math.hypot(...n); let bins = new Set<number>(), z2 = 0, e2 = 0, r1 = 0, L = 0
      for (let i = 0; i < sim.pn; i++) { const x = s[i * 6] - c.x, y = s[i * 6 + 1] - c.y, z = s[i * 6 + 2] - c.z, h = (x * n[0] + y * n[1] + z * n[2]) / l, r = Math.hypot(x, y, z), k = elementsFromState(sim.opt.G * c.m, x, y, z, s[i * 6 + 3] - c.vx, s[i * 6 + 4] - c.vy, s[i * 6 + 5] - c.vz); bins.add(Math.floor((Math.atan2(y, x) + Math.PI) / (Math.PI / 36))); z2 += (h / r) ** 2; e2 += k.e ** 2; r1 += r; L += Math.sqrt(k.a * (1 - k.e * k.e)) }
      return { cover: bins.size / 72, thick: Math.sqrt(z2 / sim.pn), e: Math.sqrt(e2 / sim.pn), r: r1 / sim.pn / c.r, L: L / sim.pn, n: sim.pn }
    }
    const a = look(); sim.advance(T0 * 12); const b = look(); sim.advance(T0 * 40); const c = look()
    log('瓦解时 / 12 圈 / 52 圈', { a, b, c })
    expect(a.cover).toBeLessThan(0.1); expect(b.cover).toBe(1); expect(c.thick).toBeLessThan(b.thick * 0.7); expect(c.n).toBeGreaterThan(12000)
    if (c.n === a.n) expect(Math.abs(c.L / a.L - 1)).toBeLessThan(2e-3)
  }, 120000)
  it('1 日期跳转：著名天象当天的行星排列与史实相符', () => {
    const at = (t: number) => { const b = buildSolarSystem(t).bodies, g = (k: string) => b.find(o => o.id === ID[k])!.pos, d = (p: string, q: string) => g(p).map((v, i) => v - g(q)[i]), n = (v: number[]) => Math.hypot(...v); return { ang: (p: string, q: string) => { const a = d(p, 'earth'), c = d(q, 'earth'); return (Math.acos(a.reduce((s, v, i) => s + v * c[i], 0) / n(a) / n(c)) * 180) / Math.PI }, dist: (p: string, q: string) => n(d(p, q)) / AU } }
    const [hal, mars, ecl, ven, con] = EVENTS.map(e => at(e.t))
    expect(hal.dist('halley', 'sun')).toBeCloseTo(0.587, 2); expect(mars.dist('mars', 'earth')).toBeCloseTo(0.3727, 2); expect(ecl.ang('moon', 'sun')).toBeLessThan(2); expect(ven.ang('venus', 'sun')).toBeLessThan(0.27); expect(ven.dist('venus', 'earth')).toBeLessThan(0.3); expect(con.ang('jupiter', 'saturn')).toBeLessThan(0.2)
    const x = EXPERIMENTS[0].build({ moons: 0, epoch: EVENTS[2].t }); expect(x.epoch).toBe(EVENTS[2].t); expect(Math.abs(EXPERIMENTS[0].build({ moons: 1 }).epoch! - Date.now())).toBeLessThan(5000)
  })
  it('讲解导览引用的场景和天体都存在', () => {
    for (const t of TOURS) { expect(t.steps[0].exp ?? t.steps[0].galaxy).toBeTruthy(); let ids: number[] = []; for (const s of t.steps) { if (s.galaxy) expect(GALAXY_KEYS).toContain(s.galaxy); if (s.exp) { const x = [...EXPERIMENTS, ...SHOWCASE].find(e => e.id === s.exp)!; expect(x, s.exp).toBeTruthy(); ids = x.build(Object.fromEntries(x.params.map(q => [q.key, q.def]))).bodies.map(b => b.id) } if (s.focus !== undefined) expect(ids, s.title).toContain(s.focus) } }
  })
})
