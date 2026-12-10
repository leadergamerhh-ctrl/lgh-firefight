; Eclipse Slash installer hooks.
;
; Eclipse Slash is Firefight's new name. Windows keys an installed app by its
; display name, so the 2.0 installer lands in a new folder
; (%LOCALAPPDATA%\Eclipse Slash) with a new Apps-list entry. After it has
; installed, this hook finds the old Firefight install and removes it quietly,
; so Hayden ends up with one app, not two.
;
; What it never touches: Hayden's data. The old uninstaller only deletes app
; data when it is given /DELETEAPPDATA, and this hook never passes it. The
; projects, settings and history in %LOCALAPPDATA%\LGH Firefight are moved to
; %LOCALAPPDATA%\LGH Eclipse Slash by the app itself on first launch
; (src-tauri/src/migrate.rs), and the WebView data is kept because the app's
; identifier (studio.lgh.firefight) did not change.

!macro NSIS_HOOK_POSTINSTALL
  Push $R9
  Push $R8
  ReadRegStr $R9 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Firefight" "InstallLocation"
  ; Tauri writes the location in quotes: strip them.
  StrCpy $R8 $R9 1
  ${If} $R8 == '"'
    StrCpy $R9 $R9 "" 1
    StrCpy $R9 $R9 -1
  ${EndIf}
  ; Only an install that really is the old Firefight, and never this one.
  ${If} $R9 != ""
  ${AndIf} $R9 != $INSTDIR
  ${AndIf} ${FileExists} "$R9\uninstall.exe"
  ${AndIf} ${FileExists} "$R9\lgh-firefight.exe"
    DetailPrint "Removing the old Firefight install (your projects and settings are kept)"
    ; /S: silent. The old uninstaller closes Firefight if it is still open,
    ; removes its files, its Start menu and desktop shortcuts and its Apps-list
    ; entry. No /DELETEAPPDATA, so no data is deleted.
    ; _?= runs it in place so ExecWait really waits for it.
    ExecWait '"$R9\uninstall.exe" /S _?=$R9'
    ; In-place uninstallers cannot delete themselves: tidy up after it.
    Delete "$R9\uninstall.exe"
    RMDir "$R9"
  ${EndIf}
  Pop $R8
  Pop $R9
!macroend
