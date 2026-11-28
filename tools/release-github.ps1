$ErrorActionPreference = "Stop"

# 从 Windows 凭据管理器取回推送用的 token（不打印）
$cred = "protocol=https`nhost=github.com`n`n" | git credential fill
$line = ($cred | Select-String '^password=').Line
if (-not $line) { throw "no stored github credential" }
$token = $line.Substring(9)
$headers = @{
  Authorization = "token $token"
  Accept        = "application/vnd.github+json"
  "User-Agent"  = "wps-teleprompter-release"
}

$repo = "Qinghuanyan/WPSPPT"
$tag = "v0.2.0"

$body = @'
## WPS 演示放映提词悬浮窗

放映时在本机浮一层提词稿：**共享屏幕 / 录屏里看不到，自己看得见**。

### 这一版
- 后端 **Rust（Tauri 2）**，前端原生 HTML/CSS/JS，单文件 **6.71 MB**（旧 Electron 版 321 MB，约 1/48）
- 稿源：PPT 自带「备注」自动解析，或独立文稿（`---` 分段，一段一页）
- 跟随：WPS 加载项监听放映事件，翻页自动换稿；也可整篇滚动（速度可调、可暂停）
- 外观：底色 / 不透明度 / 字号 / 行高 / 圆角 / 对齐，即时生效
- 交互：鼠标穿透、老板键、7 个全局热键、托盘常驻、单实例
- 隐藏：`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`，实测 affinity = 17

### 用法
1. 解压，双击 `WPS提词器.exe`
2. 运行 `tools\install-addon.ps1` 安装 WPS 加载项（会自动备份 `publish.xml`）
3. WPS 中出现「提词」页签 → 打开 PPT → **启动提词** → `F5` 放映

### 快捷键
| 功能 | 组合 |
|---|---|
| 显示 / 隐藏（老板键） | `Ctrl+Alt+H` |
| 鼠标穿透开关 | `Ctrl+Alt+T` |
| 滚动暂停 / 继续 | `Ctrl+Alt+Space` |
| 滚动加速 / 减速 | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| 手动上一页 / 下一页 | `Ctrl+Alt+←` / `Ctrl+Alt+→` |

### 已验证
- 腾讯会议共享整屏：对方画面里没有提词窗
- `desktopCapturer` 整屏抓取（与会议软件同一系统抓屏链路）：窗口整块缺失
- WPS 12.8.2.18913：放映翻页能驱动提词窗
- 穿透后窗口 exstyle 含 `WS_EX_TRANSPARENT`

### 边界（重要）
- 只挡**捕获**（共享屏幕 / 录屏 / 截图）；**投屏到电视**（HDMI 复制、Win+K 无线投屏）属于**显示输出**，挡不住
  → 用「扩展」模式，把幻灯片放电视，提词窗留本机屏
- 需要 WebView2 运行时（Win11 自带；Win10 需装一次）
- 手机拍屏、采集卡、部分远程桌面无效

### 源码
`tauri/`（Rust 后端）、`src/renderer/`（前端）、`addon/`（WPS 加载项）、`tools/`（打包与自检脚本）。
'@

$payload = @{
  tag_name         = $tag
  name             = "WPS提词器 v0.2.0（Rust/Tauri 2）"
  body             = $body
  draft            = $false
  prerelease       = $false
} | ConvertTo-Json -Depth 5

Write-Host "creating release $tag ..."
$release = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/$repo/releases" -Headers $headers -Body $payload -ContentType "application/json; charset=utf-8"
Write-Host ("release id={0} url={1}" -f $release.id, $release.html_url)

$asset = "D:\Github\WPSPPT\dist\WPS-Teleprompter-v0.2.0-win-x64.zip"
$name = "WPS-Teleprompter-v0.2.0-win-x64.zip"
$uploadUrl = "https://uploads.github.com/repos/$repo/releases/$($release.id)/assets?name=$name"

Write-Host ("uploading {0} ({1:N1} MB) ..." -f $name, ((Get-Item $asset).Length / 1MB))
$up = Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $headers -ContentType "application/zip" -InFile $asset
Write-Host ("asset id={0} size={1} bytes" -f $up.id, $up.size)

Write-Host "--- verify ---"
$check = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/tags/$tag" -Headers $headers
Write-Host ("tag={0} assets={1}" -f $check.tag_name, $check.assets.Count)
$check.assets | ForEach-Object { Write-Host ("  {0}  {1:N2} MB  downloads={2}" -f $_.name, ($_.size/1MB), $_.download_count) }
