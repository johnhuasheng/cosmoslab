import { AU, KM, M_EARTH, M_JUP, M_SUN, R_EARTH, schwarzschild } from '../physics/constants'
import { TEMPLATES, template } from '../data/bodyTypes'
import { isLuminous, type BodyType } from '../data/types'
import { lab } from '../app/lab'
import { setUI, useUI, type Draft } from '../app/store'
import { Btn, Num, Row, Section, Seg, Slide, Toggle } from './kit'

export function newDraft(t: BodyType | 'cluster'): Draft {
  const base = { name: '', vel: 'circular' as const, speed: 30000, dir: 0, elev: 0, color: '#9a7b62', useColor: false, clusterN: 1500, clusterR: 0.05 * AU }
  if (t === 'cluster') return { ...base, type: t, m: 200 * M_SUN, r: 0.4 * AU, T: 0, spin: 0, atmo: 0, ocean: 0, clouds: 0, ring: false, vel: 'rest' }
  const q = template(t); return { ...base, type: t, m: q.m, r: q.r, T: q.T, spin: q.spin, atmo: q.look.atmo ? 1 : 0, ocean: q.look.ocean ?? 0, clouds: q.look.clouds ?? 0, ring: false, color: q.look.c1 ?? '#b98a68' }
}
export function CreatePanel() {
  const d = useUI(s => s.draft), tool = useUI(s => s.tool), info = useUI(s => s.placeInfo), G = useUI(s => s.G), gal = useUI(s => s.mode === 'galaxy')
  const set = (p: Partial<Draft>) => d && setUI({ draft: { ...d, ...p } })
  if (gal) return <Section><p className="text-dim">星系场景使用独立的长度和时间单位，不能放入单个天体。请先在“场景”中打开太阳系或任一实验。</p><Btn kind="main" onClick={() => lab.loadExperiment('solar')}>打开太阳系</Btn></Section>
  const types: [BodyType | 'cluster', string, string][] = [...TEMPLATES.map(t => [t.type, t.label, t.hint] as [BodyType, string, string]), ['cluster', '星团', '自引力恒星群']]
  const hot = d && d.type !== 'cluster' && (isLuminous(d.type) || d.type === 'blackhole'), U = d && (hot || d.type === 'cluster') ? ([M_SUN, '倍太阳'] as const) : d?.type === 'gas' ? ([M_JUP, '倍木星'] as const) : d && d.m < 1e20 ? ([1e15, '×10¹⁵ kg'] as const) : ([M_EARTH, '倍地球'] as const)
  const solid = d && !hot && !['gas', 'asteroid', 'comet', 'cluster'].includes(d.type)
  return <>
    <Section title={d?.replaceId ? '替换为' : '选择类型'}><div className="grid grid-cols-3 gap-1">{types.map(([t, l, h]) => <button key={t} title={h} aria-pressed={d?.type === t} onClick={() => { lab.stopPlacing(); setUI({ draft: { ...newDraft(t), replaceId: d?.replaceId } }) }} className={`rounded-md px-1 py-2 text-center transition-colors pointer-coarse:py-2.5 ${d?.type === t ? 'bg-jade/18 text-jade' : 'bg-raise hover:bg-white/10'}`}>{l}</button>)}</div></Section>
    {d && <>
      {!d.replaceId && <Section title="发射方式" note="也可以在画面中按住拖动，用拖动的方向和长度设定速度。"><Seg v={d.vel === 'drag' ? 'circular' : d.vel} set={v => set({ vel: v })} items={[['circular', '圆轨道'], ['retro', '逆行'], ['escape', '逃逸'], ['rest', '相对静止'], ['custom', '自定义']]} />{d.vel === 'custom' && <><Slide label="相对速度" v={d.speed / 1000} set={v => set({ speed: v * 1000 })} min={0} max={200} step={0.1} unit="km/s" /><Slide label="方向（0° 为顺行，90° 为向外）" v={d.dir} set={v => set({ dir: v })} min={-180} max={180} step={1} unit="°" /><Slide label="仰角" v={d.elev} set={v => set({ elev: v })} min={-90} max={90} step={1} unit="°" /></>}</Section>}
      <Section>
        {tool === 'place' ? <><p className="num text-jade">{info}</p><Btn full onClick={() => lab.stopPlacing()}>取消放置</Btn></> : d.replaceId ? <div className="flex gap-1"><Btn full kind="main" onClick={() => { lab.replaceBody(d.replaceId!, d); setUI({ draft: null, panel: null }) }}>确认替换</Btn><Btn onClick={() => setUI({ draft: null })}>取消</Btn></div>
          : <div className="flex flex-col gap-1"><Btn full kind="main" onClick={() => lab.startPlacing(d)}>在画面中放置</Btn><Btn full onClick={() => lab.spawnNear(d, 14)}>直接放到当前天体附近</Btn></div>}
      </Section>
      <Section title="物理属性"><Row k="名称"><input className="w-40 rounded bg-raise px-1.5 py-0.5 text-right" placeholder="自动命名" value={d.name} onChange={e => set({ name: e.target.value })} /></Row>
        <Slide label="质量" log v={d.m / U[0]} set={v => set({ m: v * U[0], ...(d.type === 'blackhole' ? { r: schwarzschild(v * U[0]) } : {}) })} min={d.type === 'blackhole' ? 1 : 0.01} max={d.type === 'blackhole' ? 1e9 : d.type === 'cluster' ? 1e5 : hot ? 100 : 300} unit={U[1]} />
        {d.type === 'cluster' ? <><Slide label="恒星数" v={d.clusterN} set={v => set({ clusterN: v })} min={300} max={4000} step={100} unit="颗" /><Slide label="特征半径" log v={d.r / AU} set={v => set({ r: v * AU })} min={0.05} max={1000} unit="AU" /><p className="text-[12px] text-faint">星团成员相互吸引，也与行星和恒星相互吸引，靠近行星系统时会扰乱原有轨道。放入后会替换当前的小行星带粒子。</p></>
          : d.type !== 'blackhole' && <><Slide label="半径" log v={d.r / KM} set={v => set({ r: v * KM })} min={1} max={hot ? 1e8 : 2e5} unit="公里" /><Row k="密度"><Num v={d.m / ((4 / 3) * Math.PI * d.r ** 3) / 1000} set={v => v > 0 && set({ r: Math.cbrt((3 * d.m) / (4 * Math.PI * v * 1000)) })} unit="g/cm³" /></Row></>}
        {d.type !== 'cluster' && d.type !== 'blackhole' && <><Slide label="温度" log v={d.T} set={v => set({ T: v })} min={30} max={isLuminous(d.type as BodyType) ? 1e6 : 3000} unit="K" /><Row k="自转周期"><Num v={d.spin / 3600} set={v => set({ spin: v * 3600 })} unit="小时" /></Row></>}
        {d.r < 1.2 * schwarzschild(d.m) && d.type !== 'blackhole' && d.type !== 'cluster' && <p className="text-warm">半径小于史瓦西半径，现实中它会是一个黑洞。</p>}
      </Section>
      {!hot && d.type !== 'cluster' && <Section title="外观"><div className="flex items-center justify-between"><Toggle label="自定义地表颜色" on={d.useColor} set={v => set({ useColor: v })} />{d.useColor && <input type="color" aria-label="地表颜色" className="ml-3" value={d.color} onChange={e => set({ color: e.target.value })} />}</div>{solid && <><Slide label="海洋比例" v={d.ocean} set={v => set({ ocean: v })} min={0} max={0.95} step={0.01} fmt={v => Math.round(v * 100) + '%'} /><Slide label="云量" v={d.clouds} set={v => set({ clouds: v })} min={0} max={1} step={0.01} fmt={v => Math.round(v * 100) + '%'} /></>}{(solid || d.type === 'gas') && <><Slide label="大气厚度" v={d.atmo} set={v => set({ atmo: v })} min={0} max={4} step={0.05} unit="倍" /><Toggle label="行星环" on={d.ring} set={v => set({ ring: v })} /></>}</Section>}
    </>}
    <Section title="万有引力常数" note="影响所有天体。改回 1 即恢复真实数值。"><GSlide G={G} /></Section>
  </>
}
import { useEffect, useState } from 'react'
function GSlide({ G }: { G: number }) { const [v, s] = useState(G); useEffect(() => s(G), [G]); return <><Slide label="G 的倍数" log v={v} set={s} onEnd={x => lab.setG(x)} min={0.1} max={20} unit="倍" /><div className="flex gap-1">{[0.5, 1, 2, 10].map(k => <Btn key={k} on={G === k} onClick={() => lab.setG(k)}>{k} 倍</Btn>)}</div></> }
void R_EARTH
