#!/bin/bash
set -eu
mkdir -p build/runtime dist
if [ ! -d build/runtime/Electron.app ]; then
 curl -fL https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-darwin-arm64.zip -o build/runtime.zip
 echo '4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e  build/runtime.zip' | shasum -a 256 -c -
 ditto -x -k build/runtime.zip build/runtime
fi
stage=$(mktemp -d build/install.XXXXXX)
app="$stage/云见.app"
ditto build/runtime/Electron.app "$app"
res="$app/Contents/Resources"
mkdir "$res/app"
cp -R public package.json server.mjs desktop.cjs "$res/app/"
cp build/runtime/LICENSE* "$res/"
cp app.icns "$res/electron.icns"
plist="$app/Contents/Info.plist"
setfield(){ plutil -replace "$1" -string "$2" "$plist"; }
setfield CFBundleName 云见
setfield CFBundleDisplayName 云见
setfield CFBundleIdentifier local.yunjian.video
setfield CFBundleShortVersionString 1.0.0
setfield CFBundleVersion 1
setfield LSApplicationCategoryType public.app-category.social-networking
setfield NSCameraUsageDescription 云见需要摄像头进行视频通话
setfield NSMicrophoneUsageDescription 云见需要麦克风进行语音通话
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
ln -s /Applications "$stage/Applications"
echo "$stage" > build/latest
hdiutil create -ov -format UDZO -volname 云见 -srcfolder "$stage" dist/Yunjian-arm64.dmg
