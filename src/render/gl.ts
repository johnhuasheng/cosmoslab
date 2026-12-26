import * as THREE from 'three'
import { BAKE_VERT } from './shaders/bake'

export const PASS_GEO = new THREE.BufferGeometry()
const geo = PASS_GEO
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9)
const cam = new THREE.Camera()
const scene = new THREE.Scene()
const mesh = new THREE.Mesh(geo)
mesh.frustumCulled = false
scene.add(mesh)

export type Uniforms = Record<string, THREE.IUniform>
/** 全屏三角形通道 */
export class Pass {
  mat: THREE.ShaderMaterial
  constructor(frag: string, uniforms: Uniforms, public name = '') {
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, name })
  }
  get u() { return this.mat.uniforms }
  render(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, face = 0) {
    mesh.material = this.mat
    r.setRenderTarget(target, face)
    r.render(scene, cam)
  }
}
export const u = <T>(value: T): THREE.IUniform<T> => ({ value })

/** 以极轴为 z 的经纬球 */
export function polarSphere(w: number, h: number) {
  const p: number[] = [], idx: number[] = []
  for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) {
    const la = Math.PI * (j / h - 0.5), lo = Math.PI * 2 * (i / w)
    p.push(Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la))
  }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const a = j * (w + 1) + i, b = a + w + 1; idx.push(a, a + 1, b, b, a + 1, b + 1) }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(idx)
  return g
}
