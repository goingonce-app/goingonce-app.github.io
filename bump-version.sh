#!/bin/sh
# Bump the app version everywhere (run before each deploy): ./bump-version.sh
cd "$(dirname "$0")"
V=$(( $(cat version.txt) + 1 ))
echo "$V" > version.txt
sed -i '' -E "s/APP_VERSION = [0-9]+/APP_VERSION = $V/" config.js
sed -i '' -E "s/\?v=[0-9]+/?v=$V/g" index.html host.html bid.html host.js bid.js shared.js
echo "Version $V"
