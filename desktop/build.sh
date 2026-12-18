#!/usr/bin/env bash
# Build the desktop installer for this machine. Run from anywhere:
#   ./desktop/build.sh
# Linux produces the AppImage and the .deb. macOS produces the .dmg and the .zip.
# A Windows .exe cannot be made here. Use build.bat on Windows.
# Unsigned, same as the GitHub workflow.
#
# Optional upload. Copy .env.example to .env, or export FILE_SERVICE_URL and FILE_SERVICE_TOKEN.
# BUILD_ID is the folder name. When unset, the script uses the time (MMddHHmm).
set -euo pipefail

cd "$(dirname "$0")"
if [[ -f .env ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue
    key="${line%%=*}"
    value="${line#*=}"
    value="${value%$'\r'}"
    export "$key=$value"
  done < .env
fi
root="$(cd .. && pwd)"
export CSC_IDENTITY_AUTO_DISCOVERY=false
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

command -v node >/dev/null || { echo "Node.js is not installed. Install Node.js 24, then run this again."; exit 1; }
command -v corepack >/dev/null || { echo "Corepack was not found. It ships with Node.js."; exit 1; }
node_ver="$(node -p "process.versions.node")"
node_major="${node_ver%%.*}"
node_rest="${node_ver#*.}"
node_minor="${node_rest%%.*}"
if (( node_major < 22 || (node_major == 22 && node_minor < 12) )); then
  echo "Node.js ${node_ver} is too old for Electron 45. Install Node.js 24, delete desktop/node_modules, and run this again."
  exit 1
fi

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

if [[ -z "${FILE_SERVICE_URL:-}" ]]; then
  echo
  echo "Installers are in desktop/release"
  exit 0
fi
if [[ -z "${FILE_SERVICE_TOKEN:-}" ]]; then
  echo "FILE_SERVICE_URL is set but FILE_SERVICE_TOKEN is not. The installers were not uploaded."
  exit 1
fi

build_id="${BUILD_ID:-$(date +%m%d%H%M)}"
base="${FILE_SERVICE_URL%/}"
count=0

echo "Uploading installers to ${base} as build ${build_id}"
for f in release/*.dmg release/*.zip release/*.AppImage release/*.deb; do
  [[ -f "$f" ]] || continue
  name="$(basename "$f")"
  echo "Uploading ${name}"
  curl --fail --silent --show-error --retry 3 \
    -H "Authorization: Bearer ${FILE_SERVICE_TOKEN}" \
    -F "folderPath=lacodex/desktop/${build_id}" \
    -F "file=@${f};filename=${name}" \
    "${base}/api/file/v1/installer"
  echo
  count=$((count + 1))
done

if [[ "$count" -eq 0 ]]; then
  echo "No installer was found in desktop/release."
  exit 1
fi
