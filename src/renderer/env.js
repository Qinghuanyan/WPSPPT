// env.js — 宿主适配层：Electron（preload 注入 window.tp）或 Tauri（window.__TAURI__）
// 渲染层只认 window.__api，两套壳共用同一份 HTML/CSS/JS。
(function () {
  'use strict';

  const isTauri = !!window.__TAURI__;
  document.documentElement.dataset.shell = isTauri ? 'tauri' : 'electron';

  if (window.tp) {
    window.__api = window.tp;
    return;
  }

  if (!isTauri) return; // 未知宿主，交给页面自己报错

  const T = window.__TAURI__;
  const invoke = T.core.invoke;
  const listen = (evt, cb) => T.event.listen(evt, (e) => cb(e.payload));

  function appWindow() {
    try { return T.window.getCurrentWindow(); } catch (e) { return null; }
  }

  window.__api = {
    getState: () => invoke('get_state'),
    onState: (cb) => listen('app:state', cb),
    onFlash: (cb) => listen('ui:flash', cb),

    patchConfig: (patch) => invoke('patch_config', { patch }),
    toggleClickThrough: () => invoke('toggle_click_through'),
    toggleProtect: () => invoke('toggle_protect'),

    pickSource: (kind) => invoke('pick_source', { kind }),
    clearSource: () => invoke('clear_source'),
    reloadSource: () => invoke('reload_source_cmd'),

    openSettings: () => invoke('open_settings'),
    hideOverlay: () => invoke('hide_overlay'),
    quit: () => invoke('quit_app'),
    resetBounds: () => invoke('reset_bounds'),
    preflight: () => invoke('preflight'),

    setSize: (w, h) => invoke('set_size', { w, h }),
    page: (delta) => invoke('page', { delta }),
    scrollAction: (action) => invoke('scroll_action', { action }),
    openCfg: () => invoke('open_cfg_dir'),
    log: (...args) => invoke('log_msg', { msg: args.join(' ') })
  };

  // Tauri 下窗口无边框：接上自定义的最小化 / 最大化 / 关闭
  function wireWindowControls() {
    const w = appWindow();
    if (!w) return;
    const on = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', (ev) => { ev.stopPropagation(); fn(); });
    };
    on('winMin', () => w.minimize());
    on('winMax', () => w.toggleMaximize());
    on('winClose', () => w.close());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireWindowControls);
  } else {
    wireWindowControls();
  }
})();
