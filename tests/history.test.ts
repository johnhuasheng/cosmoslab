import { describe, expect, it, vi } from 'vitest'
vi.mock('../src/physics/worker?worker', () => ({ default: class {} }))
import { History } from '../src/physics/client'
import { DEFAULT_OPTIONS } from '../src/physics/types'
import { STRIDE, type Frame } from '../src/physics/protocol'

const frame = (time: number, n: number): Frame => ({ time, ids: Int32Array.from([1, 2]), frag: new Uint8Array(2), state: new Float64Array(2 * STRIDE), p: new Float32Array(n * 3), pk: new Uint8Array(n), anchor: [0, 0, 0] })
describe('历史记录：长时间运行时内存有上限', () => {
  it('1.6 万粒子连续 6 万帧（约 17 分钟）', () => {
    const h = new History(), size = () => h.frames.reduce((s, f) => s + (f.p ? f.p.byteLength + f.pk!.byteLength : 0) + f.state.byteLength, 0)
    let peak = 0
    for (let i = 0; i < 60000; i++) {
      // 共用底层数组，只统计记录规模，不真的占用这么多内存
      const f = frame(i, 0); f.p = P; f.pk = K
      h.push(f, i % 150 === 0 ? { time: i, bodies: [], particles: { s: new Float64Array(0), kind: K, mass: 0, eps: 0 }, opt: DEFAULT_OPTIONS } : undefined)
      if (i % 500 === 0) peak = Math.max(peak, size())
    }
    console.log('[数值] 历史峰值 MB', (peak / 1e6).toFixed(0), '帧', h.frames.length, '关键帧', h.keys.length)
    expect(peak).toBeLessThan(125e6); expect(h.frames.length).toBeLessThanOrEqual(5000); expect(h.keys.length).toBeLessThanOrEqual(80)
    expect(h.start).toBe(0); expect(h.end).toBe(59999)
    // 回放任意时刻都能找到粒子
    for (let t = 0; t < 59999; t += 997) expect(h.at(t)!.p, String(t)).toBeTruthy()
  })
})
const P = new Float32Array(16000 * 3), K = new Uint8Array(16000)
