/**
 * 克尔（自转黑洞）零测地线，克尔–席尔德直角坐标，G = c = 1，长度单位 r_s = 2M = 1。
 *
 * 哈密顿量 H = ½(−E² + p² − f S²)，S = E + l·p，E = 1。
 * 从相机向外逆着光线追踪，等价于在自旋相反（−a）的时空中正向追踪一条光线，因此下面的 a 取负值传入。
 * 着色器（KERR_GLSL）与这里的 TypeScript 版本是同一组公式，后者用于和解析解对照的测试。
 */
export const M = 0.5
export type V3 = [number, number, number]

/** chi 为无量纲自旋 a/M，返回以 r_s 为单位的半径 */
export const horizon = (chi: number) => M * (1 + Math.sqrt(1 - chi * chi))
export function isco(chi: number) {
  const z1 = 1 + Math.cbrt(1 - chi * chi) * (Math.cbrt(1 + chi) + Math.cbrt(1 - chi)), z2 = Math.sqrt(3 * chi * chi + z1 * z1)
  return M * (3 + z2 - Math.sign(chi || 1) * Math.sqrt((3 - z1) * (3 + z1 + 2 * z2)))
}
/** 赤道面光子圆轨道的半径与临界碰撞参数；chi > 0 为顺行 */
export function photonOrbit(chi: number) {
  const r = 2 * M * (1 + Math.cos((2 / 3) * Math.acos(-chi))), a = chi * M
  return { r, b: chi === 0 ? 3 * Math.sqrt(3) * M : (r * r * (3 * M - r) / (a * (r - M)) - a * a * (r + M) / (a * (r - M))) }
}

/** 位置处的径向坐标、f、l 及其与动量的组合 */
export function field(x: V3, p: V3, a: number) {
  const R2 = x[0] ** 2 + x[1] ** 2 + x[2] ** 2, k = R2 - a * a, r2 = 0.5 * (k + Math.sqrt(k * k + 4 * a * a * x[2] ** 2)), r = Math.sqrt(r2), D = r2 * r2 + a * a * x[2] ** 2, q = 1 / (r2 + a * a)
  const f = 2 * M * r2 * r / D, l: V3 = [(r * x[0] + a * x[1]) * q, (r * x[1] - a * x[0]) * q, x[2] / r], S = 1 + l[0] * p[0] + l[1] * p[1] + l[2] * p[2]
  return { r, r2, D, q, f, l, S, k }
}
export const hamiltonian = (x: V3, p: V3, a: number) => { const g = field(x, p, a); return 0.5 * (p[0] ** 2 + p[1] ** 2 + p[2] ** 2 - 1 - g.f * g.S * g.S) }
export function deriv(x: V3, p: V3, a: number): { v: V3; F: V3; r: number } {
  const { r, r2, D, q, f, l, S, k } = field(x, p, a), a2z = a * a * x[2], w = r * (2 * r2 - k)
  const gr: V3 = [r2 * x[0] / w, r2 * x[1] / w, (r2 * x[2] + a2z) / w], N = r * (x[0] * p[0] + x[1] * p[1]) + a * (x[1] * p[0] - x[0] * p[1])
  const cf = 2 * M * r2 * (3 / D - 4 * r2 * r2 / (D * D)), cz = -4 * M * r2 * r * a2z / (D * D), cs = (x[0] * p[0] + x[1] * p[1]) * q - 2 * r * N * q * q - x[2] * p[2] / r2
  const F: V3 = [0, 0, 0], e: V3 = [(r * p[0] - a * p[1]) * q, (r * p[1] + a * p[0]) * q, p[2] / r]
  for (let i = 0; i < 3; i++) F[i] = 0.5 * S * S * (cf * gr[i] + (i === 2 ? cz : 0)) + f * S * (cs * gr[i] + e[i])
  return { v: [p[0] - f * S * l[0], p[1] - f * S * l[1], p[2] - f * S * l[2]], F, r }
}
/** 沿方向 d 的零动量（E = 1） */
export function launch(x: V3, d: V3, a: number): V3 {
  const g = field(x, [0, 0, 0], a), n = g.l[0] * d[0] + g.l[1] * d[1] + g.l[2] * d[2], A = 1 - g.f * n * n, B = -g.f * n, C = -1 - g.f, k = (-B + Math.sqrt(B * B - A * C)) / A
  return [d[0] * k, d[1] * k, d[2] * k]
}
/** 中点法步进，与着色器一致。返回是否落入视界 */
export function trace(x: V3, p: V3, a: number, steps = 4000, h = 0.03, far = 30) {
  const rh = M + Math.sqrt(M * M - a * a)
  for (let i = 0; i < steps; i++) {
    const s = deriv(x, p, a); if (s.r < rh * 1.005) return { hit: true, x, p }
    if (s.r > far && x[0] * s.v[0] + x[1] * s.v[1] + x[2] * s.v[2] > 0) return { hit: false, x, p }
    const dt = Math.min(3, Math.max(0.004, h * (s.r - 0.6 * rh))), m = (u: V3, w: V3, t: number): V3 => [u[0] + w[0] * t, u[1] + w[1] * t, u[2] + w[2] * t]
    const q = deriv(m(x, s.v, dt / 2), m(p, s.F, dt / 2), a); x = m(x, q.v, dt); p = m(p, q.F, dt)
  }
  return { hit: true, x, p }
}

/**
 * 光线停止积分（半径 r）后到无穷远剩余的一阶偏折，单位 r_s = 1。停止时的方向 asin(b/r) 已含守恒的碰撞参数 b，最终方向要由它向远离黑洞的一侧转过这个角。
 * 着色器 blackhole.ts 用的是同一公式。
 */
export function exitDeflection(b: number, r: number) { const u = (b / r) ** 2; return ((2 - u) / Math.sqrt(1 - u) - 2) / (2 * b) }

export const KERR_GLSL = /* glsl */`
float kR(vec3 x,float a){ float k=dot(x,x)-a*a; return sqrt(.5*(k+sqrt(k*k+4.*a*a*x.z*x.z))); }
void kDeriv(vec3 x,vec3 p,float a,out vec3 v,out vec3 F){ float k=dot(x,x)-a*a, a2z=a*a*x.z; float r2=max(.5*(k+sqrt(k*k+4.*a2z*x.z)),1e-3), r=sqrt(r2), D=r2*r2+a2z*x.z, q=1./(r2+a*a);
  float f=r2*r/D; vec3 l=vec3((r*x.x+a*x.y)*q,(r*x.y-a*x.x)*q,x.z/r); float S=1.+dot(l,p); vec3 gr=vec3(r2*x.xy,r2*x.z+a2z)/(r*(2.*r2-k)); float xp=dot(x.xy,p.xy), N=r*xp+a*(x.y*p.x-x.x*p.y);
  float cf=r2*(3./D-4.*r2*r2/(D*D)), cz=-2.*r2*r*a2z/(D*D), cs=xp*q-2.*r*N*q*q-x.z*p.z/r2; vec3 e=vec3((r*p.x-a*p.y)*q,(r*p.y+a*p.x)*q,p.z/r);
  v=p-f*S*l; F=.5*S*S*(cf*gr+vec3(0,0,cz))+f*S*(cs*gr+e); }
/** 给定切向动量（碰撞参数 / 半径）后由零条件求径向动量，保证阴影大小与 E、L 的定义一致 */
vec3 kLaunch(vec3 x,vec3 d,float a,float k){ float r=kR(x,a), r2=r*r, q=1./(r2+a*a), f=min(r2*r/(r2*r2+a*a*x.z*x.z),.96); vec3 l=vec3((r*x.x+a*x.y)*q,(r*x.y-a*x.x)*q,x.z/r); float n=dot(l,d); vec3 t=(d-l*n)*k; return t+l*(f+(n<0.?-1.:1.)*sqrt(max(1.-(1.-f)*dot(t,t),0.)))/(1.-f); }
vec3 kExit(vec3 x,vec3 p,float a){ float r=kR(x,a), q=1./(r*r+a*a); vec3 l=vec3((r*x.x+a*x.y)*q,(r*x.y-a*x.x)*q,x.z/r); vec3 t=p-l*dot(l,p); return normalize(t+l*sqrt(max(1.-dot(t,t),0.))); }
`
