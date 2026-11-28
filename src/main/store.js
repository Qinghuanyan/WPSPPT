// store.js — 配置读写（userData/config.json）
'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  version: 1,
  mode: 'follow', // follow | scroll
  source: { type: null, path: null }, // pptx | doc

  win: {
    x: null, y: null, w: 620, h: 260,
    radius: 14,
    bgColor: '#0E1116',
    bgAlpha: 0.82,
    textColor: '#E8EDF3',
    fontSize: 24,
    lineHeight: 1.55,
    align: 'left',
    protect: true,        // WDA 防截屏
    clickThrough: false,  // 鼠标穿透
    topmost: true,
    lockPosition: false
  },

  scroll: {
    auto: true,
    speed: 26,      // px/s
    startDelay: 1200
  },

  hotkeys: {
    boss: 'Control+Alt+H',          // 显示/隐藏（老板键）
    clickThrough: 'Control+Alt+T',  // 鼠标穿透开关
    pauseScroll: 'Control+Alt+Space', // 滚动 暂停/继续
    speedUp: 'Control+Alt+Up',
    speedDown: 'Control+Alt+Down',
    nextPage: 'Control+Alt+Right',
    prevPage: 'Control+Alt+Left'
  },

  server: { port: 38911 },
  autostart: false,
  showOnStart: true
};

function deepMerge(base, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  for (const k of Object.keys(patch)) {
    const pv = patch[k];
    const bv = base ? base[k] : undefined;
    out[k] = (pv && typeof pv === 'object' && !Array.isArray(pv) && bv && typeof bv === 'object' && !Array.isArray(bv))
      ? deepMerge(bv, pv)
      : pv;
  }
  return out;
}

class Store {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'config.json');
    this.data = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      return deepMerge(DEFAULTS, parsed);
    } catch (e) {
      return deepMerge(DEFAULTS, {});
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (e) {
      console.error('[store] save failed:', e.message);
    }
  }

  get() { return this.data; }

  patch(partial) {
    this.data = deepMerge(this.data, partial);
    this.save();
    return this.data;
  }
}

module.exports = { Store, DEFAULTS };
