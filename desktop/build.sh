#!/usr/bin/env bash
# Build the desktop installer for this machine. Run from anywhere:
#   ./desktop/build.sh
# Linux produces the AppImage and the .deb. macOS produces the .dmg and the .zip.
# A Windows .exe cannot be made here. Use build.bat on Windows.
# Unsigned, same as the GitHub workflow.
#
# Optional upload. BUILD_ID is 1 to 9 digits; the default is the time (MMddHHmm).
#   DOWNLOADS_URL=https://your-site/downloads DOWNLOADS_TOKEN=... ./desktop/build.sh
set -euo pipefail

cd "$(dirname "$0")"
root="$(cd .. && pwd)"
export CSC_IDENTITY_AUTO_DISCOVERY=false
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

command -v node >/dev/null || { echo "Node.js is not installed. Node 24 is what the workflow uses."; exit 1; }
command -v corepack >/dev/null || { echo "Corepack was not found. It ships with Node.js."; exit 1; }

echo "Preparing Yarn 4.16.0"
corepack enable
corepack prepare yarn@4.16.0 --activate

echo "Installing and building the website"
(
  cd "$root/frontend"
  corepack yarn install --immutable
  corepack yarn build
)

echo "Installing the desktop app"
npm ci

os="$(uname -s)"
if [[ "$os" == "Darwin" ]]; then
  sdk="$(node -p "require('./package.json').dependencies['@anthropic-ai/claude-agent-sdk']")"
  npm install --no-save --force "@anthropic-ai/claude-agent-sdk-darwin-x64@${sdk}"
  npm test
  npm run test:smoke
elif [[ "$os" == "Linux" ]]; then
  npm test
  command -v xvfb-run >/dev/null || {
    echo "xvfb-run is not installed. On Debian or Ubuntu: sudo apt-get install -y xvfb"
    exit 1
  }
  xvfb-run -a npm run test:smoke
else
  echo "This script builds on Linux and macOS. On Windows run build.bat."
  exit 1
fi

echo "Building the installer"
npm run dist

if [[ -z "${DOWNLOADS_URL:-}" ]]; then
  echo
  echo "Installers are in desktop/release"
  exit 0
fi
if [[ -z "${DOWNLOADS_TOKEN:-}" ]]; then
  echo "DOWNLOADS_URL is set but DOWNLOADS_TOKEN is not. The installers were not uploaded."
  exit 1
fi

build_id="${BUILD_ID:-$(date +%m%d%H%M)}"
version="$(node -p "require('./package.json').version")"
commit="$(git rev-parse --short=12 HEAD 2>/dev/null || true)"
base="${DOWNLOADS_URL%/}"
count=0

echo "Uploading installers to ${base} as build ${build_id}"
for f in release/*.dmg release/*.zip release/*.AppImage release/*.deb; do
  [[ -f "$f" ]] || continue
  name="$(basename "$f")"
  echo "Uploading ${name}"
  args=(-f -sS --retry 3 -T "$f" -H "Authorization: Bearer ${DOWNLOADS_TOKEN}" -H "X-Version: ${version}")
  if [[ -n "$commit" ]]; then
    args+=(-H "X-Commit: ${commit}")
  fi
  curl "${args[@]}" "${base}/api/builds/${build_id}/${name}"
  echo
  count=$((count + 1))
done

if [[ "$count" -eq 0 ]]; then
  echo "No installer was found in desktop/release."
  exit 1
fi
