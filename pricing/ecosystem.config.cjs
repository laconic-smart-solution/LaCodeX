// PM2 process file for the pricing page. Run `yarn build` first, then:
//   pm2 startOrReload ecosystem.config.cjs
// deploy\windows\deploy.bat does both.
// `.cjs` because package.json sets "type": "module" and PM2 loads this with require().
module.exports = {
  apps: [
    {
      name: 'laconic-ai-pricing',
      cwd: __dirname,
      script: './node_modules/serve/build/main.js',
      // -s: single-page app, so any path falls back to index.html.
      args: `-s dist -l ${process.env.PRICING_PORT || 4512} --no-port-switching`,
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
