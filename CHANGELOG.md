# Changelog

## Unreleased

- An unexpected error in the background is logged and the app keeps running, instead of stopping
- Quitting now waits a moment for the sign-in cookies to reach the disk (up to 3 seconds)
- The sound list and the Start with Windows setting are read once and remembered, not on every click. They are checked again when you come back to the window
- Letterbox no longer turns on Start with Windows by itself. A new install asks once, in the accounts panel: Start Letterbox with Windows? Yes or Not now. Copies that already had it on keep it on
- When a tab can't load, the bar now says "Can't reach Gmail. Trying again in 8 s", with a Retry now button. It goes away on the next good load
- The wait between tries now grows up to 30 s, as it was meant to. It was starting over at 1 s every time
- The unread count falls back to the tab title when Gmail's side bar gives no number, and takes whichever shows unread mail
- If Gmail's page ever stops matching what the app reads, one line goes to the log, with no addresses or subjects
- Name and colour are no longer checked every 2 seconds. They are read when the title changes, the page moves, or it comes back on screen. The unread count is read when the Inbox row changes, and every 15 seconds as a back-up
- Page colours written as rgb() or rgba() with other spacing now work
- Camera, microphone and clipboard reading now go only to Gmail, Chat and Meet, not to every Google page
- The window title says "Letterbox" and the unread count, and no longer shows your address
- Frames inside Gmail no longer listen for messages. Chat notification clicks still bring the app forward
- Ctrl+W, Ctrl+R, zoom and F11 now work in a pop-out compose or print window, and act on that window
- The app's shortcuts work while a panel or menu is open. Esc still closes the panel
- The panel and the fade between accounts open without a stall after the app sat idle

## 0.3.0 · 30 November 2026

Quiet hours.

- Quiet hours for each account, under Settings. No pop-ups or sounds from that account at the times you pick, Chat included
- Each account keeps its own times. All weekend keeps it quiet on Saturday and Sunday too

## 0.2.0 · 30 November 2026

Fixes and clean-ups.

- Clicking a tab while it closes no longer leaves the window blank
- A sound file that can't be added now shows a message, instead of nothing
- Dark mode no longer starts with a light bar for a moment
- Double-clicking a tab no longer renames it. Rename is in its right-click menu
- The Gmail settings menu item is gone. Gmail's own gear opens the same page
- The installer now sets up `mailto:` links, so the app doesn't have to at start
- The app checks the colour a Gmail page reports before using it

## 0.1.0 · 29 November 2026

First release.

- Gmail in its own window, with a tab for each Google account, all signed in at once
- New-mail pop-ups with a different sound for each account, and your own sound files
- Pin, close, rename and reopen tabs, without ever signing out
- Hover + to jump to any account, open or closed
- AMOLED black, dark and light themes
- Starts with Windows, waits in the tray, and shows the unread count on the taskbar
- Opens `mailto:` links, and links in emails open in your normal browser
- Updates itself from GitHub Releases
