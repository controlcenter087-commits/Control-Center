Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!define APP "تشغيل وتحكم المغذيات"
!define EXE "FeederControl.exe"
!define UKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FeederControl"
!addplugindir /x86-unicode "${PLUGINS}"
Name "${APP}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\FeederControl"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
ManifestDPIAware true
!define MUI_ICON "${ICO}"
!define MUI_UNICON "${ICO}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "تشغيل البرنامج الآن"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Arabic"
VIProductVersion "${VER}.0"
VIAddVersionKey /LANG=1025 "ProductName" "${APP}"
VIAddVersionKey /LANG=1025 "FileDescription" "${APP}"
VIAddVersionKey /LANG=1025 "FileVersion" "${VER}"
VIAddVersionKey /LANG=1025 "LegalCopyright" "Control and Communications"

; لا يُستبدل البرنامج ولا يُحذف وهو مفتوح
!macro WaitClosed
  ${DoWhile} ${FileExists} "$INSTDIR\${EXE}"
    ClearErrors
    FileOpen $0 "$INSTDIR\${EXE}" a
    ${IfNot} ${Errors}
      FileClose $0
      ${ExitDo}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "البرنامج مفتوح الآن. أغلقه ثم اضغط إعادة المحاولة." /SD IDCANCEL IDRETRY +2
    Abort
  ${Loop}
!macroend

Section
  !insertmacro WaitClosed
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "${SRC}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}"
  CreateShortCut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\${EXE}"
  WinShell::SetLnkAUMI "$DESKTOP\${APP}.lnk" "iq.anbar.feedercontrol"
  WinShell::SetLnkAUMI "$SMPROGRAMS\${APP}.lnk" "iq.anbar.feedercontrol"
  WriteRegStr HKCU "${UKEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UKEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UKEY}" "NoRepair" 1
SectionEnd

; إزالة البرنامج لا تمس البيانات المحفوظة
Section "Uninstall"
  !insertmacro WaitClosed
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$SMPROGRAMS\${APP}.lnk"
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UKEY}"
SectionEnd
