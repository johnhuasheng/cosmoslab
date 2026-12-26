/** 物理引擎只关心这几类；外观类型在 data/bodyTypes.ts 中细分 */
export type PhysClass = 'solid' | 'gas' | 'star' | 'compact' | 'blackhole' | 'fragment'

export interface PhysBody {
  id: number
  cls: PhysClass
  m: number
  r: number
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  /** 扁率引力系数 J2（以 r 为参考半径）与自转轴单位矢量；不填视为球体 */
  j2?: number; ax?: [number, number, number]
}

export interface SimOptions {
  G: number
  integrator: 'verlet' | 'yoshida4'
  adaptive: boolean
  /** adaptive=false 时使用的固定步长（秒） */
  fixedDt: number
  /** 自适应步长系数：dt = eta * min sqrt(r^3/GM) */
  eta: number
  collisions: boolean
  tidal: boolean
  /** 引力波耗散（Peters 四极矩近似）强度倍数，0 为关闭 */
  gwBoost: number
  /** 测试粒子最小步长（秒） */
  particleMinDt: number
  /** 环粒子（种类 5）围绕的天体 id；大于 0 时粒子之间按统计方法发生非弹性碰撞 */
  ringOf: number
  /** 行星与其卫星用小步长、行星之间用大步长 */
  multirate: boolean
}

export const DEFAULT_OPTIONS: SimOptions = {
  G: 6.6743e-11, integrator: 'verlet', adaptive: true, fixedDt: 300, eta: 0.03,
  collisions: true, tidal: true, gwBoost: 0, particleMinDt: 0, ringOf: 0, multirate: true,
}

/** 测试粒子种类：0 小行星带 1 尘埃/岩屑 2 炽热碎屑 3 恒星气体 4 星团恒星 5 环粒子 */
export interface ParticleSet {
  /** 每粒子 6 个 float64：x y z vx vy vz */
  s: Float64Array
  kind: Uint8Array
  /** 每粒子质量；为 0 是无质量测试粒子，>0 时以 Barnes-Hut 参与自引力 */
  mass: number
  /** 自引力软化长度 */
  eps: number
}

export type SimEvent =
  | { type: 'impact'; time: number; aId: number; bId: number; outcome: ImpactOutcome; x: number; y: number; z: number
      vx: number; vy: number; vz: number; vImp: number; vEsc: number; angle: number; energy: number; mLargest: number; mDebris: number; radius: number }
  | { type: 'remove'; id: number; into?: number }
  | { type: 'add'; id: number; parentId: number; cls: PhysClass; hot: number }
  | { type: 'tidal'; time: number; id: number; byId: number; x: number; y: number; z: number; radius: number }

export type ImpactOutcome = 'merge' | 'accretion' | 'erosion' | 'disruption' | 'hitrun' | 'crater' | 'absorb' | 'stellar'

export interface SimStats {
  time: number
  dt: number
  steps: number
  ke: number; pe: number; e: number
  /** 相对最近一次基准（载入/编辑/碰撞后）的能量误差 */
  eErr: number; /** 星团场景未计入恒星之间的势能，能量误差无意义 */ energyValid: boolean
  /** 动量漂移，相对于各天体动量模之和 */
  pErr: number
  /** 角动量相对误差 */
  lErr: number
  com: [number, number, number]
  dissipated: number
  n: number
  nParticles: number
  stable: boolean
}
