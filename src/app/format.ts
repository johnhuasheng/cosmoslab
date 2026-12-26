import { AU, DAY, M_EARTH, M_JUP, M_SUN, R_EARTH, R_SUN, YEAR } from '../physics/constants'

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' }
const LY = 9.4607e15
/** 普通数字，保留 d 位有效数字；过大过小时用科学计数 */
export function num(x: number, d = 3): string {
  if (!Number.isFinite(x)) return '—'
  if (x === 0) return '0'
  const a = Math.abs(x)
  if (a >= 1e6 || a < 1e-3) { const e = Math.floor(Math.log10(a)); return `${(x / 10 ** e).toFixed(Math.max(0, d - 1))}×10${String(e).split('').map(c => SUP[c]).join('')}` }
  const p = Math.max(0, d - 1 - Math.floor(Math.log10(a)))
  return x.toLocaleString('zh-CN', { maximumFractionDigits: Math.min(6, p), minimumFractionDigits: 0 })
}
export function dist(m: number): string {
  const a = Math.abs(m)
  if (!Number.isFinite(m)) return '无界'
  if (a >= 0.1 * LY) return `${num(m / LY)} 光年`
  if (a >= 0.05 * AU) return `${num(m / AU, 4)} AU`
  if (a >= 1e9) return `${num(m / 1e7, 4)} 万公里`
  if (a >= 1000) return `${num(m / 1000, 4)} 公里`
  return `${num(m)} 米`
}
export const speed = (v: number) => (Math.abs(v) >= 100 ? `${num(v / 1000, 4)} km/s` : `${num(v, 3)} m/s`)
export function mass(m: number): string {
  const kg = `${num(m)} kg`
  if (m >= 0.01 * M_SUN) return `${kg}（${num(m / M_SUN)} 倍太阳）`
  if (m >= 0.1 * M_JUP) return `${kg}（${num(m / M_JUP)} 倍木星）`
  if (m >= 1e-3 * M_EARTH) return `${kg}（${num(m / M_EARTH)} 倍地球）`
  return kg
}
export const radius = (r: number) => (r > 0.2 * R_SUN ? `${num(r / R_SUN)} 倍太阳半径` : r > 0.01 * R_EARTH ? `${num(r / 1000, 5)} 公里` : dist(r))
export function span(s: number): string {
  if (!Number.isFinite(s)) return '不闭合'
  const a = Math.abs(s)
  if (a >= 1e4 * YEAR) return `${num(s / YEAR / 1e4)} 万年`
  if (a >= YEAR) return `${num(s / YEAR, 4)} 年`
  if (a >= DAY) return `${num(s / DAY, 4)} 天`
  if (a >= 3600) return `${num(s / 3600, 3)} 小时`
  if (a >= 60) return `${num(s / 60, 3)} 分钟`
  if (a >= 0.1 || a === 0) return `${num(s, 3)} 秒`
  return `${num(s * 1000, 3)} 毫秒`
}
/** 模拟时刻：有历元时给出日期，否则给出经过时间 */
export function clock(epoch: number | null, t: number): { main: string; sub: string } {
  const el = `已过 ${span(t)}`
  if (epoch === null) return { main: `T + ${span(t)}`, sub: '' }
  const d = new Date(epoch + t * 1000)
  if (Number.isNaN(d.getTime()) || Math.abs(t) > 2e11) return { main: `T + ${span(t)}`, sub: '' }
  const p = (n: number) => String(n).padStart(2, '0'), y = d.getUTCFullYear()
  return { main: `${y < 0 ? `前${1 - y}` : y}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`, sub: `UTC，${el}` }
}
export const rateText = (r: number) => (r === 0 ? '静止' : `${span(r)} / 秒`)
/** 距离现在多久 */
export function ago(ms: number): string { const m = Math.max(0, (Date.now() - ms) / 60000); return m < 1 ? '刚刚' : m < 60 ? `${Math.floor(m)} 分钟前` : m < 1440 ? `${Math.floor(m / 60)} 小时前` : `${Math.floor(m / 1440)} 天前` }
