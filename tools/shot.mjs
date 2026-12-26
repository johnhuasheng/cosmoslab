// 用法: node tools/shot.mjs <脚本.mjs>；脚本导出 default async (page, snap) => {}
import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const [file, url = 'http://127.0.0.1:5173/dev.html', size = '960x540'] = process.argv.slice(2), [W, H] = size.split('x').map(Number)
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(process.env.CHROME_ARGS?.split(' ') ?? [])] })
const p = await b.newPage({ viewport: { width: W, height: H } })
const seen = new Set()
const once = (k, t) => { if (/useProgram|too many errors/.test(t)) return; const e = t.split('\n').filter(l => /ERROR|^>|warning X/.test(l)).slice(0, 6).join('\n') || t.slice(0, 400); if (!seen.has(e) && seen.size < 12) { seen.add(e); console.log('[' + k + ']', e) } }
p.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|Slow network/.test(m.text())) once(m.type(), m.text()) })
p.on('pageerror', e => console.log('[异常]', e.message, e.stack?.split('\n').slice(0, 4).join(' | ')))
await p.goto(url)
const t0 = Date.now()
const snap = async (name) => { await p.screenshot({ path: `/tmp/shots/${name}.png`, timeout: 90000 }); console.log('截图', name, ((Date.now() - t0) / 1000).toFixed(1) + 's') }
try { await (await import(pathToFileURL(path.resolve(file)).href)).default(p, snap, { W, H }) } catch (e) { console.log('失败', e.message) }
await b.close()
