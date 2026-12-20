#!/bin/bash
set -eu
mkdir -p build/windows dist
curl -fL https://github.com/electron/electron/releases/download/v45.8.2/electron-v45.8.2-win32-x64.zip -o build/windows.zip
echo '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3  build/windows.zip' | shasum -a 256 -c -
unzip -qo build/windows.zip -d build/windows
mkdir -p build/windows/resources/app
cp package.json desktop.cjs preload.cjs build/windows/resources/app/
mv build/windows/electron.exe build/windows/Yunjian.exe
(cd build/windows && zip -qr ../../dist/Yunjian-2-Windows-x64.zip .)
