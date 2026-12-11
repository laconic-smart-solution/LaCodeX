// Draws the app mark (the ">_" tile from the sidebar) into build/icon.png and static/icon.png.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<rect x="64" y="64" width="896" height="896" rx="200" fill="#8b6dff"/>
<path d="M270 330 460 512 270 694" fill="none" stroke="#14122b" stroke-width="86" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M540 700h220" stroke="#14122b" stroke-width="86" stroke-linecap="round"/></svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<body></body>');
  const dataUrl = await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 1024;
      c.getContext('2d').drawImage(img, 0, 0); resolve(c.toDataURL('image/png')); };
    img.onerror = reject;
    img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
  })`);
  const png = Buffer.from(dataUrl.split(',')[1], 'base64');
  for (const dir of ['build', 'static']) fs.writeFileSync(path.join(__dirname, '..', dir, 'icon.png'), png);
  app.quit();
});
