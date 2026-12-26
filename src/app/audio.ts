/** 全部声音由 WebAudio 实时合成，不使用任何录音素材 */
export class Sound {
  private c: AudioContext | null = null
  private out!: GainNode; private music!: GainNode; private deep!: GainNode; private sun!: GainNode; private hole!: GainNode; private fx!: GainNode
  private noise!: AudioBuffer; private timer = 0; private chord = 0
  on = false; science = false; musicOn = true; volume = 0.6

  /** 浏览器要求由用户操作触发 */
  async enable(on: boolean) {
    this.on = on
    if (on && !this.c) this.build()
    if (!this.c) return
    if (on) await this.c.resume()
    this.out.gain.setTargetAtTime(on ? this.volume : 0, this.c.currentTime, 0.4)
  }
  setVolume(v: number) { this.volume = v; if (this.c && this.on) this.out.gain.setTargetAtTime(v, this.c.currentTime, 0.1) }
  private build() {
    const c = (this.c = new AudioContext()), g = (v: number, to: AudioNode) => { const n = c.createGain(); n.gain.value = v; n.connect(to); return n }
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -14; lim.connect(c.destination)
    this.out = g(0, lim)
    this.noise = c.createBuffer(1, c.sampleRate * 4, c.sampleRate)
    const d = this.noise.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) { b = b * 0.985 + (Math.random() * 2 - 1) * 0.12; d[i] = b }
    // 合成混响脉冲
    const rv = c.createConvolver(), ir = c.createBuffer(2, c.sampleRate * 5, c.sampleRate)
    for (let k = 0; k < 2; k++) { const x = ir.getChannelData(k); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / x.length, 3.2) }
    rv.buffer = ir; rv.connect(this.out)
    this.music = g(0, rv); this.deep = g(0, this.out); this.fx = g(0.9, this.out); g(0.35, rv).gain.value = 0.35; this.fx.connect(rv)
    this.sun = g(0, this.out); this.hole = g(0, this.out)
    // 深空低频
    for (const f of [36.7, 55.2, 55.5]) { const o = c.createOscillator(); o.frequency.value = f; o.connect(g(0.12, this.deep)); o.start() }
    // 太阳：低通噪声加缓慢起伏
    const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; n.connect(lp); lp.connect(this.sun); n.start()
    const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 0.13; lg.gain.value = 120; l.connect(lg); lg.connect(lp.frequency); l.start()
    // 黑洞：拍频低音
    for (const f of [27.5, 28.1, 41.3]) { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.connect(g(0.3, this.hole)); o.start() }
    this.timer = window.setInterval(() => this.pad(), 9000); this.pad()
  }
  /** 环境音乐：缓慢变化的五度叠置和弦 */
  private pad() {
    const c = this.c; if (!c || !this.on || !this.musicOn || this.science) return
    const roots = [110, 98, 130.81, 87.31, 73.42], r = roots[this.chord++ % roots.length], t = c.currentTime + 0.1
    for (const [i, k] of [1, 1.5, 2, 2.25, 3, 3.75].entries()) {
      if (i > 2 && Math.random() < 0.35) continue
      const o = c.createOscillator(), e = c.createGain(), at = t + Math.random() * 2.5, amp = 0.05 / (1 + i * 0.5)
      o.type = i % 2 ? 'sine' : 'triangle'; o.frequency.value = r * k; o.detune.value = (Math.random() - 0.5) * 9
      e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(amp, at + 4); e.gain.linearRampToValueAtTime(0, at + 12.5); o.connect(e); e.connect(this.music); o.start(at); o.stop(at + 13)
    }
  }
  /** 每帧由画面状态驱动：靠近恒星、黑洞时相应声音变强 */
  update(starNear: number, holeNear: number) {
    const c = this.c; if (!c || !this.on) return
    const q = this.science ? 0 : 1, set = (g: GainNode, v: number) => g.gain.setTargetAtTime(v, c.currentTime, 0.6)
    set(this.music, this.musicOn ? 0.55 * q : 0); set(this.deep, 0.35 * q); set(this.sun, starNear * 0.5 * q); set(this.hole, holeNear * 0.5 * q)
  }
  impact(size: number) {
    const c = this.c; if (!c || !this.on || this.science) return
    const t = c.currentTime, s = Math.min(1, Math.max(0.15, size)), o = c.createOscillator(), e = c.createGain()
    o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(24, t + 1.6); e.gain.setValueAtTime(0.9 * s, t); e.gain.exponentialRampToValueAtTime(0.001, t + 3.2); o.connect(e); e.connect(this.fx); o.start(t); o.stop(t + 3.3)
    const n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); n.buffer = this.noise; f.type = 'lowpass'; f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(70, t + 3.5); g.gain.setValueAtTime(1.4 * s, t); g.gain.exponentialRampToValueAtTime(0.001, t + 4.5); n.connect(f); f.connect(g); g.connect(this.fx); n.start(t); n.stop(t + 4.6)
  }
  private blip(f0: number, f1: number, d: number, v: number) { const c = this.c; if (!c || !this.on) return; const t = c.currentTime, o = c.createOscillator(), e = c.createGain(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d); e.gain.setValueAtTime(v, t); e.gain.exponentialRampToValueAtTime(0.0005, t + d); o.connect(e); e.connect(this.out); o.start(t); o.stop(t + d + 0.02) }
  click() { this.blip(880, 620, 0.06, 0.05) }
  place() { this.blip(330, 660, 0.22, 0.09) }
  rate(up: boolean) { this.blip(up ? 220 : 440, up ? 440 : 220, 0.28, 0.06) }
  dispose() { clearInterval(this.timer); void this.c?.close(); this.c = null }
}
export const sound = new Sound()
