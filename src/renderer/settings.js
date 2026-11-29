// settings.js — 设置窗
'use strict';

const api = window.__api;
const $ = (id) => document.getElementById(id);

let S = null;

const KEY_ROWS = [
  ['boss', '显示 / 隐藏'],
  ['clickThrough', '鼠标穿透'],
  ['pauseScroll', '滚动暂停/继续'],
  ['speedUp', '滚动加速'],
  ['speedDown', '滚动减速'],
  ['nextPage', '下一页（手动）'],
  ['prevPage', '上一页（手动）']
];

/* ---------------- 工具 ---------------- */

function humanKeys(accel) {
  if (!accel) return '<span class="plus">—</span>';
  return accel.split('+')
    .map((k) => (k === 'Control' ? 'Ctrl' : k))
    .map((k) => `<kbd>${k}</kbd>`)
    .join('<span class="plus">+</span>');
}

function fillOf(input) {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const v = Number(input.value);
  const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
  input.style.setProperty('--fill', Math.max(0, Math.min(100, pct)) + '%');
}

function setSeg(sel, value) {
  sel.querySelectorAll('button').forEach((b) => {
    b.setAttribute('aria-selected', b.dataset.v === value ? 'true' : 'false');
  });
}

/* 计时：配置用秒；老配置是 minutes，这里兼容一下 */
function timerSeconds(t) {
  if (!t) return 480;
  if (Number(t.seconds) > 0) return Number(t.seconds);
  if (Number(t.minutes) > 0) return Number(t.minutes) * 60;
  return 480;
}

function fmtClock(sec) {
  const s = Math.max(0, Math.round(Math.abs(Number(sec) || 0)));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
}

function markSwatch(color) {
  const c = String(color || '').toUpperCase();
  $('swatches').querySelectorAll('.sw[data-color]').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.color.toUpperCase() === c ? 'true' : 'false');
  });
}

function toast(msg) {
  const el = $('status');
  el.textContent = msg;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.textContent = '就绪'; }, 2600);
}

/* ---------------- 渲染 ---------------- */

function render(snap) {
  S = snap;
  const cfg = snap.config;

  $('verLine').textContent = 'v' + snap.version;
  $('chipPort').textContent = '端口 ' + (snap.bridgePort || '—');
  const guard = !!cfg.win.protect;
  $('chipGuard').textContent = guard ? '防截屏 开' : '防截屏 关';
  $('chipGuard').className = 'chip ' + (guard ? 'chip-on' : 'chip-off');

  // 稿源
  $('srcBadge').classList.remove('is-empty');
  if (snap.deck) {
    $('srcBadge').textContent = 'PPT';
    $('srcName').textContent = snap.deck.name;
    $('srcPath').textContent = snap.deck.path;
    $('srcHint').textContent = `${snap.deck.slides.length} 页 · ${snap.deck.withNotes} 页有备注`;
  } else if (snap.doc) {
    $('srcBadge').textContent = snap.doc.split ? 'MD' : 'TXT';
    $('srcName').textContent = snap.doc.name;
    $('srcPath').textContent = snap.doc.path;
    $('srcHint').textContent = snap.doc.split ? `${snap.doc.segments.length} 段（--- 分段）` : '整篇模式';
  } else {
    $('srcBadge').textContent = '空';
    $('srcBadge').classList.add('is-empty');
    $('srcName').textContent = '未载入';
    $('srcPath').textContent = '点下面的按钮载入 PPT 备注或独立文稿';
    $('srcHint').textContent = 'PPT 备注优先';
  }

  // 显示
  setSeg($('segMode'), cfg.mode);
  setSeg($('segAlign'), cfg.win.align);
  markSwatch(cfg.win.bgColor);
  $('colorPicker').value = cfg.win.bgColor;

  const pairs = [
    ['alpha', Math.round(cfg.win.bgAlpha * 100), (v) => v + '%'],
    ['font', cfg.win.fontSize, (v) => v + ' px'],
    ['lh', cfg.win.lineHeight, (v) => Number(v).toFixed(2)],
    ['radius', cfg.win.radius, (v) => v + ' px'],
    ['speed', cfg.scroll.speed, (v) => String(v)]
  ];
  const outIds = { alpha: 'vAlpha', font: 'vFont', lh: 'vLh', radius: 'vRadius', speed: 'vSpeed' };
  pairs.forEach(([id, val, fmt]) => {
    const el = $(id);
    el.value = val;
    $(outIds[id]).textContent = fmt(val);
    fillOf(el);
  });

  // 行为
  $('swProtect').checked = !!cfg.win.protect;
  $('swThrough').checked = !!cfg.win.clickThrough;
  $('swAuto').checked = !!cfg.scroll.auto;
  $('swLock').checked = !!cfg.win.lockPosition;

  // 计时
  const tm = cfg.timer || { enabled: true, mode: 'countdown', seconds: 480 };
  $('swTimer').checked = tm.enabled !== false;
  setSeg($('segTimerMode'), tm.mode === 'countup' ? 'countup' : 'countdown');
  $('timerSec').value = timerSeconds(tm);
  $('vTimerSec').textContent = fmtClock(timerSeconds(tm));
  $('rowTimerSec').hidden = tm.mode === 'countup';
  $('timerHint').textContent = tm.mode === 'countup' ? '从 00:00 往上走' : (tm.enabled === false ? '已关闭' : '剩余时间，到点变色');

  // 快捷键
  $('keys').innerHTML = KEY_ROWS
    .map(([k, label]) => `<dt>${label}</dt><dd>${humanKeys(cfg.hotkeys[k])}</dd>`)
    .join('');

  // 关于
  $('aVer').textContent = 'v' + snap.version;
  $('aAddon').textContent = snap.slideshow ? '放映中（已连通）' : '已安装，等待放映';
  $('aAff').textContent = guard ? 'WDA_EXCLUDEFROMCAPTURE（17）' : '已关闭（可被录到）';
  $('aCfg').textContent = snap.cfgPath || 'config.json';
  $('aCfg').title = snap.cfgPath || '';

  if (snap.slideshow) {
    $('aAddon').style.color = '#7FD1A0';
  } else {
    $('aAddon').style.color = '';
  }

}

/* 只刷新外部状态，不打断正在拖的滑杆 */
function renderLive(snap) {
  if (!S) return render(snap);
  S = snap;
  $('chipPort').textContent = '端口 ' + (snap.bridgePort || '—');
  const guard = !!snap.config.win.protect;
  $('chipGuard').textContent = guard ? '防截屏 开' : '防截屏 关';
  $('chipGuard').className = 'chip ' + (guard ? 'chip-on' : 'chip-off');
  $('aAddon').textContent = snap.slideshow ? '放映中（已连通）' : '已安装，等待放映';
  $('aAddon').style.color = snap.slideshow ? '#7FD1A0' : '';

  if (snap.deck) {
    $('srcBadge').textContent = 'PPT';
    $('srcName').textContent = snap.deck.name;
    $('srcPath').textContent = snap.deck.path;
    $('srcHint').textContent = `${snap.deck.slides.length} 页 · ${snap.deck.withNotes} 页有备注`;
  } else if (snap.doc) {
    $('srcBadge').textContent = snap.doc.split ? 'MD' : 'TXT';
    $('srcName').textContent = snap.doc.name;
    $('srcPath').textContent = snap.doc.path;
    $('srcHint').textContent = snap.doc.split ? `${snap.doc.segments.length} 段（--- 分段）` : '整篇模式';
  }
}


/* ---------------- 写入 ---------------- */

async function patch(p) {
  const cfg = await api.patchConfig(p);
  if (S) S.config = cfg;
  return cfg;
}

const soon = (fn, ms = 140) => {
  let t = null;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

/* ---------------- 事件 ---------------- */

$('segMode').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-v]');
  if (!b) return;
  setSeg($('segMode'), b.dataset.v);
  patch({ mode: b.dataset.v });
  toast(b.dataset.v === 'scroll' ? '已切到整篇滚动' : '已切到跟随翻页');
});

$('segAlign').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-v]');
  if (!b) return;
  setSeg($('segAlign'), b.dataset.v);
  patch({ win: { align: b.dataset.v } });
});

$('swatches').addEventListener('click', (ev) => {
  const b = ev.target.closest('.sw[data-color]');
  if (!b) return;
  markSwatch(b.dataset.color);
  $('colorPicker').value = b.dataset.color;
  patch({ win: { bgColor: b.dataset.color } });
});

$('colorPicker').addEventListener('input', (ev) => {
  const v = ev.target.value.toUpperCase();
  markSwatch(v);
  patch({ win: { bgColor: v } });
});

const patchAlpha = soon((v) => patch({ win: { bgAlpha: v } }), 90);
$('alpha').addEventListener('input', (ev) => {
  const v = Number(ev.target.value);
  $('vAlpha').textContent = v + '%';
  fillOf(ev.target);
  patchAlpha(v / 100);
});

const patchFont = soon((v) => patch({ win: { fontSize: v } }), 90);
$('font').addEventListener('input', (ev) => {
  const v = Number(ev.target.value);
  $('vFont').textContent = v + ' px';
  fillOf(ev.target);
  patchFont(v);
});

const patchLh = soon((v) => patch({ win: { lineHeight: v } }), 90);
$('lh').addEventListener('input', (ev) => {
  const v = Number(ev.target.value);
  $('vLh').textContent = v.toFixed(2);
  fillOf(ev.target);
  patchLh(v);
});

const patchRadius = soon((v) => patch({ win: { radius: v } }), 90);
$('radius').addEventListener('input', (ev) => {
  const v = Number(ev.target.value);
  $('vRadius').textContent = v + ' px';
  fillOf(ev.target);
  patchRadius(v);
});

const patchSpeed = soon((v) => patch({ scroll: { speed: v } }), 90);
$('speed').addEventListener('input', (ev) => {
  const v = Number(ev.target.value);
  $('vSpeed').textContent = v;
  fillOf(ev.target);
  patchSpeed(v);
});

$('swProtect').addEventListener('change', async (ev) => {
  const v = ev.target.checked;
  await patch({ win: { protect: v } });
  $('chipGuard').textContent = v ? '防截屏 开' : '防截屏 关';
  $('chipGuard').className = 'chip ' + (v ? 'chip-on' : 'chip-off');
  $('aAff').textContent = v ? 'WDA_EXCLUDEFROMCAPTURE（17）' : '已关闭（可被录到）';
  toast(v ? '防截屏已开启' : '防截屏已关闭——共享屏幕会看到');
});

$('swThrough').addEventListener('change', async (ev) => {
  await patch({ win: { clickThrough: ev.target.checked } });
  toast(ev.target.checked ? '鼠标穿透已开启（Ctrl+Alt+T 关闭）' : '鼠标穿透已关闭');
});

$('swAuto').addEventListener('change', (ev) => patch({ scroll: { auto: ev.target.checked } }));
$('swLock').addEventListener('change', (ev) => patch({ win: { lockPosition: ev.target.checked } }));

$('btnPptx').addEventListener('click', async () => {
  const r = await api.pickSource('pptx');
  if (r && r.ok) { toast('PPT 已载入'); refresh(); }
});
$('btnDoc').addEventListener('click', async () => {
  const r = await api.pickSource('doc');
  if (r && r.ok) { toast('文稿已载入'); refresh(); }
});
$('btnReload').addEventListener('click', async () => {
  const r = await api.reloadSource();
  toast(r && r.ok ? '已重新载入' : '重新载入失败');
  refresh();
});
$('btnClear').addEventListener('click', async () => {
  await api.clearSource();
  toast('稿源已清除');
  refresh();
});

$('btnReset').addEventListener('click', () => { api.resetBounds(); toast('窗口位置已重置'); });
$('btnOpenCfg').addEventListener('click', () => api.openCfg());
$('btnHideAll').addEventListener('click', () => api.hideOverlay());
$('btnQuit').addEventListener('click', () => api.quit());

/* ---------------- 分页 ---------------- */

const PANE_KEY = 'tp.pane';

function showPane(name, remember) {
  document.querySelectorAll('.rail-item').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.pane === name));
  });
  document.querySelectorAll('.pane').forEach((p) => {
    p.hidden = p.dataset.pane !== name;
  });
  if ($('main')) $('main').scrollTop = 0;
  if (remember) { try { localStorage.setItem(PANE_KEY, name); } catch (e) { } }
  if (name === 'diag') loadPreflight();
}

document.querySelectorAll('.rail-item').forEach((b) => {
  b.addEventListener('click', () => showPane(b.dataset.pane, true));
});

/* ---------------- 计时 ---------------- */

$('swTimer').addEventListener('change', (ev) => patch({ timer: { enabled: ev.target.checked } }));

$('segTimerMode').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-v]');
  if (!b) return;
  $('rowTimerSec').hidden = b.dataset.v === 'countup';
  patch({ timer: { mode: b.dataset.v } });
});

/* 时长直接输入秒数：输入时只更新预览，失焦/回车才写配置 */
const TIMER_MIN = 10;
const TIMER_MAX = 7200;

function clampSec(v) {
  const n = Math.round(Number(v));
  if (!isFinite(n)) return 480;
  return Math.min(TIMER_MAX, Math.max(TIMER_MIN, n));
}

const patchTimerSec = soon((v) => patch({ timer: { seconds: v } }), 260);

$('timerSec').addEventListener('input', (ev) => {
  const raw = ev.target.value;
  if (raw === '') { $('vTimerSec').textContent = '—'; return; }
  const n = Number(raw);
  if (!isFinite(n) || n < TIMER_MIN || n > TIMER_MAX) { $('vTimerSec').textContent = '超范围'; return; }
  $('vTimerSec').textContent = fmtClock(n);
});

$('timerSec').addEventListener('change', (ev) => {
  const v = clampSec(ev.target.value);
  ev.target.value = v;
  $('vTimerSec').textContent = fmtClock(v);
  patchTimerSec(v);
});

$('timerSec').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') { ev.target.blur(); }
});

/* ---------------- 诊断 ---------------- */

const STATE_TEXT = { ok: '正常', warn: '注意', fail: '异常' };

async function loadPreflight() {
  const summary = $('preflightSummary');
  if (!api.preflight) {
    summary.textContent = '仅 Rust 版支持自检';
    summary.removeAttribute('data-state');
    $('preflightList').innerHTML = '<div class="diag-item" data-state="warn"><span class="diag-dot"></span><div><div class="diag-name">自检不可用</div><div class="diag-detail">当前运行的是 Electron 版，自检面板只在 Rust 版提供。</div></div></div>';
    return;
  }
  let data;
  try { data = await api.preflight(); } catch (e) { data = null; }
  if (!data || !data.checks) { summary.textContent = '检测失败'; return; }

  summary.textContent = data.summary === 'ok' ? '全部正常' : data.summary === 'warn' ? '有需要注意的项' : '有异常项';
  summary.setAttribute('data-state', data.summary);

  $('preflightList').innerHTML = data.checks.map((c) => (
    '<div class="diag-item" data-state="' + c.state + '">' +
    '<span class="diag-dot" aria-hidden="true"></span>' +
    '<div><div class="diag-name">' + c.label + '　<span style="color:var(--faint);font-size:11px">' + (STATE_TEXT[c.state] || '') + '</span></div>' +
    '<div class="diag-detail">' + c.detail + '</div></div></div>'
  )).join('');
  diagCache = data;
}

let diagCache = null;

$('btnPreflight').addEventListener('click', loadPreflight);

$('btnCopyDiag').addEventListener('click', async () => {
  if (!diagCache) await loadPreflight();
  if (!diagCache) return;
  const text = 'WPS提词器 ' + diagCache.checks.map((c) => c.label + '=' + c.state + '(' + c.detail + ')').join(' | ');
  try {
    await navigator.clipboard.writeText(text);
    toast('诊断信息已复制');
  } catch (e) {
    toast('复制失败，请手动截图');
  }
});

async function refresh() {
  render(await api.getState());
}

api.onState(renderLive);

// 记住上次看的分页
let lastPane = 'src';
try { lastPane = localStorage.getItem(PANE_KEY) || 'src'; } catch (e) { }
if (!document.querySelector('.pane[data-pane="' + lastPane + '"]')) lastPane = 'src';

refresh().then(() => showPane(lastPane, false));
