# WPS提词器（wps-teleprompter）

[![release](https://img.shields.io/github/v/release/Qinghuanyan/WPSPPT)](https://github.com/Qinghuanyan/WPSPPT/releases/latest)

下载：**[Releases · v0.2.3](https://github.com/Qinghuanyan/WPSPPT/releases/tag/v0.2.3)**（`WPS-Teleprompter-v0.2.3-win-x64.zip`，2.4 MB，含 exe + 加载项 + 工具）

放映时自带计时：HUD 右侧 `mm:ss`，放映开始起表、结束停表，时长按**秒**输入（10–7200）。
控制面板分五页（稿源 / 外观 / 计时 / 行为 / 诊断），诊断页是上场前的七项自检。

WPS 演示放映时，在本机屏幕上浮一层提词稿：**共享屏幕 / 录屏里看不到，自己看得见**。
腾讯会议实测通过（共享整屏，提词窗不出现在对方画面里）。

## 两个版本

| 版本 | 语言 | 体积 | 位置 | 说明 |
|---|---|---|---|---|
| **Rust / Tauri 2**（推荐） | Rust 后端 + HTML/CSS/JS 前端 | **6.7 MB 单 exe** | `dist\tauri\WPS提词器.exe` | 复用系统 WebView2，无运行时依赖（Win11 自带） |
| Electron（回退） | JS 后端 + 同款前端 | 321 MB 目录 | `dist\win-unpacked\WPS提词器.exe` | 内置 Chromium；Tauri 出问题时可退回 |

两版**共用同一份前端**（`src/renderer/`）和同一份配置（`%APPDATA%\WPS提词器\config.json`），
差别只在 `src/renderer/env.js`：检测到 `window.tp`（Electron preload）还是 `window.__TAURI__`（Tauri）。

## 技术栈

- 后端：**Rust**（Tauri 2）：窗口、托盘、全局热键、`SetWindowDisplayAffinity`、本机 HTTP 桥、pptx/doc 解析。
- 前端：原生 **HTML / CSS / JavaScript**，没有框架，也不用构建。Electron 和 Tauri 共用这一套。
- WPS 加载项：**JavaScript**（WPS JSA，`file://` 页面，JSONP + 图片信标绕开 CEF 跨源限制）。
- 工具脚本：**PowerShell**（安装/卸载/打包/窗口探针）。

## 快速开始（Rust 版）

```powershell
# 编译（需要 rustc + MSVC BuildTools；vcvars 由脚本自动调用）
powershell -ExecutionPolicy Bypass -File tools\build-tauri.ps1
# → dist\tauri\WPS提词器.exe（6.7 MB，含 addon 与 tools）

# 双击它，然后装 WPS 加载项
powershell -ExecutionPolicy Bypass -File dist\tauri\tools\install-addon.ps1
```

WPS 里出现「提词」页签 → 打开 PPT → 点「启动提词」→ F5 放映，翻页自动跟随。

## 快速开始（Electron 版）

```powershell
npm install
npm start
powershell -ExecutionPolicy Bypass -File tools\install-addon.ps1
powershell -ExecutionPolicy Bypass -File tools\build-portable.ps1
```

## 快捷键（默认）

| 功能 | 组合 |
|---|---|
| 显示 / 隐藏（老板键） | `Ctrl+Alt+H` |
| 鼠标穿透开关 | `Ctrl+Alt+T` |
| 滚动暂停 / 继续 | `Ctrl+Alt+Space` |
| 滚动加速 / 减速 | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| 手动上一页 / 下一页 | `Ctrl+Alt+←` / `Ctrl+Alt+→` |

改键：编辑 `%APPDATA%\WPS提词器\config.json` 的 `hotkeys`，重启生效。

## 隐藏原理

`SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE=0x11)` → DWM 里 `CWindowContext` 的
protected 位（`dwmredir!CWindowContext::HasProtectedContent`，bit 6 @ +0x114）。
DXGI 桌面复制（OBS 显示器捕获、多数会议软件）与 `Windows.Graphics.Capture`（`getDisplayMedia`）
读的都是这份合成结果，所以**两条链路都剔除**。屏幕走 GDI `BitBlt` 也一样剔除（实测保护时绿色采样 0，不保护 7569）。

不拦的：手机拍屏、采集卡、部分远程桌面（不走 DWM）。

## 本机桥（127.0.0.1:38911）

| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/ping` | 状态 JSON |
| GET | `/ping.js?cb=NAME` | JSONP 版状态（给 WPS 加载项） |
| POST/GET | `/event` (`?j=<json>`) | `start` / `slide` / `end` / `show` / `hide` / `through` / `protect` / `mode` / `pauseToggle` / `settings` |
| GET | `/slide?i=N&total=M&ss=1` | 兼容老式 GET 推送 |
| GET | `/px.gif` | 1×1 GIF（图片信标回执） |

端口被占用时自动顺延（+1…+20），实际端口写回配置并显示在设置页。

## 目录

```
tauri/            Rust 后端（Cargo.toml / tauri.conf.json / src/lib.rs）
src/renderer/     悬浮窗 + 设置窗（同一套前端，env.js 适配双壳）
src/main/         Electron 主进程（回退版）
src/preload/      Electron contextBridge
addon/            WPS 加载项（manifest / ribbon / bridge / 状态面板）
tools/            安装、卸载、打包（Electron + Tauri）、窗口探针、截屏自检
docs/shots/       自检截图与「共享不可见」证据
```

## 已知边界

- WPS 首次加载加载项会弹信任框。脚本改动后会再弹一次「已被修改，是否继续加载」。
- 悬浮窗必须是独立进程：WPS 任务窗格是宿主进程内的子窗口，`SetWindowDisplayAffinity` 只对
  「窗口所属进程的顶层窗口」生效。
- 本机 2560×1600 / 150% 缩放：Win32 坐标是 DIP，截图脚本要按 `scaleFactor` 换算。
