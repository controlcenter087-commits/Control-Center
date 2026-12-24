#!/bin/sh
# يبني FeederControl-Setup: sh build/build.sh <electron-builder cli.js> <مجلد ملف electron المضغوط> <مجلد NSIS> <مجلد إضافات NSIS> <الناتج>
set -e
cd "$(dirname "$0")/.."
VER=$(node -p 'require("./package.json").version')
node "$1" --win dir -c.directories.output="$5" -c.electronDist="$2"
NSISDIR="$3" "$3/linux/makensis" -V2 -INPUTCHARSET UTF8 -DVER="$VER" -DSRC="$5/win-unpacked" -DICO="$5/.icon-ico/icon.ico" -DPLUGINS="$4" -DOUT="$5/FeederControl-Update-$VER.exe" build/update.nsi
NSISDIR="$3" "$3/linux/makensis" -V2 -INPUTCHARSET UTF8 -DVER="$VER" -DSRC="$5/win-unpacked" -DICO="$5/.icon-ico/icon.ico" -DPLUGINS="$4" -DOUT="$5/FeederControl-Setup-$VER.exe" build/installer.nsi
