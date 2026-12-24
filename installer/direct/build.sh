#!/bin/sh
# sh build.sh <مجلد NSIS> <مجلد ناتج electron-builder> <الإصدار> <الناتج>
cd "$(dirname "$0")"
NSISDIR="$1" "$1/linux/makensis" -V2 -INPUTCHARSET UTF8 -DVER="$3" -DASAR="$2/win-unpacked/resources/app.asar" -DICO="$2/.icon-ico/icon.ico" -DOUT="$4" inst.nsi
