// WPS提词器 — Tauri 2 / Rust 后端
//
// 与 Electron 版功能对齐：透明置顶悬浮窗 + WDA 隐藏 + 托盘 + 全局热键 +
// 本机 HTTP 桥（JSONP / 图片信标）+ pptx/doc 解析 + 配置持久化。
// 前端复用 src/renderer（同一套 HTML/CSS/JS），靠 env.js 适配两种宿主。

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

const APP_TITLE: &str = "WPS提词器";
const TRAY_PNG: &[u8] = include_bytes!("../../assets/tray.png");

/* ============================ 配置 ============================ */

fn default_cfg() -> Value {
    json!({
        "version": 1,
        "mode": "follow",
        "source": { "type": null, "path": null },
        "win": {
            "x": null, "y": null, "w": 620, "h": 260,
            "radius": 14,
            "bgColor": "#0E1116",
            "bgAlpha": 0.82,
            "textColor": "#E8EDF3",
            "fontSize": 24,
            "lineHeight": 1.55,
            "align": "left",
            "protect": true,
            "clickThrough": false,
            "topmost": true,
            "lockPosition": false
        },
        "scroll": { "auto": true, "speed": 26, "startDelay": 1200 },
        "timer": { "enabled": true, "mode": "countdown", "seconds": 480 },
        "hotkeys": {
            "boss": "Control+Alt+H",
            "clickThrough": "Control+Alt+T",
            "pauseScroll": "Control+Alt+Space",
            "speedUp": "Control+Alt+Up",
            "speedDown": "Control+Alt+Down",
            "nextPage": "Control+Alt+Right",
            "prevPage": "Control+Alt+Left"
        },
        "server": { "port": 38911 },
        "autostart": false,
        "showOnStart": true
    })
}

fn deep_merge(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            for (k, v) in p {
                match b.get_mut(k) {
                    Some(slot) => deep_merge(slot, v),
                    None => { b.insert(k.clone(), v.clone()); }
                }
            }
        }
        (b, p) => *b = p.clone(),
    }
}

fn cfg_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("WPS提词器")
        .join("config.json")
}

fn load_cfg() -> Value {
    let mut cfg = default_cfg();
    if let Ok(text) = std::fs::read_to_string(cfg_path()) {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            deep_merge(&mut cfg, &v);
        }
    }
    migrate_cfg(&mut cfg);
    cfg
}

fn save_cfg(cfg: &Value) {
    let p = cfg_path();
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    let _ = std::fs::write(&p, serde_json::to_string_pretty(cfg).unwrap_or_default());
}

/// 老配置里计时用的是 minutes，迁移成 seconds（配置以秒为准）
fn migrate_cfg(cfg: &mut Value) {
    let secs = cfg.get("timer").and_then(|t| t.get("seconds")).and_then(|v| v.as_f64());
    if secs.is_none() {
        if let Some(m) = cfg.get("timer").and_then(|t| t.get("minutes")).and_then(|v| v.as_f64()) {
            cfg["timer"]["seconds"] = json!(m * 60.0);
        }
    }
}

fn g<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    let mut cur = v;
    for k in path {
        cur = cur.get(*k)?;
    }
    Some(cur)
}

fn gb(v: &Value, path: &[&str], d: bool) -> bool { g(v, path).and_then(|x| x.as_bool()).unwrap_or(d) }
fn gi(v: &Value, path: &[&str], d: i64) -> i64 { g(v, path).and_then(|x| x.as_i64()).unwrap_or(d) }
fn gf(v: &Value, path: &[&str], d: f64) -> f64 { g(v, path).and_then(|x| x.as_f64()).unwrap_or(d) }
fn gs(v: &Value, path: &[&str], d: &str) -> String {
    g(v, path).and_then(|x| x.as_str()).unwrap_or(d).to_string()
}

/* ============================ 状态 ============================ */

#[derive(Clone, Default)]
pub struct Slide { pub no: usize, pub title: String, pub notes: String }

#[derive(Clone, Default)]
pub struct Deck { pub path: String, pub name: String, pub slides: Vec<Slide>, pub with_notes: usize }

#[derive(Clone, Default)]
pub struct Doc { pub path: String, pub name: String, pub segments: Vec<String>, pub raw: String, pub split: bool }

pub struct Inner {
    pub cfg: Value,
    pub deck: Option<Deck>,
    pub doc: Option<Doc>,
    pub extra: HashMap<usize, String>,
    pub index: usize,
    pub total: usize,
    pub slideshow: bool,
    pub playing: bool,
    pub overlay_visible: bool,
    pub port: u16,
    pub bridge_started: u64,
    pub last_addin: u64,
}

pub type Shared = Arc<Mutex<Inner>>;

fn snapshot(inner: &Inner) -> Value {
    let deck = inner.deck.as_ref().map(|d| {
        json!({
            "name": d.name, "path": d.path, "withNotes": d.with_notes,
            "slides": d.slides.iter().map(|s| json!({"no": s.no, "title": s.title, "notes": s.notes})).collect::<Vec<_>>()
        })
    });
    let doc = inner.doc.as_ref().map(|d| {
        json!({ "name": d.name, "path": d.path, "segments": d.segments, "raw": d.raw, "split": d.split })
    });
    json!({
        "config": inner.cfg,
        "deck": deck,
        "doc": doc,
        "extraNotes": inner.extra,
        "index": inner.index,
        "total": inner.total,
        "slideshow": inner.slideshow,
        "playing": inner.playing,
        "bridgePort": inner.port,
        "timer": g(&inner.cfg, &["timer"]).cloned().unwrap_or(json!({})),
        "overlayVisible": inner.overlay_visible,
        "version": env!("CARGO_PKG_VERSION"),
        "cfgPath": cfg_path().to_string_lossy()
    })
}

fn broadcast(app: &AppHandle, inner: &Inner) {
    let _ = app.emit("app:state", snapshot(inner));
}

fn flash(app: &AppHandle, msg: &str) {
    let _ = app.emit("ui:flash", msg.to_string());
}

fn log_line(msg: &str) {
    let p = cfg_path().with_file_name("app.log");
    if let Some(dir) = p.parent() { let _ = std::fs::create_dir_all(dir); }
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&p) {
        use std::io::Write;
        let _ = writeln!(f, "[{}] {}", ts, msg);
    }
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

#[link(name = "user32")]
extern "system" {
    fn GetWindowDisplayAffinity(hwnd: isize, pdw: *mut u32) -> i32;
}

fn overlay_affinity(app: &AppHandle) -> u32 {
    if let Some(w) = app.get_webview_window("overlay") {
        if let Ok(h) = w.hwnd() {
            let mut v: u32 = 0;
            unsafe {
                if GetWindowDisplayAffinity(h.0 as isize, &mut v) != 0 {
                    return v;
                }
            }
        }
    }
    0
}

fn webview2_version() -> String {
    let roots = [
        r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application",
        r"C:\Program Files\Microsoft\EdgeWebView\Application",
    ];
    let mut best: Option<(Vec<u32>, String)> = None;
    for root in roots {
        if let Ok(rd) = std::fs::read_dir(root) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                let parts: Vec<u32> = name.split('.').filter_map(|x| x.parse().ok()).collect();
                if parts.len() >= 3 {
                    if best.as_ref().map(|(b, _)| parts > *b).unwrap_or(true) {
                        best = Some((parts, name));
                    }
                }
            }
        }
    }
    best.map(|(_, n)| n).unwrap_or_default()
}

/* ============================ 窗口 ============================ */

fn apply_overlay_cfg(app: &AppHandle, inner: &Inner) {
    if let Some(w) = app.get_webview_window("overlay") {
        let protect = gb(&inner.cfg, &["win", "protect"], true);
        let top = gb(&inner.cfg, &["win", "topmost"], true);
        let through = gb(&inner.cfg, &["win", "clickThrough"], false);
        if w.set_content_protected(protect).is_err() { log_line("set_content_protected failed"); }
        let _ = w.set_always_on_top(top);
        let _ = w.set_ignore_cursor_events(through);
    }
}

fn create_overlay(app: &AppHandle, inner: &Inner) -> Result<(), String> {
    let w = gf(&inner.cfg, &["win", "w"], 620.0);
    let h = gf(&inner.cfg, &["win", "h"], 260.0);
    let (mut x, mut y) = (
        g(&inner.cfg, &["win", "x"]).and_then(|v| v.as_f64()),
        g(&inner.cfg, &["win", "y"]).and_then(|v| v.as_f64()),
    );
    if x.is_none() || y.is_none() {
        if let Ok(Some(mon)) = app.primary_monitor() {
            let scale = mon.scale_factor();
            let size = mon.size();
            let lw = size.width as f64 / scale;
            let lh = size.height as f64 / scale;
            x = Some((lw - w) / 2.0);
            y = Some(lh - h - 90.0);
        } else {
            x = Some(100.0);
            y = Some(100.0);
        }
    }

    let win = WebviewWindowBuilder::new(app, "overlay", WebviewUrl::App("overlay.html".into()))
        .title(APP_TITLE)
        .inner_size(w, h)
        .position(x.unwrap(), y.unwrap())
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .visible(true)
        .focused(false)
        .build()
        .map_err(|e| e.to_string())?;

    let protect = gb(&inner.cfg, &["win", "protect"], true);
    let _ = win.set_content_protected(protect);
    let through = gb(&inner.cfg, &["win", "clickThrough"], false);
    let _ = win.set_ignore_cursor_events(through);
    Ok(())
}

fn create_settings(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("settings") {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }

    // 提词窗是 screen-saver 级置顶，设置窗要露出来就得先把它降一级；
    // 关掉设置窗（或下一次放映开始）再把置顶还回去。
    if let Some(ov) = app.get_webview_window("overlay") {
        let _ = ov.set_always_on_top(false);
    }

    let win = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into()))
        .title("WPS提词器 · 设置")
        .inner_size(500.0, 780.0)
        .min_inner_size(460.0, 560.0)
        .decorations(false)
        .resizable(true)
        .visible(true)
        .center()
        .build()
        .map_err(|e| e.to_string())?;

    // 关窗/被销毁都视为「设置结束」，把提词窗置顶还回去
    let app2 = app.clone();
    win.on_window_event(move |e| {
        let restore = matches!(
            e,
            tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
        );
        if restore {
            if let Some(ov) = app2.get_webview_window("overlay") {
                let shared = app2.state::<Shared>().inner().clone();
                let top = {
                    let inner = shared.lock().unwrap();
                    gb(&inner.cfg, &["win", "topmost"], true)
                };
                let _ = ov.set_always_on_top(top);
            }
        }
    });

    let _ = win.set_focus();
    Ok(())
}


fn toggle_overlay(app: &AppHandle, shared: &Shared, force: Option<bool>) {
    if let Some(w) = app.get_webview_window("overlay") {
        let visible = w.is_visible().unwrap_or(false);
        let show = force.unwrap_or(!visible);
        if show { let _ = w.show(); } else { let _ = w.hide(); }
        let mut inner = shared.lock().unwrap();
        inner.overlay_visible = show;
        let snap = snapshot(&inner);
        drop(inner);
        let _ = app.emit("app:state", snap);
        let _ = rebuild_tray(app, &shared.lock().unwrap());
    }
}

/* ============================ 托盘 ============================ */

fn tray_icon() -> tauri::image::Image<'static> {
    match tauri::image::Image::from_bytes(TRAY_PNG) {
        Ok(img) => img,
        Err(_) => tauri::image::Image::new_owned(vec![0u8; 4], 1, 1),
    }
}

fn rebuild_tray(app: &AppHandle, inner: &Inner) -> Result<(), Box<dyn std::error::Error>> {
    let show_label = if inner.overlay_visible { "隐藏提词窗（老板键）" } else { "显示提词窗（老板键）" };
    let show = MenuItem::with_id(app, "show", show_label, true, None::<&str>)?;
    let pick_pptx = MenuItem::with_id(app, "pick_pptx", "打开 PPT 备注…", true, None::<&str>)?;
    let pick_doc = MenuItem::with_id(app, "pick_doc", "打开独立文稿…", true, None::<&str>)?;
    let reload = MenuItem::with_id(app, "reload", "重新载入当前稿源", true, None::<&str>)?;
    let through = CheckMenuItem::with_id(app, "through", "鼠标穿透", true,
        gb(&inner.cfg, &["win", "clickThrough"], false), None::<&str>)?;
    let protect = CheckMenuItem::with_id(app, "protect", "共享屏幕不可见（WDA）", true,
        gb(&inner.cfg, &["win", "protect"], true), None::<&str>)?;
    let autostart = CheckMenuItem::with_id(app, "autostart", "开机自启", true,
        gb(&inner.cfg, &["autostart"], false), None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "设置…", true, None::<&str>)?;
    let port = MenuItem::with_id(app, "port", format!("本机端口 {}", inner.port), false, None::<&str>)?;
    let cfgdir = MenuItem::with_id(app, "cfgdir", "打开配置目录", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let s1 = PredefinedMenuItem::separator(app)?;
    let s2 = PredefinedMenuItem::separator(app)?;
    let s3 = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(app, &[
        &show, &s1, &pick_pptx, &pick_doc, &reload, &s2,
        &through, &protect, &autostart, &s3, &settings, &port, &cfgdir,
        &PredefinedMenuItem::separator(app)?, &quit,
    ])?;

    if let Some(tray) = app.tray_by_id("main") {
        tray.set_menu(Some(menu))?;
        let _ = tray.set_tooltip(Some(format!(
            "{}{} · {}/{}",
            APP_TITLE,
            if inner.overlay_visible { "" } else { "（已隐藏）" },
            inner.index + 1,
            if inner.total > 0 { inner.total.to_string() } else { "-".into() }
        )));
    }
    Ok(())
}

fn setup_tray(app: &AppHandle, shared: &Shared) {
    let inner = shared.lock().unwrap();
    let menu = Menu::new(app).ok();
    let _ = TrayIconBuilder::with_id("main")
        .icon(tray_icon())
        .tooltip(APP_TITLE)
        .menu(menu.as_ref().unwrap_or(&Menu::new(app).unwrap()))
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            let shared = app.state::<Shared>().inner().clone();
            match id.as_str() {
                "show" => toggle_overlay(app, &shared, None),
                "pick_pptx" => { let _ = pick_and_load(app, &shared, "pptx"); }
                "pick_doc" => { let _ = pick_and_load(app, &shared, "doc"); }
                "reload" => { let _ = reload_source(app, &shared); }
                "through" => {
                    let mut inner = shared.lock().unwrap();
                    let v = !gb(&inner.cfg, &["win", "clickThrough"], false);
                    inner.cfg["win"]["clickThrough"] = json!(v);
                    save_cfg(&inner.cfg);
                    apply_overlay_cfg(app, &inner);
                    let _ = rebuild_tray(app, &inner);
                    broadcast(app, &inner);
                    drop(inner);
                    flash(app, if v { "鼠标穿透：已开启（再按一次关闭）" } else { "鼠标穿透：已关闭" });
                }
                "protect" => {
                    let mut inner = shared.lock().unwrap();
                    let v = !gb(&inner.cfg, &["win", "protect"], true);
                    inner.cfg["win"]["protect"] = json!(v);
                    save_cfg(&inner.cfg);
                    apply_overlay_cfg(app, &inner);
                    flash(app, if v { "防截屏：已开启（affinity=17）" } else { "防截屏：已关闭（共享屏幕会看到）" });
                    let _ = rebuild_tray(app, &inner);
                    broadcast(app, &inner);
                }
                "autostart" => {
                    let mut inner = shared.lock().unwrap();
                    let v = !gb(&inner.cfg, &["autostart"], false);
                    inner.cfg["autostart"] = json!(v);
                    save_cfg(&inner.cfg);
                    drop(inner);
                    set_autostart(app, v);
                    let inner = shared.lock().unwrap();
                    let _ = rebuild_tray(app, &inner);
                    broadcast(app, &inner);
                }
                "settings" => { let _ = create_settings(app); }
                "cfgdir" => { open_dir(cfg_path().parent().map(|p| p.to_path_buf())); }
                "quit" => app.exit(0),
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click { button: tauri::tray::MouseButton::Left, .. } = event {
                let app = tray.app_handle();
                let shared = app.state::<Shared>().inner().clone();
                toggle_overlay(app, &shared, None);
            }
        })
        .build(app);
    let _ = rebuild_tray(app, &inner);
}

/* ============================ 外部动作 ============================ */

fn set_autostart(app: &AppHandle, on: bool) {
    use tauri_plugin_autostart::ManagerExt;
    let m = app.autolaunch();
    let _ = if on { m.enable() } else { m.disable() };
}

fn open_dir(p: Option<PathBuf>) {
    if let Some(p) = p {
        let _ = std::process::Command::new("explorer").arg(p).spawn();
    }
}

/* ============================ 稿源 ============================ */

fn basename(p: &Path) -> String {
    p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

fn xml_between<'a>(s: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let i = s.find(open)? + open.len();
    let j = s[i..].find(close)? + i;
    Some(&s[i..j])
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">")
        .replace("&quot;", "\"").replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn runs(frag: &str) -> String {
    let mut out = String::new();
    let mut rest = frag;
    loop {
        let t = rest.find("<a:t");
        let b = rest.find("<a:br");
        let (pos, is_br) = match (t, b) {
            (None, None) => break,
            (Some(ti), None) => (ti, false),
            (None, Some(bi)) => (bi, true),
            (Some(ti), Some(bi)) => if bi < ti { (bi, true) } else { (ti, false) },
        };
        let after = &rest[pos..];
        if is_br {
            let end = match after.find("/>") { Some(v) => v + 2, None => break };
            out.push('\n');
            rest = &after[end..];
        } else {
            let open_end = match after.find('>') { Some(v) => v, None => break };
            let inner = &after[open_end + 1..];
            let close = match inner.find("</a:t>") { Some(v) => v, None => break };
            out.push_str(&unescape(&inner[..close]));
            rest = &inner[close + 6..];
        }
    }
    out
}

fn paragraphs(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<a:p") {
        let after = &rest[i..];
        let close = match after.find("</a:p>") { Some(v) => v + 6, None => break };
        let block = &after[..close];
        out.push(runs(block));
        rest = &after[close..];
    }
    out
}

fn shapes(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<p:sp") {
        let after = &rest[i..];
        let close = match after.find("</p:sp>") { Some(v) => v + 7, None => break };
        out.push(after[..close].to_string());
        rest = &after[close..];
    }
    out
}

fn ph_type(shape: &str) -> Option<String> {
    let ph = xml_between(shape, "<p:ph", ">")?;
    if let Some(t) = xml_between(&format!("<{}>", ph), "type=\"", "\"") {
        return Some(t.to_string());
    }
    None
}

fn shape_text(shape: &str) -> String {
    paragraphs(shape).join("\n").trim().to_string()
}

fn notes_text(xml: &str) -> String {
    let body: Vec<String> = shapes(xml)
        .into_iter()
        .filter(|s| ph_type(s).as_deref() == Some("body"))
        .map(|s| shape_text(&s))
        .filter(|s| !s.is_empty())
        .collect();
    if !body.is_empty() { return body.join("\n\n"); }

    let lines: Vec<String> = paragraphs(xml).into_iter()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty() && !(l.len() <= 4 && l.chars().all(|c| c.is_ascii_digit())))
        .collect();
    lines.join("\n")
}

fn slide_title(xml: &str) -> String {
    for s in shapes(xml) {
        if matches!(ph_type(&s).as_deref(), Some("title") | Some("ctrTitle")) {
            let t = shape_text(&s);
            if !t.is_empty() { return t; }
        }
    }
    String::new()
}

fn rels_map(xml: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<Relationship") {
        let after = &rest[i..];
        let close = match after.find('>') { Some(v) => v + 1, None => break };
        let tag = &after[..close];
        if let (Some(id), Some(target)) = (xml_between(tag, "Id=\"", "\""), xml_between(tag, "Target=\"", "\"")) {
            map.insert(id.to_string(), target.to_string());
        }
        rest = &after[close..];
    }
    map
}

fn zip_text(zip: &mut zip::ZipArchive<std::fs::File>, name: &str) -> Option<String> {
    let mut f = zip.by_name(name).ok()?;
    let mut s = String::new();
    f.read_to_string(&mut s).ok()?;
    Some(s)
}

fn norm(base: &str, target: &str) -> String {
    let dir = base.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    let joined = format!("{}/{}", dir, target.trim_start_matches("./"));
    let mut parts: Vec<&str> = Vec::new();
    for seg in joined.split('/') {
        match seg {
            "" | "." => {}
            ".." => { parts.pop(); }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

pub fn parse_pptx(path: &Path) -> Result<Deck, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("不是有效的 pptx：{}", e))?;

    let mut order: Vec<String> = Vec::new();
    if let (Some(pres), Some(rels)) = (
        zip_text(&mut zip, "ppt/presentation.xml"),
        zip_text(&mut zip, "ppt/_rels/presentation.xml.rels"),
    ) {
        let map = rels_map(&rels);
        if let Some(lst) = xml_between(&pres, "<p:sldIdLst", "</p:sldIdLst>") {
            let mut rest = lst;
            while let Some(i) = rest.find("<p:sldId") {
                let after = &rest[i..];
                let close = match after.find('>') { Some(v) => v + 1, None => break };
                if let Some(rid) = xml_between(&after[..close], "r:id=\"", "\"") {
                    if let Some(target) = map.get(rid) {
                        let p = norm("ppt/presentation.xml", target);
                        order.push(p);
                    }
                }
                rest = &after[close..];
            }
        }
    }
    if order.is_empty() {
        let mut names: Vec<String> = zip.file_names().map(|s| s.to_string()).collect();
        names.retain(|n| n.starts_with("ppt/slides/slide") && n.ends_with(".xml"));
        names.sort_by_key(|n| {
            n.trim_start_matches("ppt/slides/slide")
                .trim_end_matches(".xml")
                .parse::<u32>()
                .unwrap_or(0)
        });
        order = names;
    }

    let mut slides = Vec::new();
    for (idx, slide_path) in order.iter().enumerate() {
        let slide_xml = zip_text(&mut zip, slide_path).unwrap_or_default();
        let rels_path = slide_path.replace("/slides/", "/slides/_rels/").replace(".xml", ".xml.rels");
        let rels_xml = zip_text(&mut zip, &rels_path).unwrap_or_default();
        let mut notes = String::new();
        let mut rest = rels_xml.as_str();
        while let Some(i) = rest.find("<Relationship") {
            let after = &rest[i..];
            let close = match after.find('>') { Some(v) => v + 1, None => break };
            let tag = &after[..close];
            if tag.contains("notesSlide\"") {
                if let Some(target) = xml_between(tag, "Target=\"", "\"") {
                    let np = norm(slide_path, target);
                    if let Some(nx) = zip_text(&mut zip, &np) {
                        notes = notes_text(&nx);
                    }
                }
                break;
            }
            rest = &after[close..];
        }
        slides.push(Slide { no: idx + 1, title: slide_title(&slide_xml), notes });
    }

    let with_notes = slides.iter().filter(|s| !s.notes.is_empty()).count();
    Ok(Deck {
        path: path.to_string_lossy().to_string(),
        name: basename(path),
        slides,
        with_notes,
    })
}

pub fn parse_doc(path: &Path) -> Result<Doc, String> {
    let raw = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let raw = raw.replace("\r\n", "\n").trim().to_string();
    let segments: Vec<String> = raw
        .split("\n---\n")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let split = segments.len() > 1;
    Ok(Doc {
        path: path.to_string_lossy().to_string(),
        name: basename(path),
        segments,
        raw,
        split,
    })
}

fn load_source(app: &AppHandle, shared: &Shared, path: &Path) -> Result<(), String> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mut inner = shared.lock().unwrap();
    match ext.as_str() {
        "pptx" | "pptm" => {
            let deck = parse_pptx(path)?;
            let msg = if deck.with_notes > 0 {
                format!("已载入 {}｜{} 页，{} 页有备注", deck.name, deck.slides.len(), deck.with_notes)
            } else {
                format!("已载入 {}｜{} 页，但没有任何备注（可用独立文稿）", deck.name, deck.slides.len())
            };
            inner.total = deck.slides.len();
            inner.index = inner.index.min(inner.total.saturating_sub(1));
            inner.extra.clear();
            inner.doc = None;          // 换 PPT 就丢掉文稿，避免无备注页被文稿兜底
            inner.deck = Some(deck);
            inner.cfg["source"] = json!({ "type": "pptx", "path": path.to_string_lossy() });
            save_cfg(&inner.cfg);
            drop(inner);
            flash(app, &msg);
        }
        "txt" | "md" | "markdown" => {
            let doc = parse_doc(path)?;
            let msg = if doc.split {
                format!("已载入文稿 {}｜{} 段（按 --- 分页）", doc.name, doc.segments.len())
            } else {
                format!("已载入文稿 {}｜整篇模式", doc.name)
            };
            inner.deck = None;         // 换文稿就丢掉 PPT
            inner.total = doc.segments.len().max(1);
            inner.extra.clear();
            inner.doc = Some(doc);
            inner.cfg["source"] = json!({ "type": "doc", "path": path.to_string_lossy() });
            save_cfg(&inner.cfg);
            drop(inner);
            flash(app, &msg);
        }
        other => return Err(format!("不支持的文件类型：{}", other)),
    }
    let inner = shared.lock().unwrap();
    broadcast(app, &inner);
    let _ = rebuild_tray(app, &inner);
    Ok(())
}

fn pick_and_load(app: &AppHandle, shared: &Shared, kind: &str) -> Result<bool, String> {
    let dlg = rfd::FileDialog::new();
    let picked = if kind == "pptx" {
        dlg.add_filter("WPS 演示文稿", &["pptx", "pptm"]).pick_file()
    } else {
        dlg.add_filter("文稿", &["txt", "md", "markdown"]).pick_file()
    };
    match picked {
        Some(p) => { load_source(app, shared, &p)?; Ok(true) }
        None => Ok(false),
    }
}

fn reload_source(app: &AppHandle, shared: &Shared) -> Result<bool, String> {
    let path = {
        let inner = shared.lock().unwrap();
        gs(&inner.cfg, &["source", "path"], "")
    };
    if path.is_empty() { return Ok(false); }
    let p = PathBuf::from(path);
    if !p.exists() { return Ok(false); }
    load_source(app, shared, &p)?;
    Ok(true)
}

/* ============================ 桥事件 ============================ */

fn move_page(app: &AppHandle, shared: &Shared, delta: i64) {
    let mut inner = shared.lock().unwrap();
    let total = inner.total.max(if let Some(d) = &inner.doc { d.segments.len() } else { 0 });
    if total == 0 { return; }
    let cur = inner.index as i64 + delta;
    inner.index = cur.clamp(0, total as i64 - 1) as usize;
    broadcast(app, &inner);
}

fn handle_event(app: &AppHandle, shared: &Shared, evt: &Value) {
    let ty = evt.get("type").and_then(|v| v.as_str()).unwrap_or("");
    log_line(&format!("[bridge] {}", evt));
    {
        let mut inner = shared.lock().unwrap();
        inner.last_addin = now_secs();
    }
    match ty {
        "open" => {
            if let Some(p) = evt.get("path").and_then(|v| v.as_str()) {
                let pb = PathBuf::from(p);
                if pb.exists() { let _ = load_source(app, shared, &pb); }
            }
        }
        "start" => {
            let single = app.available_monitors().map(|m| m.len()).unwrap_or(0) < 2;
            if single {
                flash(app, "只有一块屏：提词窗也会出现在投影上");
            }
            let mut inner = shared.lock().unwrap();
            inner.slideshow = true;
            // 放映一开始就把窗口属性重置一遍：置顶、防截屏、穿透状态按配置对齐，
            // 免得之前开设置窗口把置顶降下去之后就再也没回来
            apply_overlay_cfg(app, &inner);
            if let Some(t) = evt.get("total").and_then(|v| v.as_i64()) {
                if t > 0 { inner.total = t as usize; }
            }
            if let Some(p) = evt.get("path").and_then(|v| v.as_str()) {
                let need = inner.deck.as_ref().map(|d| d.path != p).unwrap_or(true);
                if need {
                    let pb = PathBuf::from(p);
                    if pb.exists() {
                        drop(inner);
                        let _ = load_source(app, shared, &pb);
                        let mut inner = shared.lock().unwrap();
                        inner.slideshow = true;
                        let snap = snapshot(&inner);
                        drop(inner);
                        let _ = app.emit("app:state", snap);
                        return;
                    }
                }
            }
            let snap = snapshot(&inner);
            drop(inner);
            let _ = app.emit("app:state", snap);
        }
        "slide" => {
            let mut inner = shared.lock().unwrap();
            // 有翻页就说明在放映：万一 begin 事件丢了（加载项刚挂上），计时照样起表
            inner.slideshow = true;
            if let Some(raw) = evt.get("index").and_then(|v| v.as_i64()) {
                let zero = if raw >= 1 { raw - 1 } else { raw };
                let total = inner.total.max(if let Some(d) = &inner.deck { d.slides.len() } else { 0 });
                inner.index = if total > 0 { zero.clamp(0, total as i64 - 1) as usize } else { zero.max(0) as usize };
            }
            if let Some(t) = evt.get("total").and_then(|v| v.as_i64()) {
                if t > 0 { inner.total = t as usize; }
            }
            if let Some(n) = evt.get("notes").and_then(|v| v.as_str()) {
                if !n.trim().is_empty() {
                    let idx = inner.index;
                    inner.extra.insert(idx, n.to_string());
                }
            }
            broadcast(app, &inner);
        }
        "end" => {
            let mut inner = shared.lock().unwrap();
            inner.slideshow = false;
            broadcast(app, &inner);
        }
        "show" => toggle_overlay(app, shared, Some(true)),
        "hide" => toggle_overlay(app, shared, Some(false)),
        "settings" => { let _ = create_settings(app); }
        "through" => {
            let on = evt.get("on").and_then(|v| v.as_bool()).unwrap_or(true);
            let mut inner = shared.lock().unwrap();
            inner.cfg["win"]["clickThrough"] = json!(on);
            save_cfg(&inner.cfg);
            apply_overlay_cfg(app, &inner);
            let _ = rebuild_tray(app, &inner);
            broadcast(app, &inner);
        }
        "protect" => {
            let on = evt.get("on").and_then(|v| v.as_bool()).unwrap_or(true);
            let mut inner = shared.lock().unwrap();
            inner.cfg["win"]["protect"] = json!(on);
            save_cfg(&inner.cfg);
            apply_overlay_cfg(app, &inner);
            let _ = rebuild_tray(app, &inner);
            broadcast(app, &inner);
        }
        "pauseToggle" => {
            let mut inner = shared.lock().unwrap();
            inner.playing = !inner.playing;
            let p = inner.playing;
            broadcast(app, &inner);
            drop(inner);
            flash(app, if p { "滚动：继续" } else { "滚动：暂停" });
        }
        "mode" => {
            let m = evt.get("mode").and_then(|v| v.as_str()).unwrap_or("follow");
            let mut inner = shared.lock().unwrap();
            inner.cfg["mode"] = json!(if m == "scroll" { "scroll" } else { "follow" });
            save_cfg(&inner.cfg);
            broadcast(app, &inner);
        }
        "index" => {
            let raw = evt.get("index").and_then(|v| v.as_i64()).unwrap_or(1);
            let mut inner = shared.lock().unwrap();
            let total = inner.total.max(if let Some(d) = &inner.deck { d.slides.len() } else { 0 });
            let zero = (raw - 1).max(0);
            inner.index = if total > 0 { zero.clamp(0, total as i64 - 1) as usize } else { zero as usize };
            broadcast(app, &inner);
        }
        _ => {}
    }
}

/* ============================ HTTP 桥 ============================ */

fn reply(req: tiny_http::Request, code: u16, ctype: &str, body: Vec<u8>) {
    let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], ctype.as_bytes()).unwrap();
    let mut resp = tiny_http::Response::from_data(body).with_status_code(code);
    resp.add_header(header);
    let _ = req.respond(resp);
}

/// 桥线程只负责收请求，真正的事件处理丢回主线程。
/// 窗口 API（WebviewWindowBuilder::build / set_always_on_top 等）必须在主线程调，
/// 在 HTTP 线程直接调会把桥线程卡死，后续事件（包括 start 计时）全部收不到。
fn dispatch_event(app: &AppHandle, shared: &Shared, evt: Value) {
    let a = app.clone();
    let s = shared.clone();
    if let Err(e) = app.run_on_main_thread(move || handle_event(&a, &s, &evt)) {
        log_line(&format!("[bridge] dispatch failed: {e}"));
    }
}

fn serve_bridge(app: AppHandle, shared: Shared, start_port: u16) {    let mut port = start_port;
    let server = loop {
        match tiny_http::Server::http(("127.0.0.1", port)) {
            Ok(s) => break s,
            Err(_) => {
                port += 1;
                if port > start_port + 20 {
                    log_line("bridge: no free port");
                    return;
                }
            }
        }
    };
    {
        let mut inner = shared.lock().unwrap();
        inner.port = port;
        inner.bridge_started = now_secs();
    }
    log_line(&format!("[bridge] listening on 127.0.0.1:{}", port));

    for request in server.incoming_requests() {
        let method = request.method().as_str().to_string();
        let url = request.url().to_string();
        let (path, query) = match url.split_once('?') {
            Some((p, q)) => (p.to_string(), q.to_string()),
            None => (url.clone(), String::new()),
        };
        let param = |k: &str| -> Option<String> {
            query.split('&').find_map(|kv| {
                let (a, b) = kv.split_once('=')?;
                if a == k { Some(urldecode(b)) } else { None }
            })
        };

        let status_json = {
            let inner = shared.lock().unwrap();
            json!({
                "ok": true, "app": "wps-teleprompter", "port": port,
                "version": env!("CARGO_PKG_VERSION"),
                "hasDeck": inner.deck.is_some(),
                "deck": inner.deck.as_ref().map(|d| d.name.clone()),
                "total": inner.total,
                "index": inner.index + 1,
                "slideshow": inner.slideshow
            })
            .to_string()
        };

        if method == "OPTIONS" {
            let mut resp = tiny_http::Response::empty(204);
            resp.add_header(tiny_http::Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
            resp.add_header(tiny_http::Header::from_bytes(&b"Access-Control-Allow-Headers"[..], &b"Content-Type"[..]).unwrap());
            resp.add_header(tiny_http::Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"GET,POST,OPTIONS"[..]).unwrap());
            let _ = request.respond(resp);
            continue;
        }

        match (method.as_str(), path.as_str()) {
            ("GET", "/ping") | ("GET", "/") => reply(request, 200, "application/json; charset=utf-8", status_json.into_bytes()),
            ("GET", "/ping.js") => {
                let cb = param("cb").unwrap_or_else(|| "__tpPong".into());
                let cb: String = cb.chars().filter(|c| c.is_alphanumeric() || *c == '_' || *c == '$' || *c == '.').collect();
                reply(request, 200, "application/javascript; charset=utf-8", format!("{}({});", cb, status_json).into_bytes());
            }
            ("GET", "/px.gif") => {
                let gif = base64_decode("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7");
                reply(request, 200, "image/gif", gif);
            }
            ("GET", "/event") => {
                let raw = param("j").unwrap_or_default();
                if let Ok(evt) = serde_json::from_str::<Value>(&raw) {
                    dispatch_event(&app, &shared, evt);
                }
                reply(request, 200, "application/json; charset=utf-8", b"{\"ok\":true}".to_vec());
            }
            ("GET", "/slide") => {
                let i = param("i").and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
                let total = param("total").and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
                let ss = param("ss");
                if let Some(s) = ss.as_deref() {
                    dispatch_event(&app, &shared, json!({ "type": if s == "1" { "start" } else { "end" }, "total": total }));
                }
                dispatch_event(&app, &shared, json!({ "type": "slide", "index": i, "total": total }));
                reply(request, 200, "application/json; charset=utf-8", b"{\"ok\":true}".to_vec());
            }
            ("POST", "/event") => {
                let mut body = String::new();
                let mut req = request;
                let _ = req.as_reader().take(1 << 20).read_to_string(&mut body);
                if let Ok(evt) = serde_json::from_str::<Value>(&body) {
                    dispatch_event(&app, &shared, evt);
                }
                reply(req, 200, "application/json; charset=utf-8", b"{\"ok\":true}".to_vec());
            }
            _ => reply(request, 404, "application/json; charset=utf-8", b"{\"ok\":false}".to_vec()),
        }
    }
}

fn urldecode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn base64_decode(s: &str) -> Vec<u8> {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::new();
    let mut buf = 0u32;
    let mut bits = 0;
    for c in s.bytes() {
        if c == b'=' { break; }
        let v = match T.iter().position(|&x| x == c) { Some(v) => v as u32, None => continue };
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    out
}

fn preflight_impl(app: &AppHandle, shared: &Shared) -> Value {
    let (port, last_addin, deck_pages, doc_pages) = {
        let inner = shared.lock().unwrap();
        (
            inner.port,
            inner.last_addin,
            inner.deck.as_ref().map(|d| d.slides.len()).unwrap_or(0),
            inner.doc.as_ref().map(|d| d.segments.len()).unwrap_or(0),
        )
    };
    let aff = overlay_affinity(app);
    let displays = app.available_monitors().map(|m| m.len()).unwrap_or(0);
    let overlay_visible = app
        .get_webview_window("overlay")
        .map(|w| w.is_visible().unwrap_or(false))
        .unwrap_or(false);
    let addin_age = if last_addin == 0 { u64::MAX } else { now_secs().saturating_sub(last_addin) };
    let wv2 = webview2_version();

    let checks = json!([
        {
            "id": "overlay", "label": "提词窗",
            "state": if overlay_visible { "ok" } else { "warn" },
            "detail": if overlay_visible { "窗口存在，已显示" } else { "窗口被隐藏，按 Ctrl+Alt+H 或托盘显示" }
        },
        {
            "id": "protect", "label": "防截屏",
            "state": if aff == 17 { "ok" } else { "fail" },
            "detail": if aff == 17 { "affinity = 17（WDA_EXCLUDEFROMCAPTURE）".to_string() } else { format!("affinity = {}，共享屏幕会看到提词窗", aff) }
        },
        {
            "id": "bridge", "label": "本机桥",
            "state": if port > 0 { "ok" } else { "fail" },
            "detail": if port > 0 { format!("127.0.0.1:{} 监听中", port) } else { "端口未绑定".to_string() }
        },
        {
            "id": "addin", "label": "WPS 加载项",
            "state": if addin_age <= 600 { "ok" } else if addin_age == u64::MAX { "warn" } else { "warn" },
            "detail": if addin_age <= 600 {
                format!("{} 秒前收到过放映事件", addin_age)
            } else if addin_age == u64::MAX {
                "还没收到过事件，装好加载项后放一次映即可".to_string()
            } else {
                format!("已有 {} 分钟没有事件，检查 WPS 是否在放映", addin_age / 60)
            }
        },
        {
            "id": "displays", "label": "显示器",
            "state": if displays >= 2 { "ok" } else { "warn" },
            "detail": if displays >= 2 {
                format!("{} 块屏，用扩展模式把幻灯片放副屏即可", displays)
            } else {
                "只有一块屏，提词窗会一起投到幕布上".to_string()
            }
        },
        {
            "id": "webview2", "label": "WebView2",
            "state": if wv2.is_empty() { "fail" } else { "ok" },
            "detail": if wv2.is_empty() { "未找到运行时，去装一次 WebView2".to_string() } else { format!("版本 {}", wv2) }
        },
        {
            "id": "source", "label": "稿源",
            "state": if deck_pages > 0 || doc_pages > 0 { "ok" } else { "warn" },
            "detail": if deck_pages > 0 {
                format!("PPT {} 页", deck_pages)
            } else if doc_pages > 0 {
                format!("文稿 {} 段", doc_pages)
            } else {
                "还没载入稿源".to_string()
            }
        }
    ]);

    let mut worst = "ok";
    if let Some(arr) = checks.as_array() {
        for c in arr {
            match c.get("state").and_then(|v| v.as_str()).unwrap_or("ok") {
                "fail" => { worst = "fail"; break; }
                "warn" if worst == "ok" => worst = "warn",
                _ => {}
            }
        }
    }
    json!({ "summary": worst, "checks": checks })
}

/* ============================ 命令 ============================ */

fn set_scroll(state: &Shared, playing: Option<bool>, speed_delta: Option<i64>, restart: bool) {
    let mut inner = state.lock().unwrap();
    if let Some(p) = playing { inner.playing = p; }
    if let Some(d) = speed_delta {
        let cur = gi(&inner.cfg, &["scroll", "speed"], 26);
        let next = (cur + d).clamp(4, 200);
        inner.cfg["scroll"]["speed"] = json!(next);
        save_cfg(&inner.cfg);
    }
    if restart { /* renderer 自己回顶 */ }
}

#[tauri::command]
fn get_state(state: tauri::State<Shared>) -> Value {
    let inner = state.lock().unwrap();
    snapshot(&inner)
}

#[tauri::command]
fn patch_config(app: AppHandle, state: tauri::State<Shared>, patch: Value) -> Value {
    let mut inner = state.lock().unwrap();
    let autostart_changed = patch.get("autostart").is_some();
    deep_merge(&mut inner.cfg, &patch);
    save_cfg(&inner.cfg);
    apply_overlay_cfg(&app, &inner);
    let auto = gb(&inner.cfg, &["autostart"], false);
    let _ = rebuild_tray(&app, &inner);
    let snap = snapshot(&inner);
    drop(inner);
    if autostart_changed { set_autostart(&app, auto); }
    let _ = app.emit("app:state", snap.clone());
    snap["config"].clone()
}

#[tauri::command]
fn pick_source(app: AppHandle, state: tauri::State<Shared>, kind: String) -> Value {
    let shared: Shared = state.inner().clone();
    match pick_and_load(&app, &shared, &kind) {
        Ok(ok) => json!({ "ok": ok }),
        Err(e) => { flash(&app, &format!("载入失败：{}", e)); json!({ "ok": false, "error": e }) }
    }
}

#[tauri::command]
fn clear_source(app: AppHandle, state: tauri::State<Shared>) -> bool {
    let mut inner = state.lock().unwrap();
    inner.deck = None;
    inner.doc = None;
    inner.total = 0;
    inner.index = 0;
    inner.extra.clear();
    inner.cfg["source"] = json!({ "type": null, "path": null });
    save_cfg(&inner.cfg);
    broadcast(&app, &inner);
    true
}

#[tauri::command]
fn reload_source_cmd(app: AppHandle, state: tauri::State<Shared>) -> Value {
    let shared: Shared = state.inner().clone();
    match reload_source(&app, &shared) {
        Ok(ok) => json!({ "ok": ok }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

#[tauri::command]
fn open_settings(app: AppHandle) -> bool { create_settings(&app).is_ok() }

#[tauri::command]
fn hide_overlay(app: AppHandle, state: tauri::State<Shared>) {
    let shared: Shared = state.inner().clone();
    toggle_overlay(&app, &shared, Some(false));
}

#[tauri::command]
fn quit_app(app: AppHandle) { app.exit(0); }

#[tauri::command]
fn reset_bounds(app: AppHandle, state: tauri::State<Shared>) -> bool {
    if let (Some(w), Ok(Some(mon))) = (app.get_webview_window("overlay"), app.primary_monitor()) {
        let scale = mon.scale_factor();
        let size = mon.size();
        let lw = size.width as f64 / scale;
        let lh = size.height as f64 / scale;
        let inner = state.lock().unwrap();
        let ow = gf(&inner.cfg, &["win", "w"], 620.0);
        let oh = gf(&inner.cfg, &["win", "h"], 260.0);
        drop(inner);
        let x = (lw - ow) / 2.0;
        let y = lh - oh - 90.0;
        let _ = w.set_position(PhysicalPosition::new((x * scale) as i32, (y * scale) as i32));
        let mut inner = state.lock().unwrap();
        inner.cfg["win"]["x"] = json!(x);
        inner.cfg["win"]["y"] = json!(y);
        save_cfg(&inner.cfg);
        broadcast(&app, &inner);
        return true;
    }
    false
}

#[tauri::command]
fn set_size(app: AppHandle, w: f64, h: f64) -> bool {
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_size(tauri::LogicalSize::new(w.max(360.0), h.max(120.0)));
        return true;
    }
    false
}

#[tauri::command]
fn page(app: AppHandle, state: tauri::State<Shared>, delta: i64) -> i64 {
    let shared: Shared = state.inner().clone();
    move_page(&app, &shared, delta);
    let idx = shared.lock().unwrap().index as i64;
    idx
}

#[tauri::command]
fn scroll_action(app: AppHandle, state: tauri::State<Shared>, action: String) -> Value {
    let shared: Shared = state.inner().clone();
    match action.as_str() {
        "pause" => set_scroll(&shared, Some(false), None, false),
        "play" => set_scroll(&shared, Some(true), None, false),
        "toggle" => {
            let p = !shared.lock().unwrap().playing;
            set_scroll(&shared, Some(p), None, false)
        }
        "speedUp" => set_scroll(&shared, None, Some(6), false),
        "speedDown" => set_scroll(&shared, None, Some(-6), false),
        _ => {}
    }
    let inner = shared.lock().unwrap();
    broadcast(&app, &inner);
    json!({ "playing": inner.playing, "speed": gi(&inner.cfg, &["scroll", "speed"], 26) })
}

#[tauri::command]
fn toggle_click_through(app: AppHandle, state: tauri::State<Shared>) -> bool {
    let mut inner = state.lock().unwrap();
    let v = !gb(&inner.cfg, &["win", "clickThrough"], false);
    inner.cfg["win"]["clickThrough"] = json!(v);
    save_cfg(&inner.cfg);
    apply_overlay_cfg(&app, &inner);
    let _ = rebuild_tray(&app, &inner);
    broadcast(&app, &inner);
    v
}

#[tauri::command]
fn toggle_protect(app: AppHandle, state: tauri::State<Shared>) -> bool {
    let mut inner = state.lock().unwrap();
    let v = !gb(&inner.cfg, &["win", "protect"], true);
    inner.cfg["win"]["protect"] = json!(v);
    save_cfg(&inner.cfg);
    apply_overlay_cfg(&app, &inner);
    let _ = rebuild_tray(&app, &inner);
    broadcast(&app, &inner);
    v
}

#[tauri::command]
fn preflight(app: AppHandle, state: tauri::State<Shared>) -> Value {
    let shared: Shared = state.inner().clone();
    preflight_impl(&app, &shared)
}

#[tauri::command]
fn open_cfg_dir() { open_dir(cfg_path().parent().map(|p| p.to_path_buf())); }

#[tauri::command]
fn log_msg(msg: String) { log_line(&format!("[renderer] {}", msg)); }

/* ============================ 热键 ============================ */

fn register_hotkeys(app: &AppHandle, shared: &Shared) {
    let hotkeys = {
        let inner = shared.lock().unwrap();
        let keys = ["boss", "clickThrough", "pauseScroll", "speedUp", "speedDown", "nextPage", "prevPage"];
        let mut out = Vec::new();
        for k in keys {
            let s = gs(&inner.cfg, &["hotkeys", k], "");
            if !s.is_empty() { out.push(s); }
        }
        out
    };
    let gs = app.global_shortcut();
    for h in hotkeys {
        if let Ok(sc) = h.parse::<Shortcut>() {
            let _ = gs.register(sc);
        }
    }
}

fn handle_hotkey(app: &AppHandle, shared: &Shared, id: &str) {
    let (boss, through, pause, up, down, next, prev) = {
        let inner = shared.lock().unwrap();
        (
            gs(&inner.cfg, &["hotkeys", "boss"], "Control+Alt+H"),
            gs(&inner.cfg, &["hotkeys", "clickThrough"], "Control+Alt+T"),
            gs(&inner.cfg, &["hotkeys", "pauseScroll"], "Control+Alt+Space"),
            gs(&inner.cfg, &["hotkeys", "speedUp"], "Control+Alt+Up"),
            gs(&inner.cfg, &["hotkeys", "speedDown"], "Control+Alt+Down"),
            gs(&inner.cfg, &["hotkeys", "nextPage"], "Control+Alt+Right"),
            gs(&inner.cfg, &["hotkeys", "prevPage"], "Control+Alt+Left"),
        )
    };
    let norm = |s: &str| s.to_lowercase().replace("control", "ctrl").replace(' ', "");
    let id_n = norm(id);
    if id_n == norm(&boss) { toggle_overlay(app, shared, None); }
    else if id_n == norm(&through) {
        let mut inner = shared.lock().unwrap();
        let v = !gb(&inner.cfg, &["win", "clickThrough"], false);
        inner.cfg["win"]["clickThrough"] = json!(v);
        save_cfg(&inner.cfg);
        apply_overlay_cfg(app, &inner);
        let _ = rebuild_tray(app, &inner);
        broadcast(app, &inner);
    } else if id_n == norm(&pause) {
        let mut inner = shared.lock().unwrap();
        inner.playing = !inner.playing;
        let p = inner.playing;
        broadcast(app, &inner);
        drop(inner);
        flash(app, if p { "滚动：继续" } else { "滚动：暂停" });
    } else if id_n == norm(&up) || id_n == norm(&down) {
        let delta = if id_n == norm(&up) { 8 } else { -8 };
        let mut inner = shared.lock().unwrap();
        let cur = gi(&inner.cfg, &["scroll", "speed"], 26);
        let next = (cur + delta).clamp(4, 200);
        inner.cfg["scroll"]["speed"] = json!(next);
        save_cfg(&inner.cfg);
        broadcast(app, &inner);
        drop(inner);
        flash(app, &format!("滚动速度 {}", next));
    } else if id_n == norm(&next) {
        move_page(app, shared, 1);
    } else if id_n == norm(&prev) {
        move_page(app, shared, -1);
    }
}

/* ============================ 启动 ============================ */

pub fn run() {
    let shared: Shared = Arc::new(Mutex::new(Inner {
        cfg: load_cfg(),
        deck: None,
        doc: None,
        extra: HashMap::new(),
        index: 0,
        total: 0,
        slideshow: false,
        playing: true,
        overlay_visible: true,
        port: 0,
        bridge_started: 0,
        last_addin: 0,
    }));

    let shared_setup = shared.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            let shared = app.state::<Shared>().inner().clone();
            toggle_overlay(app, &shared, Some(true));
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None::<Vec<&str>>,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        // 热键回调不在主线程：同样丢回主线程再动窗口
                        let a = app.clone();
                        let s = app.state::<Shared>().inner().clone();
                        let id = shortcut.to_string();
                        let _ = app.run_on_main_thread(move || handle_hotkey(&a, &s, &id));
                    }
                })
                .build(),
        )
        .manage(shared.clone())
        .setup(move |app| {
            let handle = app.handle().clone();
            let shared = shared_setup.clone();

            {
                let mut inner = shared.lock().unwrap();
                inner.cfg = load_cfg();
                inner.overlay_visible = gb(&inner.cfg, &["showOnStart"], true);
                save_cfg(&inner.cfg);
            }

            if let Err(e) = create_overlay(&handle, &shared.lock().unwrap()) {
                log_line(&format!("create overlay failed: {}", e));
            }

            // 先建托盘（内部会自己取锁），再单独取一次锁应用窗口配置
            setup_tray(&handle, &shared);
            {
                let inner = shared.lock().unwrap();
                apply_overlay_cfg(&handle, &inner);
            }

            register_hotkeys(&handle, &shared);

            let port = {
                let inner = shared.lock().unwrap();
                gi(&inner.cfg, &["server", "port"], 38911) as u16
            };
            let bridge_app = handle.clone();
            let bridge_state = shared.clone();
            std::thread::spawn(move || serve_bridge(bridge_app, bridge_state, port));

            // 启动时恢复上次稿源
            let src = {
                let inner = shared.lock().unwrap();
                gs(&inner.cfg, &["source", "path"], "")
            };
            if !src.is_empty() && Path::new(&src).exists() {
                let _ = load_source(&handle, &shared, Path::new(&src));
            }

            let inner = shared.lock().unwrap();
            broadcast(&handle, &inner);
            log_line(&format!("[app] started v{}", env!("CARGO_PKG_VERSION")));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            patch_config,
            pick_source,
            clear_source,
            reload_source_cmd,
            open_settings,
            hide_overlay,
            quit_app,
            reset_bounds,
            set_size,
            page,
            scroll_action,
            toggle_click_through,
            toggle_protect,
            open_cfg_dir,
            preflight,
            log_msg
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[allow(dead_code)]
fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}
