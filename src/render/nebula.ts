import * as THREE from 'three'
import { Pass, u } from './gl'
import type { Quality } from './quality'
import { NEB_COMP, NEB_DENS, NEB_DETAIL, NEB_HIST, NEB_MARCH, NEB_SHADOW } from './shaders/nebula'

/** center、radius 为米；open 是空腔开口的方向；density 为消光强度 */
export interface NebulaDef { center: [number, number, number]; radius: number; seed: number; density: number; glow: number; open: [number, number, number] }
export interface NebulaStar { pos: THREE.Vector3; lum: number; color: THREE.Vector3 }

const vol = (n: number, wrap: THREE.Wrapping = THREE.ClampToEdgeWrapping) => { const t = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false, type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false }); t.texture.wrapS = t.texture.wrapT = t.texture.wrapR = wrap; return t }

export class NebulaView {
  def: NebulaDef | null = null
  private dens: THREE.WebGL3DRenderTarget | null = null; private shadow: THREE.WebGL3DRenderTarget | null = null; private detail: THREE.WebGL3DRenderTarget | null = null
  /** low 为整幅结果，old 为上一帧结果，part 为本帧积分的四分之一像素 */
  private low: THREE.WebGLRenderTarget | null = null; private old: THREE.WebGLRenderTarget | null = null; private part: THREE.WebGLRenderTarget | null = null
  private seq = 0; private warm = false; private pRot = new THREE.Matrix3(); private pTan = new THREE.Vector2(); private pCam = new THREE.Vector3()
  private pD = new Pass(NEB_DENS, { uZ: u(0), uSeed: u(1), uOpen: u(new THREE.Vector3(1, 0, 0)) }, 'nebulaDensity')
  private pT = new Pass(NEB_DETAIL, { uZ: u(0) }, 'nebulaDetail')
  private stars = u(Array.from({ length: 4 }, () => new THREE.Vector4())); private starC = u(Array.from({ length: 4 }, () => new THREE.Vector3()))
  private sigma = u(0); private tDens = u<THREE.Texture | null>(null)
  private pS = new Pass(NEB_SHADOW, { uZ: u(0), uStar: this.stars, tDens: this.tDens, uSigma: this.sigma }, 'nebulaShadow')
  private pM = new Pass(NEB_MARCH, { tDens: this.tDens, uSigma: this.sigma, tShadow: u(null), tDetail: u(null), tDepth: u(null), uStar: this.stars, uStarC: this.starC, uRot: u(new THREE.Matrix3()), uTan: u(new THREE.Vector2()), uCam: u(new THREE.Vector3()), uInvR: u(1), uLogFC: u(1), uSteps: u(64), uGain: u(1), uGlow: u(1), uGrid: u(new THREE.Vector4(0, 0, 1, 1)), uSeq: u(0), uSize: u(new THREE.Vector2(1, 1)) }, 'nebulaMarch')
  private pH = new Pass(NEB_HIST, { tNew: u(null), tNewD: u(null), tOld: u(null), uRot: u(new THREE.Matrix3()), uPrevRot: u(new THREE.Matrix3()), uTan: u(new THREE.Vector2()), uPrevTan: u(new THREE.Vector2()), uOff: u(new THREE.Vector2()), uSize: u(new THREE.Vector2()), uMove: u(new THREE.Vector3()), uKeep: u(1) }, 'nebulaHistory')
  private pC = new Pass(NEB_COMP, { tScene: u(null), tLow: u(null), uPx: u(new THREE.Vector2()) }, 'nebulaComposite')
  /** 供光点着色器使用，计算恒星眩光穿过尘埃后的亮度 */
  ext = { tDens: this.tDens, uSigma: u(0), uInvR: u(1), uCam: u(new THREE.Vector3()) }
  private layer = 0; private fresh = true
  constructor(private r: THREE.WebGLRenderer, private q: Quality) { const d = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1); d.needsUpdate = true; this.blank = d; this.tDens.value = d }
  private blank: THREE.Data3DTexture

  /** 供启动时预编译 */
  get passes() { return [this.pD, this.pT, this.pS, this.pM, this.pH, this.pC] }
  setQuality(q: Quality) { const c = q.nebVol !== this.q.nebVol; this.q = q; if (this.def && c) this.bake() }
  set(def: NebulaDef | null) {
    const same = def && this.def && JSON.stringify(def) === JSON.stringify(this.def)
    this.def = def; if (!def) { this.dispose(); return }
    if (!same || !this.dens) this.bake()
  }
  private bake() {
    this.dispose(); const n = this.q.nebVol, d = this.def!
    this.dens = vol(n); this.shadow = vol(n >> 1); this.detail = vol(64, THREE.RepeatWrapping)
    const U = this.pD.u; U.uSeed.value = d.seed; U.uOpen.value.set(...d.open).normalize()
    for (let i = 0; i < n; i++) { U.uZ.value = (i + 0.5) / n; this.pD.render(this.r, this.dens, i) }
    for (let i = 0; i < 64; i++) { this.pT.u.uZ.value = (i + 0.5) / 64; this.pT.render(this.r, this.detail, i) }
    this.tDens.value = this.dens.texture; this.fresh = true; this.warm = false; this.layer = 0; this.r.setRenderTarget(null)
  }
  dispose() { for (const t of [this.dens, this.shadow, this.detail, this.low, this.old, this.part]) t?.dispose(); this.dens = this.shadow = this.detail = this.low = this.old = this.part = null; this.tDens.value = this.blank; this.ext.uSigma.value = 0 }

  /** 每帧在绘制场景之前调用：更新恒星位置、光照体积和消光参数。cp 为相机位置（米） */
  prepare(cp: [number, number, number], stars: NebulaStar[], U: number) {
    const d = this.def; if (!d || !this.shadow) return
    const iR = 1 / (d.radius * U), cam = new THREE.Vector3(cp[0] - d.center[0], cp[1] - d.center[1], cp[2] - d.center[2]).multiplyScalar(1 / d.radius)
    const s = [...stars].sort((a, b) => b.lum - a.lum).slice(0, 4), sum = s.reduce((a, b) => a + b.lum, 0) || 1
    for (let i = 0; i < 4; i++) { const k = s[i]; if (k) { const p = k.pos.clone().multiplyScalar(iR).add(cam); this.stars.value[i].set(p.x, p.y, p.z, k.lum / sum); this.starC.value[i].copy(k.color) } else this.stars.value[i].set(0, 0, 0, 0) }
    this.sigma.value = d.density; const E = this.ext; E.uSigma.value = d.density; E.uInvR.value = iR; E.uCam.value.copy(cam)
    // 恒星移动很慢，光照体积每帧只更新一部分切片
    const n = this.shadow.depth, m = this.fresh ? n : Math.ceil(n / 24); this.fresh = false
    for (let k = 0; k < m; k++) { this.pS.u.uZ.value = (this.layer + 0.5) / n; this.pS.render(this.r, this.shadow, this.layer); this.layer = (this.layer + 1) % n }
  }
  /** 星云合成到 dst */
  render(src: THREE.WebGLRenderTarget, dst: THREE.WebGLRenderTarget, depth: THREE.Texture | null, rot: THREE.Matrix3, tan: THREE.Vector2, fc: number, W: number, H: number) {
    const d = this.def!, w = Math.ceil((W * this.q.nebScale) / 2) * 2, h = Math.ceil((H * this.q.nebScale) / 2) * 2
    const make = (a: number, b: number) => new THREE.WebGLRenderTarget(a, b, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    if (this.low?.width !== w || this.low.height !== h) { for (const t of [this.low, this.old, this.part]) t?.dispose(); this.low = make(w, h); this.old = make(w, h); this.part = make(w / 2, h / 2); this.warm = false }
    const M = this.pM.u; M.tShadow.value = this.shadow!.texture; M.tDetail.value = this.detail!.texture; M.tDepth.value = depth; M.uRot.value.copy(rot); M.uTan.value.copy(tan); M.uCam.value.copy(this.ext.uCam.value); M.uInvR.value = this.ext.uInvR.value; M.uLogFC.value = fc; M.uSteps.value = this.q.nebSteps; M.uGlow.value = d.glow
    // 首帧、改变尺寸和镜头突然跳转时整幅积分，其余时候每帧只积分 2×2 小块中的一个像素
    const cam = this.ext.uCam.value, move = this.pCam.clone().sub(cam).negate(), jump = move.length() > 0.08 || this.pRot.clone().transpose().multiply(rot).elements[8] < 0.94, g = M.uGrid.value as THREE.Vector4
    M.uSeq.value = this.seq % 64
    if (!this.warm || jump) { g.set(0, 0, 1, 1); this.pM.render(this.r, this.low); this.warm = true }
    else {
      const k = [0, 3, 1, 2][this.seq % 4], ox = k & 1, oy = k >> 1; g.set(ox, oy, 2, 1); M.uSize.value.set(w, h); this.pM.render(this.r, this.part)
      ;[this.low, this.old] = [this.old!, this.low]; const N = this.pH.u; N.tNew.value = this.part!.textures[0]; N.tNewD.value = this.part!.textures[1]; N.tOld.value = this.old.textures[0]
      N.uRot.value.copy(rot); N.uPrevRot.value.copy(this.pRot); N.uTan.value.copy(tan); N.uPrevTan.value.copy(this.pTan); N.uOff.value.set(ox, oy); N.uSize.value.set(w, h); N.uMove.value.copy(move); this.pH.render(this.r, this.low)
    }
    this.seq++; this.pRot.copy(rot); this.pTan.copy(tan); this.pCam.copy(cam)
    const C = this.pC.u; C.tScene.value = src.texture; C.tLow.value = this.low.textures[0]; C.uPx.value.set(1 / w, 1 / h); this.pC.render(this.r, dst)
  }
}
