import { describe, expect, it } from 'vitest'
import { classify, GestureMachine, OneEuro, type Action, type Hand, type P3 } from '../src/app/gestures'

/** 合成手部关键点：掌根在下，四指向上。curl 为 0 伸直、1 握紧；pinch 时拇指尖贴近食指尖 */
function hand(o: { curl?: number[]; pinch?: boolean; x?: number; y?: number; s?: number }): P3[] {
  const c = o.curl ?? [0, 0, 0, 0], s = o.s ?? 0.2, X = o.x ?? 0.5, Y = o.y ?? 0.5, p: P3[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 })), set = (i: number, x: number, y: number) => { p[i] = { x: (X + x * s) / (4 / 3) * (4 / 3), y: Y + y * s, z: 0 } }
  set(0, 0, 1)
  for (let f = 0; f < 4; f++) { const bx = -0.3 + f * 0.2, m = 5 + f * 4, k = c[f]; set(m, bx, 0); set(m + 1, bx, -0.4 + 0.05 * k); set(m + 2, bx, -0.65 + 0.75 * k); set(m + 3, bx, -0.85 + 1.3 * k) }
  set(1, -0.25, 0.8); set(2, -0.45, 0.5); set(3, -0.6, 0.25); set(4, -0.75, 0.05)
  if (c.every(k => k === 1)) { set(3, -0.35, 0.25); set(4, -0.1, 0.3) }
  if (o.pinch) { set(6, -0.35, -0.35); set(7, -0.45, -0.45); set(8, -0.52, -0.4); set(4, -0.56, -0.36) }
  return p
}
const H = (o: Parameters<typeof hand>[0], score = 0.95, side = 'Right'): Hand => ({ pts: hand(o), score, side })
const run = (m: GestureMachine, frames: Hand[][], t0 = 0) => { const a: Action[] = []; frames.forEach((h, i) => a.push(...m.update(h, t0 + i * 33))); return a }
const rep = (n: number, f: (i: number) => Hand[]) => Array.from({ length: n }, (_, i) => f(i))

describe('手势分类', () => {
  it('五种基本姿态', () => {
    expect(classify(hand({}), 1)).toBe('open'); expect(classify(hand({ curl: [0, 1, 1, 1] }), 1)).toBe('point'); expect(classify(hand({ curl: [1, 1, 1, 1] }), 1)).toBe('fist')
    expect(classify(hand({ curl: [0, 0, 1, 1] }), 1)).toBe('victory'); expect(classify(hand({ pinch: true }), 1)).toBe('pinch')
  })
  it('与手的远近无关', () => { for (const s of [0.06, 0.12, 0.35]) { expect(classify(hand({ s }), 1)).toBe('open'); expect(classify(hand({ s, curl: [1, 1, 1, 1] }), 1)).toBe('fist') } })
})
describe('动作状态机', () => {
  it('捏合抓取、移动、松开', () => { const a = run(new GestureMachine(), [...rep(6, () => [H({})]), ...rep(12, i => [H({ pinch: true, x: 0.5 + i * 0.01 })]), ...rep(6, () => [H({ x: 0.62 })])]); const k = a.map(x => x.t); expect(k.filter(t => t === 'grab').length).toBe(1); expect(k.filter(t => t === 'drag').length).toBeGreaterThan(6); expect(k.filter(t => t === 'release').length).toBe(1) })
  it('握拳需保持约半秒，且只触发一次', () => { expect(run(new GestureMachine(), rep(8, () => [H({ curl: [1, 1, 1, 1] })])).filter(a => a.t === 'pause').length).toBe(0); expect(run(new GestureMachine(), rep(90, () => [H({ curl: [1, 1, 1, 1] })])).filter(a => a.t === 'pause').length).toBe(1) })
  it('剪刀手生成天体一次', () => { expect(run(new GestureMachine(), rep(60, () => [H({ curl: [0, 0, 1, 1] })])).filter(a => a.t === 'spawn').length).toBe(1) })
  it('张开手掌停留才选中', () => { expect(run(new GestureMachine(), rep(40, () => [H({})])).filter(a => a.t === 'select').length).toBe(1); expect(run(new GestureMachine(), rep(40, i => [H({ x: 0.2 + i * 0.015 })])).filter(a => a.t === 'select').length).toBe(0) })
  it('双手分开放大、靠拢缩小', () => { const f = (sg: number) => run(new GestureMachine(), rep(30, i => [H({ x: 0.4 - sg * i * 0.006 }, 0.95, 'Left'), H({ x: 0.6 + sg * i * 0.006 })])).reduce((k, a) => (a.t === 'zoom' ? k * a.f : k), 1); expect(f(1)).toBeLessThan(0.7); expect(run(new GestureMachine(), rep(24, i => [H({ x: 0.2 + i * 0.008 }, 0.95, 'Left'), H({ x: 0.8 - i * 0.008 })])).reduce((k, a) => (a.t === 'zoom' ? k * a.f : k), 1)).toBeGreaterThan(1.3) })
  it('低置信度忽略；单帧误判不触发抓取；手消失时自动松开', () => {
    expect(run(new GestureMachine(), rep(40, () => [H({ curl: [1, 1, 1, 1] }, 0.4)])).length).toBe(0)
    expect(run(new GestureMachine(), [...rep(6, () => [H({})]), [H({ pinch: true })], ...rep(6, () => [H({})])]).some(a => a.t === 'grab')).toBe(false)
    expect(run(new GestureMachine(), [...rep(8, () => [H({ pinch: true })]), ...rep(15, () => [])]).map(a => a.t)).toContain('release')
  })
  it('1€ 滤波抑制抖动但能跟上快速移动', () => { const f = new OneEuro(); let mx = 0; for (let i = 0; i < 60; i++) { const v = f.next(0.5 + (i % 2 ? 0.01 : -0.01), i * 33); if (i > 10) mx = Math.max(mx, Math.abs(v - 0.5)) } expect(mx).toBeLessThan(0.004); const g = new OneEuro(); let v = 0; for (let i = 0; i < 30; i++) v = g.next(i / 30, i * 33); expect(v).toBeGreaterThan(0.75) })
})
