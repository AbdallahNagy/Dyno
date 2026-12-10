; Registers dyno:// for the current user, so Dyno Lens can open Dyno before Dyno has run once.
; Dyno also registers it on every start (app.setAsDefaultProtocolClient), which repairs a removed key.

!macro customInstall
  WriteRegStr HKCU "Software\Classes\dyno" "" "URL:Dyno"
  WriteRegStr HKCU "Software\Classes\dyno" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\dyno\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\dyno\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller first; keep the key so links work throughout.
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\dyno"
  ${endIf}
!macroend
