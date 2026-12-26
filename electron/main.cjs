// CosmosLab 桌面版：用自定义协议提供本地文件，不访问网络
const { app, BrowserWindow, protocol, screen, session, net, Menu, shell } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..', 'dist'), ORIGIN = 'app://cosmoslab'
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }])
// 双显卡笔记本上强制使用独立显卡
app.commandLine.appendSwitch('force_high_performance_gpu')
app.commandLine.appendSwitch('ignore-gpu-blocklist')
// 关闭 Chromium 自带的联网行为（组件更新、拼写词典）
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('disable-background-networking')
const BENCH = process.env.COSMOSLAB_BENCH ? path.resolve(process.env.COSMOSLAB_BENCH) : ''
if (BENCH) {
  app.setPath('userData', path.join(BENCH, 'profile')) // 独立的配置目录，不改动用户的画质设置
  // 被其他窗口遮挡时仍按正常速度渲染，否则测得的帧率无效
  app.commandLine.appendSwitch('disable-renderer-backgrounding'); app.commandLine.appendSwitch('disable-backgrounding-occluded-windows'); app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
}
if (!app.requestSingleInstanceLock()) app.quit()

function open() {
  const w = new BrowserWindow({ width: 1600, height: 940, minWidth: 900, minHeight: 600, backgroundColor: '#050608', autoHideMenuBar: true, title: 'CosmosLab 宇宙沙盒实验室', icon: path.join(__dirname, '..', 'build', 'icon.png'), webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } })
  Menu.setApplicationMenu(null)
  w.webContents.on('before-input-event', (e, k) => {
    if (k.type !== 'keyDown') return
    if (k.key === 'F11') { w.setFullScreen(!w.isFullScreen()); e.preventDefault() } else if (k.key === 'F12') w.webContents.toggleDevTools(); else if (k.key === 'F5') w.reload()
  })
  w.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) void shell.openExternal(url); return { action: 'deny' } })
  w.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN)) e.preventDefault() })
  void w.loadURL(ORIGIN + '/index.html' + (process.env.COSMOSLAB_QUERY || ''))
  return w
}
app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus() } })
app.on('window-all-closed', () => app.quit())
void app.whenReady().then(() => {
  protocol.handle('app', async req => {
    const file = path.normalize(path.join(ROOT, decodeURIComponent(new URL(req.url).pathname)))
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return new Response('禁止访问', { status: 403 })
    const r = await net.fetch(pathToFileURL(file).toString()), h = new Headers(r.headers)
    if (file.endsWith('.wasm')) h.set('content-type', 'application/wasm')
    return new Response(r.body, { status: r.status, headers: h })
  })
  // 只允许本应用使用摄像头（用户点击“开启摄像头手势”时）与全屏；其余权限一律拒绝
  const ok = (p, d) => p === 'fullscreen' || (p === 'media' && !(d?.mediaTypes ?? []).includes('audio') && d?.mediaType !== 'audio')
  session.defaultSession.setPermissionRequestHandler((wc, p, cb, d) => cb(wc.getURL().startsWith(ORIGIN) && ok(p, d)))
  session.defaultSession.setPermissionCheckHandler((_wc, p, origin, d) => origin.startsWith(ORIGIN) && ok(p, d))
  session.defaultSession.setSpellCheckerEnabled(false)
  // 离线保证：拦截一切外部请求
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }))
  const w = open()
  // 自动帧率测试：COSMOSLAB_BENCH=输出文件夹。写入 bench.json 和每个场景的截图后退出
  if (BENCH) {
    const dir = BENCH, fs = require('node:fs'), js = c => w.webContents.executeJavaScript(c), wait = ms => new Promise(r => setTimeout(r, ms))
    void (async () => {
      try {
        fs.mkdirSync(dir, { recursive: true }); w.setBounds(screen.getPrimaryDisplay().workArea); w.focus(); await wait(500)
        let hidden = 0; w.on('minimize', () => { hidden++; w.restore() }) // 最小化期间的数据无效，记录次数
        for (let i = 0; i < 120 && !(await js('!!window.ui && ui().ready')); i++) await wait(500)
        const rows = await js('runBench()'), minimized = hidden; if (minimized) console.log(`BENCH 警告：测试期间窗口被最小化 ${minimized} 次，数据可能无效`); fs.writeFileSync(path.join(dir, 'bench.json'), JSON.stringify({ gpu: await js('lab.engine.rendererName'), dpr: await js('devicePixelRatio'), size: await js('[innerWidth, innerHeight]'), valid: !minimized, minimized, rows }, null, 2)); console.log('BENCH', JSON.stringify(rows))
        const shots = { solar: "lab.loadExperiment('solar')", earth: 'lab.engine.rig.flyTo(4,3,{instant:true})', jupiter: 'lab.engine.rig.flyTo(6,3.4,{instant:true})', saturn: 'lab.engine.rig.flyTo(7,4.5,{instant:true})', sun: 'lab.engine.rig.flyTo(1,3.2,{instant:true})', blackhole: "lab.loadExperiment('gargantua')", impact: "lab.loadExperiment('impact')", spiral: "lab.loadGalaxy('spiral')", collision: "lab.loadGalaxy('collision')" }
        await js("setUI({ welcome: false }); lab.setQuality('ultra', false)")
        for (const [n, c] of Object.entries(shots)) {
          await js(c + ';0'); await wait(2500); for (let i = 0; i < 200 && await js('lab.engine.lib.busy'); i++) await wait(100)
          const until = { impact: 'ui().impacts.length > 0', collision: 'lab.engine.galaxy.time >= 250' }[n]; if (until) { let ok = false; for (let i = 0; i < 450 && !ok; i++) { ok = await js(until); if (!ok) await wait(100) } if (!ok) console.log('BENCH 警告：截图条件未达到', n) }
          await wait(1200); fs.writeFileSync(path.join(dir, n + '.png'), (await w.webContents.capturePage()).toPNG()) }
      } catch (e) { console.log('BENCH 失败', e.message); process.exitCode = 1 }
      app.quit()
    })()
  }
  // 自动冒烟测试：COSMOSLAB_SMOKE=截图路径
  if (process.env.COSMOSLAB_SMOKE) {
    w.webContents.on('console-message', e => console.log('[页面]', e.message))
    setTimeout(async () => {
      try { console.log('SMOKE', await w.webContents.executeJavaScript('JSON.stringify({ready:ui().ready,error:ui().error,n:ui().list.length,t:ui().tele.time,gpu:lab.engine?.rendererName})')); require('node:fs').writeFileSync(process.env.COSMOSLAB_SMOKE, (await w.webContents.capturePage()).toPNG()) } catch (e) { console.log('SMOKE 失败', e.message) }
      app.exit(0)
    }, 22000)
  }
})
