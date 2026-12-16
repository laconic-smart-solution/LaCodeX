#!/usr/bin/env bash
# Builds the downloads page and starts it (or reloads it) with PM2 on port 4520.
# Run on the server from a clone of the repository, after git pull.
# Needs downloads/.env with UPLOAD_TOKEN (see downloads/.env.example) and Node.js 22 or later.
# Apache or Nginx must proxy the public address to http://127.0.0.1:4520/ (see downloads/README.md).
set -euo pipefail
cd "$(dirname "$0")/../.."
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
PORT="${DOWNLOADS_PORT:-4520}"

command -v pm2 >/dev/null || { echo "PM2 is not installed. Run: npm install -g pm2"; exit 1; }
command -v corepack >/dev/null || { echo "Corepack not found. It ships with Node.js 16.9 and later."; exit 1; }
[ -f .env ] || { echo "Missing downloads/.env. Copy .env.example and set UPLOAD_TOKEN."; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || { echo "Node.js 22 or later is required."; exit 1; }
chmod 600 .env

echo "Installing packages with Yarn 4"
corepack yarn install --immutable

echo "Building"
corepack yarn build || { echo "Build failed. The running site was not changed."; exit 1; }

echo "Starting the site with PM2"
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save >/dev/null

sleep 2
if curl -fsS --max-time 10 "http://127.0.0.1:${PORT}/api/health" >/dev/null; then
  echo "Downloads site is up on http://127.0.0.1:${PORT}"
else
  echo "Check failed. See the log with: pm2 logs laconic-downloads"
  exit 1
fi
echo "To start it after a reboot, run once: pm2 startup   (and follow what it prints)"
