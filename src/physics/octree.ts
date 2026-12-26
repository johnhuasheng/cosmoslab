/**
 * Barnes-Hut 八叉树。所有粒子等质量，用于星团自引力。
 * 复杂度 O(N log N)，开角 theta 越小越精确。
 */
export class Octree {
  private cap = 0
  private child!: Int32Array
  private mass!: Float64Array
  private cx!: Float64Array
  private cy!: Float64Array
  private cz!: Float64Array
  private half!: Float64Array
  private leaf!: Int32Array
  private count = 0
  private stack = new Int32Array(4096)

  private ensure(n: number) {
    const need = n * 4 + 64
    if (need <= this.cap) return
    this.cap = need
    this.child = new Int32Array(need * 8)
    this.mass = new Float64Array(need)
    this.cx = new Float64Array(need); this.cy = new Float64Array(need); this.cz = new Float64Array(need)
    this.half = new Float64Array(need)
    this.leaf = new Int32Array(need)
  }

  private node(h: number) {
    const i = this.count++
    this.child.fill(0, i * 8, i * 8 + 8)
    this.mass[i] = this.cx[i] = this.cy[i] = this.cz[i] = 0
    this.half[i] = h; this.leaf[i] = -1
    return i
  }

  /** s: 每粒子 stride 个数，前三个是坐标 */
  build(s: Float64Array, n: number, m: number, stride = 6) {
    this.ensure(n * 2)
    this.count = 0
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
    for (let i = 0; i < n; i++) {
      const x = s[i * stride], y = s[i * stride + 1], z = s[i * stride + 2]
      if (x < x0) x0 = x; if (x > x1) x1 = x
      if (y < y0) y0 = y; if (y > y1) y1 = y
      if (z < z0) z0 = z; if (z > z1) z1 = z
    }
    const H = Math.max(x1 - x0, y1 - y0, z1 - z0) / 2 * 1.0001 + 1e-9
    const X = (x0 + x1) / 2, Y = (y0 + y1) / 2, Z = (z0 + z1) / 2
    this.node(H)
    for (let i = 0; i < n; i++) {
      const x = s[i * stride], y = s[i * stride + 1], z = s[i * stride + 2]
      let nd = 0, bx = X, by = Y, bz = Z, h = H, depth = 0
      for (;;) {
        const M = this.mass[nd]
        const wasLeaf = this.leaf[nd], empty = M === 0
        this.cx[nd] += x * m; this.cy[nd] += y * m; this.cz[nd] += z * m; this.mass[nd] = M + m
        if (empty) { this.leaf[nd] = i; break }
        if (this.count + 2 > this.cap || depth > 48) { this.leaf[nd] = -1; break }
        h *= 0.5
        if (wasLeaf >= 0) {
          this.leaf[nd] = -1
          const j = wasLeaf, jx = s[j * stride], jy = s[j * stride + 1], jz = s[j * stride + 2]
          const oj = (jx > bx ? 1 : 0) | (jy > by ? 2 : 0) | (jz > bz ? 4 : 0)
          const c = this.node(h)
          this.child[nd * 8 + oj] = c
          this.leaf[c] = j; this.mass[c] = m
          this.cx[c] = jx * m; this.cy[c] = jy * m; this.cz[c] = jz * m
        }
        const o = (x > bx ? 1 : 0) | (y > by ? 2 : 0) | (z > bz ? 4 : 0)
        bx += o & 1 ? h : -h; by += o & 2 ? h : -h; bz += o & 4 ? h : -h
        let c = this.child[nd * 8 + o]
        if (!c) { c = this.node(h); this.child[nd * 8 + o] = c }
        nd = c; depth++
      }
    }
    for (let k = 0; k < this.count; k++) {
      const M = this.mass[k]
      if (M > 0) { this.cx[k] /= M; this.cy[k] /= M; this.cz[k] /= M }
    }
  }

  /** 把 (x,y,z) 处的加速度写入 out[o..o+2]（叠加） */
  accel(x: number, y: number, z: number, self: number, G: number, theta: number, eps2: number, out: Float64Array, o: number) {
    const st = this.stack, th2 = theta * theta
    let sp = 0, ax = 0, ay = 0, az = 0
    st[sp++] = 0
    while (sp > 0) {
      const k = st[--sp]
      if (this.leaf[k] === self) continue
      const dx = this.cx[k] - x, dy = this.cy[k] - y, dz = this.cz[k] - z
      const d2 = dx * dx + dy * dy + dz * dz, w = this.half[k] * 2
      if (this.leaf[k] >= 0 || w * w < th2 * d2) {
        const q = d2 + eps2, f = (G * this.mass[k]) / (q * Math.sqrt(q))
        ax += dx * f; ay += dy * f; az += dz * f
      } else {
        for (let c = 0; c < 8; c++) { const ch = this.child[k * 8 + c]; if (ch) st[sp++] = ch }
      }
    }
    out[o] += ax; out[o + 1] += ay; out[o + 2] += az
  }
}
