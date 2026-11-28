# Project.md — WPS提词器 现状

## 这是什么

`D:\Github\WPSPPT` 是一个 Windows 桌面工具：在 WPS 演示放映时，把一个半透明提词悬浮窗盖在幻灯片上，**本机可见、共享屏幕/录屏不可见**（腾讯会议实测通过）。

它不是网页项目，也不是 WPS 内部改包。悬浮窗是独立进程，WPS 侧只有一个离线 JS 加载项（`addon/`），负责读页号并通过本机 HTTP 桥推给悬浮窗。

## 两个实现（同一份前端）

| | Rust / Tauri 2（主力） | Electron（回退） |
|---|---|---|
| 后端 | `tauri/src/lib.rs`（Rust） | `src/main/*.js` |
| 体积 | 6.7 MB 单 exe | 321 MB 目录（内置 Chromium + 本地化包已裁到 3 种） |
| 产物 | `dist\tauri\WPS提词器.exe` | `dist\win-unpacked\WPS提词器.exe` |
| 构建 | `tools\build-tauri.ps1`（自动 call vcvars64.bat） | `tools\build-portable.ps1` |
| 前端 | `src/renderer/`，`env.js` 按宿主选 `window.tp` 或 `window.__TAURI__` | 同一份 |

配置共用 `%APPDATA%\WPS提词器\config.json`，日志 `app.log` 同目录。

## 运行方式

- Rust：`powershell -File tools\build-tauri.ps1` → `dist\tauri\WPS提词器.exe`；调试直接 `cargo run --release`（需先 call vcvars64）。
- Electron：`npm start`；打包 `powershell -File tools\build-portable.ps1`。
- 加载项安装：`powershell -File tools\install-addon.ps1`，写 `%APPDATA%\kingsoft\wps\jsaddons\WpsTeleprompter_1.0.0` 并在 `publish.xml` 追加 `<jsplugin name="WpsTeleprompter" type="wpp" .../>`。改前会自动备份，卸载用 `tools\uninstall-addon.ps1`。

## 关键链路

1. **加载项 → 悬浮窗**：加载项是 `file://` 页面，XHR 到 `http://127.0.0.1:38911` 会被 CEF 当跨源挡掉。端口探测走 JSONP（`GET /ping.js?cb=__tpPong`），事件推送走图片信标（`GET /event?j=<urlencoded json>`），大载荷（未保存文稿的备注）才退回 XHR。两端实现一致（`addon/js/bridge.js` / Rust `serve_bridge`）。
2. **页号来源**：`SlideShowNextSlide` 等事件回调里读 `SlideShowWindow.View.Slide.SlideIndex`，去重后推 `{type:'slide', index}`。
3. **备注来源**：悬浮窗自己解析 pptx。Rust 用 `zip` crate + 字符串扫描（`ppt/presentation.xml` 的 `sldIdLst` 定顺序 → slide rels 找 notesSlide → body 占位符文字）。Electron 用 `src/main/pptx.js`（zlib 手写 zip 读取）。加载项只在文稿未保存（无 `FullName`）时把备注文本一起推过来。
4. **隐藏**：Tauri `WebviewWindow::set_content_protected(true)` / Electron `setContentProtection(true)` → 都落到 `SetWindowDisplayAffinity(hwnd, 0x11)`。实测 `GetWindowDisplayAffinity` 返回 17，`desktopCapturer`（与会议软件同链路）整屏抓取时该窗口整块缺失。
5. **穿透**：Tauri `set_ignore_cursor_events(true)` / Electron `setIgnoreMouseEvents(true,{forward:true})`；窗口 exstyle 出现 `WS_EX_TRANSPARENT(0x20)`。

## 验证手段

- `tools/winprobe.ps1`：枚举 electron / wps-teleprompter 顶层窗口，打印 rect 与 affinity（要求 aff=17）。
- `tools/capture-screen.js`：`desktopCapturer` 截整屏（等同会议软件链路），用来证明「共享时看不到」。
- `docs/shots/tauri-share-proof.png`：Tauri 版 aff=17 时该位置的抓屏结果——只有后面的浏览器页面。

## 已知问题

- 首次加载加载项时 WPS 会弹信任框。脚本改动后还会弹「已被修改，是否继续加载」，需点确定。
- WPS 12.8 用 `wpsoffice.exe` 壳承载文档窗口，`wpp.exe` 只是启动器。验证以 `%APPDATA%\WPS提词器\app.log` 里的 `[bridge]` 行为准。
- WDA 挡不住手机拍屏、采集卡、部分远程桌面。
- 编译 Rust 版必须让 MSVC 的 `link.exe` 优先于 Git 自带的 `/usr/bin/link.exe`，脚本里用 `call vcvars64.bat` 解决。
- 本机 2560×1600 / 150% 缩放下，Win32 rect 是 DIP，截图脚本要按 `scaleFactor` 换算，否则会裁偏。
