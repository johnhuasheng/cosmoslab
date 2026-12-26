import type { PhysBody, PhysClass } from '../physics/types'

export type BodyType = 'rocky' | 'gas' | 'ice' | 'lava' | 'ocean' | 'moon' | 'asteroid' | 'comet'
  | 'star' | 'redgiant' | 'whitedwarf' | 'neutron' | 'blackhole' | 'fragment'

export interface AtmoLook {
  /** 垂直光学厚度（RGB，瑞利） */
  rayleigh: [number, number, number]
  /** 气溶胶垂直光学厚度与散射色 */
  mie: number
  mieColor: [number, number, number]
  /** 标高 / 行星半径（已含视觉夸张） */
  h: number
  g: number
  /** 吸收层（臭氧/甲烷等） */
  absorb: [number, number, number]
}
export interface RingLook { inner: number; outer: number; preset: 'saturn' | 'uranus' | 'neptune' | 'jupiter' | 'dust'; tint?: [number, number, number]; opacity?: number }
export interface Look {
  /** 真实影像贴图名（public/tex），无则完全程序化 */
  tex?: string
  /** 是否带高程法线贴图 */
  dem?: boolean
  seed: number
  /** 程序化地表三色：低地、中段、高地 */
  c0?: string; c1?: string; c2?: string
  ocean?: number
  clouds?: number
  cloudColor?: string
  iceCap?: number
  craters?: number
  lava?: number
  city?: number
  aurora?: number
  /** 气态行星：条带数量、对比度、湍流、调色板 */
  bands?: { n: number; contrast: number; turb: number; palette: string[]; edges?: number[]; spot?: { lat: number; lon: number; size: number; color: string } ; storms?: number }
  atmo?: AtmoLook
  ring?: RingLook
  oblate?: number
  irregular?: number
  dust?: number
}
export interface BlackHoleLook {
  /** 吸积盘内外半径，单位 r_s */
  inner: number; outer: number
  brightness: number
  temperature: number
  spin: number
  density: number
  jets: number
  tilt: number
}

export interface BodyDef {
  id: number
  name: string
  type: BodyType
  m: number
  r: number
  pos: [number, number, number]
  vel: [number, number, number]
  /** 表面有效温度 K */
  T?: number
  /** 光度，单位 L☉（恒星由半径温度计算） */
  /** 自转周期（秒，负为逆向），0 不自转 */
  spin: number
  /** 扁率引力系数 J2，以 r 为参考半径 */
  j2?: number
  /** 自转轴（黄道坐标单位矢量） */
  axis: [number, number, number]
  /** t=0 时本初子午线的角度（弧度） */
  w0: number
  look: Look
  bh?: BlackHoleLook
  info?: string
  comet?: boolean
  /** 创建层级，仅用于列表分组 */
  parent?: number
}

/** 交给物理引擎的部分 */
export const toPhys = (d: BodyDef): PhysBody => ({ id: d.id, cls: physClass(d.type), m: d.m, r: d.r, x: d.pos[0], y: d.pos[1], z: d.pos[2], vx: d.vel[0], vy: d.vel[1], vz: d.vel[2], ...(d.j2 ? { j2: d.j2, ax: d.axis } : {}) })
export const physClass = (t: BodyType): PhysClass =>
  t === 'blackhole' ? 'blackhole' : t === 'whitedwarf' || t === 'neutron' ? 'compact'
    : t === 'star' || t === 'redgiant' ? 'star' : t === 'gas' ? 'gas' : t === 'fragment' ? 'fragment' : 'solid'
export const isLuminous = (t: BodyType) => t === 'star' || t === 'redgiant' || t === 'whitedwarf' || t === 'neutron'

export const TYPE_NAMES: Record<BodyType, string> = {
  rocky: '岩石行星', gas: '气态巨行星', ice: '冰冻行星', lava: '熔岩行星', ocean: '海洋行星', moon: '卫星',
  asteroid: '小行星', comet: '彗星', star: '恒星', redgiant: '红巨星', whitedwarf: '白矮星', neutron: '中子星', blackhole: '黑洞', fragment: '碰撞碎片',
}
