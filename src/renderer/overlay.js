// overlay.js — 提词悬浮窗渲染层
'use strict';

const api = window.__api;

const $ = (id) => document.getElementById(id);
const el = {
  frame: $('frame'), hud: $('hud'), stage: $('stage'), text: $('text'),
  empty: $('empty'), counter: $('counter'), modeChip: $('modeChip'),
  sourceName: $('sourceName'), liveDot: $('liveDot'), btnPlay: $('btnPlay'),
  progress: $('progress'), progressBar: $('progressBar'), resize: $('resize'),
  toast: $('toast'), timer: $('timer')
};

let S = null;            // 主进程快照
let lastIndex = -1;
let lastMode = null;
let lastTextKey = null;

let scrollY = 0;
let lastTs = 0;
let localPaused = false; // 本窗内暂停（不写配置）
let endedNotified = false;

/* ---------------- 配置应用 ---------------- */

function applyConfig(cfg) {
  const r = document.documentElement.style;
  const w = cfg.win;
  const rgb = hexToRgb(w.bgColor);
  r.setProperty('--bg', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${w.bgAlpha})`);
  r.setProperty('--ink', w.textColor || '#E8EDF3');
  r.setProperty('--fs', w.fontSize + 'px');
  r.setProperty('--lh', String(w.lineHeight));
  r.setProperty('--radius', w.radius + 'px');
  r.setProperty('--align', w.align || 'left');
  document.body.classList.toggle('through', !!w.clickThrough);
  document.body.dataset.mode = cfg.mode;
  el.modeChip.textContent = cfg.mode === 'scroll' ? '整篇滚动' : '跟随翻页';
  el.modeChip.dataset.mode = cfg.mode;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '#0E1116'));
  if (!m) return { r: 14, g: 17, b: 22 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/* ---------------- 文本组装 ---------------- */

function slideOf(i) {
  if (!S || !S.deck) return null;
  return S.deck.slides[i] || null;
}

function pageText(i) {
  const extra = S.extraNotes && S.extraNotes[i];
  if (extra) return extra;

  // 有 PPT 就只认这一页的备注：无备注页显示提示，不拿别的文稿兜底
  const s = slideOf(i);
  if (s) return s.notes || '';

  // 没有 PPT 时，独立文稿才按页取段
  if (S.doc) {
    if (S.doc.split && S.doc.segments && S.doc.segments[i]) return S.doc.segments[i];
    if (!S.deck) return S.doc.raw || '';
  }
  return '';
}

function wholeText() {
  if (S.deck && S.deck.slides.length) {
    return S.deck.slides
      .map((s, i) => {
        const body = (S.extraNotes && S.extraNotes[i]) || s.notes || '（本页无备注）';
        return `〔${i + 1}〕${body}`;
      })
      .join('\n\n');
  }
  if (S.doc) return S.doc.raw || (S.doc.segments || []).join('\n\n');
  return '';
}

function renderText() {
  const cfg = S.config;
  const mode = cfg.mode;
  const i = S.index;

  let body = '';
  if (mode === 'scroll') body = wholeText();
  else body = pageText(i);

  const hasSource = !!(S.deck || S.doc);
  el.empty.hidden = hasSource || !!body;

  if (!hasSource) {
    el.text.textContent = '';
    return;
  }

  const key = mode + '|' + i + '|' + (S.deck ? S.deck.path : '') + '|' + body.length;
  if (key === lastTextKey) return;
  lastTextKey = key;

  const frag = document.createDocumentFragment();

  if (body) {
    if (mode === 'follow' && S.deck) {
      const tag = document.createElement('span');
      tag.className = 'pageno';
      tag.textContent = String(i + 1).padStart(2, '0');
      frag.appendChild(tag);
    }
    frag.appendChild(document.createTextNode(body));
  }
  // 没有备注就留空：不拿别的文稿兜底，也不写提示语

  el.text.textContent = '';
  if (frag.childNodes.length) el.text.appendChild(frag);

  if (mode === 'follow' && lastIndex !== i) {
    scrollY = 0;
    el.stage.scrollTop = 0;
    endedNotified = false;
  }
  lastIndex = i;
}

/* ---------------- 状态栏 ---------------- */

function renderChrome() {
  const cfg = S.config;
  const total = S.total || (S.deck ? S.deck.slides.length : 0);
  const idx = S.index + 1;

  el.liveDot.classList.toggle('on', !!S.slideshow);
  el.liveDot.title = S.slideshow ? 'WPS 正在放映（插件已连接）' : '未检测到放映（插件未连接）';

  const name = S.deck ? S.deck.name : (S.doc ? S.doc.name : '未载入稿源');
  el.sourceName.textContent = name;
  el.sourceName.title = name;

  el.counter.textContent = total ? `${idx} / ${total}` : '–';

  const playing = S.playing && !localPaused;
  el.btnPlay.classList.toggle('paused', !playing);
  el.btnPlay.title = playing ? '暂停滚动（Ctrl+Alt+Space）' : '继续滚动（Ctrl+Alt+Space）';

  const maxScroll = Math.max(0, el.stage.scrollHeight - el.stage.clientHeight);
  const showProgress = cfg.mode === 'scroll' || maxScroll > 4;
  el.progress.hidden = !showProgress;
  el.progressBar.style.width = maxScroll > 0 ? Math.min(100, (scrollY / maxScroll) * 100) + '%' : '0%';
}

/* ---------------- 自动滚动 ---------------- */

function tick(ts) {
  requestAnimationFrame(tick);
  if (!S) return;
  const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0;
  lastTs = ts;

  const cfg = S.config;
  const playing = S.playing && !localPaused;
  const maxScroll = Math.max(0, el.stage.scrollHeight - el.stage.clientHeight);
  if (!playing || maxScroll <= 0 || !cfg.scroll.auto) { renderChrome(); return; }

  const speed = Math.max(2, Number(cfg.scroll.speed) || 24);
  scrollY = Math.min(maxScroll, scrollY + speed * dt);
  el.stage.scrollTop = scrollY;

  if (scrollY >= maxScroll - 0.5 && !endedNotified) {
    endedNotified = true;
    toast(cfg.mode === 'scroll' ? '已滚到底 · Ctrl+Alt+Space 继续' : '本页读完');
  }
  renderChrome();
}

/* ---------------- 提示条 ---------------- */

let toastTimer = null;
function toast(msg) {
  el.toast.textContent = msg;
  el.toast.hidden = false;
  el.toast.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.remove('on');
    setTimeout(() => { el.toast.hidden = true; }, 200);
  }, 1800);
}

/* ---------------- 计时 ---------------- */
// 只显示数字：放映开始起表，放映结束停表；不支持手动开始/暂停。

let timerStartAt = 0;
let timerPrevShow = false;
let timerTicker = null;

function timerCfg() {
  const t = (S && S.config && S.config.timer) || {};
  return {
    enabled: t.enabled !== false,
    mode: t.mode === 'countup' ? 'countup' : 'countdown',
    // 配置以秒为准；老配置可能只有 minutes
    seconds: Math.max(10, Number(t.seconds) || (Number(t.minutes) ? Number(t.minutes) * 60 : 480))
  };
}

function fmtClock(sec) {
  const s = Math.max(0, Math.round(Math.abs(sec)));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
}

function paintTimer() {
  const box = el.timer;
  if (!box) return;
  const c = timerCfg();
  if (!c.enabled || !S || !S.slideshow || !timerStartAt) {
    box.hidden = true;
    box.className = 'timer';
    return;
  }
  const elapsed = (Date.now() - timerStartAt) / 1000;
  box.hidden = false;
  if (c.mode === 'countdown') {
    const remain = c.seconds - elapsed;
    box.textContent = remain < 0 ? '+' + fmtClock(remain) : fmtClock(remain);
    box.className = 'timer' + (remain <= 30 ? ' danger' : remain <= 120 ? ' warn' : '');
  } else {
    box.textContent = fmtClock(elapsed);
    box.className = 'timer';
  }
}

function syncTimer() {
  if (!S) return;
  if (S.slideshow && !timerPrevShow) timerStartAt = Date.now();
  if (!S.slideshow) timerStartAt = 0;
  timerPrevShow = !!S.slideshow;
  paintTimer();
  if (!timerTicker) timerTicker = setInterval(paintTimer, 500);
}

/* ---------------- 主流程 ---------------- */

function render() {
  if (!S) return;
  applyConfig(S.config);
  renderText();
  renderChrome();
  syncTimer();
  lastMode = S.config.mode;
}

async function boot() {
  S = await api.getState();
  render();
  api.log('cfg', JSON.stringify({ bg: S.config.win.bgColor, a: S.config.win.bgAlpha, fs: S.config.win.fontSize, protect: S.config.win.protect, mode: S.config.mode }));
  api.log('computed-bg', getComputedStyle(document.getElementById('frame')).backgroundColor);
  api.onState((snap) => {
    S = snap;
    const modeChanged = lastMode !== null && lastMode !== S.config.mode;
    if (modeChanged) { scrollY = 0; el.stage.scrollTop = 0; endedNotified = false; lastTextKey = null; }
    render();
  });
  api.onFlash((msg) => toast(msg));
  requestAnimationFrame(tick);
}

/* ---------------- 交互 ---------------- */

el.btnPlay.addEventListener('click', () => {
  localPaused = !localPaused;
  renderChrome();
  toast(localPaused ? '滚动已暂停' : '滚动继续');
});

$('btnPrev').addEventListener('click', () => api.page(-1));
$('btnNext').addEventListener('click', () => api.page(+1));

$('btnSettings').addEventListener('click', () => api.openSettings());
$('btnHide').addEventListener('click', () => api.hideOverlay());
$('btnPickPptx').addEventListener('click', async () => {
  const r = await api.pickSource('pptx');
  if (r && r.ok) { scrollY = 0; endedNotified = false; lastTextKey = null; }
});
$('btnPickDoc').addEventListener('click', async () => {
  const r = await api.pickSource('doc');
  if (r && r.ok) { scrollY = 0; endedNotified = false; lastTextKey = null; }
});

el.stage.addEventListener('pointerdown', () => {
  // 点击正文：暂停/继续（穿透态收不到事件，正好）
  localPaused = !localPaused;
  renderChrome();
  toast(localPaused ? '滚动已暂停' : '滚动继续');
});

// 键盘（窗口聚焦时）
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') { api.hideOverlay(); return; }
  if (ev.code === 'Space') { ev.preventDefault(); localPaused = !localPaused; renderChrome(); return; }
  if (ev.key === 'ArrowDown') { ev.preventDefault(); api.scrollAction('speedDown'); return; }
  if (ev.key === 'ArrowUp') { ev.preventDefault(); api.scrollAction('speedUp'); return; }
  if (ev.key === 'ArrowRight') { ev.preventDefault(); api.scrollAction('nextPage'); return; }
  if (ev.key === 'ArrowLeft') { ev.preventDefault(); api.scrollAction('prevPage'); return; }
});

/* ---------------- 拖拽改变大小 ---------------- */

let resizing = null;
el.resize.addEventListener('pointerdown', (ev) => {
  ev.preventDefault();
  resizing = { x: ev.screenX, y: ev.screenY, w: window.innerWidth, h: window.innerHeight, t: 0 };
  el.resize.setPointerCapture(ev.pointerId);
});
window.addEventListener('pointermove', (ev) => {
  if (!resizing) return;
  const w = Math.max(360, resizing.w + (ev.screenX - resizing.x));
  const h = Math.max(120, resizing.h + (ev.screenY - resizing.y));
  const now = performance.now();
  if (now - resizing.t < 40) return;
  resizing.t = now;
  api.setSize(w, h);
});
window.addEventListener('pointerup', () => { resizing = null; });

boot();
