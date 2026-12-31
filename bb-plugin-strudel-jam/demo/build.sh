#!/usr/bin/env bash
# Bundles the demo server and the real panel into dist/. Needs esbuild on PATH and the npm dependencies installed.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf dist
mkdir -p dist

esbuild demo/server.ts --bundle --platform=node --format=esm --packages=external \
  --alias:@get-bb/plugin-sdk=./demo/sdk.ts --outfile=dist/server.mjs --log-level=warning

esbuild demo/panel.tsx --bundle --format=esm --jsx=automatic --minify \
  --alias:@get-bb/plugin-sdk/app=./demo/sdk-app.tsx \
  --define:process.env.NODE_ENV='"production"' --outfile=dist/panel.js --log-level=warning

npx --no-install tailwindcss --input demo/panel.css --output dist/panel.css --minify
cp demo/index.html dist/index.html
