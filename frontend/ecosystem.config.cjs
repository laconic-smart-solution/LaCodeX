// PM2 process file for the frontend. Run `yarn build` first, then:
//   pm2 startOrReload ecosystem.config.cjs
// deploy\windows\deploy.bat does both.
// `.cjs` because package.json sets "type": "module" and PM2 loads this with require().
// Apache serves the site and proxies /api/v1 (HTTP and WebSocket) to the backend,
// so the browser only ever talks to one origin.
module.exports = {
  apps: [
    {
      name: 'laconic-ai-frontend',
      cwd: __dirname,
      script: './node_modules/serve/build/main.js',
      // -s: single-page app, so /projects/…, /admin/… fall back to index.html.
      args: `-s dist -l ${process.env.FRONTEND_PORT || 4510} --no-port-switching`,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
}
