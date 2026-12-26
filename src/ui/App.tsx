import { useEffect, useRef } from 'react'
import { lab } from '../app/lab'
import { firstRun, setUI, toast, ui, useUI, type Panel } from '../app/store'
import { AUTO_ID, getSave } from '../app/saves'
import { ago } from '../app/format'
import type { QualityName } from '../render/quality'
import { CreatePanel, newDraft } from './Create'
import { CameraWindow, GesturePanel } from './Gesture'
import { Inspector } from './Inspector'
import { Btn, Icon } from './kit'
import { BodyList, DataPanel, GalaxyPanel, PhotoPanel, SavesPanel, ScenesPanel, SettingsPanel } from './Panels'
import { TimeDock } from './TimeDock'
import { TourBar, Welcome } from './Tour'
import { Viewport } from './Viewport'

const TOOLS: [Panel, string][] = [['scenes', '场景'], ['create', '创造'], ['galaxy', '星系'], ['photo', '摄影'], ['data', '数据'], ['gesture', '手势'], ['saves', '存档'], ['settings', '设置']]
const VIEWS = { scenes: ScenesPanel, create: CreatePanel, galaxy: GalaxyPanel, photo: PhotoPanel, data: DataPanel, gesture: GesturePanel, saves: SavesPanel, settings: SettingsPanel }

/** 首次打开显示欢迎卡片；以后若有自动保存的场景，提示可以接着来 */
async function greet(last: ReturnType<typeof getSave>) {
  if (firstRun) { setUI({ welcome: true }); return }
  const d = await last.catch(() => undefined); if (!d) return
  toast(`上次停在“${d.title}”，${ago(d.date)}`, { label: '接着上次继续', run: () => { lab.restore(structuredClone(d), true) } }, 15000)
}

export function App() {
  const booted = useRef(false)
  useEffect(() => {
    if (booted.current) return; booted.current = true
    const q = new URLSearchParams(location.search), Q = q.get('q') as QualityName | null
    // 画面开始绘制后，数据库的回调可能被渲染挤到十几秒以后，所以先读完（最多等一秒）再启动
    const last = getSave(AUTO_ID), wait = Promise.race([last.catch(() => {}), new Promise(r => setTimeout(r, 1000))])
    wait.then(() => lab.start(document.getElementById('view') as HTMLCanvasElement, Q ?? undefined)).then(() => { const g = q.get('galaxy'); if (g) lab.loadGalaxy(g); else lab.loadExperiment(q.get('exp') ?? 'solar'); if (q.has('focus')) setTimeout(() => lab.focus(+q.get('focus')!), 400); if (q.has('tour')) lab.startTour(q.get('tour')!); else if (!g && !q.has('exp') && !q.has('q')) void greet(last) }).catch(e => { console.error(e); setUI({ error: /WebGL|context/i.test(String(e)) ? '无法创建 WebGL2 画面。请更新显卡驱动，并在浏览器设置中开启硬件加速。' : `启动失败：${e.message}` }) })
  }, [])
  const panel = useUI(s => s.panel), hide = useUI(s => s.hideUI), ready = useUI(s => s.ready), err = useUI(s => s.error), insp = useUI(s => s.inspector && s.selected > 0 && s.mode === 'system'), title = useUI(s => s.title), undo = useUI(s => s.undo), redo = useUI(s => s.redo), touring = useUI(s => !!s.tour), snd = useUI(s => s.sound.on), tool = useUI(s => s.tool)
  const V = panel && VIEWS[panel], pick = (p: Panel) => { setUI({ panel: panel === p ? null : p }); if (p === 'create' && !ui().draft) setUI({ draft: newDraft('ocean') }) }
  return <>
    <Viewport lift={!hide && (!!panel || insp)} />
    {ready && !hide && <div className="pointer-events-none fixed inset-0 z-10 flex flex-col gap-2 p-2 md:p-3" style={{ paddingBottom: 'max(8px, env(safe-area-inset-bottom))' }}>
      <header className="flex items-center gap-3 px-1"><div className="min-w-0"><div className="text-[12px] tracking-wide text-dim">CosmosLab</div><h1 className="truncate text-[17px] leading-tight font-medium" style={{ textShadow: '0 0 8px #000' }}>{title}</h1></div><div className="pointer-events-auto ml-auto flex gap-1">{undo > 0 && <Btn kind="ghost" title="撤销（Ctrl+Z）" onClick={() => void lab.undo()}><Icon n="undo" s={16} />撤销</Btn>}{redo > 0 && <Btn kind="ghost" title="重做（Ctrl+Y）" onClick={() => void lab.redo()}><Icon n="redo" s={16} />重做</Btn>}<Btn kind="ghost" title="重置场景" onClick={() => lab.reset()}><Icon n="reset" s={16} /></Btn><Btn kind="ghost" title={snd ? '关闭声音' : '开启声音'} onClick={() => { const n = { ...ui().sound, on: !snd }; setUI({ sound: n }); void import('../app/audio').then(m => { m.sound.science = n.science; m.sound.musicOn = n.music; m.sound.volume = n.volume; return m.sound.enable(n.on) }) }}><Icon n={snd ? 'sound' : 'mute'} s={16} /></Btn><Btn kind="ghost" title="隐藏界面（H）" onClick={() => setUI({ hideUI: true })}><Icon n="eye" s={16} /></Btn></div></header>
      <div className="flex min-h-0 flex-1 items-start gap-2 max-md:items-end">
        <nav className="panel pointer-events-auto hidden flex-col gap-0.5 p-1 md:flex" aria-label="工具">{TOOLS.map(([k, l]) => <Tool key={k} k={k} l={l} on={panel === k} go={() => pick(k)} />)}</nav>
        {V && <aside className={`panel pop pointer-events-auto flex max-h-full w-full flex-col md:w-[330px] ${insp ? 'max-md:hidden' : ''} max-md:max-h-[46vh]`} aria-label={TOOLS.find(t => t[0] === panel)?.[1]}><div className="flex items-center justify-between px-4 pt-2 md:hidden"><span className="font-medium">{TOOLS.find(t => t[0] === panel)?.[1]}</span><Btn kind="ghost" title="关闭" onClick={() => setUI({ panel: null })}><Icon n="close" s={16} /></Btn></div><div className="scroll min-h-0 flex-1"><V /></div></aside>}
        <div className={`ml-auto flex max-h-full min-h-0 flex-col items-end gap-2 self-stretch md:w-[310px] ${insp ? 'max-md:w-full max-md:justify-end' : 'max-md:hidden'}`}><CameraWindow />{insp ? <div className="flex min-h-0 w-full flex-col max-md:max-h-[46vh]"><Inspector /></div> : <Bodies />}</div>
      </div>
      <Toasts />
      {tool !== 'select' && !panel && <div className="panel pointer-events-auto flex items-center gap-2 self-center px-3 py-1.5"><PlaceText /><Btn onClick={() => { lab.stopPlacing() }}>取消</Btn></div>}
      {touring ? <TourBar /> : <div className="flex justify-center"><TimeDock /></div>}
      <nav className="panel pointer-events-auto flex overflow-x-auto p-1 md:hidden" aria-label="工具">{TOOLS.map(([k, l]) => <Tool key={k} k={k} l={l} on={panel === k} go={() => { if (insp) setUI({ inspector: false, panel: k }); else pick(k); if (k === 'create' && !ui().draft) setUI({ draft: newDraft('ocean') }) }} />)}</nav>
    </div>}
    {ready && !hide && <Welcome />}
    {hide && <button aria-label="恢复界面" className="fixed right-3 bottom-3 z-10 grid size-10 place-items-center rounded-full bg-black/40 text-ink opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-40" onClick={() => setUI({ hideUI: false })}><Icon n="eye" /></button>}
    <div className={`fixed inset-0 z-20 grid place-items-center bg-[#050608] transition-opacity duration-1000 ${ready ? 'pointer-events-none opacity-0' : ''}`}>{!err && <div className="text-center"><div className="text-[26px] font-medium">CosmosLab</div><p className="mt-1 text-dim">正在准备星空与天体表面…</p><p className="mt-1 text-[12px] text-dim opacity-70">首次启动需要编译画面程序，约 20 秒，之后只需一两秒</p></div>}</div>
    {err && <div role="alert" className="fixed inset-0 z-30 grid place-items-center bg-black/80 p-6"><div className="panel max-w-md p-5"><p>{err}</p><div className="mt-3"><Btn kind="main" onClick={() => location.reload()}>刷新页面</Btn></div></div></div>}
  </>
}
const Tool = ({ k, l, on, go }: { k: string; l: string; on: boolean; go: () => void }) => <button onClick={go} aria-pressed={on} className={`flex min-w-[42px] flex-1 md:min-w-[46px] flex-col items-center gap-0.5 rounded-md px-0.5 py-1.5 text-[11px] md:px-1.5 transition-colors ${on ? 'bg-jade/18 text-jade' : 'text-dim hover:bg-raise hover:text-ink'}`}><Icon n={k} s={20} />{l}</button>
function PlaceText() { const i = useUI(s => s.placeInfo), t = useUI(s => s.tool); return <span className="num">{t === 'throw' ? '按住一个天体拖动，松手时按挥动速度抛出' : i}</span> }
function Toasts() { const t = useUI(s => s.toasts); return <div className="flex flex-col items-center gap-1" role="status">{t.map(x => <div key={x.id} className="panel pop pointer-events-auto flex max-w-full items-center gap-2 px-3 py-1.5"><span>{x.text}</span>{x.action && <Btn onClick={() => { setUI(s => ({ toasts: s.toasts.filter(q => q.id !== x.id) })); x.action!.run() }}>{x.action.label}</Btn>}</div>)}</div> }
/** 未选中天体时，右侧显示可折叠的天体列表 */
function Bodies() {
  const n = useUI(s => s.list.length), gal = useUI(s => s.mode === 'galaxy'), ref = useRef<HTMLDetailsElement>(null)
  if (gal || !n) return null
  return <details ref={ref} className="panel pointer-events-auto flex max-h-full w-[210px] flex-col overflow-hidden"><summary className="cursor-pointer list-none px-3 py-2">天体 <span className="num text-dim">{n}</span></summary><div className="scroll max-h-[50vh] px-3 pb-2"><BodyList /></div></details>
}
