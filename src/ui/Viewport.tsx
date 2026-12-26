import { useEffect, useRef } from 'react'
import { dist } from '../app/format'
import { lab } from '../app/lab'
import { setUI, ui, useUI } from '../app/store'
import type { LabelInfo } from '../render/engine'

/** 画布：鼠标、触屏和键盘输入，以及天体名称标注 */
export function Viewport({ lift }: { lift: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null), lay = useRef<HTMLDivElement>(null), tool = useUI(s => s.tool)
  useEffect(() => {
    const c = cv.current!, L = lay.current!, pool = new Map<number, HTMLDivElement>(), width = new Map<string, number>(), m = document.createElement('canvas').getContext('2d')!; m.font = '12px sans-serif'
    lab.onLabels = (ls: LabelInfo[]) => {
      const s = ui(), used: [number, number, number, number][] = [], seen = new Set<number>()
      if (s.hideUI || (!s.view.labels && !s.selected)) { L.style.display = 'none'; return } L.style.display = ''
      const rank = (l: LabelInfo) => (l.sel ? 0 : l.id === lab.engine.hover ? 1 : l.major ? 2 : 3)
      for (const l of [...ls].sort((a, b) => rank(a) - rank(b) || b.r - a.r)) {
        if (!l.show || (!s.view.labels && !l.sel) || (l.r > 220 && !l.sel) || pool.size > 200) continue
        let w = width.get(l.name); if (w === undefined) { w = m.measureText(l.name).width; width.set(l.name, w) }
        const off = Math.min(l.r * 0.72, 260) + 6, x = l.x + off, y = Math.max(8, l.y - off * 0.7 - 14)
        if (!l.sel && used.some(u => x < u[2] && x + w > u[0] && y < u[3] && y + 16 > u[1])) continue
        used.push([x - 4, y - 2, x + w + 6, y + 17]); seen.add(l.id)
        let d = pool.get(l.id); if (!d) { d = document.createElement('div'); d.className = 'lab'; L.append(d); pool.set(l.id, d) }
        let t = l.name; if (s.view.distances) { const p = s.selected && s.selected !== l.id ? s.selected : 0, a = p && lab.engine.pos(p), b = p && lab.engine.pos(l.id); if (a && b) t += `  ${dist(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))}` }
        if (d.textContent !== t) d.textContent = t; d.className = l.sel ? 'lab sel' : 'lab'; d.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; d.style.opacity = l.major || l.sel ? '1' : '.62'
      }
      for (const [id, d] of pool) if (!seen.has(id)) { d.remove(); pool.delete(id) }
    }
    // —— 指针 ——
    const Y = (e: MouseEvent) => e.clientY - c.getBoundingClientRect().top
    const pts = new Map<number, { x: number; y: number }>(); let moved = 0, pinch = 0, mode: 'cam' | 'place' | 'grab' = 'cam', lastTap = 0, lastId = 0
    const down = (e: PointerEvent) => {
      (document.activeElement as HTMLElement | null)?.blur?.(); lab.tourHold(); c.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: Y(e) }); moved = 0
      const t = ui().tool
      if (pts.size === 2) { if (mode === 'place') { lab.place.at = null; lab.engine.ghost = [] } mode = 'cam'; const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); return }
      mode = 'cam'
      if (e.button === 0 && t === 'place') { mode = 'place'; lab.placeAt(e.clientX, Y(e)) }
      else if (e.button === 0 && t === 'throw') { const id = lab.engine.pick(e.clientX, Y(e), 26); if (id) { mode = 'grab'; lab.grabStart(id, e.clientX, Y(e)) } }
    }
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId)
      if (!p) { const s = ui(); if (s.mode === 'system') { const h = lab.engine?.pick(e.clientX, Y(e)) ?? 0; if (lab.engine) lab.engine.hover = h; c.style.cursor = s.tool === 'place' ? 'crosshair' : h ? 'pointer' : s.tool === 'throw' ? 'grab' : '' } if (s.tool === 'place' && !lab.place.drag) lab.placeAt(e.clientX, Y(e)); return }
      const dx = e.clientX - p.x, dy = Y(e) - p.y; p.x = e.clientX; p.y = Y(e); moved += Math.abs(dx) + Math.abs(dy)
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch > 0 && d > 0) lab.engine.rig.zoom(pinch / d); pinch = d; lab.engine.rig.rotate(dx * 0.4, dy * 0.4); return }
      if (mode === 'place') { if (moved > 8) lab.placeDrag(e.clientX, Y(e)) } else if (mode === 'grab') lab.grabMove(e.clientX, Y(e))
      else if (moved > 3) lab.engine.rig.rotate(dx, dy)
    }
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return
      if (pts.size) { pinch = 0; moved = 99; return }
      if (mode === 'place') { mode = 'cam'; if (e.type === 'pointerup' && lab.place.at) lab.commitPlace(e.shiftKey); return }
      if (mode === 'grab') { mode = 'cam'; lab.grabEnd(); setUI({ tool: 'select' }); return }
      if (moved < 6 && e.type === 'pointerup' && e.button === 0 && ui().mode === 'system') {
        const id = lab.engine.pick(e.clientX, Y(e), e.pointerType === 'touch' ? 28 : 16), n = performance.now()
        if (id && id === lastId && n - lastTap < 380) lab.focus(id); else if (id !== ui().selected) lab.select(id); else if (id) setUI({ inspector: true })
        lastTap = n; lastId = id
      }
    }
    const wheel = (e: WheelEvent) => { e.preventDefault(); lab.engine.rig.zoom(Math.exp(Math.max(-1.2, Math.min(1.2, e.deltaY * (e.deltaMode ? 0.05 : 0.0016))))) }
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('wheel', wheel, { passive: false }); c.addEventListener('contextmenu', e => e.preventDefault())
    // —— 键盘 ——
    const kd = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (/INPUT|TEXTAREA|SELECT/.test(t.tagName) && (t as HTMLInputElement).type !== 'range') return
      const k = e.key.toLowerCase(), rig = lab.engine?.rig; if (!rig) return
      if (e.ctrlKey || e.metaKey) { if (k === 'z' || k === 'y') { e.preventDefault(); void (k === 'y' || e.shiftKey ? lab.redo() : lab.undo()) } return }
      rig.keys.add(k); const fly = ['free', 'travel', 'surface'].includes(rig.mode)
      if (k === ' ') { e.preventDefault(); t.blur?.(); lab.togglePause() } else if (k === 'h') setUI({ hideUI: !ui().hideUI }); else if (k === '.') lab.step()
      else if (k === 'escape') { if (ui().tool === 'place') lab.stopPlacing(); else if (ui().hideUI) setUI({ hideUI: false }); else if (ui().replay.on) lab.exitReplay(); else if (ui().tool !== 'select') setUI({ tool: 'select' }); else if (ui().tour) lab.exitTour(); else { setUI({ panel: null }); lab.select(0) } }
      else if (k === 'delete' && ui().selected) lab.remove(ui().selected); else if (k === 'f' && ui().selected) lab.focus(ui().selected)
      else if (!fly && k === 'o') lab.patchView({ orbits: !ui().view.orbits }); else if (!fly && k === 't') lab.patchView({ trails: !ui().view.trails }); else if (!fly && k === 'l') lab.patchView({ labels: !ui().view.labels })
    }
    const ku = (e: KeyboardEvent) => lab.engine?.rig.keys.delete(e.key.toLowerCase()), clr = () => lab.engine?.rig.keys.clear()
    addEventListener('keydown', kd); addEventListener('keyup', ku); addEventListener('blur', clr)
    return () => { removeEventListener('keydown', kd); removeEventListener('keyup', ku); removeEventListener('blur', clr) }
  }, [])
  // 手机上打开底部面板时整体上移画面，让目标天体不被遮住
  return <div className={`fixed inset-0 transition-transform duration-300 ${lift ? 'max-md:-translate-y-[24vh]' : ''}`}><canvas id="view" ref={cv} className={`absolute inset-0 touch-none ${tool === 'place' ? 'cursor-crosshair' : ''}`} /><div ref={lay} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden /></div>
}
