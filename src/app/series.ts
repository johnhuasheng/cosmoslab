/** 随模拟时间记录的曲线；超过上限时隔点抽稀，保留整段历史 */
export class Series {
  t: number[] = []; y: number[] = []
  constructor(public label: string, public unit = '', public max = 1600) {}
  push(t: number, y: number) {
    if (!Number.isFinite(y)) return
    const l = this.t.length
    if (l && t <= this.t[l - 1]) { if (t === this.t[l - 1]) return; const k = this.t.findIndex(v => v >= t); this.t.length = this.y.length = Math.max(0, k) }
    this.t.push(t); this.y.push(y)
    if (this.t.length > this.max) { const f = (_: number, i: number) => i % 2 === 0 || i > this.max * 0.8; this.t = this.t.filter(f); this.y = this.y.filter(f) }
  }
  clear() { this.t = []; this.y = [] }
}
export function toCSV(series: Series[]): string {
  const ts = [...new Set(series.flatMap(s => s.t))].sort((a, b) => a - b), maps = series.map(s => new Map(s.t.map((t, i) => [t, s.y[i]])))
  const q = (s: string) => `"${s.replaceAll('"', '""')}"`
  return '\ufeff' + [['时间 (s)', ...series.map(s => q(s.unit ? `${s.label} (${s.unit})` : s.label))].join(','), ...ts.map(t => [t, ...maps.map(m => m.get(t) ?? '')].join(','))].join('\r\n')
}
