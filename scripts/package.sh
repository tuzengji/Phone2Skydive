#!/bin/zsh
# Build the standalone Apple silicon menu app. No host is started.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -m)" = arm64 ]] || { echo 'Build on an Apple silicon Mac.' >&2; exit 1; }
version=0.1.0
name=Phone2Skydive
out="$PWD/dist"
mkdir -p "$out"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
app="$tmp/volume/$name.app"
bin="$app/Contents/MacOS"
res="$app/Contents/Resources"
mkdir -p "$bin" "$res/host" "$tmp/icons" "$tmp/Menu.iconset"
swiftc -O -target arm64-apple-macosx26.0 -swift-version 5 mac/menu/main.swift -o "$bin/$name"
swiftc -O -target arm64-apple-macosx26.0 -swift-version 5 mac/skyctl/main.swift -o "$bin/skyctl"
cp -L "$(command -v bun)" "$bin/bun"
lipo -verify_arch arm64 "$bin/bun"
bun --revision > "$res/Bun-version.txt"
cp host/{devices,net,pairing,push,receipts,server}.ts "$res/host/"
cp -R web LICENSE mac/notices "$res/"
swift tools/icon.swift "$tmp/icons" mac
for px in 16 32 128 256 512; do
  cp "$tmp/icons/icon-$px.png" "$tmp/Menu.iconset/icon_${px}x$px.png"
  cp "$tmp/icons/icon-$((px*2)).png" "$tmp/Menu.iconset/icon_${px}x$px@2x.png"
done
iconutil -c icns "$tmp/Menu.iconset" -o "$res/AppIcon.icns"
cat >"$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.phone2skydive.menu</string>
<key>CFBundleName</key><string>$name</string>
<key>CFBundleExecutable</key><string>$name</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>LSMinimumSystemVersion</key><string>26.0</string>
<key>LSUIElement</key><true/>
<key>NSLocalNetworkUsageDescription</key><string>Connect a paired iPhone on your Wi-Fi to this Mac.</string>
</dict></plist>
PLIST
plutil -lint "$app/Contents/Info.plist"
codesign --verify "$bin/bun"
codesign -f -s - "$bin/skyctl"
codesign -f -s - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
ln -s /Applications "$tmp/volume/Applications"
file="$name-$version-beta-arm64.dmg"
hdiutil create -quiet -fs HFS+ -format UDZO -volname "$name Beta" -srcfolder "$tmp/volume" "$tmp/$file"
hdiutil verify -quiet "$tmp/$file"
mv "$tmp/$file" "$out/$file"
(cd "$out" && shasum -a 256 "$file" > "$file.sha256" && shasum -a 256 --check "$file.sha256")
echo "Ad hoc signature only. No Developer ID or notarization."
