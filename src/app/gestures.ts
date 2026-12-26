/** 手势识别：MediaPipe 只负责给出 21 个关键点，分类与防误触逻辑在本文件，可脱离摄像头测试 */
export interface P3 { x: number; y: number; z: number }
export interface Hand { pts: P3[]; score: number; side: string }
export type Pose = 'open' | 'point' | 'pinch' | 'fist' | 'victory' | 'none'
export type Action =
  | { t: 'cursor'; x: number; y: number } | { t: 'hover'; x: number; y: number } | { t: 'select'; x: number; y: number }
  | { t: 'grab'; x: number; y: number } | { t: 'drag'; x: number; y: number } | { t: 'release' }
  | { t: 'zoom'; f: number } | { t: 'rotate'; dx: number; dy: number } | { t: 'pause' } | { t: 'spawn' } | { t: 'lost' }

/** 1€ 滤波：静止时强平滑，快速移动时低延迟 */
export class OneEuro {
  private x: number | null = null; private dx = 0; private t = 0
  constructor(private min = 1.1, private beta = 0.02, private dc = 1) {}
  next(v: number, t: number): number {
    if (this.x === null) { this.x = v; this.t = t; return v }
    const dt = Math.max(1e-3, (t - this.t) / 1000), a = (fc: number) => { const r = 2 * Math.PI * fc * dt; return r / (r + 1) }
    this.dx += a(this.dc) * ((v - this.x) / dt - this.dx); this.x += a(this.min + this.beta * Math.abs(this.dx)) * (v - this.x); this.t = t; return this.x
  }
  reset() { this.x = null; this.dx = 0 }
}
const d = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.6)
/** 单帧姿态：以手掌宽度归一，和手离镜头远近无关。aspect 为画面宽高比 */
export function classify(raw: P3[], aspect = 4 / 3, pinched = false): Pose {
  const h = raw.map(p => ({ x: p.x * aspect, y: p.y, z: p.z * aspect })), S = d(h[0], h[9]) + 1e-6, w = h[0]
  const ext = [[8, 6], [12, 10], [16, 14], [20, 18]].map(([a, b]) => d(h[a], w) > d(h[b], w) * 1.12), n = ext.filter(Boolean).length, pinch = d(h[4], h[8]) / S
  // 捏合带滞回；握拳时拇指食指也靠近，需要食指尖离开掌心
  const tipOut = d(h[8], h[0]) / S
  if (pinch < (pinched ? 0.42 : 0.27) && tipOut > 1.02) return 'pinch'
  if (n === 0) return 'fist'
  if (n === 4) return 'open'
  if (ext[0] && ext[1] && !ext[2] && !ext[3]) return 'victory'
  if (ext[0] && n === 1) return 'point'
  return 'none'
}
export const POSE_NAME: Record<Pose, string> = { open: '张开手掌', point: '食指指向', pinch: '捏合', fist: '握拳', victory: '剪刀手', none: '未识别' }

interface Track { pose: Pose; cand: Pose; n: number; fx: OneEuro; fy: OneEuro; x: number; y: number; since: number }
const mk = (): Track => ({ pose: 'none', cand: 'none', n: 0, fx: new OneEuro(), fy: new OneEuro(), x: 0.5, y: 0.5, since: 0 })
/** 把逐帧姿态变成动作：需连续数帧一致才切换，触发类动作要保持并有冷却时间 */
export class GestureMachine {
  tracks = [mk(), mk()]
  private seen = 0; private grabbing = false; private cool = 0; private hold: { pose: Pose; t: number; done: boolean } = { pose: 'none', t: 0, done: false }
  private two: { d: number; x: number; y: number; since: number } | null = null; private dwell = { x: 0, y: 0, t: 0, done: false }
  minScore = 0.65
  /** 输入归一化坐标（已镜像），输出动作列表；坐标为 0–1 屏幕比例 */
  update(hands: Hand[], t: number, aspect = 4 / 3): Action[] {
    const out: Action[] = [], H = hands.filter(h => h.score >= this.minScore).sort((a, b) => a.side.localeCompare(b.side)).slice(0, 2)
    if (!H.length) { if (this.seen && t - this.seen > 350) { if (this.grabbing) { this.grabbing = false; out.push({ t: 'release' }) } this.tracks.forEach(k => { k.fx.reset(); k.fy.reset(); k.pose = k.cand = 'none' }); this.seen = 0; this.two = null; out.push({ t: 'lost' }) } return out }
    this.seen = t
    H.forEach((h, i) => {
      const k = this.tracks[i], p = classify(h.pts, aspect, k.pose === 'pinch'); if (p === k.cand) k.n++; else { k.cand = p; k.n = 1 }
      if (k.n >= (p === 'pinch' || k.pose === 'pinch' ? 2 : 4) && k.pose !== p) { k.pose = p; k.since = t }
      const q = k.pose === 'pinch' ? { x: (h.pts[4].x + h.pts[8].x) / 2, y: (h.pts[4].y + h.pts[8].y) / 2 } : k.pose === 'point' ? h.pts[8] : h.pts[9]
      k.x = k.fx.next(q.x, t); k.y = k.fy.next(q.y, t)
    })
    const [A, B] = this.tracks
    if (H.length === 2) {
      if (this.grabbing) { this.grabbing = false; out.push({ t: 'release' }) }
      const ok = (p: Pose) => p === 'open' || p === 'pinch' || p === 'point'
      if (ok(A.pose) && ok(B.pose)) {
        const dd = Math.hypot((A.x - B.x) * aspect, A.y - B.y), cx = (A.x + B.x) / 2, cy = (A.y + B.y) / 2
        if (!this.two) this.two = { d: dd, x: cx, y: cy, since: t }
        else if (t - this.two.since > 180) { const f = this.two.d / Math.max(dd, 0.02); if (Math.abs(Math.log(f)) > 0.004) out.push({ t: 'zoom', f: f ** 1.6 }); const dx = cx - this.two.x, dy = cy - this.two.y; if (Math.hypot(dx, dy) > 0.0015) out.push({ t: 'rotate', dx, dy }); this.two.d = dd; this.two.x = cx; this.two.y = cy } else { this.two.d = dd; this.two.x = cx; this.two.y = cy }
      } else this.two = null
      this.hold = { pose: 'none', t, done: false }; return out
    }
    if (this.two) { this.two = null; this.cool = t + 500 }
    if (t < this.cool && !this.grabbing) return out
    const x = Math.min(1, Math.max(0, (A.x - 0.12) / 0.76)), y = Math.min(1, Math.max(0, (A.y - 0.12) / 0.72))
    if (A.pose === 'pinch') { out.push(this.grabbing ? { t: 'drag', x, y } : { t: 'grab', x, y }); this.grabbing = true }
    else if (this.grabbing) { this.grabbing = false; this.cool = t + 350; out.push({ t: 'release' }) }
    else if (A.pose === 'point') out.push({ t: 'cursor', x, y })
    else if (A.pose === 'open') {
      out.push({ t: 'hover', x, y }); const w = this.dwell
      if (Math.hypot(w.x - x, w.y - y) > 0.035) this.dwell = { x, y, t, done: false }; else if (!w.done && t - w.t > 700) { w.done = true; out.push({ t: 'select', x, y }) }
    }
    if (A.pose !== this.hold.pose) this.hold = { pose: A.pose, t, done: false }
    const need = A.pose === 'fist' ? 450 : A.pose === 'victory' ? 800 : Infinity
    if (!this.hold.done && t - this.hold.t > need) { this.hold.done = true; this.cool = t + 700; out.push(A.pose === 'fist' ? { t: 'pause' } : { t: 'spawn' }) }
    return out
  }
}

/** 摄像头会话。只有用户点击开启后才会请求权限；画面只在本机内存中处理 */
export class HandCamera {
  private stream: MediaStream | null = null; private lm: { detectForVideo(v: HTMLVideoElement, t: number): { landmarks: P3[][]; handedness: { score: number; categoryName: string }[][] }; close(): void } | null = null
  private raf = 0; private lastT = -1; machine = new GestureMachine(); video = document.createElement('video')
  onAction: (a: Action) => void = () => {}; onHands: (h: Hand[], poses: Pose[]) => void = () => {}
  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持摄像头')
    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false })
    try {
      const { HandLandmarker } = await import('@mediapipe/tasks-vision'), base = new URL('./mediapipe/', document.baseURI).href
      const fs = { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath: base + 'vision_wasm_internal.wasm' }
      const make = (delegate: 'GPU' | 'CPU') => HandLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: base + 'hand_landmarker.task', delegate }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.6 })
      this.lm = await make('GPU').catch(() => make('CPU'))
      const v = this.video; v.srcObject = this.stream; v.muted = true; v.playsInline = true; await v.play(); this.machine = new GestureMachine(); this.tick()
    } catch (e) { this.stop(); throw e }
  }
  private tick = () => {
    if (!this.stream || !this.lm) return; const v = this.video
    if (v.readyState >= 2 && v.currentTime !== this.lastT) {
      this.lastT = v.currentTime; const t = performance.now(), r = this.lm.detectForVideo(v, t), hands: Hand[] = r.landmarks.map((l, i) => ({ pts: l.map(p => ({ x: 1 - p.x, y: p.y, z: p.z })), score: r.handedness[i]?.[0]?.score ?? 0, side: r.handedness[i]?.[0]?.categoryName ?? '' }))
      for (const a of this.machine.update(hands, t, v.videoWidth / v.videoHeight)) this.onAction(a); this.onHands(hands, this.machine.tracks.map(k => k.pose))
    }
    this.raf = requestAnimationFrame(this.tick)
  }
  stop() { cancelAnimationFrame(this.raf); this.stream?.getTracks().forEach(t => t.stop()); this.stream = null; this.lm?.close(); this.lm = null; this.video.srcObject = null }
}
export const BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]]
