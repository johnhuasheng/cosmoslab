import { lab } from '../app/lab'
import { dismissWelcome, ui, useUI } from '../app/store'
import { TOURS } from '../data/tours'
import { Btn, Icon } from './kit'

const TOUCH = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
const HELP: [string, string][] = TOUCH
  ? [['单指拖动', '环绕观察'], ['双指开合', '靠近或远离'], ['点一下天体', '查看并修改它'], ['双击天体', '飞过去']]
  : [['拖动', '环绕观察'], ['滚轮', '靠近或远离'], ['单击天体', '查看并修改它'], ['双击天体', '飞过去'], ['空格', '暂停或继续']]

/** 首次打开时的欢迎卡片 */
export function Welcome() {
  const on = useUI(s => s.welcome); if (!on) return null
  return <div className="pointer-events-auto fixed inset-0 z-20 grid place-items-center bg-black/45 p-4" onClick={e => { if (e.target === e.currentTarget) dismissWelcome() }}>
    <div role="dialog" aria-label="欢迎" className="panel pop flex max-h-full w-full max-w-[420px] flex-col gap-3 overflow-y-auto p-5">
      <div><h2 className="text-[20px] leading-snug font-medium">欢迎来到宇宙沙盒</h2><p className="mt-1 text-dim">你看到的运动都由引力实时计算。可以加快时间、移走太阳、让行星相撞，也可以亲手造一个世界。</p></div>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{HELP.map(([a, b]) => <div key={a} className="contents"><dt>{a}</dt><dd className="m-0 text-dim">{b}</dd></div>)}</dl>
      <div className="flex flex-wrap gap-2 pt-1"><Btn kind="main" onClick={() => { dismissWelcome(); lab.startTour('solar') }}><Icon n="play" s={15} />跟着讲解逛一圈</Btn><Btn onClick={dismissWelcome}>自己探索</Btn></div>
      <p className="text-[12px] text-faint">讲解约两分钟，随时可以退出。以后可在“场景 → 全部场景”里再次打开。</p>
    </div></div>
}

/** 导览进行中的讲解条 */
export function TourBar() {
  const t = useUI(s => s.tour), x = t && TOURS.find(q => q.id === t.id); if (!t || !x) return null
  const s = x.steps[t.i], last = t.i === x.steps.length - 1
  return <div className="panel pop pointer-events-auto w-full max-w-[760px] self-center overflow-hidden" key={t.i}>
    <div className="h-[2px] bg-white/8"><div className="h-full bg-jade" style={{ width: `${(t.auto ? t.f : 0) * 100}%` }} /></div>
    <div className="flex flex-col gap-2 px-4 py-3"><div aria-live="polite"><h2 className="text-[16px] leading-snug font-medium">{s.title}</h2><p className="mt-0.5 text-[14px] leading-relaxed text-ink/90">{s.text}</p></div>
      <div className="flex items-center gap-1"><Btn onClick={() => lab.tourGo(-1)} disabled={t.i === 0}>上一站</Btn><Btn kind="main" onClick={() => lab.tourGo(1)}>{last ? '结束' : '下一站'}</Btn><Btn kind="ghost" title={t.auto ? '停止自动前进' : '自动前进'} onClick={() => lab.tourAuto(!ui().tour?.auto)}><Icon n={t.auto ? 'pause' : 'play'} s={15} />{t.auto ? '自动' : '手动'}</Btn><span className="num ml-auto text-[12px] text-faint">{x.title} {t.i + 1} / {x.steps.length}</span><Btn kind="ghost" title="退出讲解（Esc）" onClick={() => lab.exitTour()}><Icon n="close" s={15} />退出</Btn></div></div></div>
}
