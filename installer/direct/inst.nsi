; تثبيت مباشر بلا فحص: نسخة صامتة من البرنامج والبيانات، ثم استبدال ملف البرنامج، ثم فتحه
Unicode true
!include "LogicLib.nsh"
!define BASE "$LOCALAPPDATA\Programs\FeederControl"
!define DATA "$APPDATA\FeederControl"
!define BAK "$APPDATA\FeederControl-before-${VER}"
!define EXE "FeederControl.exe"
!define UKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FeederControl"
Name "تثبيت ${VER}"
Caption "تثبيت ${VER}"
OutFile "${OUT}"
Icon "${ICO}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ManifestDPIAware true
ShowInstDetails nevershow
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Arabic.nlf"
Page instfiles
AutoCloseWindow true

Section
  ${IfNot} ${FileExists} "${BASE}\${EXE}"
    MessageBox MB_OK|MB_ICONSTOP "البرنامج غير مثبّت على هذه الحاسبة. ثبّته أولاً من ملف FeederControl-Setup." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  ; لا يُستبدل البرنامج وهو مفتوح
  ${Do}
    ClearErrors
    FileOpen $0 "${BASE}\${EXE}" a
    ${IfNot} ${Errors}
      FileClose $0
      ${ExitDo}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "البرنامج مفتوح الآن. أغلقه ثم اضغط إعادة المحاولة." /SD IDCANCEL IDRETRY +3
    SetErrorLevel 4
    Quit
  ${Loop}
  ${IfNot} ${FileExists} "${BAK}\*.*"
    CreateDirectory "${BAK}"
    CopyFiles /SILENT "${BASE}\resources\app.asar" "${BAK}"
    CopyFiles /SILENT "${DATA}\Local Storage" "${BAK}"
    ${If} ${FileExists} "${DATA}\accounts-safe.json"
      CopyFiles /SILENT "${DATA}\accounts-safe.json" "${BAK}"
    ${EndIf}
  ${EndIf}
  SetOutPath "${BASE}\resources"
  ClearErrors
  SetOverwrite try
  File "/oname=app.new" "${ASAR}"
  ${IfNot} ${Errors}
    Delete "app.asar"
    Rename "app.new" "app.asar"
  ${EndIf}
  ${If} ${Errors}
    Delete "app.new"
    ${IfNot} ${FileExists} "${BASE}\resources\app.asar"
      CopyFiles /SILENT "${BAK}\app.asar" "${BASE}\resources"
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "تعذّر استبدال ملف البرنامج. برنامجك وبياناتك كما كانا." /SD IDOK
    SetErrorLevel 5
    Quit
  ${EndIf}
  WriteRegStr HKCU "${UKEY}" "DisplayVersion" "${VER}"
  SetOutPath "${BASE}"
  IfSilent +2
  Exec '"${BASE}\${EXE}"'
SectionEnd
