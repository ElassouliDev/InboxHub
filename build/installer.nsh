; Added to the Windows installer by electron-builder.
;
; An update keeps the shortcuts that are already there, so one whose icon broke
; (a blank page instead of InboxHub's logo) stays broken. Write them again, only
; where they still exist: a shortcut someone deleted stays deleted.
!macro rewriteShortcut link
  ${if} ${FileExists} "${link}"
    CreateShortCut "${link}" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "${link}" "${APP_ID}"
  ${endIf}
!macroend

!macro customInstall
  !insertmacro rewriteShortcut "$newDesktopLink"
  !insertmacro rewriteShortcut "$newStartMenuLink"
  ; Tell Explorer to draw the icons again.
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend
