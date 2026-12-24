#!/bin/sh
# sh build.sh <مجلد NSIS> <مجلد ناتج electron-builder> <مجلد playwright-core> <الناتج>
cd "$(dirname "$0")"
NSISDIR="$1" "$1/linux/makensis" -V2 -INPUTCHARSET UTF8 -DSRC="$PWD" -DASAR="$2/win-unpacked/resources/app.asar" -DICO="$2/.icon-ico/icon.ico" -DPW="$3" -DOUT="$4" inst.nsi
