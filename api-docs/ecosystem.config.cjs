// PM2 process file for the API docs. Run `yarn build` first, then:
//   pm2 startOrReload ecosystem.config.cjs
// deploy\windows\deploy.bat does both.
// `.cjs` because package.json sets "type": "module" and PM2 loads this with require().
module.exports = {
  apps: [
    {
      name: 'laconic-ai-api-docs',
      cwd: __dirname,
      script: './node_modules/serve/build/main.js',
      // Static Starlight output: real HTML files, not a single-page app.
      args: `dist -l ${process.env.API_DOCS_PORT || 4511} --no-port-switching`,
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
