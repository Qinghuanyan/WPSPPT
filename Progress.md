# Progress — WPS提词器

## Current State

2026-11-28：**v0.2.0**（Rust/Tauri 2）与 v0.1.0（Electron）并存，同一份前端、同一份配置。

- Rust 版：`dist\tauri\WPS提词器.exe`，**6.71 MB** 单文件。`set_content_protected` 生效（aff=17）。
  `desktopCapturer` 抓屏里该窗口整块缺失（证据 `docs/shots/tauri-share-proof.png`）。桥、托盘、热键、pptx 解析都跑通了。
- Electron 版：`dist\win-unpacked\WPS提词器.exe`，321 MB（裁掉多余 locale 后），作为回退。
- 腾讯会议共享整屏实测：对方画面里没有提词窗（用户 2026-11-28 验证）。
- WPS 12.8.2.18913 加载「提词」页签成功，`SlideShowNextSlide` 能把页号推到悬浮窗。`Ctrl+Alt+T` 穿透后 exstyle 含 `WS_EX_TRANSPARENT`。
- 设置窗：`titleBarOverlay`（Electron）/ 自绘窗口按钮（Tauri），三列滑杆布局，kbd 快捷键表。

待办：钉钉/飞书补测、多屏扩展下默认落点、语音跟读（暂不做）、把 WPS 加载项也换成 TS 可选（当前原生 JS 够用）。

## Recent Changes

- 2026-11-29：v0.2.1。无备注页留空，不再拿文稿兜底；换稿源时清掉另一类；设置窗取消全局置顶，
  打开时把提词窗临时降级、关闭后恢复。文档与界面文案按 `lieflat-less-ai-tone` 改过一遍。
- 2026-11-28：新增 Rust/Tauri 2 后端（`tauri/`），前端抽出 `src/renderer/env.js` 双壳适配。编译产物 6.71 MB。
  构建要点：必须 `call vcvars64.bat`，否则 Git 的 `/usr/bin/link.exe` 抢在 MSVC 前面导致链接失败。
- 2026-11-28：v0.1.0 Electron 版完成（WDA 隐藏、托盘、热键、pptx 解析、双模式、WPS 加载项 JSONP+信标、设置窗重做 P0→P2）。
