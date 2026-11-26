#!/bin/sh
# Deploy to the jhdesai.com Cloudflare account (owns ridgelineva.com).
# Stamps the service worker version so installed phones pick up the new build.
set -e
cd "$(dirname "$0")"
STAMP=$(date +%Y%m%d%H%M%S)
sed -i '' "s/^const VERSION = .*/const VERSION = '$STAMP';/" public/sw.js
./wr d1 migrations apply mise --remote
./wr deploy
