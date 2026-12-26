import { describe, expect, it } from 'vitest'
import { exitDeflection, field, hamiltonian, horizon, isco, launch, M, photonOrbit, trace, type V3 } from '../src/render/kerr'

/** 二分求出赤道面阴影边缘的守恒角动量 L/E */
function edge(chi: number, side: 1 | -1) {
  let lo = 0.2, hi = 5; const a = chi * M
  const L = (b: number) => { const x: V3 = [-30, side * b, 0], p = launch(x, [1, 0, 0], a); return { x, p, L: x[0] * p[1] - x[1] * p[0] } }
  for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2, s = L(m); if (trace(s.x, s.p, a, 6000, 0.03, 32).hit) lo = m; else hi = m }
  return Math.abs(L(lo).L)
}
describe('克尔黑洞光线', () => {
  it('停止积分后的剩余偏折与史瓦西精确积分一致', () => {
    // dφ/dr 精确积分：令 u = u₀ − t² 消去近拱点处的奇点
    const f = (b: number, u: number) => 1 - b * b * u * u * (1 - 2 * M * u)
    const sweep = (b: number, u0: number) => { const n = 20000, h = Math.sqrt(u0) / n; let s = 0; for (let i = 0; i < n; i++) { const t = (i + 0.5) * h; s += (2 * t * b) / Math.sqrt(f(b, u0 - t * t)) } return s * h }
    let e1 = 0
    for (const b of [2.7, 5, 9]) for (const r of [14, 40]) e1 = Math.max(e1, Math.abs(exitDeflection(b, r) - (Math.asin(b / r) - sweep(b, 1 / r))))
    console.log('[数值] 剩余偏折公式最大误差（弧度）', e1); expect(e1).toBeLessThan(1e-4)
  })
  it('视界、最内稳定轨道与解析值一致', () => {
    expect(horizon(0)).toBeCloseTo(1, 12); expect(isco(0)).toBeCloseTo(3, 10); expect(isco(0.9) / M).toBeCloseTo(2.3209, 3); expect(isco(-0.9) / M).toBeCloseTo(8.7174, 3)
  })
  it('不旋转时阴影半径为 3√3/2 r_s', () => { const e = edge(0, 1); console.log('[数值] 史瓦西阴影相对误差', e / (1.5 * Math.sqrt(3)) - 1); expect(Math.abs(e / (1.5 * Math.sqrt(3)) - 1)).toBeLessThan(2e-3) })
  it('自旋 0.6 与 0.95：两侧阴影边缘符合光子圆轨道解析解', () => {
    for (const chi of [0.6, 0.95]) {
      const got = [edge(chi, 1), edge(chi, -1)].sort((x, y) => x - y), want = [Math.abs(photonOrbit(chi).b), Math.abs(photonOrbit(-chi).b)].sort((x, y) => x - y)
      console.log(`[数值] 自旋 ${chi} 阴影两侧`, got, '解析', want); for (const i of [0, 1]) expect(Math.abs(got[i] / want[i] - 1)).toBeLessThan(5e-3)
    }
  })
  it('倾斜光线：零条件与轴向角动量守恒', () => {
    const a = 0.9 * M, x: V3 = [-20, 3.1, 1.4], d: V3 = [1, 0, 0], p = launch(x, d, a), L0 = x[0] * p[1] - x[1] * p[0]; expect(Math.abs(hamiltonian(x, p, a))).toBeLessThan(1e-12)
    const e = trace(x, p, a, 4000, 0.02, 25); expect(e.hit).toBe(false); const dL = Math.abs((e.x[0] * e.p[1] - e.x[1] * e.p[0]) / L0 - 1), H = Math.abs(hamiltonian(e.x, e.p, a)); console.log('[数值] 角动量误差', dL, '零条件误差', H); expect(dL).toBeLessThan(1e-3); expect(H).toBeLessThan(1e-3); expect(field(e.x, e.p, a).r).toBeGreaterThan(24)
  })
})
