#!/bin/sh
# Bumps the cache-busting version in index.html and version.json together (the app compares them to offer "Reload").
# Usage: tools/bump-version.sh 20261213f
set -e
v="$1"; [ -n "$v" ] || { echo "usage: $0 <version>"; exit 1; }
cd "$(dirname "$0")/.."
sed -i.bak -E "s/\?v=20[0-9]{6}[a-z]*/?v=$v/g" index.html && rm -f index.html.bak
printf '{"v": "%s"}\n' "$v" > version.json
echo "version $v"
