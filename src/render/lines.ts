import * as THREE from 'three'
import { u } from './gl'
import { LOGF, LOGF_P, LOGV, LOGV_P } from './shaders/lib'

/** 屏幕空间等宽线段批次。端点每帧由 CPU 用双精度算出相机相对坐标 */
export class LineBatch {
  mesh: THREE.Mesh
  private a: Float32Array; private b: Float32Array; private c: Float32Array; private e: Float32Array
  private g: THREE.InstancedBufferGeometry; private n = 0
  private mat: THREE.ShaderMaterial
  constructor(private cap = 24000) {
    const g = (this.g = new THREE.InstancedBufferGeometry())
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3])
    const at = (k: string, s: number) => { const f = new Float32Array(cap * s), q = new THREE.InstancedBufferAttribute(f, s); q.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, q); return f }
    this.a = at('aA', 3); this.b = at('aB', 3); this.c = at('aC', 4); this.e = at('aE', 2)
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, uniforms: { uRes: u(new THREE.Vector2()), uW: u(1.2) },
      vertexShader: `${LOGV_P} in vec3 aA,aB; in vec4 aC; in vec2 aE; uniform vec2 uRes; uniform float uW; out vec4 vC; out float vY;
void main(){ vec4 a=viewMatrix*vec4(aA,1.), b=viewMatrix*vec4(aB,1.); const float n=-1e-3; if(a.z>n&&b.z>n){ gl_Position=vec4(2.,2.,2.,1.); return; } if(a.z>n) a=mix(a,b,(a.z-n)/(a.z-b.z)); if(b.z>n) b=mix(b,a,(b.z-n)/(b.z-a.z));
 vec4 p=projectionMatrix*a, q=projectionMatrix*b; vec2 d=(q.xy/q.w-p.xy/p.w)*uRes; float l=length(d); d=l>1e-6?d/l:vec2(1,0); gl_Position=mix(p,q,position.x); float w=uW*.5+.75; gl_Position.xy+=vec2(-d.y,d.x)*position.y*w*2./uRes*gl_Position.w; vY=position.y*w; vC=vec4(aC.rgb,aC.a*mix(aE.x,aE.y,position.x)); ${LOGV} }`,
      fragmentShader: `precision highp float; ${LOGF_P} in vec4 vC; in float vY; uniform float uW; out vec4 o; void main(){ ${LOGF} float a=smoothstep(uW*.5+.75,uW*.5-.35,abs(vY)); o=vec4(vC.rgb,vC.a*a); }` })
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 4
  }
  begin() { this.n = 0 }
  seg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number, al: number, e0 = 1, e1 = 1) {
    const i = this.n; if (i >= this.cap) return
    const a3 = i * 3, a4 = i * 4
    this.a[a3] = ax; this.a[a3 + 1] = ay; this.a[a3 + 2] = az; this.b[a3] = bx; this.b[a3 + 1] = by; this.b[a3 + 2] = bz
    this.c[a4] = r; this.c[a4 + 1] = g; this.c[a4 + 2] = b; this.c[a4 + 3] = al; this.e[i * 2] = e0; this.e[i * 2 + 1] = e1
    this.n++
  }
  end(w: number, h: number, width: number) {
    this.g.instanceCount = this.n; this.mesh.visible = this.n > 0
    for (const [k, s] of [['aA', 3], ['aB', 3], ['aC', 4], ['aE', 2]] as const) { const q = this.g.getAttribute(k) as THREE.InstancedBufferAttribute; q.clearUpdateRanges(); q.addUpdateRange(0, this.n * s); q.needsUpdate = true }
    this.mat.uniforms.uRes.value.set(w, h); this.mat.uniforms.uW.value = width
  }
}
