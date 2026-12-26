import { create } from 'zustand'
import type { ViewOptions } from '../render/engine'
import type { CamMode } from '../render/camera'
import type { PostParams } from '../render/post'
import { DEFAULT_POST } from '../render/post'
import type { QualityName } from '../render/quality'
import type { SimStats } from '../physics/types'
import type { BodyType } from '../data/types'

export type Panel = 'scenes' | 'create' | 'galaxy' | 'photo' | 'data' | 'gesture' | 'saves' | 'settings'
export interface Draft {
  type: BodyType | 'cluster'; name: string; m: number; r: number; T: number; spin: number
  atmo: number; color: string; useColor: boolean; ocean: number; clouds: number; ring: boolean
  vel: 'drag' | 'circular' | 'retro' | 'escape' | 'rest' | 'custom'; speed: number; dir: number; elev: number
  clusterN: number; clusterR: number; replaceId?: number
}
export interface Item { id: number; name: string; type: BodyType; parent?: number; color: string }
export interface Impact { time: number; aId: number; bId: number; a: string; b: string; outcome: string; vImp: number; angle: number; energy: number; scale: number }
export interface Toast { id: number; text: string; action?: { label: string; run: () => void } }
export interface Tele { time: number; start: number; end: number; rate: number; maxRate: number; limited: boolean; slow: boolean; fps: number; rw: number; rh: number; stats: SimStats | null; busy: boolean; tick: number }

export interface UIState {
  ready: boolean; error: string; panel: Panel | null; selected: number; inspector: boolean
  mode: 'system' | 'galaxy'; expId: string; params: Record<string, number>; galaxyKey: string; title: string
  paused: boolean; rate: number; G: number; galaxyRate: number; epoch: number | null
  replay: { on: boolean; t: number; speed: number; playing: boolean; multi: number }
  tele: Tele; list: Item[]; view: ViewOptions; post: PostParams; cam: CamMode; fov: number; quality: QualityName; dynamicRes: boolean
  hideUI: boolean; tool: 'select' | 'place' | 'throw'; draft: Draft | null; placeInfo: string
  toasts: Toast[]; impacts: Impact[]; autoSlow: boolean; frames: number; playing: boolean; recording: boolean; loop: boolean
  gesture: { on: boolean; status: string; name: string }
  sound: { on: boolean; volume: number; music: boolean; science: boolean }
  undo: number; redo: number; pair: number; bench: string
  /** 讲解导览：当前路线、站点、是否自动前进、本站已过时间占比 */
  tour: { id: string; i: number; auto: boolean; f: number } | null
  welcome: boolean
}
const saved = (() => { try { return JSON.parse(localStorage.getItem('cosmoslab') ?? '{}') as Partial<UIState> } catch { return {} } })()
export const useUI = create<UIState>(() => ({
  ready: false, error: '', panel: null, selected: 0, inspector: false,
  mode: 'system', expId: 'solar', params: {}, galaxyKey: 'spiral', title: '标准太阳系',
  paused: false, rate: 86400, G: 1, galaxyRate: 30, epoch: null,
  replay: { on: false, t: 0, speed: 86400, playing: false, multi: 0 },
  tele: { time: 0, start: 0, end: 0, rate: 0, maxRate: Infinity, limited: false, slow: false, fps: 60, rw: 0, rh: 0, stats: null, busy: true, tick: 0 },
  list: [], view: { scaleMode: 'enhanced', enhance: 1, orbits: true, trails: false, velocity: false, gravity: false, labels: true, distances: false, trailFrame: 0, ringRocks: true },
  post: { ...DEFAULT_POST }, cam: 'orbit', fov: 42, quality: 'high', dynamicRes: true,
  hideUI: false, tool: 'select', draft: null, placeInfo: '', toasts: [], impacts: [], autoSlow: true, frames: 0, playing: false, recording: false, loop: false,
  gesture: { on: false, status: '未开启', name: '' }, sound: { on: false, volume: 0.6, music: true, science: false }, undo: 0, redo: 0, pair: 0, bench: '', tour: null, welcome: false,
  ...saved,
}))
export const ui = useUI.getState
export const setUI = (p: Partial<UIState> | ((s: UIState) => Partial<UIState>)) => useUI.setState(p)
/** 只有偏好设置写入 localStorage；场景存档使用 IndexedDB */
export function persist() { if (ui().bench) return /* 帧率测试中的临时画质不写入用户设置 */; const { quality, dynamicRes, sound, autoSlow } = ui(); try { localStorage.setItem('cosmoslab', JSON.stringify({ quality, dynamicRes, sound: { ...sound, on: false }, autoSlow })) } catch { /* 隐私模式下忽略 */ } }
/** 首次使用时显示欢迎卡片 */
export const firstRun = (() => { try { return !localStorage.getItem('cosmoslab-welcome') } catch { return false } })()
export function dismissWelcome() { setUI({ welcome: false }); try { localStorage.setItem('cosmoslab-welcome', '1') } catch { /* 隐私模式下忽略 */ } }
export const hadSaved = !!saved.quality
let tid = 1
export function toast(text: string, action?: Toast['action'], ms = 6000) { const id = tid++; setUI(s => ({ toasts: [...s.toasts.slice(-2), { id, text, action }] })); setTimeout(() => setUI(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), ms) }
