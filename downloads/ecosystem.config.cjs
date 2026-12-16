// PM2 process file for the downloads site (page and upload API in one process).
// `yarn build` first, then `pm2 startOrReload ecosystem.config.cjs`; deploy\windows\deploy.bat does both.
// Settings come from .env next to this file.
module.exports = {
  apps: [
    {
      name: 'laconic-downloads',
      cwd: __dirname,
      script: './server/index.mjs',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '256M',
      env: { NODE_ENV: 'production' },
    },
  ],
}
