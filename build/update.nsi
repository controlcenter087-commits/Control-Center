; تحديث صغير: يستبدل ملفات البرنامج فقط فوق نسخة مثبّتة لها إصدار Electron نفسه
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
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "تشغيل البرنامج الآن"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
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
  ${IfNot} ${FileExists} "$INSTDIR\${EXE}"
    MessageBox MB_OK|MB_ICONSTOP "البرنامج غير مثبّت على هذه الحاسبة. ثبّته أولاً من ملف FeederControl-Setup."
    Abort
  ${EndIf}
  !insertmacro WaitClosed
  SetOutPath "$INSTDIR\resources"
  File "${SRC}/resources/app.asar"
  SetOutPath "$INSTDIR"
  WriteRegStr HKCU "${UKEY}" "DisplayVersion" "${VER}"
SectionEnd
