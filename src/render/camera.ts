import * as THREE from 'three'
import { mulberry } from '../physics/collision'

export type D3 = [number, number, number]
export type CamMode = 'orbit' | 'free' | 'travel' | 'cinema' | 'surface' | 'dual' | 'top' | 'chase' | 'keys'
export interface World { pos(id: number): D3 | null; radius(id: number): number; axis(id: number): D3; bodyDir(id: number, lat: number, lon: number): D3; interesting(): number[]; /** 星云内部没有天体可参照，用它的尺度决定飞行速度 */ cloud?(): number }
export interface CamKey { target: number; off: D3; q: [number, number, number, number]; fov: number; dur: number }

const sub = (a: D3, b: D3): D3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a: D3, b: D3): D3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a: D3, k: number): D3 => [a[0] * k, a[1] * k, a[2] * k], len = (a: D3) => Math.hypot(a[0], a[1], a[2])
const nrm = (a: D3): D3 => mul(a, 1 / (len(a) || 1)), cross = (a: D3, b: D3): D3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
const M = new THREE.Matrix4(), Q1 = new THREE.Quaternion()

/** 由前向与上方向构造相机四元数（-Z 为前） */
export function lookQuat(f: D3, up: D3, out = new THREE.Quaternion()) {
  let r = cross(f, up); if (len(r) < 1e-6 * len(f)) r = cross(f, [1, 0, 0]); r = nrm(r)
  const n = nrm(f), u = cross(r, n)
  M.set(r[0], u[0], -n[0], 0, r[1], u[1], -n[1], 0, r[2], u[2], -n[2], 0, 0, 0, 0, 1)
  return out.setFromRotationMatrix(M)
}
/** 跨越多个数量级的行程进度：起步与到达都按对数尺度，途中加速 */
function travel(s: number, D: number, da: number, db: number) {
  const la = Math.min(24, Math.max(0.5, Math.log(D / Math.max(da, D * 1e-9) + 1))), lb = Math.min(24, Math.max(0.5, Math.log(D / Math.max(db, D * 1e-9) + 1)))
  const m = la / (la + lb)
  return s < m ? 0.5 * Math.expm1((la * s) / m) / Math.expm1(la) : 1 - 0.5 * Math.expm1((lb * (1 - s)) / (1 - m)) / Math.expm1(lb)
}

/** 相机：位置以米为单位的双精度坐标。渲染时一切都减去它（浮动原点） */
export class CameraRig {
  pos: D3 = [0, -3e11, 1.4e11]
  q = new THREE.Quaternion()
  fov = 42
  mode: CamMode = 'orbit'
  target = 1
  second = 0
  yaw = -1.2; pitch = 0.42; dist = 3e11
  private gy = -1.2; private gp = 0.42; private gd = 3e11
  autoRotate = 0
  speed = 1
  throttle = 0
  shake = 0
  keys = new Set<string>()
  // 表面模式
  lat = 0.35; lon = 0; alt = 0.035
  private vy = 0; private vp = 0
  private off: D3 = [0, 0, 0]
  private fromOff: D3 | null = null; private fromQ = new THREE.Quaternion(); private ft = 1; private fT = 2.4; private fromD = 1
  private tilt: D3 = [0, 0, 1]
  // 关键帧与自动运镜
  frames: CamKey[] = []
  playT = -1
  loop = false
  onKeysEnd: () => void = () => {}
  private shot: { id: number; t: number; T: number; y0: number; y1: number; p0: number; p1: number; d0: number; d1: number; side: number } | null = null
  private rng = mulberry(99)
  fade = 1
  /** 摄影参数推导用：到目标表面的距离 */
  focusDist = 1

  constructor(private w: World) {}

  private begin(T = 2.4, prevD?: number) {
    const p = this.w.pos(this.target); if (!p) return
    this.fromOff = sub(this.pos, p); this.fromQ.copy(this.q); this.ft = 0; this.fT = T; this.fromD = prevD ?? Math.max(this.dist * 0.5, 1)
  }
  /** 设定目标并平滑飞过去；k 为半径倍数 */
  flyTo(id: number, k?: number, opts: { yaw?: number; pitch?: number; instant?: boolean; mode?: CamMode; dist?: number; T?: number } = {}) {
    const p = this.w.pos(id); if (!p) return
    const prev = this.w.pos(this.target), pd = prev ? Math.max(len(sub(this.pos, prev)) - this.w.radius(this.target), 1) : 1
    this.target = id; this.mode = opts.mode ?? (this.mode === 'free' || this.mode === 'travel' || this.mode === 'surface' || this.mode === 'keys' || this.mode === 'cinema' ? 'orbit' : this.mode)
    this.gd = opts.dist ?? this.w.radius(id) * (k ?? 4.2)
    if (opts.yaw !== undefined) this.gy = opts.yaw
    if (opts.pitch !== undefined) this.gp = opts.pitch
    this.yaw = this.gy; this.pitch = this.gp; this.dist = this.gd
    if (opts.instant) { this.fromOff = null; this.ft = 1 } else this.begin(opts.T ?? 2.8, pd)
  }
  setMode(m: CamMode) {
    if (m === this.mode) return
    const old = this.mode, p = this.w.pos(this.target)
    this.mode = m; this.playT = -1; this.shot = null; this.fade = 1; this.throttle = 0
    if (m === 'orbit' && p) { this.syncFromPose(); this.begin(1.4) }
    if (m === 'free' || m === 'travel') { if (p) this.off = sub(this.pos, p); const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.q); this.vy = Math.atan2(f.y, f.x); this.vp = Math.asin(Math.max(-1, Math.min(1, f.z))) }
    if (m === 'surface') { this.vy = 0; this.vp = -0.05; this.begin(2.8) }
    if (m === 'top') { this.gp = 1.5; this.gd = Math.max(this.gd, 1); this.begin(2) }
    if (m === 'dual' || m === 'chase') this.begin(2)
    if (m === 'cinema') this.nextShot()
    void old
  }
  private syncFromPose() {
    const p = this.w.pos(this.target); if (!p) return
    const d = sub(this.pos, p), l = len(d); this.gd = this.dist = Math.max(l, this.w.radius(this.target) * 1.02)
    this.gp = this.pitch = Math.asin(Math.max(-1, Math.min(1, d[2] / l))); this.gy = this.yaw = Math.atan2(d[1], d[0])
  }
  rotate(dx: number, dy: number) {
    if (this.mode === 'free' || this.mode === 'travel' || this.mode === 'surface') { const k = (this.fov * Math.PI) / 180 * 0.0014; this.vy += dx * k; this.vp = Math.max(-1.55, Math.min(1.55, this.vp + dy * k)); return }
    if (this.mode === 'cinema' || this.mode === 'keys') return
    const R = this.w.radius(this.target), k = 0.0052 * Math.min(1, Math.max(0.06, (this.gd - R) / R * 0.55))
    this.gy -= dx * k; this.gp = Math.max(-1.552, Math.min(1.552, this.gp + dy * k))
  }
  zoom(f: number) {
    if (this.mode === 'surface') { this.alt = Math.max(0.004, Math.min(1.5, this.alt * f)); return }
    if (this.mode === 'free' || this.mode === 'travel') { this.speed = Math.max(0.02, Math.min(50, this.speed / f)); return }
    const R = this.w.radius(this.target), min = R * 1.004
    this.gd = Math.min(this.w.cloud?.() ? 4e17 : 3e16, Math.max(min, R + (this.gd - R) * f))
  }
  setDist(d: number) { this.gd = this.dist = d }
  get goalDist() { return this.gd }

  private nextShot() {
    const ids = this.w.interesting(); if (!ids.length) return
    let id = ids[Math.floor(this.rng() * ids.length)]; if (this.shot && ids.length > 1) while (id === this.shot.id) id = ids[Math.floor(this.rng() * ids.length)]
    const r = this.rng, close = r() < 0.45, y = r() * 6.28, sw = (r() < 0.5 ? -1 : 1) * (0.25 + 0.5 * r())
    this.target = id
    this.shot = { id, t: 0, T: 10 + r() * 5, y0: y, y1: y + sw, p0: (r() - 0.35) * 0.7, p1: (r() - 0.35) * 0.7, d0: close ? 1.7 + r() : 4 + r() * 4, d1: close ? 2.4 + r() * 1.5 : 2.6 + r() * 2, side: (r() - 0.5) * 0.9 }
  }
  capture(dur = 5): CamKey | null { const p = this.w.pos(this.target); if (!p) return null; return { target: this.target, off: sub(this.pos, p), q: this.q.toArray() as [number, number, number, number], fov: this.fov, dur } }
  play() { if (this.frames.length > 1) { this.mode = 'keys'; this.playT = 0 } }
  get playDuration() { return this.frames.slice(0, -1).reduce((a, k) => a + k.dur, 0) }

  update(dt: number) {
    const w = this.w; let tp = w.pos(this.target)
    if (!tp) { const n = w.interesting()[0]; if (n === undefined) return; this.target = n; tp = w.pos(n)!; if (this.mode !== 'cinema') this.begin(2) }
    const R = w.radius(this.target), sm = 1 - Math.exp(-dt * 9)
    let goal: D3, gq = Q1, fov = this.fov
    if (this.autoRotate && this.mode === 'orbit') this.gy += this.autoRotate * dt
    if (this.mode === 'free' || this.mode === 'travel') {
      const f: D3 = [Math.cos(this.vp) * Math.cos(this.vy), Math.cos(this.vp) * Math.sin(this.vy), Math.sin(this.vp)], r = nrm(cross(f, [0, 0, 1])), up = cross(r, f)
      // 速度随最近天体的距离缩放，跨越行星到星际尺度
      let near = Infinity; for (const id of w.interesting()) { const p = w.pos(id); if (p) near = Math.min(near, Math.max(len(sub(this.pos, p)) - w.radius(id), w.radius(id) * 0.02)) }
      const k = this.keys, cl = w.cloud?.() ?? 0, v = (cl ? Math.min(near, cl * 0.12) : Math.min(near, 1e13)) * 0.9 * this.speed * (k.has('shift') ? 4 : 1)
      if (this.mode === 'travel') { this.throttle = Math.max(-0.3, Math.min(1, this.throttle + ((k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0)) * dt * 0.6)) }
      const fw = this.mode === 'travel' ? this.throttle : (k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0), sd = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0), vt = (k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0)
      this.off = add(this.off, add(add(mul(f, fw * v * dt), mul(r, sd * v * dt)), mul(up, vt * v * dt)))
      const l = len(this.off); if (l < R * 1.004) this.off = mul(this.off, (R * 1.004) / l)
      goal = add(tp, this.off); gq = lookQuat(f, [0, 0, 1], Q1)
      if (this.mode === 'travel') gq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -sd * 0.12))
      this.pos = goal; this.q.slerp(gq, sm); this.focusDist = near; return
    }
    if (this.mode === 'keys' && this.playT >= 0 && this.frames.length > 1) {
      let t = this.playT, i = 0; while (i < this.frames.length - 2 && t > this.frames[i].dur) { t -= this.frames[i].dur; i++ }
      const a = this.frames[i], b = this.frames[i + 1], pa = w.pos(a.target), pb = w.pos(b.target); const s = Math.min(1, t / a.dur), e = ease(s)
      if (pa && pb) { const A = add(pa, a.off), B = add(pb, b.off), D = len(sub(B, A)), g = D > 6 * Math.max(len(a.off), len(b.off)) ? travel(e, D, len(a.off), len(b.off)) : e
        if (D <= 6 * Math.max(len(a.off), len(b.off)) && a.target === b.target) { const la = len(a.off), lb = len(b.off), m = add(mul(nrm(a.off), 1 - e), mul(nrm(b.off), e)); this.pos = add(pa, mul(nrm(m), la * Math.pow(lb / la, e))) } else this.pos = add(A, mul(sub(B, A), g)) }
      this.q.fromArray(a.q).slerp(new THREE.Quaternion().fromArray(b.q), e); this.fov = a.fov + (b.fov - a.fov) * e
      this.target = s < 0.5 ? a.target : b.target; this.playT += dt
      if (this.playT > this.playDuration) { if (this.loop) this.playT = 0; else { this.playT = -1; this.mode = 'orbit'; this.syncFromPose(); this.onKeysEnd() } }
      const p = w.pos(this.target); if (p) this.focusDist = Math.max(1, len(sub(this.pos, p)) - w.radius(this.target)); return
    }
    if (this.mode === 'cinema') {
      if (!this.shot) this.nextShot(); const s = this.shot!; s.t += dt
      if (s.t > s.T) { this.nextShot() }
      const h = this.shot!, x = h.t / h.T, e = x * x * (3 - 2 * x), y = h.y0 + (h.y1 - h.y0) * x, p = h.p0 + (h.p1 - h.p0) * e, r = w.radius(h.id), c = w.pos(h.id) ?? tp
      const d = r * (h.d0 + (h.d1 - h.d0) * e), dir: D3 = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)]
      this.pos = add(c, mul(dir, d)); const rt = nrm(cross(mul(dir, -1), [0, 0, 1])); lookQuat(add(mul(dir, -d), mul(rt, h.side * r)), [0, 0, 1], this.q)
      this.fade = Math.min(1, h.t / 0.8, (h.T - h.t) / 0.8); this.focusDist = d - r; return
    }
    this.yaw += (this.gy - this.yaw) * sm; this.pitch += (this.gp - this.pitch) * sm; this.dist = Math.exp(Math.log(this.dist) + (Math.log(this.gd) - Math.log(this.dist)) * sm)
    if (this.mode === 'surface') {
      const n = w.bodyDir(this.target, this.lat, this.lon), ax = w.axis(this.target), e = nrm(cross(ax, n)), no = cross(n, e)
      const mv = R * this.alt * dt / R * 1.5, k = this.keys, sy = Math.sin(this.vy), cy = Math.cos(this.vy), fw = (k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0), sd = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0)
      this.lat = Math.max(-1.5, Math.min(1.5, this.lat + (fw * cy - sd * -sy * -1) * mv)); this.lon += (fw * sy * -1 + sd * cy) * mv / Math.max(0.1, Math.cos(this.lat))
      const hd = add(mul(no, cy), mul(e, -sy)), f = add(mul(hd, Math.cos(this.vp - 0.12)), mul(n, Math.sin(this.vp - 0.12)))
      goal = add(tp, mul(n, R * (1 + this.alt))); gq = lookQuat(f, n, Q1); this.focusDist = R * this.alt * 3
    } else if ((this.mode === 'dual' || this.mode === 'chase') && w.pos(this.second)) {
      const s = w.pos(this.second)!, d = sub(s, tp), D = len(d), R2 = w.radius(this.second), mid = add(tp, mul(d, 0.5))
      const span = Math.max(D + R + R2, (R + R2) * 1.2), dist = (span * 0.62) / Math.tan((fov * Math.PI) / 360) * (this.gd / (R * 4.2) > 0 ? 1 : 1)
      const side = nrm(cross(d, [0.12, 0.08, 1])), up = nrm(cross(side, d)), v = nrm(add(add(mul(side, Math.cos(this.yaw)), mul(up, 0.25 + Math.sin(this.pitch))), mul(nrm(d), Math.sin(this.yaw) * 0.8)))
      goal = add(mid, mul(v, dist)); gq = lookQuat(sub(mid, goal), [0, 0, 1], Q1); this.focusDist = dist
    } else {
      const dir: D3 = [Math.cos(this.pitch) * Math.cos(this.yaw), Math.cos(this.pitch) * Math.sin(this.yaw), Math.sin(this.pitch)]
      goal = add(tp, mul(dir, this.dist))
      const up: D3 = Math.abs(this.pitch) > 1.35 ? [-Math.cos(this.yaw) * Math.sign(this.pitch), -Math.sin(this.yaw) * Math.sign(this.pitch), 0.3] : [0, 0, 1]
      gq = lookQuat(mul(dir, -1), up, Q1); this.focusDist = Math.max(this.dist - R, R * 0.001)
    }
    if (this.fromOff && this.ft < 1) {
      this.ft = Math.min(1, this.ft + dt / this.fT); const e = ease(this.ft), go = sub(goal, tp), fo = this.fromOff, D = len(sub(go, fo))
      const g = D > 0 ? travel(e, D, this.fromD, Math.max(len(go) - R * 0.9, 1)) : 1
      let p: D3 = add(fo, mul(sub(go, fo), g)); const l = len(p), min = Math.min(R * 1.05, len(go)); if (l < min) p = mul(p, min / l)
      this.pos = add(tp, p)
      // 转向在行程前半段完成，途中始终看向目标
      const lq = lookQuat(mul(p, -1), [0, 0, 1]); this.q.copy(this.fromQ).slerp(lq, ease(Math.min(1, this.ft / 0.55))); if (this.ft > 0.55) this.q.slerp(gq, ease((this.ft - 0.55) / 0.45))
    } else { this.pos = goal; this.q.copy(gq) }
    void this.tilt
  }
  get moving() { return this.ft < 1 }
}
