// PM2 process file for the installation guide. Run `yarn build` first, then:
//   pm2 startOrReload ecosystem.config.cjs
// deploy\windows\deploy.bat does both.
// `.cjs` because package.json sets "type": "module" and PM2 loads this with require().
module.exports = {
  apps: [
    {
      name: 'laconic-ai-installation-guide',
      cwd: __dirname,
      script: './node_modules/serve/build/main.js',
      args: `dist -l ${process.env.INSTALLATION_GUIDE_PORT || 4513} --no-port-switching`,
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
