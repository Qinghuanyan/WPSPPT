// run-filetest.js — 以 file:// 页面加载指定 html，打印其 console（用于验证 CORS 通道）
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');

const target = process.argv[2];
if (!target) { console.error('usage: electron tools/run-filetest.js <file.html>'); app.quit(); }

app.whenReady().then(() => {
  const w = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { contextIsolation: false, nodeIntegration: false } });
  w.webContents.on('console-message', (_e, level, msg) => {
    console.log('[page]', msg);
  });
  w.loadFile(path.resolve(target));
  setTimeout(() => { app.quit(); }, 6000);
});
