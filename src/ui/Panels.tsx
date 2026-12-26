import { useEffect, useRef, useState } from 'react'
import { allExperiments, EXPERIMENTS, SHOWCASE, type Experiment } from '../data/experiments'
import { runBench, type BenchRow } from '../app/bench'
import { GALAXY_SCENES } from '../render/galaxy'
import { QUALITY, type QualityName } from '../render/quality'
import type { CamMode } from '../render/camera'
import { dist, num, span, speed } from '../app/format'
import { lab } from '../app/lab'
import { deleteSave, download, PREVIEW, fromJSON, listSaves, putSave, toJSON, type SaveData } from '../app/saves'
import { toCSV, type Series } from '../app/series'
import { EVENTS } from '../data/dates'
import { TOURS } from '../data/tours'
import { sound } from '../app/audio'
import { persist, setUI, toast, ui, useUI } from '../app/store'
import { Btn, Chart, Icon, Row, Section, Seg, Slide, Toggle } from './kit'

// ————— 场景与实验 —————
export function ScenesPanel() {
  const cur = useUI(s => s.expId), [open, so] = useState<string>(cur || 'solar'), groups = [...new Set(EXPERIMENTS.map(e => e.group))]
  const x = allExperiments.find(e => e.id === open)
  if (x) return <ExperimentView x={x} back={() => so('')} />
  const Item = (e: Experiment) => <button key={e.id} onClick={() => { so(e.id); if (cur !== e.id) lab.loadExperiment(e.id) }} className={`flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left hover:bg-raise ${cur === e.id ? 'text-jade' : ''}`}><span className="num w-5 shrink-0 text-right text-[12px] text-faint">{e.no <= 20 ? e.no : ''}</span><span className="shrink-0">{e.title}</span><span className="truncate text-[12px] text-faint">{e.short}</span></button>
  return <><Section title="讲解导览"><div className="-mx-2">{TOURS.map(t => <button key={t.id} onClick={() => lab.startTour(t.id)} className="flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left hover:bg-raise"><span className="flex w-5 shrink-0 justify-end self-center text-faint"><Icon n="play" s={12} /></span><span className="shrink-0">{t.title}</span><span className="truncate text-[12px] text-faint">{t.blurb}</span></button>)}</div></Section>{groups.map(g => <Section key={g} title={g}><div className="-mx-2">{EXPERIMENTS.filter(e => e.group === g).map(Item)}{SHOWCASE.filter(e => e.group === g).map(Item)}</div></Section>)}{SHOWCASE.some(e => !groups.includes(e.group)) && <Section title="其他">{SHOWCASE.filter(e => !groups.includes(e.group)).map(Item)}</Section>}</>
}
/** 选择日期，或直接跳到几个有名的天象 */
function DateJump() {
  const epoch = useUI(s => s.epoch), day = (t: number) => { const d = new Date(t); return Number.isNaN(+d) ? '' : `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}` }, [v, sv] = useState(day(epoch ?? Date.now())), ms = Date.parse(v + 'T12:00:00Z'), ok = v >= '1800-01-01' && v <= '2050-12-31' && Number.isFinite(ms)
  return <Section title="出发日期" note="可选 1800 年至 2050 年。行星位置误差小于 1°，月球约 2°。"><div className="flex gap-1"><input type="date" aria-label="日期" min="1800-01-01" max="2050-12-31" value={v} onChange={e => sv(e.target.value)} className="min-w-0 flex-1 rounded-md bg-raise px-2 py-1.5" /><Btn disabled={!ok} onClick={() => lab.jumpDate(ms)}>前往</Btn><Btn onClick={() => { sv(day(Date.now())); lab.jumpDate(Date.now()) }}>今天</Btn></div>
    <div className="-mx-2">{EVENTS.map(e => <button key={e.t} onClick={() => { sv(day(e.t)); lab.jumpDate(e.t); toast(e.hint, undefined, 14000) }} className="flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left hover:bg-raise"><span className="num w-[82px] shrink-0 whitespace-nowrap text-[12px] text-faint">{day(e.t)}</span><span className="truncate">{e.name}</span></button>)}</div></Section>
}
function ExperimentView({ x, back }: { x: Experiment; back: () => void }) {
  const cur = useUI(s => s.expId), params = useUI(s => s.params), [p, sp] = useState<Record<string, number>>(() => (cur === x.id ? { ...params } : Object.fromEntries(x.params.map(q => [q.key, q.def]))))
  const top = useRef<HTMLSpanElement>(null); useEffect(() => { top.current?.closest('.scroll')?.scrollTo(0, 0) }, [])
  const T = ({ k, v }: { k: string; v: string }) => <div><h4 className="font-medium">{k}</h4><p className="text-dim">{v}</p></div>
  return <>
    <Section><span ref={top} hidden /><button onClick={back} className="-ml-1 self-start text-dim hover:text-ink">← 全部场景</button><h2 className="text-[17px] leading-snug font-medium">{x.title}</h2><p>{x.intro}</p>
      {x.params.map(q => q.min === 0 && q.max === 1 && q.step === 1 ? <Toggle key={q.key} label={q.label} on={p[q.key] > 0} set={v => sp({ ...p, [q.key]: v ? 1 : 0 })} hint={x.id === 'solar' ? '关闭后只保留月球，时间倍率上限可提高数十倍' : undefined} /> : <Slide key={q.key} label={q.label} v={p[q.key]} set={v => sp({ ...p, [q.key]: v })} min={q.min} max={q.max} step={q.step} unit={q.unit} log={q.log} />)}
      <div className="flex gap-1"><Btn full kind="main" onClick={() => { lab.loadExperiment(x.id, x.id === 'solar' && cur === 'solar' && params.epoch !== undefined ? { ...p, epoch: params.epoch } : p); if (innerWidth < 768) setUI({ panel: null }) }}><Icon n="play" s={15} />{cur === x.id ? '用这些参数重新运行' : '运行'}</Btn><Btn onClick={() => { const d = Object.fromEntries(x.params.map(q => [q.key, q.def])); sp(d); lab.loadExperiment(x.id, d) }}><Icon n="reset" s={15} />重置</Btn></div></Section>
    {x.id === 'solar' && cur === 'solar' && <DateJump />}
    {cur === x.id && <Section title="数据"><WatchCharts /></Section>}
    <Section><T k="预期现象" v={x.expect} /><T k="物理原理" v={x.physics} /><T k="初始条件" v={x.init} /><T k="模型限制" v={x.limits} /></Section></>
}
const fmtOf = (u: string) => (u === 'm' ? dist : u === 'm/s' ? speed : (v: number) => num(v, 4) + (u ? ` ${u}` : ''))
export function WatchCharts() {
  const tick = useUI(s => s.tele.tick), gal = useUI(s => s.mode === 'galaxy')
  if (gal) { const h = lab.engine.galaxy.history; return h.length ? <Chart tick={tick} label="两个星系核心的距离" t={h.map(q => q.t)} ys={[h.map(q => q.d)]} fmtY={v => `${num(v)} 千秒差距`} fmtT={t => `${num(t)} 百万年`} /> : <p className="text-dim">单个星系没有需要跟踪的量。</p> }
  if (!lab.watchSeries.length) return <p className="text-dim">选中一个天体后，可在“数据”面板查看它的曲线。</p>
  return <>{lab.watchSeries.map(s => <Chart key={s.label} tick={tick} label={s.label} t={s.t} ys={[s.y]} fmtY={fmtOf(s.unit)} fmtT={span} />)}</>
}

// ————— 星系 —————
export function GalaxyPanel() {
  const s = useUI(), on = s.mode === 'galaxy', [dust, sd] = useState(1), g = GALAXY_SCENES[s.galaxyKey]
  return <><Section title="选择星系"><div className="grid grid-cols-2 gap-1">{Object.entries(GALAXY_SCENES).map(([k, v]) => <Btn key={k} on={on && s.galaxyKey === k} onClick={() => lab.loadGalaxy(k)}>{v.name}</Btn>)}<Btn on={!on && s.expId === 'cluster'} onClick={() => lab.loadExperiment('cluster')}>球状星团</Btn></div></Section>
    {on && <><Section><p>{g.note}</p><Slide label="演化速度" v={s.galaxyRate} set={v => setUI({ galaxyRate: v, paused: false })} min={0} max={100} step={1} unit="百万年 / 秒" /><Slide label="尘埃带" v={dust} set={v => { sd(v); lab.engine.galaxy.dustAmount = v }} min={0} max={2.5} step={0.05} unit="倍" /><div className="flex gap-1"><Btn onClick={() => { lab.engine.rig.mode === 'top' ? lab.setCam('orbit') : lab.setCam('top') }}>俯视</Btn><Btn onClick={() => lab.reset()}>重新开始</Btn></div></Section>
      {s.galaxyKey === 'collision' && <Section title="数据"><WatchCharts /></Section>}
      <Section title="这些粒子代表什么" note="球状星团场景不同：每颗恒星都真实地相互吸引（Barnes-Hut）。"><p className="text-dim">画面中有 {lab.engine.galaxy.count.toLocaleString('zh-CN')} 个粒子，全部由显卡逐帧积分。它们是在星系引力势中运动的测试粒子：受星系的引力，但彼此之间没有引力。真实星系有上千亿颗恒星，一个粒子代表数十万颗。只有两个星系核心之间计算相互引力和动力学摩擦。</p></Section></>}
    {on && <Section><Btn full onClick={() => lab.loadExperiment('solar')}>回到太阳系</Btn></Section>}</>
}

// ————— 摄影 —————
const CAMS: [CamMode, string][] = [['orbit', '环绕'], ['free', '自由飞行'], ['travel', '飞船驾驶'], ['surface', '表面近景'], ['dual', '双天体'], ['chase', '碰撞跟踪'], ['top', '俯视'], ['cinema', '自动巡航']]
export function PhotoPanel() {
  const s = useUI(), p = s.post, [dur, sd] = useState(5), [busy, sb] = useState(false)
  const shot = async (w: number, h: number) => { sb(true); await new Promise(r => setTimeout(r, 30)); await lab.screenshot(w, h); sb(false) }
  return <>
    <Section title="镜头"><div className="grid grid-cols-4 gap-1">{CAMS.map(([k, l]) => <Btn key={k} on={s.cam === k} onClick={() => lab.setCam(k)}>{l}</Btn>)}</div><Btn full onClick={() => { setUI({ hideUI: true }); toast('按 H 或点一下画面恢复界面') }}>隐藏界面（H）</Btn></Section>
    <Section title="导出"><div className="flex flex-wrap gap-1"><Btn disabled={busy} onClick={() => void shot(1920, 1080)}>1080P 截图</Btn><Btn disabled={busy} onClick={() => void shot(2560, 1440)}>2K 截图</Btn><Btn disabled={busy} onClick={() => void shot(3840, 2160)}>4K 截图</Btn>{s.recording ? <Btn kind="bad" onClick={() => lab.stopRecording()}>停止录制</Btn> : <Btn onClick={() => lab.startRecording()}>录制视频</Btn>}</div></Section>
    <Section title="关键帧影片" note="移动镜头后逐个添加关键帧，播放时自动连成一段连续运镜。影片期间模拟照常进行。"><div className="flex items-end gap-2"><div className="flex-1"><Slide label="到下一帧的时长" v={dur} set={sd} min={1} max={30} step={0.5} unit="秒" /></div><Btn kind="main" onClick={() => lab.addKey(dur)}>添加关键帧</Btn></div>
      <Row k="已有关键帧">{s.frames} 个，{num(lab.engine.rig.playDuration)} 秒</Row><div className="flex flex-wrap gap-1">{s.playing ? <Btn kind="bad" onClick={() => lab.stopKeys()}>停止</Btn> : <Btn disabled={s.frames < 2} onClick={() => lab.playKeys()}>播放</Btn>}<Btn disabled={s.frames < 2 || s.playing} onClick={() => { setUI({ hideUI: true }); lab.playKeys(true) }}>播放并录制</Btn><Btn on={s.loop} onClick={() => setUI({ loop: !s.loop })}>循环</Btn><Btn disabled={!s.frames} onClick={() => lab.clearKeys()}>清空</Btn></div></Section>
    <Section title="镜头参数"><Slide label="视场角" v={s.fov} set={v => lab.setFov(v)} min={8} max={100} step={1} unit="°" /><Toggle label="自动曝光" on={p.auto} set={v => lab.patchPost({ auto: v })} /><Slide label="曝光补偿" log v={p.exposure} set={v => lab.patchPost({ exposure: v })} min={0.1} max={8} unit="倍" /><Toggle label="景深" hint="自动对焦到目标表面" on={p.dof} set={v => lab.patchPost({ dof: v })} />{p.dof && <Slide label="光圈" v={p.aperture} set={v => lab.patchPost({ aperture: v })} min={0.05} max={2} step={0.05} />}<Slide label="运动模糊" v={p.mblur} set={v => lab.patchPost({ mblur: v })} min={0} max={1} step={0.05} /><Slide label="泛光" v={p.bloom} set={v => lab.patchPost({ bloom: v })} min={0} max={0.25} step={0.005} /><Slide label="饱和度" v={p.saturation} set={v => lab.patchPost({ saturation: v })} min={0} max={2} step={0.02} /><Slide label="对比度" v={p.contrast} set={v => lab.patchPost({ contrast: v })} min={0.7} max={1.6} step={0.02} /><Slide label="暗角" v={p.vignette} set={v => lab.patchPost({ vignette: v })} min={0} max={1} step={0.05} /><Slide label="环绕自转" v={lab.engine.rig.autoRotate} set={v => { lab.engine.rig.autoRotate = v; setUI({}) }} min={-0.3} max={0.3} step={0.01} /></Section></>
}

// ————— 数据 —————
function OrbitTrack({ tick }: { tick: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current, T = lab.track; if (!c) return; const d = devicePixelRatio || 1, W = c.clientWidth, H = 180; c.width = W * d; c.height = H * d; const g = c.getContext('2d')!; g.scale(d, d); if (T.length < 2) return
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0; for (const p of T) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) } const k = Math.min((W - 20) / (x1 - x0 || 1), (H - 20) / (y1 - y0 || 1)), X = (v: number) => W / 2 + (v - (x0 + x1) / 2) * k, Y = (v: number) => H / 2 - (v - (y0 + y1) / 2) * k
    g.strokeStyle = '#3987e5'; g.lineWidth = 1.6; g.lineJoin = 'round'; g.beginPath(); T.forEach((p, i) => (i ? g.lineTo(X(p.x), Y(p.y)) : g.moveTo(X(p.x), Y(p.y)))); g.stroke(); g.fillStyle = '#e8e4da'; g.beginPath(); g.arc(X(0), Y(0), 4, 0, 7); g.fill(); const l = T[T.length - 1]; g.fillStyle = '#3987e5'; g.beginPath(); g.arc(X(l.x), Y(l.y), 4, 0, 7); g.fill()
  }, [tick])
  return <figure className="m-0"><figcaption className="mb-1 text-dim">轨道面内的轨迹，白点为主天体</figcaption><canvas ref={ref} className="block h-[180px] w-full rounded bg-black/25" /></figure>
}
export function DataPanel() {
  const s = useUI(), t = s.tele, st = t.stats, id = s.selected, name = s.list.find(x => x.id === id)?.name, q = lab.sel, C = (x: Series) => <Chart key={x.label} tick={t.tick} label={x.label} t={x.t} ys={[x.y]} fmtY={fmtOf(x.unit)} fmtT={span} />
  if (s.mode === 'galaxy') return <Section title="数据"><WatchCharts /></Section>
  const all = () => [...lab.watchSeries, ...(id ? Object.values(q) : []), ...Object.values(lab.sys)].filter(x => x.t.length)
  return <>
    <Section title="系统" note="能量误差以最近一次编辑或碰撞之后为基准。碰撞会把动能变成热，这部分计入“耗散”。">{st && <><Row k="天体 / 粒子">{st.n} / {st.nParticles.toLocaleString('zh-CN')}</Row><Row k="积分步长">{span(st.dt)}</Row><Row k="能量相对误差">{st.energyValid ? num(st.eErr, 2) : '星团场景不计算'}</Row><Row k="动量漂移">{num(st.pErr, 2)}</Row><Row k="角动量误差">{num(st.lErr, 2)}</Row><Row k="碰撞与辐射耗散">{num(st.dissipated)} J</Row><Row k="质心位置">{dist(Math.hypot(...st.com))}</Row>{!st.stable && <p className="text-bad">数值发散，模拟已停止。请撤销最近的修改或重置场景。</p>}</>}
      <Chart tick={t.tick} label="系统能量" t={lab.sys.e.t} ys={[lab.sys.ke.y, lab.sys.pe.y, lab.sys.e.y]} names={['动能', '势能', '总能量']} fmtY={v => num(v) + ' J'} fmtT={span} />{C(lab.sys.err)}</Section>
    <Section title={name ? `${name}的曲线` : '天体曲线'}>{id ? <>{C(q.d)}{C(q.v)}{C(q.g)}{C(q.ke)}{C(q.pe)}{lab.track.length > 1 && <OrbitTrack tick={t.tick} />}{C(q.com)}</> : <><p className="text-dim">先选择一个天体：</p><BodyList /></>}</Section>
    {lab.watchSeries.length > 0 && <Section title="当前实验"><WatchCharts /></Section>}
    <Section title="导出"><div className="flex flex-wrap gap-1"><Btn onClick={() => put(toCSV(all()), 'cosmoslab-曲线.csv', 'text/csv')}>曲线 CSV</Btn><Btn onClick={() => put(lab.exportBodies(), 'cosmoslab-天体.json', 'application/json')}>天体 JSON</Btn><Btn onClick={() => exportCharts(all())}>图表 PNG</Btn></div></Section></>
}
function exportCharts(list: Series[]) {
  const W = 1200, h = 220, c = document.createElement('canvas'); c.width = W; c.height = h * list.length + 60; const g = c.getContext('2d')!; g.fillStyle = '#0d0f12'; g.fillRect(0, 0, W, c.height); g.fillStyle = '#e8e4da'; g.font = '22px sans-serif'; g.fillText(`CosmosLab · ${ui().title}`, 24, 38)
  list.forEach((s, k) => { const y0 = 60 + k * h, f = fmtOf(s.unit); let lo = Math.min(...s.y), hi = Math.max(...s.y); const m = (hi - lo) * 0.08 || Math.abs(hi) * 1e-6 || 1; lo -= m; hi += m; g.fillStyle = '#e8e4da'; g.font = '16px sans-serif'; g.fillText(s.label, 24, y0 + 22); g.fillStyle = '#a5a49d'; g.font = '13px sans-serif'; g.fillText(f(hi), 24, y0 + 48); g.fillText(f(lo), 24, y0 + h - 34); g.fillText(span(s.t[0]), 190, y0 + h - 10); const e = span(s.t[s.t.length - 1]); g.fillText(e, W - 24 - g.measureText(e).width, y0 + h - 10); g.strokeStyle = '#ffffff22'; g.strokeRect(190, y0 + 34, W - 214, h - 64); g.strokeStyle = '#3987e5'; g.lineWidth = 2; g.beginPath(); s.y.forEach((v, i) => { const x = 190 + ((s.t[i] - s.t[0]) / (s.t[s.t.length - 1] - s.t[0] || 1)) * (W - 214), y = y0 + 34 + (1 - (v - lo) / (hi - lo)) * (h - 64); if (i) g.lineTo(x, y); else g.moveTo(x, y) }); g.stroke(); g.lineWidth = 1 })
  c.toBlob(b => b && put(b, 'cosmoslab-图表.png'))
}
export function BodyList() {
  const list = useUI(s => s.list), sel = useUI(s => s.selected), [q, sq] = useState(''), ids = new Set(list.map(l => l.id)), key = (x: (typeof list)[0]) => x.name.includes(q)
  const roots = list.filter(x => !x.parent || !ids.has(x.parent) || list.find(y => y.id === x.parent)?.parent === undefined)
  const R = (x: (typeof list)[0], deep: boolean) => <button key={x.id} onClick={() => lab.select(x.id)} onDoubleClick={() => lab.focus(x.id)} className={`flex w-full items-center gap-2 rounded-md py-1 pr-2 text-left hover:bg-raise ${deep ? 'pl-7' : 'pl-2'} ${sel === x.id ? 'text-jade' : ''}`}><i className="size-2 shrink-0 rounded-full" style={{ background: x.color }} /><span className="truncate">{x.name}</span></button>
  return <div className="-mx-2"><input aria-label="查找天体" placeholder="查找天体" value={q} onChange={e => sq(e.target.value)} className="mx-2 mb-1 w-[calc(100%-16px)] rounded-md bg-raise px-2 py-1.5" />{q ? list.filter(key).map(x => R(x, false)) : roots.map(x => <div key={x.id}>{R(x, false)}{list.filter(y => y.parent === x.id && !roots.includes(y)).map(y => R(y, true))}</div>)}</div>
}

// ————— 存档 —————
export function SavesPanel() {
  const [list, sl] = useState<SaveData[]>([]), [name, sn] = useState(''), file = useRef<HTMLInputElement>(null), s = useUI(), load = () => void listSaves().then(sl).catch(e => toast(`无法读取存档：${e.message}`)); useEffect(load, [])
  const save = async (kind: 'save' | 'snapshot') => { const d = await lab.capture(name.trim() || `${s.title} ${new Date().toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`, kind); await putSave(d); sn(''); load(); toast(kind === 'save' ? '已保存' : '已记录快照') }
  return <><Section note="存档保存在本机浏览器数据库中，包含全部天体、粒子、镜头和关键帧。清除浏览器数据会一并删除，重要的场景请导出文件。当前场景每分钟自动保存一次（星系每两分钟一次），只保留最新的一份。"><input aria-label="存档名称" placeholder="名称（可留空）" value={name} onChange={e => sn(e.target.value)} className="rounded-md bg-raise px-2 py-1.5" /><div className="flex gap-1"><Btn full kind="main" onClick={() => void save('save')}>保存场景</Btn><Btn full onClick={() => void save('snapshot')}>记录快照</Btn></div>
    <Btn full onClick={() => file.current?.click()}>从文件导入</Btn><input ref={file} hidden type="file" accept=".json" onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { lab.restore(fromJSON(await f.text())) } catch (x) { toast(`导入失败：${(x as Error).message}`) } }} /></Section>
    <Section title={list.length ? '已保存' : undefined}>{!list.length && <p className="text-dim">还没有存档。</p>}{list.map(d => <div key={d.id} className="flex items-center gap-2"><Thumb b={d.thumb} /><div className="min-w-0 flex-1"><div className="truncate">{d.name}</div><div className="num truncate text-[12px] text-faint">{d.kind === 'auto' ? '自动保存' : d.kind === 'snapshot' ? '快照' : '场景'}，{d.galaxy ? `${(d.galaxy.state.tex ** 2).toLocaleString('zh-CN')} 个粒子，${num(d.galaxy.state.time)} 百万年` : `${d.state.bodies.length} 个天体，${span(d.state.time)}`}</div><div className="flex"><Btn kind="ghost" onClick={() => lab.restore(structuredClone(d))}>载入</Btn><Btn kind="ghost" onClick={() => put(toJSON(d), `${d.name.replace(/[\\/:*?"<>|]/g, '-')}.json`, 'application/json')}>导出</Btn><Btn kind="ghost" onClick={() => void deleteSave(d.id!).then(load)}>删除</Btn></div></div></div>)}</Section></>
}
function Thumb({ b }: { b?: Blob }) { const [u, s] = useState(''); useEffect(() => { if (!b) return; const x = URL.createObjectURL(b); s(x); return () => URL.revokeObjectURL(x) }, [b]); return u ? <img src={u} alt="" className="h-[54px] w-24 shrink-0 rounded object-cover" /> : <div className="h-[54px] w-24 shrink-0 rounded bg-raise" /> }

// ————— 设置 —————
export function SettingsPanel() {
  const s = useUI(), v = s.view, P = lab.patchView.bind(lab), snd = (p: Partial<typeof s.sound>) => { const n = { ...s.sound, ...p }; setUI({ sound: n }); sound.science = n.science; sound.musicOn = n.music; sound.setVolume(n.volume); if (p.on !== undefined) void sound.enable(p.on); persist() }
  return <>
    <Section title="显示"><Seg v={v.scaleMode} set={x => P({ scaleMode: x })} items={[['enhanced', '增强显示'], ['real', '真实比例']]} /><p className="text-[12px] text-faint">{v.scaleMode === 'real' ? '天体按真实大小绘制，远处的行星只是光点。' : '远处的天体放大显示以便辨认。只影响画面，不改变物理质量、半径和距离；靠近后自动恢复真实大小。'}</p>{v.scaleMode === 'enhanced' && <Slide label="放大程度" v={v.enhance} set={x => P({ enhance: x })} min={0.3} max={3} step={0.1} unit="倍" />}
      <Toggle label="天体名称" on={v.labels} set={x => P({ labels: x })} /><Toggle label="轨道线" hint="由当前位置和速度实时推算" on={v.orbits} set={x => P({ orbits: x })} /><Toggle label="运动轨迹" on={v.trails} set={x => P({ trails: x })} />{v.trails && <Row k="轨迹参照"><select value={v.trailFrame} onChange={e => { P({ trailFrame: +e.target.value }); lab.engine.clearTrails() }}><option value={0}>惯性系</option>{s.list.filter(x => !x.parent || x.type !== 'moon').map(x => <option key={x.id} value={x.id}>随{x.name}</option>)}</select></Row>}<Toggle label="速度方向" on={v.velocity} set={x => P({ velocity: x })} /><Toggle label="引力方向" on={v.gravity} set={x => P({ gravity: x })} /><Toggle label="距离标注" hint="显示到所选天体的距离" on={v.distances} set={x => P({ distances: x })} /><Toggle label="环内冰块近景" on={v.ringRocks} set={x => P({ ringRocks: x })} /></Section>
    <Section title="画质"><Seg v={s.quality} set={(q: QualityName) => lab.setQuality(q)} items={(Object.keys(QUALITY) as QualityName[]).map(k => [k, QUALITY[k].label])} /><Toggle label="动态分辨率" hint="帧率不足时自动降低渲染分辨率" on={s.dynamicRes} set={x => lab.setDynamic(x)} /><Row k="帧率">{Math.round(s.tele.fps)} 帧/秒</Row><Row k="渲染分辨率">{s.tele.rw}×{s.tele.rh}</Row><p className="break-words text-[12px] text-faint">{lab.engine.rendererName}</p></Section>
    <BenchSection />
    <Section title="声音"><Toggle label="开启声音" hint="全部实时合成，默认关闭" on={s.sound.on} set={x => snd({ on: x })} /><Slide label="音量" v={s.sound.volume} set={x => snd({ volume: x })} min={0} max={1} step={0.01} fmt={x => Math.round(x * 100) + '%'} /><Toggle label="环境音乐" on={s.sound.music} set={x => snd({ music: x })} /><Toggle label="科学模式" hint="真空不传声：关闭天体、碰撞声和音乐，只保留界面提示音" on={s.sound.science} set={x => snd({ science: x })} /></Section>
    <Section title="快捷键"><dl className="m-0 flex flex-col gap-1">{[['空格', '暂停或继续'], ['.', '单步'], ['F', '前往所选天体'], ['O / T / L', '轨道线 / 轨迹 / 名称'], ['H', '隐藏界面'], ['Delete', '删除所选天体'], ['Ctrl + Z / Y', '撤销 / 重做'], ['Esc', '取消或关闭']].map(([a, b]) => <Row key={a} k={b}>{a}</Row>)}</dl></Section></>
}
function BenchSection() {
  const busy = useUI(s => s.bench), [rows, sr] = useState<BenchRow[]>([]), names = [...new Set(rows.map(r => r.scene))]
  return <Section title="帧率测试" note="依次切换四档画质和六个场景，约需两分半钟。当前场景会被替换，结束后回到太阳系。">
    <Btn full disabled={!!busy} onClick={() => void runBench().then(sr).catch(e => toast(`测试中断：${(e as Error).message}`))}>{busy || '开始测试'}</Btn>
    {rows.length > 0 && <><table className="num w-full text-[12px]"><thead><tr className="text-left text-faint"><th className="font-normal">帧 / 秒</th>{(Object.keys(QUALITY) as QualityName[]).map(q => <th key={q} className="text-right font-normal">{QUALITY[q].label}</th>)}</tr></thead><tbody>{names.map(n => <tr key={n}><td className="py-0.5">{n}</td>{(Object.keys(QUALITY) as QualityName[]).map(q => { const r = rows.find(x => x.scene === n && x.quality === q); return <td key={q} className="text-right">{r ? Math.round(1000 / r.ms) : ''}</td> })}</tr>)}</tbody></table><p className="text-[12px] text-faint">按显卡完成一帧的耗时换算，不受屏幕刷新率限制。</p><Btn onClick={() => put(JSON.stringify({ gpu: lab.engine.rendererName, dpr: devicePixelRatio, rows }, null, 2), 'cosmoslab-帧率.json', 'application/json')}>导出结果</Btn></>}
  </Section>
}
function put(...a: Parameters<typeof download>) { if (PREVIEW) toast('预览页不支持下载文件，请使用电脑版'); else download(...a) }
