#!/bin/sh
# Installerar senaste BLONDA MASTER på Macen (i Program).
#   curl -sL https://raw.githubusercontent.com/victorysvensson-dev/blonda-master/main/tools/installera-mac.sh | sh
set -e
URL=https://github.com/victorysvensson-dev/blonda-master/releases/download/senaste
T=$(mktemp -d)
echo "Hämtar BLONDA MASTER ..."
curl -fsSL "$URL/BLONDA-MASTER-app-mac.zip" -o "$T/app.zip"
rm -rf /Applications/"BLONDA MASTER.app"
ditto -x -k "$T/app.zip" /Applications/
xattr -dr com.apple.quarantine /Applications/"BLONDA MASTER.app" 2>/dev/null || true
rm -rf "$T"
echo "Klart: BLONDA MASTER finns i Program."
