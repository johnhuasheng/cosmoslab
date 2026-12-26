/** 全部物理量使用 SI 单位（m, kg, s, K）。 */
export const G0 = 6.6743e-11
export const C = 299792458
export const AU = 1.495978707e11
export const DAY = 86400
export const YEAR = 365.25 * DAY
export const KM = 1000
export const M_SUN = 1.98847e30
export const R_SUN = 6.957e8
export const M_EARTH = 5.9722e24
export const R_EARTH = 6.371e6
export const M_JUP = 1.89813e27
export const R_JUP = 6.9911e7
export const M_MOON = 7.342e22
export const R_MOON = 1.7374e6
export const SIGMA_SB = 5.670374419e-8
export const L_SUN = 3.828e26
export const T_SUN = 5772

/** 史瓦西半径 */
export const schwarzschild = (m: number, G = G0) => (2 * G * m) / (C * C)
export const density = (m: number, r: number) => m / ((4 / 3) * Math.PI * r * r * r)
export const radiusFromDensity = (m: number, rho: number) => Math.cbrt((3 * m) / (4 * Math.PI * rho))
/** 斯特藩-玻尔兹曼光度 */
export const luminosity = (r: number, T: number) => 4 * Math.PI * r * r * SIGMA_SB * T ** 4
