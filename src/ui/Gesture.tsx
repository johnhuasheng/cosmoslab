import { useEffect, useRef } from 'react'
import { BONES, HandCamera, POSE_NAME, type Action, type Hand, type Pose } from '../app/gestures'
import { lab } from '../app/lab'
import { setUI, toast, ui, useUI } from '../app/store'
import { PREVIEW } from '../app/saves'
import { newDraft } from './Create'
import { Btn, Section } from './kit'

const cam = new HandCamera()
let cx = 0, cy = 0, grabbing = 0
function act(a: Action) {
  const W = innerWidth, H = innerHeight, r = lab.engine.rig, cur = document.getElementById('hand-cursor')
  if ('x' in a) { cx = a.x * W; cy = a.y * H; if (cur) { cur.style.opacity = '1'; cur.style.transform = `translate(${cx}px,${cy}px) scale(${a.t === 'drag' || a.t === 'grab' ? 0.65 : 1})` } }
  switch (a.t) {
    case 'cursor': case 'hover': lab.engine.hover = lab.engine.pick(cx, cy, 60); break
    case 'select': { const id = lab.engine.pick(cx, cy, 60); if (id) lab.select(id); break }
    case 'grab': grabbing = ui().mode === 'system' ? lab.engine.pick(cx, cy, 70) : 0; if (grabbing) lab.grabStart(grabbing, cx, cy); break
    case 'drag': if (grabbing) lab.grabMove(cx, cy); break
    case 'release': if (grabbing) lab.grabEnd(); grabbing = 0; break
    case 'zoom': r.zoom(a.f); break
    case 'rotate': r.rotate(a.dx * W * 1.4, a.dy * H * 1.4); break
    case 'pause': lab.togglePause(); toast(ui().paused ? '手势：已暂停' : '手势：继续', undefined, 1500); break
    case 'spawn': if (ui().mode === 'system') lab.spawnNear(ui().draft ?? newDraft('ocean'), 14); break
    case 'lost': if (cur) cur.style.opacity = '0'; break
  }
}
export async function startGesture() {
  setUI({ gesture: { on: false, status: '正在请求摄像头并加载本地模型…', name: '' } })
  try { cam.onAction = act; await cam.start(); setUI({ gesture: { on: true, status: '运行中', name: '' } }) } catch (e) {
    const n = (e as DOMException).name; setUI({ gesture: { on: false, status: n === 'NotAllowedError' ? '摄像头权限被拒绝。请在浏览器地址栏的权限设置中允许后重试。' : n === 'NotFoundError' ? '没有找到摄像头。' : `无法启动：${(e as Error).message}`, name: '' } })
  }
}
export function stopGesture() { if (grabbing) { lab.grabEnd(); grabbing = 0 } cam.stop(); const c = document.getElementById('hand-cursor'); if (c) c.style.opacity = '0'; setUI({ gesture: { on: false, status: '未开启', name: '' } }) }

/** 摄像头小窗：画面与 21 点骨架 */
export function CameraWindow() {
  const on = useUI(s => s.gesture.on), name = useUI(s => s.gesture.name), ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!on) return
    cam.onHands = (hands: Hand[], poses: Pose[]) => {
      const c = ref.current; if (!c) return; const g = c.getContext('2d')!, W = c.width, H = c.height
      g.save(); g.translate(W, 0); g.scale(-1, 1); g.drawImage(cam.video, 0, 0, W, H); g.restore(); g.fillStyle = 'rgb(0 0 0 / .35)'; g.fillRect(0, 0, W, H)
      for (const h of hands) { g.strokeStyle = '#a9cfbd'; g.lineWidth = 2; for (const [a, b] of BONES) { g.beginPath(); g.moveTo(h.pts[a].x * W, h.pts[a].y * H); g.lineTo(h.pts[b].x * W, h.pts[b].y * H); g.stroke() } g.fillStyle = '#e8e4da'; for (const p of h.pts) { g.beginPath(); g.arc(p.x * W, p.y * H, 2.6, 0, 7); g.fill() } }
      const t = hands.length ? hands.map((h, i) => `${POSE_NAME[poses[i]]} ${Math.round(h.score * 100)}%`).join('，') : '未检测到手'; if (t !== ui().gesture.name) setUI(s => ({ gesture: { ...s.gesture, name: t } }))
    }
    return () => { cam.onHands = () => {} }
  }, [on])
  return <>{on && <div className="panel pop pointer-events-auto w-[212px] overflow-hidden p-1"><canvas ref={ref} width={320} height={240} className="block w-full rounded-md" /><div className="flex items-center justify-between px-1 pt-1"><span className="num truncate text-[12px] text-dim">{name}</span><Btn kind="ghost" onClick={stopGesture}>关闭</Btn></div></div>}
    <div id="hand-cursor" className="pointer-events-none fixed top-0 left-0 z-50 -mt-4 -ml-4 size-8 rounded-full border-2 border-jade opacity-0 transition-opacity" /></>
}
const HELP: [string, string][] = [['张开手掌', '移动光标，停留 0.7 秒选中天体'], ['伸出食指', '精确光标'], ['拇指食指捏合', '抓住天体并拖动'], ['挥动后松开', '以挥动速度抛出天体'], ['双手分开或靠拢', '放大或缩小'], ['双手同向移动', '旋转视角'], ['握拳半秒', '暂停或继续'], ['剪刀手 0.8 秒', '生成一个天体，类型取自“创造”面板']]
export function GesturePanel() {
  const g = useUI(s => s.gesture)
  return <><Section><p>摄像头默认关闭，只有点击下面的按钮后才会请求权限。画面只在这台电脑的内存中处理，不保存，也不上传。</p>{PREVIEW ? <p className="text-warm">这是手机预览页，不含摄像头手势，请使用电脑版。</p> : g.on ? <Btn full kind="bad" onClick={stopGesture}>关闭摄像头</Btn> : <Btn full kind="main" onClick={() => void startGesture()}>开启摄像头手势</Btn>}<p className="text-dim">状态：{g.status}</p></Section>
    <Section title="手势对照" note="识别置信度低于 65% 的手会被忽略；触发类手势需要保持一段时间，避免误触。所有操作都可以用鼠标完成。"><dl className="m-0 flex flex-col gap-1.5">{HELP.map(([a, b]) => <div key={a} className="flex justify-between gap-3"><dt>{a}</dt><dd className="m-0 text-right text-dim">{b}</dd></div>)}</dl></Section></>
}
