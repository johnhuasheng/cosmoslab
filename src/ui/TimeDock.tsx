import { useState } from 'react'
import { YEAR } from '../physics/constants'
import { clock, num, rateText, span } from '../app/format'
import { lab } from '../app/lab'
import { setUI, useUI } from '../app/store'
import { Btn, Icon, Num } from './kit'

const RATES: [string, number][] = [['1 秒', 1], ['1 分', 60], ['1 小时', 3600], ['1 天', 86400], ['1 月', YEAR / 12], ['1 年', YEAR]]
const UNITS: [string, number][] = [['毫秒', 1e-3], ['秒', 1], ['分', 60], ['小时', 3600], ['天', 86400], ['年', YEAR]]
const L0 = Math.log10(1e-4), L1 = Math.log10(1e13)

export function TimeDock() {
  const s = useUI(), { tele: t, replay: r } = s, gal = s.mode === 'galaxy', [more, setMore] = useState(false), [unit, su] = useState(4)
  const now = r.on ? r.t : t.time, c = clock(s.epoch, now), a = t.start, b = Math.max(t.end, a + 1e-9), f = Math.min(1, Math.max(0, (now - a) / (b - a)))
  const run = r.on ? r.playing : !s.paused
  return <div className="panel pop pointer-events-auto flex w-full max-w-[760px] flex-col gap-1 px-3 py-2">
    <div className="flex items-center gap-1.5">
      <button aria-label={run ? '暂停' : '继续'} title="空格" onClick={() => lab.togglePause()} className="grid size-9 shrink-0 place-items-center rounded-full bg-ink text-[#0c0d0f] hover:brightness-110 pointer-coarse:size-11"><Icon n={run ? 'pause' : 'play'} /></button>
      <Btn kind="ghost" title="单步推进（.）" onClick={() => lab.step()} disabled={r.on}><Icon n="step" s={16} /></Btn>
      <div className="min-w-0 flex-1 px-1"><div className="num truncate text-[15px] leading-tight">{gal ? `${num(t.time, 4)} 百万年` : c.main}</div><div className="num truncate text-[12px] text-dim">{r.on ? <span className="text-warm">回放中，{rateText(r.speed)}</span> : gal ? `${num(s.galaxyRate)} 百万年 / 秒` : <>{s.paused ? '已暂停' : rateText(t.rate)}{t.slow && !s.paused && <span className="text-warm">，自动慢动作</span>}{t.limited && <span className="text-warm">，已达计算上限</span>}</>}</div></div>
      {!gal && <div className="hidden gap-0.5 sm:flex">{RATES.map(([l, v]) => <Btn key={l} kind="ghost" on={!r.on && Math.abs(s.rate / v - 1) < 1e-3} title={`每秒推进 ${l}`} onClick={() => { if (r.on) lab.exitReplay(); lab.setRate(v) }}>{l}</Btn>)}</div>}
      <Btn kind="ghost" on={more} title="更多时间控制" onClick={() => setMore(!more)}><Icon n="down" s={16} /></Btn>
    </div>
    {gal ? <input type="range" aria-label="星系时间倍率" min={0} max={100} value={s.galaxyRate} style={{ '--p': s.galaxyRate + '%' } as React.CSSProperties} onChange={e => setUI({ galaxyRate: +e.target.value })} />
      : <div className="flex items-center gap-2"><span className="num hidden w-20 text-[11px] text-faint sm:block">{span(a)}</span><input type="range" aria-label="时间轴" title="拖动查看历史" min={0} max={1} step={0.0005} value={f} style={{ '--p': f * 100 + '%' } as React.CSSProperties} onChange={e => lab.seek(a + (b - a) * +e.target.value)} />{r.on ? <><Btn onClick={() => lab.restartFrom(r.t)} title="以这一时刻的状态重新计算">从此处重算</Btn><Btn kind="main" onClick={() => { lab.exitReplay(); setUI({ paused: false }) }}>回到最新</Btn></> : <span className="num hidden w-20 text-right text-[11px] text-faint sm:block">{span(b)}</span>}</div>}
    {more && !gal && <div className="flex flex-col gap-2 border-t border-line pt-2">
      <div className="flex flex-wrap gap-0.5 sm:hidden">{RATES.map(([l, v]) => <Btn key={l} kind="ghost" on={Math.abs(s.rate / v - 1) < 1e-3} onClick={() => lab.setRate(v)}>{l}</Btn>)}</div>
      <div className="flex items-center gap-2"><span className="shrink-0 text-dim">{r.on ? '回放倍率' : '时间倍率'}</span><input type="range" aria-label="时间倍率" min={L0} max={L1} step={0.01} value={Math.log10(r.on ? r.speed : s.rate)} style={{ '--p': ((Math.log10(r.on ? r.speed : s.rate) - L0) / (L1 - L0)) * 100 + '%' } as React.CSSProperties} onChange={e => { const v = 10 ** +e.target.value; if (r.on) setUI({ replay: { ...r, speed: v } }); else setUI({ rate: v }) }} /></div>
      <div className="flex flex-wrap items-center gap-2"><span className="text-dim">自定义</span><Num v={s.rate / UNITS[unit][1]} set={v => v > 0 && lab.setRate(v * UNITS[unit][1])} /><select aria-label="单位" value={unit} onChange={e => su(+e.target.value)}>{UNITS.map(([l], i) => <option key={l} value={i}>{l} / 秒</option>)}</select>
        <Btn on={s.autoSlow} onClick={() => setUI({ autoSlow: !s.autoSlow })}>碰撞时自动慢动作</Btn><Btn onClick={() => lab.setRate(s.rate / 10)}>慢 10 倍</Btn>{!r.on && <Btn onClick={() => { lab.enterReplay(a); setUI(q => ({ replay: { ...q.replay, playing: true, speed: Math.max((b - a) / 20, 1e-9) } })) }}><Icon n="history" s={15} />从头回放</Btn>}</div>
      <p className="num text-[12px] text-faint">当前步长 {t.stats ? span(t.stats.dt) : '—'}。稳定计算允许的最高倍率约为 {Number.isFinite(t.maxRate) ? rateText(t.maxRate) : '尚未测得'}，超过时自动限制，不会加大步长。轨道周期最短的卫星决定了上限，在标准太阳系场景中关闭行星卫星可以跑得更快。</p>
    </div>}
  </div>
}
