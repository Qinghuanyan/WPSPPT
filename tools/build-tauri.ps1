# build-tauri.ps1 - 编译 Tauri/Rust 版（6~7 MB 单 exe）
# 依赖：rustc + MSVC BuildTools + WebView2（Win11 自带）
param(
  [string]$VcVars = "D:\Microsoft Visual Studio\18\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
  [string]$OutDir = "dist\tauri"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$tauri = Join-Path $root "tauri"
$dest = Join-Path $root $OutDir

if (-not (Test-Path $VcVars)) { throw "vcvars64.bat not found: $VcVars" }

"cargo build --release"
$out = cmd /c "call ""$VcVars"" >nul 2>&1 && cd /d ""$tauri"" && cargo build --release 2>&1"
if ($LASTEXITCODE -ne 0) { $out | Select-Object -Last 40; throw "cargo build failed" }

$exe = Join-Path $tauri "target\release\wps-teleprompter.exe"
if (-not (Test-Path $exe)) { throw "exe not found: $exe" }

New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item $exe (Join-Path $dest "WPS提词器.exe") -Force
Copy-Item (Join-Path $root "addon") $dest -Recurse -Force
New-Item -ItemType Directory -Force -Path (Join-Path $dest "tools") | Out-Null
foreach ($t in @("install-addon.ps1", "uninstall-addon.ps1", "start.bat")) {
  $src = Join-Path $root "tools\$t"
  if (Test-Path $src) { Copy-Item $src (Join-Path $dest "tools") -Force }
}
Copy-Item (Join-Path $root "README.md") $dest -Force

$mb = [math]::Round((Get-Item (Join-Path $dest "WPS提词器.exe")).Length / 1MB, 2)
Write-Host ""
Write-Host ("[ok] {0}  ({1} MB)" -f (Join-Path $dest "WPS提词器.exe"), $mb)
Write-Host "double-click it; WPS add-in install: tools\install-addon.ps1"
