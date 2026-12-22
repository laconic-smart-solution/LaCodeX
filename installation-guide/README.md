# Installation Guide

Astro site that shows how to install Laconic AI Workspace on Windows and Mac. Text is in English, Simplified Chinese, and Traditional Chinese. Screenshots stay in the language of the captured screen.

```bash
yarn
yarn dev
```

```bash
yarn build
pm2 startOrReload ecosystem.config.cjs
```

On the server, `deploy\windows\deploy.bat` installs, builds, and reloads PM2. It serves `dist` on port `4513` (`INSTALLATION_GUIDE_PORT` overrides it).
