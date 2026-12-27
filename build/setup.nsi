Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel user
Name "Flowline ${VERSION}"
OutFile "Flowline-Setup-${VERSION}-win32-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\Flowline"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Flowline"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Flowline"
VIAddVersionKey "FileDescription" "Flowline setup for Windows x64"
VIAddVersionKey "FileVersion" "${VERSION}.0"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "Comments" "LogExplorer ${COMMIT}"
!include "MUI2.nsh"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "This will install Flowline for your Windows account. Close Flowline before continuing.$\r$\n$\r$\nYour local settings and log history will be preserved."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Flowline.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Flowline"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro CheckClosed
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Flowline"
  IfFileExists "$INSTDIR\Flowline.exe" check_file done_check
  check_file:
    ClearErrors
    FileOpen $0 "$INSTDIR\Flowline.exe" a
    IfErrors locked_file
    FileClose $0
    Goto done_check
  locked_file:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Flowline is open or its files are in use. Close Flowline and select Retry." /SD IDCANCEL IDRETRY check_file
    SetErrorLevel 1
    Abort
  done_check:
!macroend

Section "Flowline"
  !insertmacro CheckClosed
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "Flowline-win32-x64\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Flowline"
  CreateShortcut "$SMPROGRAMS\Flowline\Flowline.lnk" "$INSTDIR\Flowline.exe"
  CreateShortcut "$SMPROGRAMS\Flowline\Uninstall Flowline.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Flowline.lnk" "$INSTDIR\Flowline.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Flowline"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Flowline.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Flowline"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${SIZE_KB}
SectionEnd

Section "Uninstall"
  !insertmacro CheckClosed
  Delete "$SMPROGRAMS\Flowline\Flowline.lnk"
  Delete "$SMPROGRAMS\Flowline\Uninstall Flowline.lnk"
  RMDir "$SMPROGRAMS\Flowline"
  Delete "$DESKTOP\Flowline.lnk"
  !include "remove.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
