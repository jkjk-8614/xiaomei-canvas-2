!define XIAOMEI_OLD_NAME "小美画布"
!define XIAOMEI_OLD_LOCATION "Software\xiaomei\小美画布"
!define XIAOMEI_NEW_LOCATION "Software\xiaomei\小美画布2.0"
!define XIAOMEI_OLD_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\小美画布"

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Classes\AppUserModelId\com.xiaomei.canvas" "DisplayName"
    DeleteRegValue HKCU "Software\Classes\AppUserModelId\com.xiaomei.canvas" "IconUri"
    DeleteRegKey /ifempty HKCU "Software\Classes\AppUserModelId\com.xiaomei.canvas"
  ${EndIf}
!macroend

Var XiaomeiPreviousInstallDir

; The product name is part of the NSIS installation registry keys.
!define MUI_CUSTOMFUNCTION_GUIINIT XiaomeiUsePreviousInstallDirectory

Function XiaomeiUsePreviousInstallDirectory
  Push $R0
  Push $R1
  Push $R2
  Push $R3

  ReadRegStr $R3 SHCTX "${XIAOMEI_NEW_LOCATION}" ""
  ReadRegStr $R0 SHCTX "${XIAOMEI_OLD_LOCATION}" ""
  ReadRegStr $R1 SHCTX "${XIAOMEI_OLD_UNINSTALL}" "MainBinaryName"
  ReadRegStr $R2 SHCTX "${XIAOMEI_OLD_UNINSTALL}" "UninstallString"
  ${If} $R3 == ""
  ${AndIf} $R0 != ""
  ${AndIf} $R1 == "app.exe"
  ${AndIf} $R2 == "$\"$R0\uninstall.exe$\""
  ${AndIf} ${FileExists} "$R0\app.exe"
    StrCpy $XiaomeiPreviousInstallDir $R0
    ${If} $INSTDIR == "$LOCALAPPDATA\小美画布2.0"
      StrCpy $INSTDIR $R0
    ${EndIf}
  ${EndIf}

  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Call XiaomeiUsePreviousInstallDirectory
  SetOutPath "$INSTDIR"
!macroend

!macro XiaomeiWriteShortcut LINK
  CreateShortcut "${LINK}" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\icons\icon.ico" 0
  !insertmacro SetLnkAppUserModelId "${LINK}"
!macroend

!macro XiaomeiRefreshShortcut LINK
  !insertmacro IsShortcutTarget "${LINK}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro XiaomeiWriteShortcut "${LINK}"
  ${EndIf}
!macroend

!macro XiaomeiMigrateShortcut OLD_LINK NEW_LINK
  !insertmacro IsShortcutTarget "${OLD_LINK}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro XiaomeiWriteShortcut "${NEW_LINK}"
    !insertmacro IsShortcutTarget "${NEW_LINK}" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $0
    ${If} $0 = 1
      Delete "${OLD_LINK}"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $NoShortcutMode <> 1
    ${If} $XiaomeiPreviousInstallDir != ""
    ${AndIf} $INSTDIR == $XiaomeiPreviousInstallDir
      !insertmacro XiaomeiMigrateShortcut "$SMPROGRAMS\${XIAOMEI_OLD_NAME}.lnk" "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      !insertmacro XiaomeiMigrateShortcut "$DESKTOP\${XIAOMEI_OLD_NAME}.lnk" "$DESKTOP\${PRODUCTNAME}.lnk"

      ; The standard NSIS update mode skips creating shortcuts.
      ${If} $UpdateMode = 1
        ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
          !insertmacro XiaomeiWriteShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
        ${EndIf}
        ${IfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
          !insertmacro XiaomeiWriteShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
        ${EndIf}
      ${EndIf}
    ${EndIf}

    !insertmacro XiaomeiRefreshShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro XiaomeiRefreshShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}

  ${If} $XiaomeiPreviousInstallDir != ""
  ${AndIf} $INSTDIR == $XiaomeiPreviousInstallDir
    DeleteRegKey SHCTX "${XIAOMEI_OLD_UNINSTALL}"
    DeleteRegValue SHCTX "${XIAOMEI_OLD_LOCATION}" ""
    DeleteRegKey /ifempty SHCTX "${XIAOMEI_OLD_LOCATION}"
  ${EndIf}
!macroend
