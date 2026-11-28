# winprobe.ps1 — 列出 electron 进程的顶层窗口：位置/大小/亲和性
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WP {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RC r);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP cb, IntPtr p);
  [DllImport("user32.dll")] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RC { public int L, T, R, B; }
  public delegate bool EP(IntPtr h, IntPtr p);
}
'@

$procs = @{}
Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -in @('electron','wps-teleprompter','WPS') -or $_.ProcessName -like '*提词*' } | ForEach-Object { $procs[[uint32]$_.Id] = $true }

$cb = [WP+EP] {
  param($h, $p)
  $sb = New-Object System.Text.StringBuilder 256
  [void][WP]::GetWindowTextW($h, $sb, 256)
  $title = $sb.ToString()
  $pid2 = [uint32]0
  [void][WP]::GetWindowThreadProcessId($h, [ref]$pid2)
  if (-not $procs.ContainsKey($pid2)) { return $true }
  $r = New-Object WP+RC
  [void][WP]::GetWindowRect($h, [ref]$r)
  $a = [uint32]0
  $ok = [WP]::GetWindowDisplayAffinity($h, [ref]$a)
  $w = $r.R - $r.L; $hh = $r.B - $r.T
  if ($w -le 0 -or $hh -le 0) { return $true }
  Write-Host ("hwnd={0} pid={1} vis={2} aff={3}({4}) rect=({5},{6})-({7},{8}) size={9}x{10} title='{11}'" -f $h, $pid2, [WP]::IsWindowVisible($h), $a, $ok, $r.L, $r.T, $r.R, $r.B, $w, $hh, $title)
  return $true
}
[void][WP]::EnumWindows($cb, [IntPtr]::Zero)
