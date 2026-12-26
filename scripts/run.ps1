# CosmosLab 安装与启动脚本，由根目录的 .bat 调用
param([ValidateSet('install','desktop','browser','package')][string]$Action = 'desktop')
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Split-Path $PSScriptRoot -Parent)

function Say($t, $c = 'White') { Write-Host $t -ForegroundColor $c }
function Fail($t) { Say $t 'Red'; exit 1 }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

function Ensure-Node {
  $n = Get-Command node -ErrorAction SilentlyContinue
  if ($n) { $v = [version]((node -v).TrimStart('v')); if ($v -ge [version]'22.12.0') { Say "Node.js $v 已就绪"; return }; Say "当前 Node.js $v 过旧，需要 22.12 或更高版本" 'Yellow' }
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Fail '没有找到 winget。请到 https://nodejs.org 下载并安装 Node.js LTS，然后重新运行本脚本。' }
  Say '正在通过 winget 安装 Node.js LTS（来自 OpenJS 官方包）…'
  winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
  Refresh-Path
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js 安装后仍无法使用，请关闭此窗口后重新运行。' }
}

function Install-Deps {
  Say '正在安装依赖，第一次需要几分钟…'
  npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) {
    Say '官方源下载失败，改用 npmmirror 镜像重试（软件包仍按锁定文件校验完整性）…' 'Yellow'
    $env:npm_config_registry = 'https://registry.npmmirror.com'
    $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Fail '依赖安装失败，请检查网络后重试。' }
  }
  Ensure-Electron
}
# npm 可能跳过 Electron 的安装脚本，这里确认桌面运行程序已下载
function Ensure-Electron {
  if (Test-Path 'node_modules/electron/dist/electron.exe') { return }
  Say '正在下载桌面运行程序 Electron（约 130 MB）…'
  node node_modules/electron/install.js
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path 'node_modules/electron/dist/electron.exe')) {
    Say '官方源下载失败，改用 npmmirror 镜像重试（文件仍按校验值检查）…' 'Yellow'
    $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
    node node_modules/electron/install.js
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path 'node_modules/electron/dist/electron.exe')) { Fail 'Electron 下载失败，请检查网络后重试；也可以先用 start-browser.bat 在浏览器中运行。' }
  }
}
function Build-App { Say '正在构建…'; npm run build; if ($LASTEXITCODE -ne 0) { Fail '构建失败，请把上面的错误信息发给开发者。' } }
function Ensure-Ready { if (-not (Test-Path 'node_modules')) { Ensure-Node; Install-Deps }; if (-not (Test-Path 'dist/index.html')) { Build-App } }

switch ($Action) {
  'install' { Ensure-Node; Install-Deps; Build-App; Say '安装完成。双击 start.bat 启动。' 'Green' }
  'desktop' { Ensure-Ready; Ensure-Electron; Say '正在启动 CosmosLab 桌面版…'; npm run desktop }
  'browser' { Ensure-Ready; Say '浏览器版地址：http://127.0.0.1:4173 ，关闭此窗口即停止。'; Start-Process 'http://127.0.0.1:4173'; npm run preview }
  'package' { Ensure-Node; if (-not (Test-Path 'node_modules')) { Install-Deps }; Ensure-Electron; npm run dist:win
    if ($LASTEXITCODE -ne 0) {
      Say '打包失败，可能是组件下载中断，改用 npmmirror 镜像重试…' 'Yellow'
      $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'; $env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
      npm run dist:win; if ($LASTEXITCODE -ne 0) { Fail '打包失败。' }
    }
    Say '安装程序已生成在 release 文件夹。' 'Green'; Start-Process 'release' }
}
