// preload.js — 渲染层与主进程的唯一通道
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function sub(channel) {
  return (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  };
}

contextBridge.exposeInMainWorld('tp', {
  isOverlay: process.argv.includes('--overlay'),
  getState: () => ipcRenderer.invoke('app:state'),
  onState: sub('app:state'),
  onConfig: sub('cfg:changed'),
  onFlash: sub('ui:flash'),

  patchConfig: (patch) => ipcRenderer.invoke('cfg:patch', patch),
  toggleClickThrough: () => ipcRenderer.invoke('ui:clickThrough'),
  toggleProtect: () => ipcRenderer.invoke('ui:protect'),

  pickSource: (kind) => ipcRenderer.invoke('src:pick', kind),
  clearSource: () => ipcRenderer.invoke('src:clear'),
  reloadSource: () => ipcRenderer.invoke('src:reload'),

  openSettings: () => ipcRenderer.invoke('win:settings'),
  hideOverlay: () => ipcRenderer.invoke('win:hide'),
  quit: () => ipcRenderer.invoke('app:quit'),
  resetBounds: () => ipcRenderer.invoke('win:reset'),

  setSize: (w, h) => ipcRenderer.invoke('win:size', { w, h }),
  page: (delta) => ipcRenderer.invoke('ui:page', delta),
  scrollAction: (action) => ipcRenderer.invoke('ui:scroll', action),
  openCfg: () => ipcRenderer.invoke('app:openCfg'),
  log: (...args) => ipcRenderer.send('log', args.join(' '))
});
