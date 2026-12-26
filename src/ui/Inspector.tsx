import { useEffect, useState } from 'react'
import { G0, M_EARTH, M_SUN, schwarzschild } from '../physics/constants'
import { dist, mass, num, radius, span, speed } from '../app/format'
import { lab, lumText } from '../app/lab'
import { setUI, useUI } from '../app/store'
import { isLuminous, TYPE_NAMES, type BlackHoleLook } from '../data/types'
import { newDraft } from './Create'
import { Btn, Icon, Num, Row, Section, Seg, Slide } from './kit'

export function Inspector() {
  const id = useUI(s => s.selected), tick = useUI(s => s.tele.tick), list = useUI(s => s.list), pair = useUI(s => s.pair), [tab, st] = useState<'info' | 'edit'>('info'), [k, sk] = useState(1.2), [confirmDel, cd] = useState(false)
  useEffect(() => { sk(1.2); cd(false) }, [id]); void tick
  const q = lab.telemetry(id); if (!q) return null
  const d = q.def, p = q.prim, star = isLuminous(d.type), bh = d.type === 'blackhole', massU = star || bh ? M_SUN : M_EARTH, mu = star || bh ? '倍太阳' : '倍地球'
  return <div className="panel pop pointer-events-auto flex max-h-full min-h-0 flex-col">
    <header className="flex items-start gap-2 px-4 pt-3 pb-2"><div className="min-w-0 flex-1"><h2 className="truncate text-[17px] leading-snug font-medium">{d.name}</h2><p className="text-dim">{TYPE_NAMES[d.type]}</p></div><Btn kind="ghost" title="飞到这里（F）" onClick={() => lab.focus(id)}><Icon n="target" />前往</Btn><Btn kind="ghost" title="关闭" onClick={() => setUI({ inspector: false })}><Icon n="close" s={16} /></Btn></header>
    <div className="px-4 pb-2"><Seg v={tab} set={st} items={[['info', '数据'], ['edit', '编辑']]} /></div>
    <div className="scroll min-h-0 flex-1 pb-2">
      {tab === 'info' ? <>
        <Section><Row k="质量">{mass(q.m)}</Row><Row k={bh ? '事件视界半径' : '半径'}>{radius(q.r)}</Row>{!bh && <Row k="密度">{num(q.rho / 1000)} g/cm³</Row>}{!bh && <Row k="表面重力">{num(q.g)} m/s²</Row>}{!bh && <Row k="逃逸速度">{speed(q.vesc)}</Row>}{d.T ? <Row k="温度">{num(d.T, 4)} K</Row> : null}{star && <Row k="光度">{num(lumText(d, q.r))} 倍太阳</Row>}{d.spin ? <Row k="自转周期">{span(Math.abs(d.spin))}{d.spin < 0 ? '，逆向' : ''}</Row> : null}</Section>
        {p && <Section title={`绕${p.name}的轨道`} note={p.perturb > 0.05 ? `其他天体的引力约为主引力的 ${num(p.perturb * 100, 2)}%，下列轨道参数只是瞬时近似，不能代表长期轨道。` : undefined}><Row k="距离">{dist(p.d)}</Row><Row k="相对速度">{speed(p.v)}</Row><Row k="公转周期">{span(p.period)}</Row><Row k="偏心率">{num(p.e, 4)}{p.e >= 1 ? '，双曲线' : ''}</Row><Row k="近心点">{dist(p.rp)}</Row><Row k="远心点">{dist(p.ra)}</Row><Row k="倾角（对黄道）">{num(p.inc, 3)}°</Row></Section>}
        <Section title="运动与能量"><Row k="绝对速度">{speed(q.speed)}</Row><Row k="加速度">{num(Math.hypot(...q.acc))} m/s²</Row><Row k="动能">{num(q.ke)} J</Row><Row k="引力势能">{num(q.pe)} J</Row><Row k="位置 x">{dist(q.pos[0])}</Row><Row k="位置 y">{dist(q.pos[1])}</Row><Row k="位置 z">{dist(q.pos[2])}</Row></Section>
        <Section title="测距"><select aria-label="另一天体" value={pair} onChange={e => lab.setPair(+e.target.value)}><option value={0}>选择另一个天体</option>{list.filter(x => x.id !== id).map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select>{pair > 0 && lab.engine.pos(pair) && <Row k="相距">{dist(Math.hypot(...lab.engine.pos(pair)!.map((v, i) => v - q.pos[i])))}</Row>}</Section>
        {d.info && <Section><p className="text-dim">{d.info}</p></Section>}
        {bh && <Section title="哪些是计算，哪些是近似"><p className="text-dim">轨道用牛顿引力计算。光线弯曲按自转黑洞（克尔时空）的零测地线逐步积分，盘内缘、引力红移和多普勒效应也用克尔公式。盘内湍流、温度分布和喷流是视觉近似。这不是广义相对论数值求解器。</p></Section>}
      </> : <>
        <Section title="速度" note="改动立即生效，轨道由引力重新算出。卫星会跟随主星一起改变。">
          {p ? <><div className="flex flex-wrap gap-1"><Btn onClick={() => lab.changeVelocity(id, { preset: 'circular' })}>圆轨道</Btn><Btn onClick={() => lab.changeVelocity(id, { preset: 'retro' })}>逆行圆轨道</Btn><Btn onClick={() => lab.changeVelocity(id, { preset: 'escape' })}>逃逸</Btn><Btn onClick={() => lab.changeVelocity(id, { preset: 'stop' })}>停下</Btn></div>
            <div className="flex items-end gap-2"><div className="min-w-0 flex-1"><Slide label="速度倍数" v={k} set={sk} min={0} max={3} step={0.01} unit="倍" /></div><Btn kind="main" onClick={() => lab.changeVelocity(id, { k })}>应用</Btn></div>
            <Row k="相对速度"><Num v={p.v / 1000} set={v => lab.changeVelocity(id, { speed: v * 1000 })} unit="km/s" /></Row><Row k="到主天体距离"><Num v={p.d / 1000} set={v => v > 0 && lab.changeVelocity(id, { rd: v * 1000 })} unit="公里" w={96} /></Row>
            <Nudge id={id} v={p.v} /></> : <p className="text-dim">这是质量最大的天体，没有可参照的主天体。</p>}
        </Section>
        <Section title="物理属性"><Row k="名称"><input className="w-40 rounded bg-raise px-1.5 py-0.5 text-right" value={d.name} onChange={e => lab.editBody(id, { name: e.target.value }, false)} /></Row><Row k="质量"><Num v={q.m / massU} set={v => v > 0 && lab.editBody(id, { m: v * massU, ...(bh ? { r: schwarzschild(v * massU) } : {}) })} unit={mu} /></Row>{!bh && <Row k="半径"><Num v={q.r / 1000} set={v => v > 0 && lab.editBody(id, { r: v * 1000 })} unit="公里" /></Row>}{!bh && <Row k="密度"><Num v={q.rho / 1000} set={v => v > 0 && lab.editBody(id, { r: Math.cbrt((3 * q.m) / (4 * Math.PI * v * 1000)) })} unit="g/cm³" /></Row>}{star && <Row k="表面温度"><Num v={d.T ?? 5772} set={v => v > 500 && lab.editBody(id, { T: v })} unit="K" /></Row>}{!bh && <Row k="自转周期"><Num v={d.spin / 3600} set={v => lab.editBody(id, { spin: v * 3600 })} unit="小时" /></Row>}</Section>
        {bh && d.bh && <HoleEditor id={id} b={d.bh} />}
        <Section title="操作"><div className="flex flex-wrap gap-1"><Btn onClick={() => setUI({ tool: 'throw' })}>移动或抛掷</Btn><Btn onClick={() => lab.duplicate(id)}>复制</Btn><Btn onClick={() => setUI({ panel: 'create', draft: { ...newDraft(d.type === 'fragment' || d.type === 'moon' ? 'rocky' : d.type), name: d.name, replaceId: id } })}>替换为…</Btn>{confirmDel ? <Btn kind="bad" onClick={() => lab.remove(id)}>确认删除</Btn> : <Btn kind="bad" onClick={() => cd(true)}>删除</Btn>}</div></Section>
      </>}
    </div>
  </div>
}
function Nudge({ id, v }: { id: number; v: number }) {
  const d = Math.max(1, v * 0.01), B = (l: string, dv: [number, number, number]) => <Btn onClick={() => lab.changeVelocity(id, { dv })}>{l}</Btn>
  return <div><p className="mb-1 text-dim">微调，每次 {speed(d)}</p><div className="grid grid-cols-3 gap-1">{B('顺行 +', [d, 0, 0])}{B('法向 +', [0, d, 0])}{B('向外 +', [0, 0, d])}{B('逆行 −', [-d, 0, 0])}{B('法向 −', [0, -d, 0])}{B('向内 −', [0, 0, -d])}</div></div>
}
function HoleEditor({ id, b }: { id: number; b: BlackHoleLook }) {
  const [v, s] = useState(b); useEffect(() => s(b), [id]) // eslint-disable-line
  const F = (k: keyof BlackHoleLook, label: string, min: number, max: number, step: number, unit = '') => <Slide label={label} v={v[k]} min={min} max={max} step={step} unit={unit} set={x => { const n = { ...v, [k]: x }; s(n); lab.editBody(id, { bh: n }, false) }} />
  return <Section title="吸积盘" note={`长度单位 r_s 为史瓦西半径，当前为 ${dist(schwarzschild(lab.engine.mass(id), G0))}。`}>{F('outer', '外缘半径', 4, 30, 0.5, 'r_s')}{F('brightness', '亮度', 0, 3, 0.01)}{F('temperature', '温度', 1500, 20000, 100, 'K')}{F('density', '等离子体密度', 0, 2, 0.01)}{F('spin', '自旋 a/M', 0, 0.998, 0.002)}{F('jets', '双极喷流', 0, 1.5, 0.01)}</Section>
}
