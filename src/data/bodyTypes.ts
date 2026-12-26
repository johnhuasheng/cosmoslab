import { DAY, KM, M_EARTH, M_JUP, M_SUN, R_EARTH, R_JUP, R_SUN, schwarzschild } from '../physics/constants'
import type { AtmoLook, BlackHoleLook, BodyDef, BodyType, Look } from './types'

export const DEFAULT_BH: BlackHoleLook = { inner: 3, outer: 13, brightness: 1, temperature: 6500, spin: 0.6, density: 1, jets: 0, tilt: 0.14 }
const thin: AtmoLook = { rayleigh: [0.046, 0.108, 0.265], mie: 0.02, mieColor: [1, 1, 1], h: 0.003, g: 0.76, absorb: [0.02, 0.045, 0.002] }

export interface Template { type: BodyType; label: string; hint: string; m: number; r: number; T: number; spin: number; look: Omit<Look, 'seed'>; bh?: BlackHoleLook }
export const TEMPLATES: Template[] = [
  { type: 'rocky', label: '岩石行星', hint: '类似火星、水星', m: 0.5 * M_EARTH, r: 5200 * KM, T: 260, spin: DAY, look: { c0: '#5b4636', c1: '#94704f', c2: '#c9a988', craters: 0.6, iceCap: 0.15, atmo: { ...thin, rayleigh: [0.012, 0.02, 0.035], mie: 0.05, mieColor: [1, 0.85, 0.7] } } },
  { type: 'ocean', label: '海洋行星', hint: '宜居带类地行星', m: M_EARTH, r: R_EARTH, T: 288, spin: DAY, look: { c0: '#4d5a30', c1: '#8a7a4c', c2: '#cfc4a8', ocean: 0.62, clouds: 0.6, iceCap: 0.35, atmo: thin } },
  { type: 'ice', label: '冰冻行星', hint: '冰壳与裂谷', m: 0.8 * M_EARTH, r: 6000 * KM, T: 120, spin: 1.4 * DAY, look: { c0: '#7f9fb3', c1: '#c3d6df', c2: '#f3f7f8', craters: 0.25, iceCap: 1, atmo: { ...thin, rayleigh: [0.015, 0.035, 0.08] } } },
  { type: 'lava', label: '熔岩行星', hint: '紧贴恒星的炽热世界', m: 1.8 * M_EARTH, r: 7400 * KM, T: 1900, spin: 2 * DAY, look: { c0: '#17110f', c1: '#2b211d', c2: '#4a3a32', lava: 0.55, craters: 0.1, atmo: { ...thin, rayleigh: [0.05, 0.03, 0.02], mie: 0.12, mieColor: [1, 0.55, 0.3] } } },
  { type: 'gas', label: '气态巨行星', hint: '条带、风暴与光环', m: 0.9 * M_JUP, r: 1.02 * R_JUP, T: 150, spin: 0.42 * DAY, look: { oblate: 0.05, bands: { n: 11, contrast: 0.8, turb: 0.9, storms: 8, palette: ['#6f6a78', '#9b8f8a', '#c8b59c', '#8f6a58', '#e3d5bd', '#b98a68', '#efe5d2', '#a8755a', '#d6c2a2', '#8a7f80'] }, atmo: { rayleigh: [0.02, 0.035, 0.07], mie: 0.05, mieColor: [1, 0.95, 0.9], h: 0.0035, g: 0.6, absorb: [0, 0.01, 0.03] } } },
  { type: 'star', label: '恒星', hint: '主序星，颜色由温度决定', m: M_SUN, r: R_SUN, T: 5772, spin: 25 * DAY, look: {} },
  { type: 'redgiant', label: '红巨星', hint: '膨胀的晚期恒星', m: 1.2 * M_SUN, r: 60 * R_SUN, T: 3500, spin: 300 * DAY, look: {} },
  { type: 'whitedwarf', label: '白矮星', hint: '地球大小、太阳质量', m: 0.6 * M_SUN, r: 8900 * KM, T: 25000, spin: 0.1 * DAY, look: {} },
  { type: 'neutron', label: '中子星', hint: '半径约 12 公里', m: 1.4 * M_SUN, r: 12 * KM, T: 600000, spin: 0.5, look: {} },
  { type: 'blackhole', label: '黑洞', hint: '吸积盘与引力透镜', m: 10 * M_SUN, r: schwarzschild(10 * M_SUN), T: 0, spin: 0, look: {}, bh: DEFAULT_BH },
  { type: 'asteroid', label: '小行星', hint: '不规则岩石', m: 5e17, r: 40 * KM, T: 200, spin: 0.3 * DAY, look: { irregular: 0.35, craters: 0.9, c0: '#3f3a36', c1: '#655d55', c2: '#8d8378' } },
  { type: 'comet', label: '彗星', hint: '靠近恒星时出现彗尾', m: 1e14, r: 5 * KM, T: 180, spin: 0.6 * DAY, look: { irregular: 0.45, craters: 0.3, c0: '#211d1a', c1: '#312b26', c2: '#4a423a' } },
]
export const template = (t: BodyType) => TEMPLATES.find(x => x.type === t) ?? TEMPLATES[0]

let nameCount = 0
export function makeBody(type: BodyType, id: number, over: Partial<BodyDef> = {}): BodyDef {
  const t = template(type)
  return {
    id, name: `${t.label} ${++nameCount}`, type, m: t.m, r: t.r, T: t.T, pos: [0, 0, 0], vel: [0, 0, 0], spin: t.spin,
    axis: [0.2, 0.1, 0.97], w0: 0, look: { ...t.look, seed: (id * 7919) % 997 }, bh: t.bh ? { ...t.bh } : undefined, comet: type === 'comet', ...over,
  }
}

/** 主序星质量 → 半径、温度（幂律近似） */
export function mainSequence(m: number) {
  const x = m / M_SUN
  return { r: R_SUN * Math.pow(x, x < 1 ? 0.8 : 0.57), T: 5772 * Math.pow(x, x < 0.43 ? 0.38 : 0.51) }
}
