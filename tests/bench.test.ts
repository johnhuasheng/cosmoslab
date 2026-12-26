import { it } from 'vitest'
import { EXPERIMENTS, SHOWCASE, cluster } from '../src/data/experiments'
import { toPhys } from '../src/data/types'
import { M_SUN } from '../src/physics/constants'
import { Simulation } from '../src/physics/simulation'
const mk = (id: string, over: Record<string, number> = {}) => { const x = [...EXPERIMENTS, ...SHOWCASE].find(e => e.id === id)!, s = x.build(Object.fromEntries(x.params.map(q => [q.key, over[q.key] ?? q.def]))), sim = new Simulation(); sim.load(s.bodies.map(toPhys), s.particles ?? null, s.opt); return sim }
it('物理性能（仅记录，不设阈值）', () => {
  const s = mk('solar'); s.advance(1e5); let t = performance.now(); const got = s.advance(1e9, 1500); console.log('[性能] 太阳系 33 体 + 2500 粒子，每秒可推进（天）', (got / 86400 / (performance.now() - t)) * 1000, '步长 s', s.dt)
  const f = mk('solar', { moons: 0 }); f.advance(1e6); t = performance.now(); const g2 = f.advance(1e12, 1500); console.log('[性能] 只保留月球，每秒可推进（年）', (g2 / 3.15576e7 / (performance.now() - t)) * 1000, '步长 s', f.dt)
  for (const n of [1000, 2500, 5000]) { const c = mk('cluster'); c.setParticles(cluster(n, n * 12 * M_SUN, 3e16)); c.rebuild(); t = performance.now(); const st = c.steps; c.rebuild(); console.log(`[性能] ${n} 颗恒星 Barnes-Hut 一次受力 ms`, performance.now() - t, st) }
  let e0 = 0, hi = 0; const y = mk('solar'); y.setParticles(null); e0 = y.energy().e; for (let i = 0; i < 40; i++) { y.advance(86400 * 91, 260); hi = Math.max(hi, Math.abs(y.energy().e / e0 - 1)) } console.log('[数值] 完整太阳系推进（年）', y.time / 3.15576e7, '最大能量相对误差', hi)
}, 60000)
