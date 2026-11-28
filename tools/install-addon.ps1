# install-addon.ps1 - install the WPS add-in (offline) into %APPDATA%\kingsoft\wps\jsaddons
# Usage: powershell -ExecutionPolicy Bypass -File tools\install-addon.ps1 [-AddonDir <path>]
param(
  [string]$AddonDir = "",
  [string]$Name = "WpsTeleprompter",
  [string]$Version = "1.0.0"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $AddonDir) { $AddonDir = Join-Path $root "addon" }

if (-not (Test-Path (Join-Path $AddonDir "manifest.xml"))) {
  throw "addon not found at $AddonDir"
}

$jsaddons = Join-Path $env:APPDATA "kingsoft\wps\jsaddons"
New-Item -ItemType Directory -Force -Path $jsaddons | Out-Null

$target = Join-Path $jsaddons ("{0}_{1}" -f $Name, $Version)
if (Test-Path $target) { Remove-Item -Recurse -Force $target }
Copy-Item -Recurse -Force $AddonDir $target
Write-Host "[ok] copied add-in -> $target"

$publish = Join-Path $jsaddons "publish.xml"
if (Test-Path $publish) {
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  Copy-Item $publish "$publish.bak-$stamp" -Force
  [xml]$doc = Get-Content -LiteralPath $publish -Raw -Encoding UTF8
} else {
  $doc = New-Object System.Xml.XmlDocument
  $rootEl = $doc.CreateElement("jsplugins")
  $doc.AppendChild($rootEl) | Out-Null
}

if (-not $doc.DocumentElement) { throw "publish.xml has no root element" }

$existing = $doc.SelectNodes("//jsplugin[@name='$Name']")
if ($existing.Count -eq 0) {
  $el = $doc.CreateElement("jsplugin")
  $el.SetAttribute("name", $Name)
  $el.SetAttribute("type", "wpp")
  $el.SetAttribute("url", ("{0}_{1}" -f $Name, $Version))
  $el.SetAttribute("version", $Version)
  $el.SetAttribute("enable", "enable_dev")
  $el.SetAttribute("install", "null")
  $el.SetAttribute("customDomain", "")
  $doc.DocumentElement.AppendChild($el) | Out-Null
  Write-Host "[ok] publish.xml: added entry '$Name' (type=wpp)"
} else {
  foreach ($n in $existing) {
    $n.SetAttribute("url", ("{0}_{1}" -f $Name, $Version))
    $n.SetAttribute("version", $Version)
    $n.SetAttribute("enable", "enable_dev")
  }
  Write-Host "[ok] publish.xml: updated existing entry '$Name'"
}

$settings = New-Object System.Xml.XmlWriterSettings
$settings.Indent = $true
$settings.Encoding = New-Object System.Text.UTF8Encoding($false)
$w = [System.Xml.XmlWriter]::Create($publish, $settings)
$doc.Save($w)
$w.Close()

Write-Host ""
Write-Host "Done. Restart WPS Presentation (wpp) and look for the '提词' tab."
Write-Host "Rollback: powershell -ExecutionPolicy Bypass -File tools\uninstall-addon.ps1"
