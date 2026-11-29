; Lists the app under Settings > Default apps, so it can open mailto: links.
!macro customInstall
  WriteRegStr HKCU "Software\Classes\Letterbox.mailto" "" "Letterbox email link"
  WriteRegStr HKCU "Software\Classes\Letterbox.mailto\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\Letterbox.mailto\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Clients\Mail\Letterbox" "" "Letterbox"
  WriteRegStr HKCU "Software\Clients\Mail\Letterbox\Capabilities" "ApplicationName" "Letterbox"
  WriteRegStr HKCU "Software\Clients\Mail\Letterbox\Capabilities" "ApplicationDescription" "Gmail on your desktop"
  WriteRegStr HKCU "Software\Clients\Mail\Letterbox\Capabilities\URLAssociations" "mailto" "Letterbox.mailto"
  WriteRegStr HKCU "Software\RegisteredApplications" "Letterbox" "Software\Clients\Mail\Letterbox\Capabilities"
!macroend

; Removes what the app registered for itself. Skipped during updates, so an update keeps it all.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Clients\Mail\Letterbox"
    DeleteRegKey HKCU "Software\Classes\Letterbox.mailto"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Letterbox"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "app.letterbox.desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "app.letterbox.desktop"
  ${endIf}
!macroend
