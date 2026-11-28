// capture-screen.js — 用 Electron desktopCapturer（与会议软件同一条系统抓屏链路）截整屏
// 用法: electron tools/capture-screen.js <out.png>
'use strict';

const { app, BrowserWindow, desktopCapturer, screen } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  // 不显示窗口，但要保证有 app 上下文
  const w = new BrowserWindow({ show: false, width: 10, height: 10 });
  const disp = screen.getPrimaryDisplay();
  const size = {
    width: Math.round(disp.size.width * disp.scaleFactor),
    height: Math.round(disp.size.height * disp.scaleFactor)
  };
  const out = process.argv[2] || path.join(process.cwd(), 'capture.png');

  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    if (!sources.length) throw new Error('no screen source');
    const img = sources[0].thumbnail;
    fs.writeFileSync(out, img.toPNG());
    console.log(`CAPTURED ${out} ${size.width}x${size.height} sources=${sources.length}`);
  } catch (e) {
    console.error('CAPTURE_FAILED', e.message);
    process.exitCode = 1;
  } finally {
    if (w && !w.isDestroyed()) w.destroy();
    app.quit();
  }
});
