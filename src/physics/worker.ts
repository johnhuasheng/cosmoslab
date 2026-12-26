import { Simulation } from './simulation'
import { STRIDE, type Frame, type FromWorker, type FullState, type ToWorker } from './protocol'

const sim = new Simulation()
const post = (m: FromWorker, tr: Transferable[] = []) => (self as unknown as Worker).postMessage(m, tr)

function snapshot(anchorId: number): Frame {
  sim.sync()
  const n = sim.n, ids = new Int32Array(n), frag = new Uint8Array(n), state = new Float64Array(n * STRIDE)
  let ax = 0, ay = 0, az = 0
  sim.bodies.forEach((b, i) => {
    ids[i] = b.id; frag[i] = b.cls === 'fragment' ? 1 : 0
    state.set([b.x, b.y, b.z, b.vx, b.vy, b.vz, sim.A[i * 3], sim.A[i * 3 + 1], sim.A[i * 3 + 2], b.m, b.r], i * STRIDE)
    if (b.id === anchorId) { ax = b.x; ay = b.y; az = b.z }
  })
  let p: Float32Array | null = null, pk: Uint8Array | null = null
  if (sim.pn) { p = new Float32Array(sim.pn * 3); sim.particlePositions(p, ax, ay, az); pk = sim.P!.kind.slice(0, sim.pn) }
  return { time: sim.time, ids, frag, state, p, pk, anchor: [ax, ay, az], anchorId }
}
function full(): FullState {
  sim.sync()
  return { time: sim.time, bodies: sim.bodies.map(b => ({ ...b })), particles: sim.P && sim.pn ? { ...sim.P, s: sim.P.s.slice(0, sim.pn * 6), kind: sim.P.kind.slice(0, sim.pn) } : null, opt: { ...sim.opt } }
}
function sendFrame(anchorId: number, gen: number, achieved: number, asked: number, cost: number, key = false) {
  const frame = snapshot(anchorId), events = sim.events
  sim.events = []
  const tr: Transferable[] = [frame.ids.buffer, frame.frag.buffer, frame.state.buffer]
  if (frame.p) tr.push(frame.p.buffer, frame.pk!.buffer)
  post({ t: 'frame', frame, stats: sim.stats(), events, achieved, asked, cost, gen, key: key ? full() : undefined }, tr)
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data
  switch (m.t) {
    case 'load': sim.load(m.bodies, m.particles, m.opt, m.time ?? 0); if (m.forward) { sim.advance(m.forward, 4000); sim.events = [] } break
    case 'advance': { const t0 = performance.now(), got = m.dt > 0 ? sim.advance(m.dt, m.budget) : 0; sendFrame(m.anchorId, m.gen, got, m.dt, performance.now() - t0, m.key); break }
    case 'step': { const h = sim.chooseDt(); sim.step(h); sendFrame(m.anchorId, m.gen, h, h, 0); break }
    case 'add': sim.add(m.body); if (m.particles) sim.addParticles(m.particles); break
    case 'remove': sim.remove(m.id); break
    case 'edit': sim.edit(m.id, m.patch); break
    case 'opt': sim.setOptions(m.opt); break
    case 'state': post({ t: 'state', token: m.token, state: full() }); break
    case 'predict': {
      // 在副本上真实积分，得到包含所有天体引力的预测轨道
      const c = sim.clone()
      if (m.replaceId !== undefined) c.remove(m.replaceId)
      c.opt.eta = 0.05; c.opt.tidal = false; c.opt.gwBoost = 0
      // 周期远短于预测时长的卫星会拖慢计算：离新天体足够远时并入主星，只保留它的质量
      c.sync()
      for (const b of [...c.bodies]) {
        if (b.id === m.body.id) continue
        for (const p of c.bodies) {
          if (p === b || p.m <= b.m * 3) continue
          const d = Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z), T = 6.2832 * Math.sqrt(d ** 3 / (c.opt.G * p.m)), far = Math.hypot(m.body.x - b.x, m.body.y - b.y, m.body.z - b.z)
          if (T < m.horizon / 12 && far > 15 * d && d < 4e10) { p.m += b.m; c.bodies = c.bodies.filter(o => o !== b); break }
        }
      }
      c.add(m.body)
      const S = m.samples, path = new Float64Array(S * 3).fill(NaN), others = c.bodies.filter(b => b.id !== m.body.id && b.cls !== 'fragment').slice(0, 64)
      const ids = Int32Array.from(others.map(b => b.id)), paths = new Float64Array(S * 3 * ids.length).fill(NaN), times = new Float64Array(S)
      const t0 = performance.now(), start = c.time
      let end: 'ok' | 'impact' = 'ok', hitId = -1
      for (let k = 0; k < S; k++) {
        if (k) c.advance(start + (m.horizon * k) / (S - 1) - c.time, 40)
        c.sync(); times[k] = c.time
        const me = c.bodies.find(b => b.id === m.body.id)
        const hit = c.events.find(ev => ev.type === 'impact' && (ev.aId === m.body.id || ev.bId === m.body.id))
        if (!me || hit) { end = 'impact'; if (hit && hit.type === 'impact') hitId = hit.aId === m.body.id ? hit.bId : hit.aId; break }
        path.set([me.x, me.y, me.z], k * 3)
        for (let j = 0; j < ids.length; j++) { const o = c.bodies.find(b => b.id === ids[j]); if (o) paths.set([o.x, o.y, o.z], (j * S + k) * 3) }
        if (performance.now() - t0 > 160) break
      }
      post({ t: 'predict', token: m.token, path, ids, paths, times, end, hitId, dt: c.dt }, [path.buffer, ids.buffer, paths.buffer, times.buffer])
    }
  }
}
