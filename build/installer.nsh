; Removes what the app registered for itself. Skipped during updates, because the new
; version runs the old uninstaller first and registers everything again on launch.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\Mail\Letterbox"
    DeleteRegKey HKCU "Software\Classes\Letterbox.mailto"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Letterbox"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.letterbox.desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "app.letterbox.desktop"
  ${endIf}
!macroend
