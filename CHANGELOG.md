# Changelog

仅追加。版本号取 package.json（Tauri 版取 Cargo.toml）。

## v0.2.6 — 2026-11-30

穿透态下也能看见计时。

- 旧版一进鼠标穿透就把整条 HUD 透明掉，计时跟着消失；答辩默认开穿透，等于白做。
- 现在穿透态保留 HUD：模式、文件名、**计时**、页码，右侧加一个「穿透」小标记；
  只把点不动的按钮（播放 / 翻页 / 设置 / 隐藏）收起来。
- 计时在穿透态字号放大到 13px；琥珀 / 红色告警配色照常（修掉了穿透态样式覆盖告警色的问题）。

## v0.2.5 — 2026-11-29

修两个连带问题：**打开设置后控制台卡死、桥不再响应；放映时计时不起表**。

- 根因：HTTP 桥线程直接调窗口 API（`WebviewWindowBuilder::build()`、`set_always_on_top`），
  这些必须在主线程调，桥线程被卡死后后续事件（含 `start`）全部收不到。
- 修法：桥收到的事件统一 `run_on_main_thread` 回主线程处理，全局热键回调同样如此。
- 计时：只有放映事件到达才起表；`slide` 也视为正在放映，`begin` 丢了也能起。
- 验证：设置窗开着时 `/ping` 正常返回、翻页事件继续生效、重复打开设置不卡；
  启动时 `slideshow=false`（不显示计时），单发一条 `slide` 即转为 `true` 并开始走表。

## v0.2.4 — 2026-11-29

修一个回退：**放映时提词窗被幻灯片盖住**。

- 原因：v0.2.2 为了让设置窗不被提词窗挡住，打开设置时把提词窗降成非置顶；关掉设置后
  恢复置顶的路径不可靠（关窗方式不同，事件不一定触发），于是置顶一直没还回去。
- 修法：三层兜底 —— ① 关设置（`CloseRequested` 或 `Destroyed`）恢复置顶；
  ② **收到放映开始事件时无条件按配置重置窗口属性**（置顶 / 防截屏 / 穿透），
  即使设置窗还开着也先把提词窗顶到最前；③ 设置窗不再做全局置顶，只在打开期间让位。
- 验证：`GetWindowLong(GWL_EXSTYLE) & 0x8` 四态 真 → 假（开设置）→ 真（关设置）→ 真（放映开始）。

## v0.2.3 — 2026-11-29

- 计时时长从滑杆改成**输入框，单位秒**。范围 10–7200，输入时右侧实时预览 `mm:ss`，失焦或回车写入。
- 配置字段 `timer.minutes` → `timer.seconds`。老配置读入时自动换算（`minutes × 60`），不用手动改。
- 秒数改了之后，下一次放映开始就按新时长走；正在放映的这一次不打断。

## v0.2.2 — 2026-11-29

答辩向。三件事：计时、单屏提醒、自检。

- 计时：HUD 右侧 `mm:ss`。`SlideShowBegin` 起表，`SlideShowEnd` 停表，不做任何动作。
  倒计时剩 2 分钟转琥珀、30 秒转红并闪烁，超时显示 `+00:12`。时长 1–60 分钟在设置里改。
- 控制面板改分页：左侧五项（稿源 / 外观 / 计时 / 行为 / 诊断），右侧内容区，记住上次停留页。
- 上场前自检：提词窗 / 防截屏（真读 `GetWindowDisplayAffinity`）/ 本机桥 / 加载项最近事件 /
  显示器数量 / WebView2 版本 / 稿源页数，逐项状态点加一句话说明，顶部汇总「全部正常 / 注意 / 异常」。
- 单屏投影提醒：放映开始时若只有一块显示器，提示「提词窗也会出现在投影上」。
- 端口自愈：加载项扫 38911–38931，优先上次端口，连续 3 次发送失败清缓存重扫。

## v0.2.1 — 2026-11-29

- 无备注页留空。原来会回退到已载入的独立文稿，遇到 README 这种长文就会把整篇刷在屏幕上。
- 换稿源时清掉另一类。载入 PPT 就丢掉文稿，载入文稿就丢掉 PPT，两者不再混用。
- 设置窗不再全局置顶。打开设置时把提词窗临时降一级，关闭后恢复；设置窗不再挡住别的程序。
- 设置页卡片改成发丝线分组，控件尺寸对齐；悬浮窗 HUD 收窄到 30px，进度条 3px。
- 文档与界面文案去 AI 味：分号密度 16.8 → 5.6 每千字。

## v0.2.0 — 2026-11-28

Rust / Tauri 2 后端落地，体积从 321 MB 降到 **6.71 MB**。

- 新增 `tauri/`：Cargo 工程 + `src/lib.rs`（约 1300 行），实现透明置顶窗、WDA 隐藏（`set_content_protected`）、
  托盘菜单、全局热键（`tauri-plugin-global-shortcut`）、单实例、开机自启（`tauri-plugin-autostart`）、
  本机 HTTP 桥（`tiny_http`：`/ping`、`/ping.js` JSONP、`/event` POST+GET 信标、`/slide`、`/px.gif`）、
  pptx/doc 解析（`zip` crate + 字符串扫描）、配置持久化、16 个 `invoke` 命令。
- 前端抽出 `src/renderer/env.js`：同一套 HTML/CSS/JS 同时跑 Electron（`window.tp`）和 Tauri（`window.__TAURI__`）。
  设置窗在 Tauri 下用自绘窗口按钮（`— □ ✕`），Electron 下仍用系统 `titleBarOverlay`。
- 新增 `tools/build-tauri.ps1`：自动 `call vcvars64.bat`（否则 Git 的 `link.exe` 会顶掉 MSVC）→ 编译 → 组装
  `dist\tauri\`（exe + addon + tools + README）。
- 验证：aff=17。`desktopCapturer` 抓屏里窗口缺失（`docs/shots/tauri-share-proof.png`）。桥返回 v0.2.0，能推页。

### 修正（发布后）
- 悬浮窗圆角外有直角淡影：`.frame` 的外投影被窗口边界裁成矩形色带 → 去掉外投影，只留 1px 内高光。
- 设置窗被提词窗（screen-saver 级置顶）盖住 → 设置窗也设为置顶（Tauri `.always_on_top(true)` / Electron `alwaysOnTop: true`）。
- 次要文字对比度不足：`--faint` #66707E（3.48:1）→ #8B96A6（5.83:1），11px → 11.5px。

## v0.1.0 — 2026-11-28

首个可用版本。

- 悬浮窗：无边框透明置顶，WDA_EXCLUDEFROMCAPTURE（aff=17），托盘常驻，全局热键（老板键 / 穿透 / 滚动 / 翻页）。
- 稿源：`.pptx` 备注解析（无依赖 zip + notesSlide body 占位符），独立 `.txt/.md`（`---` 分段）。
- 模式：跟随放映页号 / 整篇滚动（速度可调、可暂停、到底停住）。
- 外观：底色、不透明度、字号、行高、圆角、对齐，改后即时生效并持久化。
- 本机桥：127.0.0.1:38911（占用自动顺延），`/ping`、`/ping.js`（JSONP）、`/event`（POST 与 GET 信标）、`/px.gif`。
- WPS 加载项：离线安装，ribbon「提词」页签（启动 / 停止 / 状态 / 显示 / 穿透 / 面板），订阅 8 个放映事件，状态面板走同一条桥。
- 工具：`install-addon.ps1` / `uninstall-addon.ps1`（publish.xml 自动备份）、`build-portable.ps1`、`winprobe.ps1`、`capture-screen.js`。
- 设置窗 v2：`titleBarOverlay` 深色标题栏、三列滑杆布局、填充比例轨道、kbd 快捷键表、状态胶囊、底栏操作。
