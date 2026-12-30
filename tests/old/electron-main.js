// Electron 22 = Chromium 108, the web engine of 2024 Samsung TVs (Tizen 8.0); Electron 6 = Chromium 76, of the 2021
// ones (Tizen 6.0); Electron 4 = Chromium 69, of the 2020 ones (Tizen 5.5). One 1920x1080 window, driven from outside through the DevTools protocol (see engine.js). Never part of the app.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
// a new profile each run: nothing saved by an earlier run (favourites, progress, the list) is seen
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'mugar-old-tv-')));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.on('ready', () => {
  const w = new BrowserWindow({ width: 1920, height: 1080, useContentSize: true, show: true, frame: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
  w.loadURL('about:blank');
});
app.on('window-all-closed', () => app.quit());
