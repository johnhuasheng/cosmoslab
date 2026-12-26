import type { QualityName } from '../render/quality'
import { QUALITY } from '../render/quality'
import { lab } from './lab'
import { setUI, ui } from './store'

export interface BenchRow { scene: string; quality: QualityName; w: number; h: number; ms: number; fps: number; low: number }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const SCENES: [string, () => void][] = [
  ['太阳系全景', () => lab.loadExperiment('solar')],
  ['地球近景', () => { lab.loadExperiment('solar'); setTimeout(() => lab.engine.rig.flyTo(4, 3, { instant: true }), 700) }],
  ['土星近景', () => { lab.loadExperiment('solar'); setTimeout(() => lab.engine.rig.flyTo(7, 4.5, { instant: true }), 700) }],
  ['黑洞近观', () => lab.loadExperiment('gargantua')],
  ['旋涡星系', () => lab.loadGalaxy('spiral')],
  ['立体星云', () => lab.loadExperiment('nebula')],
]
/**
 * 帧率测试。ms 为连续渲染并等待显卡完成的平均耗时，不受屏幕刷新率限制；
 * fps 与 low（最慢 1% 帧对应的帧率）是正常显示时的实测值，受刷新率限制。
 */
export async function runBench(qs = Object.keys(QUALITY) as QualityName[], sec = 3, only?: string[]): Promise<BenchRow[]> {
  const q0 = ui().quality, d0 = ui().dynamicRes, rows: BenchRow[] = [], e = lab.engine, gl = e.r.getContext(), px = new Uint8Array(4); setUI({ bench: '正在准备测试' }); lab.setDynamic(false)
  const list = SCENES.filter(s => !only || only.includes(s[0]))
  try {
    for (const q of qs) for (const [name, go] of list) {
      setUI({ bench: `正在测试：${QUALITY[q].label}画质，${name}（${rows.length + 1} / ${qs.length * list.length}）` })
      lab.setQuality(q); go(); await wait(1800); for (let i = 0; i < 60 && e.lib.busy; i++) await wait(100)
      const t: number[] = []; await new Promise<void>(done => { let a = 0, z = 0; const f = (n: number) => { if (a) t.push(n - a); else z = n; a = n; if (n - z > sec * 1000 && t.length > 2) done(); else requestAnimationFrame(f) }; requestAnimationFrame(f) })
      const one = () => { lab.frame(0.016); e.r.setRenderTarget(null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px) }
      one(); const s0 = performance.now(); let n = 0; while (n < 3 || (performance.now() - s0 < 700 && n < 300)) { one(); n++ } const ms = (performance.now() - s0) / n
      t.sort((x, y) => y - x); const k = Math.max(1, Math.round(t.length * 0.01)); const slow = t.slice(0, k).reduce((x, y) => x + y, 0) / k
      rows.push({ scene: name, quality: q, w: e.renderW, h: e.renderH, ms: +ms.toFixed(2), fps: +(1000 * t.length / t.reduce((x, y) => x + y, 0)).toFixed(1), low: +(1000 / slow).toFixed(1) })
    }
  } finally { lab.setQuality(q0); lab.setDynamic(d0); setUI({ bench: '' }); lab.loadExperiment('solar') }
  return rows
}
