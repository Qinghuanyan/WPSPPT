# build-portable.ps1 - 打包绿色版（不依赖 electron-builder）
# 输出: dist\win-unpacked\WPS提词器.exe （整目录拷走即用）
param(
  [string]$Out = "dist\win-unpacked"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $root "node_modules\electron\dist"
$dest = Join-Path $root $Out

if (-not (Test-Path (Join-Path $electron "electron.exe"))) {
  throw "electron runtime not found: $electron (run npm install first)"
}

"clean $dest"
Get-Process -Name "WPS提词器" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep 1
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
New-Item -ItemType Directory -Force -Path $dest | Out-Null

"copy runtime"
Copy-Item (Join-Path $electron "*") $dest -Recurse -Force
Remove-Item (Join-Path $dest "resources\default_app.asar") -ErrorAction SilentlyContinue

"copy app"
$appDir = Join-Path $dest "resources\app"
New-Item -ItemType Directory -Force -Path $appDir | Out-Null
Copy-Item (Join-Path $root "src") $appDir -Recurse -Force
Copy-Item (Join-Path $root "assets") $appDir -Recurse -Force
Copy-Item (Join-Path $root "addon") $appDir -Recurse -Force
Copy-Item (Join-Path $root "tools") $appDir -Recurse -Force
Copy-Item (Join-Path $root "package.json") $appDir -Force
Copy-Item (Join-Path $root "README.md") $appDir -Force

"trim locales"
$keep = @('zh-CN.pak', 'zh-TW.pak', 'en-US.pak')
Get-ChildItem (Join-Path $dest "locales") -File -ErrorAction SilentlyContinue |
  Where-Object { $keep -notcontains $_.Name } | Remove-Item -Force -ErrorAction SilentlyContinue

"rename exe"
Rename-Item (Join-Path $dest "electron.exe") "WPS提词器.exe"

$size = (Get-ChildItem $dest -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB
Write-Host ""
Write-Host ("[ok] built {0}  ({1:N0} MB)" -f (Join-Path $dest "WPS提词器.exe"), $size)
Write-Host "Run it, then install the WPS add-in: tools\install-addon.ps1 (already shipped inside the folder)."
