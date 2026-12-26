import { AU, DAY, G0, KM, M_SUN } from '../physics/constants'
import { stateFromElements, type V3 } from '../physics/kepler'
import type { BodyDef, Look } from './types'

const D2R = Math.PI / 180, EPS = 23.43928 * D2R
export const J2000 = Date.UTC(2000, 0, 1, 12)

/** 赤道坐标（度）→ 黄道坐标单位矢量 */
export function eqToEcl(ra: number, dec: number): V3 {
  const a = ra * D2R, d = dec * D2R, x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d)
  return [x, y * Math.cos(EPS) + z * Math.sin(EPS), -y * Math.sin(EPS) + z * Math.cos(EPS)]
}
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => mul(a, 1 / (Math.hypot(...a) || 1))

/** 自转参考系：X 轴 = 天体赤道与黄道面的升交方向 */
export function spinBasis(axis: V3): { x: V3; y: V3 } {
  let x = cross([0, 0, 1], axis)
  if (Math.hypot(...x) < 1e-9) x = [1, 0, 0]
  x = norm(x)
  return { x, y: cross(axis, x) }
}
/** 由 IAU 的 W（自天体赤道与地球赤道的升交点起算）换算到本项目的 w0 */
function w0FromIAU(axis: V3, W: number) {
  const pole = eqToEcl(0, 90), q = norm(cross(pole, axis)), b = spinBasis(axis)
  const dot = (u: V3, v: V3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  return Math.atan2(dot(q, b.y), dot(q, b.x)) + W * D2R
}

type P = [name: string, el: number[], rate: number[]]
/** JPL "Approximate Positions of the Planets"（1800–2050）：a e I L ϖ Ω 及每世纪变率 */
const PLANETS: Record<string, P> = {
  mercury: ['水星', [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [3.7e-7, 1.906e-5, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus: ['金星', [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [3.9e-6, -4.107e-5, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]],
  earth: ['地球', [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [5.62e-6, -4.392e-5, -0.01294668, 35999.37244981, 0.32327364, 0]],
  mars: ['火星', [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [1.847e-5, 7.882e-5, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: ['木星', [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-1.1607e-4, -1.3253e-4, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn: ['土星', [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -5.0991e-4, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus: ['天王星', [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503], [-0.00196176, -4.397e-5, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: ['海王星', [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574], [2.6291e-4, 5.105e-5, 3.5372e-4, 218.45945325, -0.32241464, -0.00508664]],
  pluto: ['冥王星', [39.48211675, 0.2488273, 17.14001206, 238.92903833, 224.06891629, 110.30393684], [-3.1596e-4, 5.17e-5, 4.818e-5, 145.20780515, -0.04062942, -0.01183482]],
}
/** 扁率引力系数 J2 及其参考赤道半径（千米） */
const J2: Record<string, [number, number]> = { earth: [1.08263e-3, 6378.1], mars: [1.96045e-3, 3396.2], jupiter: [0.0146965, 71492], saturn: [0.01629, 60330], uranus: [3.5107e-3, 25559], neptune: [3.4084e-3, 25225] }
interface Phys { m: number; r: number; pole: [number, number]; W: [number, number]; type: BodyDef['type']; look: Look; info: string; T: number }

const earthAtmo = { rayleigh: [0.046, 0.108, 0.265] as V3, mie: 0.02, mieColor: [1, 1, 1] as V3, h: 0.0030, g: 0.76, absorb: [0.02, 0.045, 0.002] as V3 }
const PHYS: Record<string, Phys> = {
  mercury: { m: 3.3011e23, r: 2439.7, pole: [281.0103, 61.4155], W: [329.5988, 6.1385108], type: 'rocky', T: 440, look: { tex: 'mercury', dem: true, seed: 1 }, info: '太阳系最小、离太阳最近的行星。几乎没有大气，昼夜温差超过 600 °C，自转与公转形成 3:2 共振。' },
  venus: { m: 4.8675e24, r: 6051.8, pole: [272.76, 67.16], W: [160.2, -1.4813688], type: 'rocky', T: 737, look: { seed: 2, bands: { n: 5, contrast: 0.22, turb: 1.1, palette: ['#cdb48a', '#e6d6b0', '#d9c298', '#efe3c4', '#d2b98c'] }, atmo: { rayleigh: [0.02, 0.045, 0.09], mie: 0.5, mieColor: [1, 0.93, 0.76], h: 0.0036, g: 0.7, absorb: [0.0, 0.03, 0.14] } }, info: '被硫酸云完全包裹的行星，表面约 464 °C、92 个大气压。自转极慢且方向与公转相反。画面显示的是可见光云顶。' },
  earth: { m: 5.9722e24, r: 6371, pole: [0, 90], W: [190.147, 360.9856235], type: 'ocean', T: 288, look: { tex: 'earth', dem: true, seed: 3, ocean: 0.71, clouds: 1, city: 1, aurora: 1, atmo: earthAtmo, oblate: 0.00335 }, info: '目前已知唯一存在生命的天体。71% 的表面被液态水覆盖，大气以氮和氧为主。' },
  mars: { m: 6.4171e23, r: 3389.5, pole: [317.68143, 52.8865], W: [176.63, 350.89198226], type: 'rocky', T: 210, look: { tex: 'mars', dem: true, seed: 4, dust: 0.5, oblate: 0.0059, atmo: { rayleigh: [0.004, 0.006, 0.01], mie: 0.09, mieColor: [1, 0.74, 0.5], h: 0.0055, g: 0.68, absorb: [0, 0.012, 0.045] } }, info: '拥有太阳系最高的火山奥林帕斯山和长约 4000 公里的水手号峡谷。稀薄的二氧化碳大气时常卷起沙尘。' },
  jupiter: { m: 1.89813e27, r: 69911, pole: [268.056595, 64.495303], W: [284.95, 870.536], type: 'gas', T: 165, look: { seed: 5, oblate: 0.0649, bands: { n: 19, contrast: 0.85, turb: 1, storms: 14, edges: [-66, -56, -50, -44, -38, -33, -28, -20, -13, -8, -3, 6, 9, 17, 23, 30, 36, 42, 50, 62], palette: ['#757879', '#8b8780', '#a0937f', '#8e7c69', '#b7a68c', '#94806a', '#cbbda1', '#d9ccb2', '#8f5f43', '#a5714d', '#c9ab83', '#ddd0b6', '#c49a70', '#935a3b', '#cdb793', '#ded2ba', '#a48f74', '#bba98d', '#968a7a', '#858381', '#74797b'], spot: { lat: -22.5, lon: 0, size: 0.15, color: '#b0593a' } }, atmo: { rayleigh: [0.02, 0.035, 0.07], mie: 0.05, mieColor: [1, 0.95, 0.88], h: 0.0035, g: 0.6, absorb: [0, 0.01, 0.03] } }, info: '太阳系最大的行星，质量是其余行星总和的 2.5 倍。大红斑是一个持续数百年的反气旋风暴。' },
  saturn: { m: 5.6834e26, r: 58232, pole: [40.589, 83.537], W: [38.9, 810.7939024], type: 'gas', T: 134, look: { seed: 6, oblate: 0.098, bands: { n: 15, contrast: 0.42, turb: 0.45, storms: 3, palette: ['#8f8a72', '#b8a67c', '#cbb688', '#dcc899', '#e8d7ab', '#dcc18c', '#efe0b8', '#f2e5c2', '#e3cb98', '#d6bc87', '#cfb482', '#bfa678', '#a3956f'] }, ring: { inner: 1.239, outer: 2.349, preset: 'saturn' }, atmo: { rayleigh: [0.018, 0.024, 0.03], mie: 0.05, mieColor: [1, 0.94, 0.8], h: 0.004, g: 0.6, absorb: [0, 0.01, 0.04] } }, info: '平均密度比水还低。壮观的环系主要由水冰颗粒组成，宽约 28 万公里，厚度通常只有几十米。' },
  uranus: { m: 8.6813e25, r: 25362, pole: [257.311, -15.175], W: [203.81, -501.1600928], type: 'gas', T: 76, look: { seed: 7, oblate: 0.0229, bands: { n: 7, contrast: 0.10, turb: 0.3, palette: ['#c4e4e6', '#aad7dc', '#9fd0d8', '#a4d4da', '#9acbd5', '#a6d5db', '#b4dde1'] }, ring: { inner: 1.6, outer: 2.02, preset: 'uranus' }, atmo: { rayleigh: [0.02, 0.05, 0.09], mie: 0.05, mieColor: [0.8, 1, 1], h: 0.005, g: 0.5, absorb: [0.12, 0.01, 0] } }, info: '自转轴倾斜约 98°，几乎“躺着”公转。高层大气中的甲烷吸收红光，使它呈青绿色。' },
  neptune: { m: 1.02413e26, r: 24622, pole: [299.36, 43.46], W: [249.978, 541.1397757], type: 'gas', T: 72, look: { seed: 8, oblate: 0.0171, bands: { n: 9, contrast: 0.26, turb: 0.8, storms: 5, palette: ['#4f86b8', '#5d97c8', '#6aa5d2', '#5b98cb', '#74aed8', '#5f9dcf', '#69a6d4', '#548ec1', '#4a7fb0'], spot: { lat: -20, lon: 60, size: 0.11, color: '#37618f' } }, ring: { inner: 1.69, outer: 2.56, preset: 'neptune' }, atmo: { rayleigh: [0.02, 0.05, 0.11], mie: 0.05, mieColor: [0.8, 0.92, 1], h: 0.005, g: 0.5, absorb: [0.14, 0.03, 0] } }, info: '太阳系风速最快的行星，高空风可达 2000 km/h。1846 年由数学推算预言位置后被发现。' },
  pluto: { m: 1.303e22, r: 1188.3, pole: [132.993, -6.163], W: [302.695, 56.3625225], type: 'ice', T: 44, look: { tex: 'pluto', dem: true, seed: 9, atmo: { rayleigh: [0.004, 0.01, 0.022], mie: 0.012, mieColor: [0.7, 0.85, 1], h: 0.012, g: 0.6, absorb: [0, 0, 0] } }, info: '柯伊伯带矮行星。心形的汤博区是一片巨大的氮冰平原。南半球部分区域没有探测器影像，画面为推测填补。' },
}

type SatDef = [key: string, name: string, planet: string, m: number, rKm: number, aKm: number, e: number, iDeg: number, L: number, look: Look, T: number, info: string]
/** 主要天然卫星。轨道倾角相对行星赤道面；除月球外，初始相位为示意值 */
const SATS: SatDef[] = [
  ['phobos', '火卫一', 'mars', 1.0659e16, 11.267, 9376, 0.0151, 1.09, 90, { tex: 'phobos', seed: 21, irregular: 0.18, craters: 0.8 }, 233, '正以每世纪约 1.8 米的速度靠近火星，数千万年后会被撕碎或撞击火星。'],
  ['deimos', '火卫二', 'mars', 1.4762e15, 6.2, 23463, 0.0002, 0.93, 250, { seed: 22, irregular: 0.25, craters: 0.5, c0: '#6e6052', c1: '#8b7a68', c2: '#a08e7a' }, 233, '火星较小的一颗卫星，表面被厚厚的风化层覆盖。'],
  ['io', '木卫一', 'jupiter', 8.9319e22, 1821.6, 421800, 0.0041, 0.05, 40, { tex: 'io', seed: 23 }, 110, '太阳系火山活动最剧烈的天体，潮汐加热来自木星与木卫二、三的轨道共振。'],
  ['europa', '木卫二', 'jupiter', 4.7998e22, 1560.8, 671100, 0.0094, 0.47, 200, { tex: 'europa', seed: 24 }, 102, '冰壳下可能存在全球性液态海洋，是寻找地外生命的重点目标。'],
  ['ganymede', '木卫三', 'jupiter', 1.4819e23, 2634.1, 1070400, 0.0013, 0.2, 310, { tex: 'ganymede', seed: 25 }, 110, '太阳系最大的卫星，比水星还大，是已知唯一拥有自身磁场的卫星。'],
  ['callisto', '木卫四', 'jupiter', 1.0759e23, 2410.3, 1882700, 0.0074, 0.19, 120, { tex: 'callisto', seed: 26 }, 134, '太阳系陨石坑密度最高的天体之一，表面非常古老。'],
  ['mimas', '土卫一', 'saturn', 3.7493e19, 198.2, 185539, 0.0196, 1.57, 20, { seed: 27, craters: 1, c0: '#9a9a98', c1: '#c4c4c0', c2: '#e4e4e0' }, 64, '赫歇尔陨石坑直径几乎是它自身的三分之一。'],
  ['enceladus', '土卫二', 'saturn', 1.08022e20, 252.1, 237948, 0.0047, 0.02, 140, { tex: 'enceladus', seed: 28 }, 75, '南极喷出水汽和冰粒羽流，为土星 E 环提供物质。'],
  ['tethys', '土卫三', 'saturn', 6.17449e20, 531.1, 294619, 0.0001, 1.12, 260, { tex: 'tethys', seed: 29 }, 86, '几乎由纯水冰构成。'],
  ['dione', '土卫四', 'saturn', 1.095452e21, 561.4, 377396, 0.0022, 0.02, 50, { tex: 'dione', seed: 30 }, 87, '表面有明亮的冰崖。'],
  ['rhea', '土卫五', 'saturn', 2.306518e21, 763.8, 527108, 0.0013, 0.35, 330, { tex: 'rhea', seed: 31 }, 76, '土星第二大卫星。'],
  ['titan', '土卫六', 'saturn', 1.3452e23, 2574.7, 1221870, 0.0288, 0.35, 170, { seed: 32, bands: { n: 5, contrast: 0.08, turb: 0.5, palette: ['#b8812f', '#cf9a45', '#d6a24c', '#cc9440', '#a87328'] }, atmo: { rayleigh: [0.02, 0.05, 0.12], mie: 0.55, mieColor: [1, 0.72, 0.36], h: 0.012, g: 0.62, absorb: [0, 0.08, 0.3] } }, 94, '唯一拥有浓厚大气的卫星，表面有液态甲烷湖泊。画面显示的是橙色雾霾层。'],
  ['iapetus', '土卫八', 'saturn', 1.805635e21, 734.5, 3560820, 0.0286, 15.5, 80, { tex: 'iapetus', seed: 33 }, 110, '一半漆黑、一半雪白的“阴阳脸”，赤道上有一条高达 20 公里的山脊。'],
  ['miranda', '天卫五', 'uranus', 6.4e19, 235.8, 129390, 0.0013, 4.23, 30, { seed: 34, craters: 0.7, c0: '#7d7d7d', c1: '#a5a5a2', c2: '#cfcfca' }, 60, '拥有高约 20 公里的维罗纳断崖。'],
  ['ariel', '天卫一', 'uranus', 1.251e21, 578.9, 191020, 0.0012, 0.26, 150, { seed: 35, craters: 0.6, c0: '#8c8a86', c1: '#b4b1aa', c2: '#dad7cf' }, 60, '天王星最明亮的大卫星。'],
  ['umbriel', '天卫二', 'uranus', 1.275e21, 584.7, 266300, 0.0039, 0.13, 270, { seed: 36, craters: 0.9, c0: '#3e3d3c', c1: '#5a5856', c2: '#7c7a76' }, 75, '天王星最暗的大卫星。'],
  ['titania', '天卫三', 'uranus', 3.4e21, 788.4, 435910, 0.0011, 0.34, 10, { seed: 37, craters: 0.7, c0: '#77716a', c1: '#9c948a', c2: '#c3bbae' }, 70, '天王星最大的卫星。'],
  ['oberon', '天卫四', 'uranus', 3.076e21, 761.4, 583520, 0.0014, 0.06, 210, { seed: 38, craters: 1, c0: '#66605a', c1: '#8a8178', c2: '#b0a698' }, 75, '天王星最外侧的大卫星。'],
  ['triton', '海卫一', 'neptune', 2.139e22, 1353.4, 354759, 0.000016, 156.865, 60, { tex: 'triton', seed: 39, atmo: { rayleigh: [0.002, 0.004, 0.009], mie: 0.004, mieColor: [1, 1, 1], h: 0.008, g: 0.6, absorb: [0, 0, 0] } }, 38, '太阳系唯一逆行公转的大型卫星，很可能是被俘获的柯伊伯带天体。'],
  ['charon', '冥卫一', 'pluto', 1.586e21, 606, 19591, 0.0002, 0.08, 0, { tex: 'charon', seed: 40 }, 53, '质量约为冥王星的八分之一，两者绕共同质心旋转并互相潮汐锁定。'],
]

export interface SystemData { bodies: BodyDef[]; epoch: number }
const ID: Record<string, number> = {}
;['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'moon', ...SATS.map(s => s[0]), 'ceres', 'halley'].forEach((k, i) => { ID[k] = i + 1 })
export const SOL_ID = ID

const M = M_SUN
function planetState(key: string, T: number, mu: number) {
  const [, el, rt] = PLANETS[key], q = el.map((v, i) => v + rt[i] * T)
  const [a, e, I, L, wb, Om] = q
  return stateFromElements(mu, a * AU, e, I * D2R, Om * D2R, (wb - Om) * D2R, (L - wb) * D2R)
}

/** 以给定日期（毫秒时间戳）生成太阳系初始状态，之后完全由 N 体积分推进 */
export function buildSolarSystem(epoch = Date.now(), opt: { moons?: boolean; only?: string[] } = {}): SystemData {
  const days = (epoch - J2000) / 864e5, T = days / 36525
  const out: BodyDef[] = []
  const want = (k: string) => !opt.only || opt.only.includes(k)
  const sunAxis = eqToEcl(286.13, 63.87)
  out.push({ id: ID.sun, name: '太阳', type: 'star', m: M_SUN, r: 695700 * KM, pos: [0, 0, 0], vel: [0, 0, 0], T: 5772, spin: 25.38 * DAY, axis: sunAxis, w0: 0, look: { seed: 11 }, info: '一颗 G 型主序星，占太阳系总质量的 99.86%。核心每秒将约 6 亿吨氢聚变成氦。' })
  const moonM = 7.342e22, moonOn = opt.moons !== false && want('moon')
  for (const key of Object.keys(PLANETS)) {
    if (!want(key)) continue
    const p = PHYS[key], st = planetState(key, T, G0 * (M + p.m))
    const axis = eqToEcl(...p.pole)
    out.push({
      id: ID[key], name: PLANETS[key][0], type: p.type, m: p.m, r: p.r * KM, pos: st.r, vel: st.v, T: p.T,
      spin: (360 / p.W[1]) * DAY, axis, w0: w0FromIAU(axis, p.W[0] + ((p.W[1] * days) % 360)), look: p.look, info: p.info, parent: ID.sun,
      j2: J2[key] && J2[key][0] * (J2[key][1] / p.r) ** 2,
    })
  }
  const get = (k: string) => out.find(b => b.id === ID[k])
  // 月球：平均根数（黄道）
  const e = get('earth')
  if (e && moonOn) {
    const L = 218.3164477 + 13.17639648 * days, wb = 83.3532465 + 0.1114040803 * days, Om = 125.044522 - 0.0529537648 * days
    const mu = G0 * (e.m + moonM), s = stateFromElements(mu, 384748 * KM, 0.0549, 5.145 * D2R, Om * D2R, (wb - Om) * D2R, (L - wb) * D2R)
    const f = moonM / (e.m + moonM), emb = { p: e.pos, v: e.vel }
    e.pos = add(emb.p, mul(s.r, -f)); e.vel = add(emb.v, mul(s.v, -f))
    const axis = eqToEcl(269.9949, 66.5392)
    out.push({ id: ID.moon, name: '月球', type: 'moon', m: moonM, r: 1737.4 * KM, pos: add(e.pos, s.r), vel: add(e.vel, s.v), T: 250, spin: 27.321661 * DAY, axis, w0: w0FromIAU(axis, 38.3213 + ((13.17635815 * days) % 360)), look: { tex: 'moon', dem: true, seed: 20 }, info: '地球唯一的天然卫星，始终以同一面朝向地球。月相来自太阳照射角度的变化。', parent: ID.earth })
  }
  if (opt.moons !== false) for (const [key, name, pl, m, r, a, ec, i, L, look, Tk, info] of SATS) {
    const p = get(pl)
    if (!p || !want(key)) continue
    const b = spinBasis(p.axis), ax = p.axis, mu = G0 * (p.m + m)
    const s = stateFromElements(mu, a * KM, ec, i * D2R, 0.7, 1.1, L * D2R)
    const tr = (v: V3): V3 => add(add(mul(b.x, v[0]), mul(b.y, v[1])), mul(ax, v[2]))
    const rp = tr(s.r), rv = tr(s.v), n = norm(cross(rp, rv)), f = m / (p.m + m)
    if (f > 0.05) { // 冥王星-冥卫一：保持共同质心在原轨道上
      p.pos = add(p.pos, mul(rp, -f)); p.vel = add(p.vel, mul(rv, -f))
    }
    const sb = spinBasis(n), to = norm(mul(rp, -1))
    const w0 = Math.atan2(to[0] * sb.y[0] + to[1] * sb.y[1] + to[2] * sb.y[2], to[0] * sb.x[0] + to[1] * sb.x[1] + to[2] * sb.x[2])
    out.push({ id: ID[key], name, type: r < 50 ? 'asteroid' : 'moon', m, r: r * KM, pos: add(p.pos, rp), vel: add(p.vel, rv), T: Tk, spin: 2 * Math.PI * Math.sqrt((a * KM) ** 3 / mu), axis: n, w0, look, info, parent: ID[pl] })
  }
  if (want('ceres')) {
    const s = stateFromElements(G0 * M, 2.7675 * AU, 0.0758, 10.594 * D2R, 80.33 * D2R, 73.6 * D2R, (95.99 + 0.2140 * days) * D2R)
    out.push({ id: ID.ceres, name: '谷神星', type: 'asteroid', m: 9.3839e20, r: 473 * KM, pos: s.r, vel: s.v, T: 168, spin: 9.074 * 3600, axis: eqToEcl(291.42, 66.76), w0: 0, look: { tex: 'ceres', dem: true, seed: 41 }, info: '小行星带中最大的天体，也是离地球最近的矮行星。', parent: ID.sun })
  }
  if (want('halley')) {
    // 1P/Halley 历元 1986-02-09 过近日点
    const a = 17.834 * AU, n = Math.sqrt((G0 * M) / a ** 3), t = (epoch - Date.UTC(1986, 1, 9, 11)) / 1000
    const s = stateFromElements(G0 * M, a, 0.96714, 162.26 * D2R, 58.42 * D2R, 111.33 * D2R, n * t)
    out.push({ id: ID.halley, name: '哈雷彗星', type: 'comet', comet: true, m: 2.2e14, r: 5.5 * KM, pos: s.r, vel: s.v, T: 200, spin: 2.2 * DAY, axis: [0.3, 0.2, 0.93], w0: 0, look: { seed: 42, irregular: 0.45, craters: 0.3, c0: '#211d1a', c1: '#312b26', c2: '#4a423a' }, info: '最著名的短周期彗星，约 76 年回归一次，下次过近日点在 2061 年。', parent: ID.sun })
  }
  toBarycenter(out)
  return { bodies: out, epoch }
}

export function toBarycenter(b: { m: number; pos: V3; vel: V3 }[]) {
  let mt = 0; const c: V3 = [0, 0, 0], v: V3 = [0, 0, 0]
  for (const o of b) { mt += o.m; for (let k = 0; k < 3; k++) { c[k] += o.m * o.pos[k]; v[k] += o.m * o.vel[k] } }
  for (const o of b) { o.pos = add(o.pos, mul(c, -1 / mt)); o.vel = add(o.vel, mul(v, -1 / mt)) }
}
