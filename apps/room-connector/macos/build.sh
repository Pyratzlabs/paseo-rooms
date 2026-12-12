#!/bin/bash
# Run npm run build:connector from the repository root before packaging.
set -euo pipefail
cd "$(dirname "$0")"

if [[ $# -gt 1 || ( $# -eq 1 && $1 != --release ) ]]; then
    echo "Usage: bash apps/room-connector/macos/build.sh [--release]" >&2
    exit 2
fi
if [[ $# -eq 1 ]]; then
    : "${MACOS_SIGNING_IDENTITY:?Set the Developer ID Application signing identity}"
    : "${MACOS_NOTARY_PROFILE:?Set the notarytool Keychain profile}"
    [[ "$MACOS_SIGNING_IDENTITY" != "-" ]] || exit 2
fi
connector=../dist/paseo-rooms-connector.cjs
if [[ ! -s "$connector" ]]; then
    echo "Run npm run build:connector first." >&2
    exit 1
fi
if ! LC_ALL=C grep -q -F -- '--join' "$connector"; then
    echo "This connector does not support --join. Run npm run build:connector first." >&2
    exit 1
fi
stage=$(mktemp -d ../dist/.PaseoRooms.XXXXXX)
trap '/usr/bin/find "$stage" -depth -delete' EXIT
app="$stage/Paseo Rooms.app"
contents="$app/Contents"
resources="$contents/Resources"
binary="$contents/MacOS/PaseoRooms"
mkdir -p "$resources" "$contents/MacOS"
cp "$connector" "$resources/"
cp Info.plist "$contents/"
version=$(node -p "require('../package.json').version")
plutil -replace CFBundleShortVersionString -string "$version" "$contents/Info.plist"
plutil -replace CFBundleVersion -string "$version" "$contents/Info.plist"
plutil -lint "$contents/Info.plist"

xcrun --sdk macosx swiftc -parse-as-library Connector.swift Tests.swift -o "$stage/tests"
"$stage/tests" "$(node -p 'process.execPath')" "$stage"
for arch in arm64 x86_64; do
    xcrun --sdk macosx swiftc -parse-as-library -O -target "$arch-apple-macos13.0" \
        Connector.swift Launcher.swift -o "$stage/$arch"
done
xcrun lipo -create "$stage/arm64" "$stage/x86_64" -output "$binary"
xcrun lipo "$binary" -verify_arch arm64 x86_64

# Reuse the product mark, inset to fit the macOS icon grid.
iconset="$stage/PaseoRooms.iconset"
mkdir "$iconset"
sed 's@viewBox="0 0 40 40"@width="1024" height="1024" viewBox="-5 -5 50 50"@' \
    ../../docs/static/img/favicon.svg > "$stage/Icon.svg"
sips -s format png "$stage/Icon.svg" --out "$stage/Icon.png" >/dev/null
for points in 16 32 128 256 512; do
    name="$iconset/icon_${points}x${points}"
    sips -z "$points" "$points" "$stage/Icon.png" --out "$name.png" >/dev/null
    pixels=$((points * 2))
    sips -z "$pixels" "$pixels" "$stage/Icon.png" --out "$name@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$resources/PaseoRooms.icns"

if [[ $# -eq 1 ]]; then
    codesign --force --options runtime --timestamp --sign "$MACOS_SIGNING_IDENTITY" "$app"
    ditto -c -k --keepParent "$app" "$stage/submit.zip"
    xcrun notarytool submit "$stage/submit.zip" --keychain-profile "$MACOS_NOTARY_PROFILE" --wait
    xcrun stapler staple "$app"
    xcrun stapler validate "$app"
else
    echo "Ad hoc signature for local testing only. Use --release for distribution." >&2
    codesign --force --sign - "$app"
fi
codesign --verify --deep --strict "$app"
archive=Paseo-Rooms-Mac-local.zip
if [[ $# -eq 1 ]]; then archive=Paseo-Rooms-Mac.zip; fi
ditto -c -k --keepParent "$app" "$stage/$archive"
mv "$stage/$archive" "../dist/$archive"
echo "Built apps/room-connector/dist/$archive"
