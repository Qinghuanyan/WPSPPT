# Progress — WPS提词器

## Current State

2026-11-30：**v0.2.6**（Rust/Tauri 2）。穿透态保留 HUD 与计时。

- 穿透：HUD 不再整条透明掉，保留模式 / 文件名 / **计时** / 页码 + 「穿透」标记，只收起按钮；
  计时在穿透态 13px，琥珀 / 红色告警色照常（此前被穿透态样式覆盖）。
- 线程：桥事件一律 `run_on_main_thread` 回主线程处理（窗口 API 必须在主线程调），开设置不再卡桥。
- 计时：启动时 `slideshow=false` 不显示；收到 `start` 或任意 `slide` 才开始走表，`end` 停表。
- 层级：设置窗打开时提词窗临时降级，关掉设置或收到放映开始事件就恢复置顶。
- 控制面板：左侧五项分页（稿源 / 外观 / 计时 / 行为 / 诊断），诊断页七项上场前自检。
- 端口自愈：加载项扫 38911–38931，记住上次端口，连续失败 3 次清缓存重扫。

- Rust 版：`dist\tauri\WPS提词器.exe`，**6.71 MB** 单文件。`set_content_protected` 生效（aff=17）。
  `desktopCapturer` 抓屏里该窗口整块缺失（证据 `docs/shots/tauri-share-proof.png`）。
- Electron 版：`dist\win-unpacked\WPS提词器.exe`，321 MB，作为回退（无自检面板）。
- 腾讯会议共享整屏实测：对方画面里没有提词窗（用户 2026-11-28 验证）。

待办：钉钉/飞书补测、多屏扩展下默认落点、手机看稿（局域网）、当前句高亮、稿子标记语法。

## Recent Changes

- 2026-11-29：v0.2.1。无备注页留空，不再拿文稿兜底；换稿源时清掉另一类；设置窗取消全局置顶，
  打开时把提词窗临时降级、关闭后恢复。文档与界面文案按 `lieflat-less-ai-tone` 改过一遍。
- 2026-11-28：新增 Rust/Tauri 2 后端（`tauri/`），前端抽出 `src/renderer/env.js` 双壳适配。编译产物 6.71 MB。
  构建要点：必须 `call vcvars64.bat`，否则 Git 的 `/usr/bin/link.exe` 抢在 MSVC 前面导致链接失败。
- 2026-11-28：v0.1.0 Electron 版完成（WDA 隐藏、托盘、热键、pptx 解析、双模式、WPS 加载项 JSONP+信标、设置窗重做 P0→P2）。
