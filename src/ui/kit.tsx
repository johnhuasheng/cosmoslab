import { useEffect, useRef, useState, type ReactNode } from 'react'
import { num } from '../app/format'

const P: Record<string, string> = {
  scenes: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3.5 15.5C2 12 8 7 14 5.5s8 1 7 3.5-6.500 6-11.500 7.500-5.500.500-6-1Z',
  create: 'M12 5v14M5 12h14', galaxy: 'M12 12c1-2 4-2 4 1s-4 5-7 3-3-8 1-10 10 0 11 5M12 12c-1 2-4 2-4-1M3 9c1 6 6 11 12 9',
  photo: 'M4 8h3l2-3h6l2 3h3v11H4ZM12 13m-3.500 0a3.500 3.500 0 1 0 7 0a3.500 3.500 0 1 0-7 0', data: 'M4 4v16h16M7 15l4-5 3 3 5-7',
  gesture: 'M8 12V6a1.500 1.500 0 0 1 3 0v5M11 11V4.500a1.500 1.500 0 0 1 3 0V11M14 11V6a1.500 1.500 0 0 1 3 0v8c0 4-2 7-6 7-3 0-4.500-2-6-5l-1.500-3a1.500 1.500 0 0 1 2.600-1.400L8 14',
  saves: 'M5 4h11l3 3v13H5ZM8 4v5h7V4M8 20v-6h8v6', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 7m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  play: 'M8 5l11 7-11 7Z', pause: 'M8 5v14M16 5v14', step: 'M6 5l9 7-9 7ZM18 5v14', reset: 'M5 12a7 7 0 1 0 2.500-5.300M5 4v4h4', close: 'M6 6l12 12M18 6L6 18', history: 'M12 7v5l3 2M4 12a8 8 0 1 0 3-6.200M4 4v4h4',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12ZM12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0', undo: 'M9 7L4 11l5 4M4 11h10a5 5 0 0 1 0 10h-3', redo: 'M15 7l5 4-5 4M20 11H10a5 5 0 0 0 0 10h3', sound: 'M4 9v6h4l5 4V5L8 9ZM16 9a4 4 0 0 1 0 6', mute: 'M4 9v6h4l5 4V5L8 9ZM17 10l4 4M21 10l-4 4', target: 'M12 12m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M12 2v5M12 17v5M2 12h5M17 12h5', down: 'M6 9l6 6 6-6',
}
export const Icon = ({ n, s = 18 }: { n: keyof typeof P | string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={P[n]} /></svg>

export function Btn({ children, onClick, on, kind = 'plain', disabled, title, full }: { children: ReactNode; onClick?: () => void; on?: boolean; kind?: 'plain' | 'main' | 'bad' | 'ghost'; disabled?: boolean; title?: string; full?: boolean }) {
  const c = kind === 'main' ? 'bg-jade text-[#0c1512] font-medium hover:brightness-110' : kind === 'bad' ? 'bg-raise text-bad hover:bg-white/10' : on ? 'bg-jade/18 text-jade' : kind === 'ghost' ? 'text-dim hover:text-ink hover:bg-raise' : 'bg-raise text-ink hover:bg-white/10'
  return <button title={title} aria-pressed={on} disabled={disabled} onClick={onClick} className={`inline-flex min-h-8 whitespace-nowrap items-center justify-center gap-1.5 rounded-md px-2.5 py-1 transition-colors disabled:opacity-40 pointer-coarse:min-h-10 ${full ? 'w-full' : ''} ${c}`}>{children}</button>
}
export const Section = ({ title, children, note }: { title?: string; children: ReactNode; note?: string }) => <section className="flex flex-col gap-2 border-t border-line px-4 py-3 first:border-t-0">{title && <h3 className="text-[13px] font-medium text-ink">{title}</h3>}{children}{note && <p className="text-[12px] text-faint">{note}</p>}</section>
export const Row = ({ k, children }: { k: string; children: ReactNode }) => <div className="flex items-baseline justify-between gap-3"><span className="shrink-0 text-dim">{k}</span><span className="num min-w-0 text-right">{children}</span></div>
export function Toggle({ label, on, set, hint }: { label: string; on: boolean; set: (v: boolean) => void; hint?: string }) {
  return <button role="switch" aria-checked={on} onClick={() => set(!on)} className="flex min-h-8 w-full items-center justify-between gap-3 text-left pointer-coarse:min-h-10"><span>{label}{hint && <span className="block text-[12px] text-faint">{hint}</span>}</span><span className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${on ? 'bg-jade' : 'bg-white/18'}`}><span className={`absolute top-[3px] h-3 w-3 rounded-full transition-all ${on ? 'left-[17px] bg-[#0c1512]' : 'left-[3px] bg-ink'}`} /></span></button>
}
/** 滑块加可直接输入的数值。log 为对数刻度 */
export function Slide({ label, v, set, min, max, step = 0.01, unit = '', log, fmt, onEnd }: { label: string; v: number; set: (v: number) => void; min: number; max: number; step?: number; unit?: string; log?: boolean; fmt?: (v: number) => string; onEnd?: (v: number) => void }) {
  const f = log ? Math.log(Math.max(v, min) / min) / Math.log(max / min) : (v - min) / (max - min), p = Math.max(0, Math.min(1, f)) * 100
  const from = (x: number) => { const y = log ? min * Math.pow(max / min, x) : min + (max - min) * x; return log ? Number(y.toPrecision(3)) : Number((Math.round(y / step) * step).toPrecision(12)) }
  return <label className="block"><span className="flex items-baseline justify-between gap-2"><span className="text-dim">{label}</span>{fmt ? <span className="num">{fmt(v)}</span> : <Num v={v} set={x => { const y = Math.min(max, Math.max(min, x)); set(y); onEnd?.(y) }} unit={unit} />}</span>
    <input type="range" aria-label={label} min={0} max={1} step={0.0005} value={p / 100} style={{ '--p': p + '%' } as React.CSSProperties} onChange={e => set(from(+e.target.value))} onPointerUp={e => onEnd?.(from(+(e.target as HTMLInputElement).value))} onKeyUp={e => onEnd?.(from(+(e.target as HTMLInputElement).value))} /></label>
}
export function Num({ v, set, unit = '', w = 74 }: { v: number; set: (v: number) => void; unit?: string; w?: number }) {
  const [t, st] = useState<string | null>(null)
  const show = Math.abs(v) >= 1e6 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(3) : String(Number(v.toPrecision(5)))
  const done = () => { if (t !== null) { const x = Number(t.replace(/[,，\s]/g, '')); if (t.trim() && Number.isFinite(x)) set(x); st(null) } }
  return <span className="inline-flex items-baseline gap-1"><input inputMode="decimal" className="num rounded bg-raise px-1.5 py-0.5 text-right text-ink" style={{ width: w }} value={t ?? show} onFocus={e => { st(show); e.target.select() }} onChange={e => st(e.target.value)} onBlur={done} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />{unit && <span className="text-[12px] text-faint">{unit}</span>}</span>
}
export function Seg<T extends string>({ v, set, items }: { v: T; set: (v: T) => void; items: [T, string][] }) { return <div className="flex flex-wrap gap-1">{items.map(([k, l]) => <Btn key={k} on={k === v} onClick={() => set(k)}>{l}</Btn>)}</div> }

/** 单指标折线图，悬停读数。多个指标用多张图，不使用双纵轴 */
export function Chart({ label, t, ys, names, colors = ['#3987e5', '#d95926', '#199e70'], fmtY = v => num(v), fmtT, h = 92, tick }: { label: string; t: number[]; ys: number[][]; names?: string[]; colors?: string[]; fmtY?: (v: number) => string; fmtT: (t: number) => string; h?: number; tick: number }) {
  const ref = useRef<HTMLCanvasElement>(null), [hx, sh] = useState<number | null>(null), n = t.length, cur = hx !== null && n > 1 ? nearest(t, t[0] + (t[n - 1] - t[0]) * hx) : n - 1
  useEffect(() => {
    const c = ref.current; if (!c) return
    const d = devicePixelRatio || 1, W = c.clientWidth, H = h; if (c.width !== Math.round(W * d)) c.width = Math.round(W * d); if (c.height !== Math.round(H * d)) c.height = Math.round(H * d)
    const g = c.getContext('2d')!; g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H); if (n < 2) return
    let lo = Infinity, hi = -Infinity; for (const y of ys) for (const v of y) { if (v < lo) lo = v; if (v > hi) hi = v }
    const mid = (lo + hi) / 2, m = Math.max((hi - lo) * 0.08, Math.abs(mid) * 1e-7, 1e-30); lo -= m; hi += m
    const X = (v: number) => ((v - t[0]) / (t[n - 1] - t[0])) * (W - 2) + 1, Y = (v: number) => H - 3 - ((v - lo) / (hi - lo)) * (H - 6)
    g.strokeStyle = 'rgb(255 255 255 / .08)'; g.lineWidth = 1; for (const k of [0.25, 0.5, 0.75]) { g.beginPath(); g.moveTo(0, Math.round(H * k) + 0.5); g.lineTo(W, Math.round(H * k) + 0.5); g.stroke() }
    if (lo < 0 && hi > 0) { g.strokeStyle = 'rgb(255 255 255 / .25)'; g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(W, Y(0)); g.stroke() }
    ys.forEach((y, k) => { g.strokeStyle = colors[k]; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath(); y.forEach((v, i) => (i ? g.lineTo(X(t[i]), Y(v)) : g.moveTo(X(t[i]), Y(v)))); g.stroke() })
    if (hx !== null) { g.strokeStyle = 'rgb(255 255 255 / .4)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(t[cur]), 0); g.lineTo(X(t[cur]), H); g.stroke(); ys.forEach((y, k) => { g.fillStyle = '#0d0f12'; g.beginPath(); g.arc(X(t[cur]), Y(y[cur]), 6, 0, 7); g.fill(); g.fillStyle = colors[k]; g.beginPath(); g.arc(X(t[cur]), Y(y[cur]), 4, 0, 7); g.fill() }) }
  }, [tick, hx, n, ys, t, h, colors, cur])
  return <figure className="m-0"><figcaption className="mb-1 flex items-baseline justify-between gap-2"><span className="text-dim">{label}</span>{ys.length === 1 && <span className="num">{n ? fmtY(ys[0][cur]) : '等待数据'}</span>}</figcaption>
    {ys.length > 1 && <div className="mb-1 flex flex-wrap gap-x-3 text-[12px]">{names?.map((q, k) => <span key={q} className="num"><i className="mr-1 inline-block h-[3px] w-3 rounded align-middle" style={{ background: colors[k] }} />{q} {n ? fmtY(ys[k][cur]) : '—'}</span>)}</div>}
    <canvas ref={ref} style={{ height: h }} className="block w-full touch-pan-y rounded bg-black/25" onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); sh(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))) }} onPointerLeave={() => sh(null)} />
    <div className="num mt-0.5 flex justify-between text-[11px] text-faint"><span>{n ? fmtT(t[0]) : ''}</span>{hx !== null && n > 1 && <span className="text-dim">{fmtT(t[cur])}</span>}<span>{n ? fmtT(t[n - 1]) : ''}</span></div></figure>
}
function nearest(t: number[], x: number) { let a = 0, b = t.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (t[m] <= x) a = m; else b = m } return x - t[a] < t[b] - x ? a : b }
