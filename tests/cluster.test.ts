import { expect, it } from 'vitest'
import { cluster } from '../src/data/experiments'
import { AU, M_SUN } from '../src/physics/constants'
import { Simulation } from '../src/physics/simulation'
const mom = (s: Simulation) => { const p = [0, 0, 0]; s.sync(); s.bodies.forEach(b => { p[0] += b.m * b.vx; p[1] += b.m * b.vy; p[2] += b.m * b.vz }); const P = s.P!; for (let i = 0; i < s.pn; i++) for (let k = 0; k < 3; k++) p[k] += P.mass * P.s[i * 6 + 3 + k]; return p }
const star = (id: number, x: number, m = M_SUN) => ({ id, cls: 'star' as const, m, r: 7e8, x, y: 0, z: 0, vx: 0, vy: 0, vz: 0 })
it('星团吸引恒星，双方动量守恒', () => {
  const M = 100 * M_SUN, a = 20 * AU, s = new Simulation(); s.load([star(1, 200 * AU)], cluster(400, M, a)); const p0 = mom(s), n0 = s.pn, year = 3.156e7
  s.advance(20 * year); const p1 = mom(s), b = s.bodies[0], scale = b.m * Math.abs(b.vx), want = -(s.opt.G * M) / (200 * AU) ** 2 * 20 * year
  const err = Math.hypot(...p1.map((q, i) => q - p0[i])) / scale; console.log('[数值] 恒星获得速度 / 点质量预测', b.vx / want, '动量误差', err, '吞没', n0 - s.pn); expect(b.vx / want).toBeGreaterThan(0.9); expect(b.vx / want).toBeLessThan(1.2); expect(err).toBeLessThan(1e-6)
})
it('被吞没的恒星把质量和动量交给黑洞', () => {
  const s = new Simulation(), m = 1000 * M_SUN, P = cluster(200, 200 * M_SUN, 20 * AU); s.load([{ ...star(1, 0, m), cls: 'blackhole', r: AU }], P); const p0 = mom(s), M0 = m + s.pn * P.mass; s.advance(3.156e7 * 5); s.sync()
  const p1 = mom(s); console.log('[数值] 吞没', 200 - s.pn); expect(s.pn).toBeLessThan(200); expect((s.bodies[0].m + s.pn * P.mass) / M0).toBeCloseTo(1, 10); expect(Math.hypot(...p1.map((q, i) => q - p0[i])) / (M0 * 1000)).toBeLessThan(1e-6)
})
