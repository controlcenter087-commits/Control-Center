; ملف واحد: نسخة احتياطية، فحص معزول، تثبيت 1.5.1، فحص بعد التثبيت، وإرجاع تلقائي عند أي فشل
Unicode true
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!define D "$EXEDIR\FeederControl-1.5.1"
!define BASE "$LOCALAPPDATA\Programs\FeederControl"
!define EXE "FeederControl.exe"
!define UKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FeederControl"
Name "تثبيت وفحص 1.5.1"
Caption "تثبيت وفحص 1.5.1"
OutFile "${OUT}"
Icon "${ICO}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
ManifestDPIAware true
ShowInstDetails show
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Arabic.nlf"
Page instfiles
AutoCloseWindow true
Var OLDV
Var RC

; لا يُنسخ البرنامج ولا يُستبدل وهو مفتوح
!macro WaitClosed
  ${DoWhile} ${FileExists} "${BASE}\${EXE}"
    ClearErrors
    FileOpen $0 "${BASE}\${EXE}" a
    ${IfNot} ${Errors}
      FileClose $0
      ${ExitDo}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "البرنامج مفتوح الآن. أغلقه ثم اضغط إعادة المحاولة." /SD IDCANCEL IDRETRY +2
    Abort
  ${Loop}
!macroend
!macro Runner MODE
  System::Call 'kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
  ClearErrors
  StrCpy $RC 9
  ExecWait '"${D}\app-test\${EXE}" "${D}\runner\run.js" ${MODE}' $RC
  System::Call 'kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", p 0)'
!macroend
!macro Clean
  SetOutPath "$EXEDIR"
  RMDir /r "${D}\app-test"
  RMDir /r "${D}\test-data"
!macroend

Section
  ${IfNot} ${FileExists} "${BASE}\${EXE}"
    MessageBox MB_OK|MB_ICONSTOP "البرنامج غير مثبّت على هذه الحاسبة." /SD IDOK
    Abort
  ${EndIf}
  ReadRegStr $OLDV HKCU "${UKEY}" "DisplayVersion"
  ${If} $OLDV == "1.5.1"
    MessageBox MB_OK|MB_ICONINFORMATION "الإصدار 1.5.1 مثبّت أصلاً." /SD IDOK
    Abort
  ${EndIf}
  MessageBox MB_OKCANCEL|MB_ICONINFORMATION "سيأخذ هذا الملف نسخة احتياطية من البرنامج وبياناتك، ثم يفحص 1.5.1 على نسخة معزولة، ثم يثبّته ويفحصه.$\r$\n$\r$\nأغلق البرنامج أولاً. ستفتح نوافذه وتُغلق وحدها عدة مرات، فلا تكتب فيها ولا تغلقها حتى تظهر رسالة الانتهاء.$\r$\n$\r$\nإن فشل أي فحص يبقى برنامجك وبياناتك كما هي الآن." /SD IDOK IDOK go
  Abort
go:
  !insertmacro WaitClosed
  ${GetRoot} "$EXEDIR" $1
  ${DriveSpace} "$1\" "/D=F /S=M" $2
  ${If} $2 < 900
    MessageBox MB_OK|MB_ICONSTOP "المساحة الفارغة على القرص أقل من 900 ميغابايت." /SD IDOK
    Abort
  ${EndIf}
  DetailPrint "تجهيز نسخة الفحص المعزولة..."
  CreateDirectory "${D}\app-test"
  ClearErrors
  CopyFiles /SILENT "${BASE}\*.*" "${D}\app-test" 380000
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "تعذّر تجهيز نسخة الفحص. لم يتغير شيء في برنامجك." /SD IDOK
    Abort
  ${EndIf}
  Delete "${D}\app-test\Uninstall.exe"
  SetOutPath "${D}\runner"
  File "${SRC}/run.js"
  File "/oname=app-1.5.1.bin" "${ASAR}"
  SetOutPath "${D}\runner\node_modules\playwright-core"
  File /r "${PW}/*"
  SetOutPath "${D}"
  DetailPrint "نسخة احتياطية ثم فحص معزول. قد يستغرق دقائق..."
  !insertmacro Runner pre
  ${If} $RC != 0
    !insertmacro Clean
    MessageBox MB_OK|MB_ICONEXCLAMATION "لم ينجح الفحص، فلم يُثبَّت 1.5.1. برنامجك وبياناتك كما كانا.$\r$\n$\r$\nالتفاصيل محفوظة في مجلد FeederControl-1.5.1." /SD IDOK
    Abort
  ${EndIf}
  !insertmacro WaitClosed
  DetailPrint "تثبيت 1.5.1..."
  ClearErrors
  SetOverwrite try
  SetOutPath "${BASE}\resources"
  File "/oname=app.asar" "${ASAR}"
  SetOutPath "${D}"
  ${IfNot} ${Errors}
    WriteRegStr HKCU "${UKEY}" "DisplayVersion" "1.5.1"
    DetailPrint "فحص البرنامج بعد التثبيت..."
    !insertmacro Runner post
  ${Else}
    StrCpy $RC 8
  ${EndIf}
  ${If} $RC != 0
    DetailPrint "إرجاع البرنامج والبيانات..."
    !insertmacro Runner undo
    ${If} $RC == 0
      WriteRegStr HKCU "${UKEY}" "DisplayVersion" "$OLDV"
      !insertmacro Clean
      MessageBox MB_OK|MB_ICONEXCLAMATION "ظهرت مشكلة بعد التثبيت، فأُعيد البرنامج وبياناتك إلى ما كانا عليه.$\r$\n$\r$\nالتفاصيل محفوظة في مجلد FeederControl-1.5.1." /SD IDOK
    ${Else}
      MessageBox MB_OK|MB_ICONSTOP "ظهرت مشكلة بعد التثبيت ولم يكتمل الإرجاع. لا تفتح البرنامج، وأخبر Claude. نسختك الاحتياطية محفوظة في مجلد FeederControl-1.5.1." /SD IDOK
    ${EndIf}
    Abort
  ${EndIf}
  !insertmacro Clean
  MessageBox MB_YESNO|MB_ICONINFORMATION "اكتمل تثبيت 1.5.1 ونجحت كل الفحوص.$\r$\n$\r$\nهل تريد فتح البرنامج الآن؟" /SD IDNO IDNO end
  Exec '"${BASE}\${EXE}"'
end:
SectionEnd
