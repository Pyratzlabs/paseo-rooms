#!/usr/bin/env bash
set -euo pipefail
destination=${1:?Output directory required}
test -d "$destination"
output=$(cd "$destination" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
plugin="$stage/paseo-rooms"
node apps/paseo-plugin/package-release.mjs "$output/paseo-rooms-plugin.json"
mkdir -p "$plugin/client" "$plugin/server"
cp index.client.tsx index.server.ts NOTICE "$plugin/"
cp client/plugin.js "$plugin/client/"
cp server/plugin.js server/rooms-install.json "$plugin/server/"
node -e 'const {id,requirements}=require("./paseo-plugin.json");console.log(JSON.stringify({id,requirements}))' > "$plugin/paseo-plugin.json"
(cd "$stage" && zip -q -r paseo-rooms.zip paseo-rooms)
mv "$stage/paseo-rooms.zip" "$output/paseo-rooms.zip"
