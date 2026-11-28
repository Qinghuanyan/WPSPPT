// main.js — WPS提词器 主进程
'use strict';

const {
  app, BrowserWindow, ipcMain, globalShortcut, Tray, Menu,
  dialog, screen, nativeImage, shell
} = require('electron');
const path = require('path');
const fs = require('fs');

const { Store } = require('./store');
const { parsePptx } = require('./pptx');
const { parseDoc } = require('./doc');
const { createBridge } = require('./server');

const APP_ID = 'com.qinghuanyan.wps-teleprompter';
const ROOT = path.join(__dirname, '..', '..');
const isDev = process.argv.includes('--dev');

app.setAppUserModelId(APP_ID);

/* ---------------- 日志 ---------------- */

let logFile = null;
function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}`;
  console.log(line);
  try {
    if (!logFile) logFile = path.join(app.getPath('userData'), 'app.log');
    fs.appendFileSync(logFile, line + '\n', 'utf8');
  } catch (e) { /* ignore */ }
}

/* ---------------- 全局状态 ---------------- */

let store = null;
let cfg = null;
let overlayWin = null;
let settingsWin = null;
let tray = null;
let bridge = null;

const state = {
  deck: null,        // { name, path, slides:[{no,title,notes}], withNotes }
  doc: null,         // { name, path, segments, raw, split }
  extraNotes: {},    // 插件直接推来的备注 { index: text }
  index: 0,          // 0-based
  total: 0,
  slideshow: false,
  playing: true,
  overlayVisible: true
};

/* ---------------- 工具 ---------------- */

function snapshot() {
  return {
    config: cfg,
    deck: state.deck,
    doc: state.doc,
    extraNotes: state.extraNotes,
    index: state.index,
    total: state.total,
    slideshow: state.slideshow,
    playing: state.playing,
    bridgePort: bridge ? bridge.port : 0,
    overlayVisible: state.overlayVisible,
    version: app.getVersion(),
    cfgPath: path.join(app.getPath('userData'), 'config.json')
  };
}

function broadcast() {
  const snap = snapshot();
  for (const w of [overlayWin, settingsWin]) {
    if (w && !w.isDestroyed()) {
      try { w.webContents.send('app:state', snap); } catch (e) { /* ignore */ }
    }
  }
}

function flash(text) {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('ui:flash', text);
  }
}

/* ---------------- 源文件 ---------------- */

function loadSource(file) {
  try {
    const ext = path.extname(file).toLowerCase();
    if (ext === '.pptx' || ext === '.pptm') {
      const deck = parsePptx(file);
      state.deck = deck;
      state.doc = null;
      state.total = deck.slides.length;
      state.index = Math.min(state.index, Math.max(0, state.total - 1));
      state.extraNotes = {};
      const msg = deck.withNotes
        ? `已载入 ${deck.name}｜${deck.slides.length} 页，${deck.withNotes} 页有备注`
        : `已载入 ${deck.name}｜${deck.slides.length} 页，但没有任何备注（可用独立文稿）`;
      flash(msg);
      log('[src] pptx', file, 'slides=', deck.slides.length, 'notes=', deck.withNotes);
    } else if (['.txt', '.md', '.markdown'].includes(ext)) {
      const doc = parseDoc(file);
      state.deck = null;
      state.doc = doc;
      state.total = doc.segments.length || 1;
      flash(`已载入文稿 ${doc.name}｜${doc.split ? doc.segments.length + ' 段（按 --- 分页）' : '整篇模式'}`);
      log('[src] doc', file, 'segments=', doc.segments.length);
    } else {
      flash('不支持的文件类型：' + ext);
      return false;
    }
    cfg.source = { type: state.deck ? 'pptx' : 'doc', path: file };
    store.patch({ source: cfg.source });
    broadcast();
    return true;
  } catch (e) {
    log('[src] load failed', file, e.stack || e.message);
    flash('载入失败：' + e.message);
    return false;
  }
}

function reloadSource() {
  if (cfg.source && cfg.source.path && fs.existsSync(cfg.source.path)) {
    return loadSource(cfg.source.path);
  }
  flash('还没有选择稿源');
  return false;
}

/* ---------------- 窗口 ---------------- */

function defaultBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  const w = cfg.win.w;
  const h = cfg.win.h;
  return {
    width: w,
    height: h,
    x: Math.round(area.x + (area.width - w) / 2),
    y: Math.round(area.y + area.height - h - 90)
  };
}

function clampBounds(b) {
  const displays = screen.getAllDisplays();
  const visible = displays.some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 60 && b.x + b.width > a.x + 60 &&
      b.y < a.y + a.height - 40 && b.y + b.height > a.y + 40;
  });
  return visible ? b : Object.assign(b, defaultBounds());
}

function createOverlay() {
  const saved = clampBounds({
    width: cfg.win.w,
    height: cfg.win.h,
    x: cfg.win.x == null ? defaultBounds().x : cfg.win.x,
    y: cfg.win.y == null ? defaultBounds().y : cfg.win.y
  });

  overlayWin = new BrowserWindow({
    ...saved,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: !cfg.win.lockPosition,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: true,
    show: false,
    title: 'WPS提词器',
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      additionalArguments: ['--overlay'],
      backgroundThrottling: false
    }
  });

  overlayWin.loadFile(path.join(ROOT, 'src', 'renderer', 'overlay.html'));

  overlayWin.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    log('[overlay-console]', level, message, sourceId ? `(${path.basename(sourceId)}:${line})` : '');
  });
  overlayWin.webContents.on('did-fail-load', (_e, code, desc) => log('[overlay] did-fail-load', code, desc));
  overlayWin.webContents.on('render-process-gone', (_e, d) => log('[overlay] render-process-gone', JSON.stringify(d)));

  overlayWin.once('ready-to-show', () => {
    log('[overlay] ready-to-show, deck=', state.deck ? state.deck.name : null, 'index=', state.index);
    const b = overlayWin.getBounds();
    const disp = screen.getPrimaryDisplay();
    log('[overlay] bounds=', JSON.stringify(b), 'scale=', disp.scaleFactor, 'workArea=', JSON.stringify(disp.workArea), 'size=', JSON.stringify(disp.size));
    applyOverlayConfig();
    if (cfg.showOnStart) {
      overlayWin.showInactive();
      state.overlayVisible = true;
    } else {
      state.overlayVisible = false;
    }
    broadcast();
  });

  const persistBounds = debounce(() => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    const b = overlayWin.getBounds();
    cfg.win = Object.assign({}, cfg.win, { x: b.x, y: b.y, w: b.width, h: b.height });
    store.patch({ win: cfg.win });
  }, 400);

  overlayWin.on('move', persistBounds);
  overlayWin.on('resize', persistBounds);
  overlayWin.on('hide', () => { state.overlayVisible = false; updateTray(); });
  overlayWin.on('show', () => { state.overlayVisible = true; updateTray(); });
  overlayWin.on('closed', () => { overlayWin = null; });

  state.overlayVisible = cfg.showOnStart;
}

function applyOverlayConfig() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  // 关键：WDA_EXCLUDEFROMCAPTURE —— 共享屏幕/录屏里整块剔除
  try { overlayWin.setContentProtection(!!cfg.win.protect); } catch (e) { log('[wda] setContentProtection failed', e.message); }
  try {
    if (cfg.win.topmost) overlayWin.setAlwaysOnTop(true, 'screen-saver');
    else overlayWin.setAlwaysOnTop(false);
  } catch (e) { log('[top] setAlwaysOnTop failed', e.message); }
  try { overlayWin.setIgnoreMouseEvents(!!cfg.win.clickThrough, { forward: true }); } catch (e) { log('[hit] failed', e.message); }
  try { overlayWin.setMovable(!cfg.win.lockPosition); } catch (e) { /* ignore */ }
}

function createSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.setAlwaysOnTop(false);

  settingsWin = new BrowserWindow({
    width: 500,
    height: 780,
    minWidth: 460,
    minHeight: 560,
    title: 'WPS提词器 · 设置',
    backgroundColor: '#0F1319',
    autoHideMenuBar: true,
    show: false,
    parent: null,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0F1319', symbolColor: '#C7D0DC', height: 40 },
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  settingsWin.setMenuBarVisibility(false);
  settingsWin.loadFile(path.join(ROOT, 'src', 'renderer', 'settings.html'));
  settingsWin.once('ready-to-show', () => { settingsWin.show(); broadcast(); });
  settingsWin.on('closed', () => {
    settingsWin = null;
    if (overlayWin && !overlayWin.isDestroyed()) applyOverlayConfig();
  });
}

function debounce(fn, ms) {
  let t = null;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ---------------- 托盘 ---------------- */

function trayIcon() {
  const p = path.join(ROOT, 'assets', 'tray.png');
  if (fs.existsSync(p)) {
    const img = nativeImage.createFromPath(p);
    if (!img.isEmpty()) return img;
  }
  return nativeImage.createEmpty();
}

function toggleOverlay(force) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const show = typeof force === 'boolean' ? force : !overlayWin.isVisible();
  if (show) {
    overlayWin.showInactive();
    state.overlayVisible = true;
    if (cfg.win.clickThrough) overlayWin.setIgnoreMouseEvents(true, { forward: true });
  } else {
    overlayWin.hide();
    state.overlayVisible = false;
  }
  updateTray();
  broadcast();
}

function updateTray() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: state.overlayVisible ? '隐藏提词窗（老板键）' : '显示提词窗（老板键）', click: () => toggleOverlay() },
    { type: 'separator' },
    { label: '打开 PPT 备注…', click: () => pickSource('pptx') },
    { label: '打开独立文稿…', click: () => pickSource('doc') },
    { label: '重新载入当前稿源', click: () => reloadSource() },
    { type: 'separator' },
    { label: '鼠标穿透', type: 'checkbox', checked: !!cfg.win.clickThrough, click: () => setClickThrough(!cfg.win.clickThrough) },
    { label: '共享屏幕不可见（WDA）', type: 'checkbox', checked: !!cfg.win.protect, click: () => setProtect(!cfg.win.protect) },
    { label: '开机自启', type: 'checkbox', checked: !!cfg.autostart, click: (mi) => setAutostart(mi.checked) },
    { type: 'separator' },
    { label: '设置…', click: () => createSettings() },
    { label: `本机端口 ${bridge ? bridge.port : '-'}`, enabled: false },
    { label: '打开配置目录', click: () => shell.openPath(app.getPath('userData')) },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`WPS提词器${state.overlayVisible ? '' : '（已隐藏）'} · ${state.index + 1}/${state.total || '-'}`);
}

function ensureTray() {
  if (tray) return;
  tray = new Tray(trayIcon());
  tray.on('click', () => toggleOverlay());
  updateTray();
}

/* ---------------- 开关项 ---------------- */

function setClickThrough(v) {
  cfg.win.clickThrough = !!v;
  store.patch({ win: cfg.win });
  applyOverlayConfig();
  flash(cfg.win.clickThrough ? '鼠标穿透：已开启（再按一次关闭）' : '鼠标穿透：已关闭');
  updateTray();
  broadcast();
}

function setProtect(v) {
  cfg.win.protect = !!v;
  store.patch({ win: cfg.win });
  applyOverlayConfig();
  flash(cfg.win.protect ? '防截屏：已开启（affinity=17）' : '防截屏：已关闭（共享屏幕会看到）');
  updateTray();
  broadcast();
}

function setAutostart(v) {
  cfg.autostart = !!v;
  store.patch({ autostart: cfg.autostart });
  try {
    app.setLoginItemSettings({ openAtLogin: cfg.autostart, path: process.execPath, args: ['--autostart'] });
  } catch (e) { log('[autostart] failed', e.message); }
  updateTray();
  broadcast();
}

/* ---------------- 快捷键 ---------------- */

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const hk = cfg.hotkeys || {};
  const bind = (accel, fn, name) => {
    if (!accel) return;
    try {
      const ok = globalShortcut.register(accel, fn);
      if (!ok) log('[hotkey] register failed', name, accel);
    } catch (e) {
      log('[hotkey] error', name, accel, e.message);
    }
  };

  bind(hk.boss, () => toggleOverlay(), 'boss');
  bind(hk.clickThrough, () => setClickThrough(!cfg.win.clickThrough), 'clickThrough');
  bind(hk.pauseScroll, () => {
    state.playing = !state.playing;
    broadcast();
    flash(state.playing ? '滚动：继续' : '滚动：暂停');
  }, 'pauseScroll');
  bind(hk.speedUp, () => { cfg.scroll.speed = Math.min(200, cfg.scroll.speed + 8); store.patch({ scroll: cfg.scroll }); broadcast(); flash('滚动速度 ' + cfg.scroll.speed); }, 'speedUp');
  bind(hk.speedDown, () => { cfg.scroll.speed = Math.max(4, cfg.scroll.speed - 8); store.patch({ scroll: cfg.scroll }); broadcast(); flash('滚动速度 ' + cfg.scroll.speed); }, 'speedDown');
  bind(hk.nextPage, () => movePage(+1), 'nextPage');
  bind(hk.prevPage, () => movePage(-1), 'prevPage');
}

function movePage(delta) {
  const total = state.total || (state.doc ? state.doc.segments.length : 0);
  if (!total) return;
  state.index = Math.min(total - 1, Math.max(0, state.index + delta));
  broadcast();
}

/* ---------------- 稿源选择 ---------------- */

async function pickSource(kind) {
  const filters = kind === 'pptx'
    ? [{ name: 'WPS 演示文稿', extensions: ['pptx', 'pptm'] }]
    : [{ name: '文稿', extensions: ['txt', 'md', 'markdown'] }];
  const r = await dialog.showOpenDialog({
    title: kind === 'pptx' ? '选择 PPT（读取备注）' : '选择独立文稿（--- 分段）',
    properties: ['openFile'],
    filters
  });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  return { ok: loadSource(r.filePaths[0]), path: r.filePaths[0] };
}

/* ---------------- IPC ---------------- */

function wireIpc() {
  ipcMain.handle('app:state', () => {
    const snap = snapshot();
    log('[ipc] app:state -> deck=', snap.deck ? snap.deck.name : null, 'doc=', snap.doc ? snap.doc.name : null, 'index=', snap.index);
    return snap;
  });

  ipcMain.handle('cfg:patch', (_e, patch) => {
    cfg = store.patch(patch || {});
    applyOverlayConfig();
    updateTray();
    broadcast();
    return cfg;
  });

  ipcMain.handle('ui:clickThrough', () => { setClickThrough(!cfg.win.clickThrough); return cfg.win.clickThrough; });
  ipcMain.handle('ui:protect', () => { setProtect(!cfg.win.protect); return cfg.win.protect; });

  ipcMain.handle('ui:scroll', (_e, action) => {
    if (action === 'pause') state.playing = false;
    else if (action === 'play') state.playing = true;
    else if (action === 'toggle') state.playing = !state.playing;
    else if (action === 'speedUp') cfg.scroll.speed = Math.min(200, cfg.scroll.speed + 6), store.patch({ scroll: cfg.scroll });
    else if (action === 'speedDown') cfg.scroll.speed = Math.max(4, cfg.scroll.speed - 6), store.patch({ scroll: cfg.scroll });
    else if (action === 'restart') {
      if (overlayWin) overlayWin.webContents.send('ui:flash', '回到顶部');
    }
    broadcast();
    return { playing: state.playing, speed: cfg.scroll.speed };
  });

  ipcMain.handle('src:pick', (_e, kind) => pickSource(kind));
  ipcMain.handle('src:clear', () => {
    state.deck = null; state.doc = null; state.total = 0; state.index = 0; state.extraNotes = {};
    cfg.source = { type: null, path: null };
    store.patch({ source: cfg.source });
    broadcast();
    return true;
  });
  ipcMain.handle('src:reload', () => ({ ok: reloadSource() }));

  ipcMain.handle('win:settings', () => { createSettings(); return true; });
  ipcMain.handle('win:hide', () => { toggleOverlay(false); return true; });
  ipcMain.handle('win:size', (_e, { w, h }) => {
    if (!overlayWin || overlayWin.isDestroyed()) return false;
    const b = overlayWin.getBounds();
    overlayWin.setBounds({ x: b.x, y: b.y, width: Math.max(360, Math.round(w)), height: Math.max(120, Math.round(h)) });
    return true;
  });
  ipcMain.handle('win:reset', () => {
    if (!overlayWin || overlayWin.isDestroyed()) return false;
    const b = defaultBounds();
    overlayWin.setBounds(b);
    cfg.win = Object.assign({}, cfg.win, { x: b.x, y: b.y, w: b.width, h: b.height });
    store.patch({ win: cfg.win });
    broadcast();
    return true;
  });

  ipcMain.handle('app:quit', () => { app.quit(); return true; });
  ipcMain.handle('app:openCfg', () => { shell.openPath(app.getPath('userData')); return true; });
  ipcMain.handle('ui:page', (_e, delta) => { movePage(Number(delta) || 0); return state.index; });

  ipcMain.on('log', (_e, msg) => log('[renderer]', msg));
}

/* ---------------- 插件事件 ---------------- */

function handleBridgeEvent(evt) {
  if (!evt || typeof evt !== 'object') return;
  const type = String(evt.type || '');
  log('[bridge] event', JSON.stringify(evt).slice(0, 400));

  switch (type) {
    case 'open': {
      if (evt.path && fs.existsSync(evt.path)) loadSource(evt.path);
      break;
    }
    case 'start': {
      state.slideshow = true;
      if (evt.path && fs.existsSync(evt.path) && (!state.deck || state.deck.path !== evt.path)) loadSource(evt.path);
      if (Number.isFinite(evt.total) && evt.total > 0) state.total = evt.total;
      if (!overlayWin.isVisible()) toggleOverlay(true);
      broadcast();
      break;
    }
    case 'slide': {
      const raw = Number(evt.index);
      if (Number.isFinite(raw)) {
        const zero = raw >= 1 ? raw - 1 : raw; // 插件传 1-based，兼容 0-based
        const total = state.total || (state.deck ? state.deck.slides.length : 0) || 0;
        state.index = total > 0 ? Math.max(0, Math.min(total - 1, zero)) : Math.max(0, zero);
      }
      if (Number.isFinite(evt.total) && evt.total > 0) state.total = evt.total;
      if (typeof evt.notes === 'string' && evt.notes.trim()) {
        state.extraNotes[state.index] = evt.notes.trim();
      }
      broadcast();
      break;
    }
    case 'notes': {
      if (typeof evt.text === 'string') state.extraNotes[state.index] = evt.text;
      broadcast();
      break;
    }
    case 'end': {
      state.slideshow = false;
      broadcast();
      break;
    }
    case 'show': toggleOverlay(true); break;
    case 'hide': toggleOverlay(false); break;
    case 'settings': createSettings(); break;
    case 'shot': {
      // 调试用：把窗口内容直接截图落盘（不受 WDA / 窗口遮挡影响）
      const fsx = require('fs');
      const outDir = path.join(app.getPath('userData'), 'shots');
      fsx.mkdirSync(outDir, { recursive: true });
      const jobs = [];
      if (overlayWin && !overlayWin.isDestroyed()) jobs.push(['overlay', overlayWin]);
      if (settingsWin && !settingsWin.isDestroyed()) jobs.push(['settings', settingsWin]);
      Promise.all(jobs.map(async ([name, w]) => {
        const img = await w.webContents.capturePage();
        const p = path.join(outDir, `${name}-${Date.now()}.png`);
        fsx.writeFileSync(p, img.toPNG());
        log('[shot]', p);
      })).catch((e) => log('[shot] failed', e.message));
      break;
    }
    case 'through': setClickThrough(!!evt.on); break;
    case 'protect': setProtect(!!evt.on); break;
    case 'pauseToggle': {
      state.playing = !state.playing;
      broadcast();
      flash(state.playing ? '滚动：继续' : '滚动：暂停');
      break;
    }
    case 'mode': {
      const m = evt.mode === 'scroll' ? 'scroll' : 'follow';
      cfg.mode = m;
      store.patch({ mode: m });
      broadcast();
      break;
    }
    case 'index': {
      const i = Number(evt.index);
      if (Number.isFinite(i)) {
        const total = state.total || (state.deck ? state.deck.slides.length : 0) || 0;
        state.index = total > 0 ? Math.max(0, Math.min(total - 1, i - 1)) : Math.max(0, i - 1);
        broadcast();
      }
      break;
    }
    case 'ping': broadcast(); break;
    default: break;
  }
}

/* ---------------- 启动 ---------------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (overlayWin) toggleOverlay(true);
  });

  app.whenReady().then(async () => {
    app.setName('WPS提词器');
    store = new Store();
    cfg = store.get();

    if (process.platform === 'win32' && cfg.win.w && cfg.win.h) {
      // 空白页先占位，避免首帧闪烁
    }

    wireIpc();
    createOverlay();
    ensureTray();
    registerHotkeys();

    bridge = createBridge({
      port: cfg.server.port,
      status: () => ({
        version: app.getVersion(),
        hasDeck: !!state.deck,
        deck: state.deck ? state.deck.name : null,
        total: state.total,
        index: state.index + 1,
        slideshow: state.slideshow
      }),
      onEvent: handleBridgeEvent,
      log
    });
    try {
      const p = await bridge.start();
      if (p !== cfg.server.port) {
        cfg.server.port = p;
        store.patch({ server: cfg.server });
      }
      log('[app] bridge ready on', p);
    } catch (e) {
      log('[app] bridge failed', e.message);
    }

    if (cfg.source && cfg.source.path && fs.existsSync(cfg.source.path)) {
      loadSource(cfg.source.path);
    }

    if (isDev && overlayWin) overlayWin.webContents.openDevTools({ mode: 'detach' });

    log('[app] started', app.getVersion(), 'userData=', app.getPath('userData'));
  });

  app.on('window-all-closed', () => { /* 托盘常驻，不退出 */ });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (bridge) bridge.close();
  });
}
