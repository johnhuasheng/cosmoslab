export type V3 = [number, number, number]

export interface Elements {
  a: number      // 半长轴（双曲线为负）
  e: number
  i: number      // 弧度
  Om: number     // 升交点黄经
  w: number      // 近心点幅角
  M: number      // 平近点角
  nu: number     // 真近点角
  period: number // 双曲线为 Infinity
  rp: number     // 近心距
  ra: number     // 远心距（双曲线为 Infinity）
  energy: number // 比轨道能
  h: number
  /** 近心点方向与轨道平面内垂直方向单位矢量 */
  P: V3
  Q: V3
}

const TAU = Math.PI * 2
export const mod = (x: number, m: number) => ((x % m) + m) % m

export function solveKepler(M: number, e: number): number {
  if (e < 1) {
    M = mod(M + Math.PI, TAU) - Math.PI
    let E = e > 0.8 ? Math.PI * Math.sign(M || 1) : M
    for (let k = 0; k < 60; k++) {
      const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E))
      E -= d
      if (Math.abs(d) < 1e-14) break
    }
    return E
  }
  let H = Math.asinh(M / e)
  for (let k = 0; k < 80; k++) {
    const d = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1)
    H -= d
    if (Math.abs(d) < 1e-14 * Math.max(1, Math.abs(H))) break
  }
  return H
}

/** 轨道根数 → 相对状态矢量（z 轴为参考平面法向） */
export function stateFromElements(mu: number, a: number, e: number, i: number, Om: number, w: number, M: number): { r: V3; v: V3 } {
  const E = solveKepler(M, e)
  let xp, yp, vxp, vyp
  if (e < 1) {
    const b = Math.sqrt(1 - e * e), n = Math.sqrt(mu / (a * a * a))
    const c = Math.cos(E), s = Math.sin(E), Ed = n / (1 - e * c)
    xp = a * (c - e); yp = a * b * s
    vxp = -a * s * Ed; vyp = a * b * c * Ed
  } else {
    const A = Math.abs(a), b = Math.sqrt(e * e - 1), n = Math.sqrt(mu / (A * A * A))
    const c = Math.cosh(E), s = Math.sinh(E), Hd = n / (e * c - 1)
    xp = A * (e - c); yp = A * b * s
    vxp = -A * s * Hd; vyp = A * b * c * Hd
  }
  const cO = Math.cos(Om), sO = Math.sin(Om), ci = Math.cos(i), si = Math.sin(i), cw = Math.cos(w), sw = Math.sin(w)
  const Px = cO * cw - sO * sw * ci, Py = sO * cw + cO * sw * ci, Pz = sw * si
  const Qx = -cO * sw - sO * cw * ci, Qy = -sO * sw + cO * cw * ci, Qz = cw * si
  return {
    r: [Px * xp + Qx * yp, Py * xp + Qy * yp, Pz * xp + Qz * yp],
    v: [Px * vxp + Qx * vyp, Py * vxp + Qy * vyp, Pz * vxp + Qz * vyp],
  }
}

/** 相对状态矢量 → 密切（瞬时二体）轨道根数 */
export function elementsFromState(mu: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): Elements {
  const r = Math.hypot(x, y, z), v2 = vx * vx + vy * vy + vz * vz
  const hx = y * vz - z * vy, hy = z * vx - x * vz, hz = x * vy - y * vx
  const h = Math.hypot(hx, hy, hz) || 1e-300
  const rv = x * vx + y * vy + z * vz
  let ex = (vy * hz - vz * hy) / mu - x / r
  let ey = (vz * hx - vx * hz) / mu - y / r
  let ez = (vx * hy - vy * hx) / mu - z / r
  const e = Math.hypot(ex, ey, ez)
  const energy = v2 / 2 - mu / r
  const a = -mu / (2 * energy)
  const nx = -hy, ny = hx, nn = Math.hypot(nx, ny)
  const i = Math.acos(Math.max(-1, Math.min(1, hz / h)))
  const Om = nn > 1e-12 * h ? mod(Math.atan2(ny, nx), TAU) : 0
  if (e > 1e-10) { ex /= e; ey /= e; ez /= e }
  else { ex = x / r; ey = y / r; ez = z / r }
  const wx = hx / h, wy = hy / h, wz = hz / h
  const qx = wy * ez - wz * ey, qy = wz * ex - wx * ez, qz = wx * ey - wy * ex
  const cosnu = (x * ex + y * ey + z * ez) / r, sinnu = (x * qx + y * qy + z * qz) / r
  const nu = Math.atan2(sinnu, cosnu)
  const cO = Math.cos(Om), sO = Math.sin(Om)
  const cw = ex * cO + ey * sO
  const sw = Math.abs(Math.sin(i)) > 1e-10 ? ez / Math.sin(i) : (-ex * sO + ey * cO) * Math.sign(Math.cos(i))
  const w = mod(Math.atan2(sw, cw), TAU)
  let M: number
  if (e < 1) {
    const E = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(nu), e + Math.cos(nu))
    M = E - e * Math.sin(E)
  } else {
    const H = Math.asinh((Math.sqrt(e * e - 1) * Math.sin(nu)) / (1 + e * Math.cos(nu)))
    M = e * Math.sinh(H) - H
  }
  void rv
  return {
    a, e, i, Om, w, M, nu, energy, h,
    period: energy < 0 ? TAU * Math.sqrt((a * a * a) / mu) : Infinity,
    rp: (h * h) / mu / (1 + e),
    ra: e < 1 ? a * (1 + e) : Infinity,
    P: [ex, ey, ez], Q: [qx, qy, qz],
  }
}

/** 解析推进二体轨道，仅用于验证数值积分器 */
export function propagateKepler(mu: number, r: V3, v: V3, t: number) {
  const el = elementsFromState(mu, ...r, ...v)
  const n = Math.sqrt(mu / Math.abs(el.a) ** 3)
  return stateFromElements(mu, el.a, el.e, el.i, el.Om, el.w, el.M + n * t)
}
