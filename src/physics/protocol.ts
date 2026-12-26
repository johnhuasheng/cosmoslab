import type { ParticleSet, PhysBody, SimEvent, SimOptions, SimStats } from './types'

/** state 每天体 11 个 float64：x y z vx vy vz ax ay az m r */
export const STRIDE = 11
export interface Frame {
  time: number
  ids: Int32Array
  frag: Uint8Array
  state: Float64Array
  /** 粒子位置，相对 anchor，单位米 */
  p: Float32Array | null
  pk: Uint8Array | null
  anchor: [number, number, number]
  /** 粒子坐标所相对的天体 */
  anchorId?: number
}
export interface FullState { time: number; bodies: PhysBody[]; particles: ParticleSet | null; opt: SimOptions }

export type ToWorker =
  | { t: 'load'; bodies: PhysBody[]; particles: ParticleSet | null; opt?: Partial<SimOptions>; time?: number; forward?: number }
  | { t: 'advance'; dt: number; budget: number; anchorId: number; key?: boolean; gen: number }
  | { t: 'step'; anchorId: number; gen: number }
  | { t: 'add'; body: PhysBody; particles?: ParticleSet }
  | { t: 'remove'; id: number }
  | { t: 'edit'; id: number; patch: Partial<PhysBody> }
  | { t: 'opt'; opt: Partial<SimOptions> }
  | { t: 'predict'; body: PhysBody; horizon: number; samples: number; token: number; replaceId?: number }
  | { t: 'state'; token: number }

export type FromWorker =
  | { t: 'frame'; frame: Frame; stats: SimStats; events: SimEvent[]; achieved: number; asked: number; cost: number; gen: number; key?: FullState }
  | { t: 'predict'; token: number; path: Float64Array; ids: Int32Array; paths: Float64Array; times: Float64Array; end: 'ok' | 'impact'; hitId: number; dt: number }
  | { t: 'state'; token: number; state: FullState }
