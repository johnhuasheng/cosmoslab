// 仅供开发时自动截图检查渲染，不参与正式构建
import { Engine } from './render/engine'
import { Simulation } from './physics/simulation'
import { buildSolarSystem } from './data/solarSystem'
import { physClass } from './data/types'
import { STRIDE } from './physics/protocol'
import { GALAXY_SCENES } from './render/galaxy'
import * as T from 'three'
const e = new Engine(document.getElementById('c') as HTMLCanvasElement, 'low')
const w = window as unknown as Record<string, unknown>
const sim = new Simulation()
const frame = (anchor = 0) => { sim.sync(); const n = sim.n, st = new Float64Array(n * STRIDE); sim.bodies.forEach((b, i) => st.set([b.x, b.y, b.z, b.vx, b.vy, b.vz, 0, 0, 0, b.m, b.r], i * STRIDE)); let p = null; const a = sim.bodies.find(b => b.id === anchor); if (sim.pn) { p = new Float32Array(sim.pn * 3); sim.particlePositions(p, a?.x ?? 0, a?.y ?? 0, a?.z ?? 0) } return { time: sim.time, ids: Int32Array.from(sim.bodies.map(b => b.id)), frag: Uint8Array.from(sim.bodies.map(b => (b.cls === 'fragment' ? 1 : 0))), state: st, p, pk: sim.P?.kind.slice(0, sim.pn) ?? null, anchor: [a?.x ?? 0, a?.y ?? 0, a?.z ?? 0] as [number, number, number] } }
Object.assign(w, { e, sim, frame, T, GALAXY_SCENES, buildSolarSystem, physClass })
w.boot = async (W: number, H: number) => {
  e.dynamicRes = false; e.resize(W, H); await e.init()
  const s = buildSolarSystem(Date.UTC(2026, 5, 21, 4)); sim.load(s.bodies.map(b => ({ id: b.id, cls: physClass(b.type), m: b.m, r: b.r, x: b.pos[0], y: b.pos[1], z: b.pos[2], vx: b.vel[0], vy: b.vel[1], vz: b.vel[2] })))
  e.setDefs(new Map(s.bodies.map(b => [b.id, b])), true); e.setFrame(frame())
}
w.settle = async (n = 3) => { for (let i = 0; i < 400; i++) { e.render(0.05); if (!e.lib.busy && i >= n) { await new Promise(r => setTimeout(r, 30)); if (!e.lib.busy) break } await new Promise(r => setTimeout(r, e.lib.loading ? 40 : 0)) } e.render(0.05); e.render(3) }

// 以太阳方位为基准取景：phase=0 为满相，±PI 为背光
w.look = async (id: number, k: number, phase: number, pitch = 0.2, extra: Record<string, unknown> = {}) => { const s = e.pos(1) ?? [0, 0, 0], p = e.pos(id)!; e.rig.flyTo(id, k, { instant: true, yaw: Math.atan2(s[1] - p[1], s[0] - p[0]) + phase, pitch, ...extra }); await (w.settle as () => Promise<void>)() }
