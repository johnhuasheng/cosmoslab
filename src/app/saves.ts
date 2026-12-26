import type { BodyDef } from '../data/types'
import type { FullState } from '../physics/protocol'
import type { CamKey } from '../render/camera'
import { GALAXY_SCENES, type GalaxyState } from '../render/galaxy'

export interface SaveData {
  id?: number; name: string; date: number; kind: 'save' | 'snapshot' | 'auto'; title: string; expId: string; params: Record<string, number>
  epoch: number | null; rate: number; G: number; defs: BodyDef[]; state: FullState; focus: number; cam: { yaw: number; pitch: number; dist: number }
  view: Record<string, unknown>; frames: CamKey[]; thumb?: Blob
  galaxy?: { key: string; rate: number; state: GalaxyState }
}
// 连接一直保持打开：画面繁忙时重新打开数据库可能要等十几秒
let conn: Promise<IDBDatabase> | null = null
const open = () => (conn ??= new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('cosmoslab', 1); r.onupgradeneeded = () => r.result.createObjectStore('saves', { keyPath: 'id', autoIncrement: true })
  r.onsuccess = () => { const db = r.result; db.onversionchange = () => { db.close(); conn = null }; db.onclose = () => { conn = null }; ok(db) }; r.onerror = () => { conn = null; no(r.error) }
}))
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise<T>((ok, no) => { const t = db.transaction('saves', mode), r = f(t.objectStore('saves')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error) })
}
/** 自动保存固定写在这一条，不会越积越多 */
export const AUTO_ID = -1
export const getSave = (id: number) => tx('readonly', s => s.get(id) as IDBRequest<SaveData | undefined>)
export const putSave = (d: SaveData) => tx('readwrite', s => s.put(d))
export const listSaves = async () => (await tx('readonly', s => s.getAll() as IDBRequest<SaveData[]>)).sort((a, b) => b.date - a.date)
export const deleteSave = (id: number) => tx('readwrite', s => s.delete(id))

const b64 = (a: ArrayBufferView) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s) }
const un64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export function toJSON(d: SaveData): string {
  const { thumb: _t, id: _i, ...o } = d; void _t; void _i
  const p = d.state.particles
  const g = d.galaxy && { ...d.galaxy, state: { ...d.galaxy.state, pos: b64(d.galaxy.state.pos), vel: b64(d.galaxy.state.vel) } }
  return JSON.stringify({ format: 'cosmoslab-save', version: 1, ...o, galaxy: g, state: { ...d.state, particles: p ? { mass: p.mass, eps: p.eps, s: b64(p.s), kind: b64(p.kind) } : null } })
}
export function fromJSON(text: string): SaveData {
  const o = JSON.parse(text)
  if (o.format !== 'cosmoslab-save' || !Array.isArray(o.defs) || !Array.isArray(o.state?.bodies)) throw new Error('不是有效的 CosmosLab 存档')
  const bad = (o.state.bodies as Record<string, unknown>[]).some(b => ['id', 'm', 'r', 'x', 'y', 'z', 'vx', 'vy', 'vz'].some(k => !Number.isFinite(b[k])))
  if (bad) throw new Error('存档中的天体数据不完整')
  const p = o.state.particles
  if (p) o.state.particles = { mass: p.mass, eps: p.eps, s: new Float64Array(un64(p.s).buffer), kind: un64(p.kind) }
  if (o.galaxy) {
    const g = o.galaxy, q = g.state; if (!(g.key in GALAXY_SCENES) || !q || !Array.isArray(q.core)) throw new Error('存档中的星系数据不完整')
    q.pos = new Float32Array(un64(q.pos).buffer); q.vel = new Float32Array(un64(q.vel).buffer)
    if (!q.tex || q.pos.length !== q.tex * q.tex * 4 || q.vel.length !== q.pos.length || q.core.length !== GALAXY_SCENES[g.key].galaxies.length) throw new Error('存档中的星系数据不完整')
  }
  return o as SaveData
}
/** 手机预览页运行在受限框架中，不提供下载和摄像头 */
export const PREVIEW = import.meta.env.VITE_PREVIEW === '1'
export function download(data: Blob | string, name: string, type = 'text/plain') {
  if (PREVIEW) throw new Error('预览页不支持下载文件，请使用电脑版')
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data), a = document.createElement('a')
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 20000)
}
