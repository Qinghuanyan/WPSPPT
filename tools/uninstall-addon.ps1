# uninstall-addon.ps1 - remove the WPS add-in and its publish.xml entry
param(
  [string]$Name = "WpsTeleprompter",
  [string]$Version = "1.0.0"
)

$ErrorActionPreference = "Stop"
$jsaddons = Join-Path $env:APPDATA "kingsoft\wps\jsaddons"
$target = Join-Path $jsaddons ("{0}_{1}" -f $Name, $Version)

if (Test-Path $target) {
  Remove-Item -Recurse -Force $target
  Write-Host "[ok] removed $target"
}

$publish = Join-Path $jsaddons "publish.xml"
if (Test-Path $publish) {
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  Copy-Item $publish "$publish.bak-$stamp" -Force
  [xml]$doc = Get-Content -LiteralPath $publish -Raw -Encoding UTF8
  $nodes = $doc.SelectNodes("//jsplugin[@name='$Name']")
  foreach ($n in $nodes) { $n.ParentNode.RemoveChild($n) | Out-Null }
  $settings = New-Object System.Xml.XmlWriterSettings
  $settings.Indent = $true
  $settings.Encoding = New-Object System.Text.UTF8Encoding($false)
  $w = [System.Xml.XmlWriter]::Create($publish, $settings)
  $doc.Save($w)
  $w.Close()
  Write-Host "[ok] publish.xml: removed $($nodes.Count) entry(ies) for '$Name'"
}

Write-Host "Restart WPS to take effect."
