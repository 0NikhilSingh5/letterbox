<p align="center"><img src="assets/icons/app-128.png" width="96" alt="Letterbox icon"></p>

<h1 align="center">Letterbox</h1>

<p align="center">Gmail as a Windows app. All your accounts as tabs, new-mail pop-ups with your own sounds, and the Gmail you already know.</p>

<p align="center">
  <a href="https://github.com/0NikhilSingh5/letterbox/releases/latest"><img src="https://img.shields.io/github/v/release/0NikhilSingh5/letterbox?label=download&color=1a73e8" alt="Latest release"></a>
  <a href="https://github.com/0NikhilSingh5/letterbox/actions/workflows/check.yml"><img src="https://github.com/0NikhilSingh5/letterbox/actions/workflows/check.yml/badge.svg" alt="Check"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4" alt="Windows 10 and 11">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/0NikhilSingh5/letterbox?color=5f6368" alt="MIT license"></a>
</p>

<p align="center"><img src="docs/screenshots/tabs.png" width="760" alt="Tabs in the top bar, one per Google account, with unread counts"></p>

Letterbox runs the real Gmail, so it looks and works exactly like Gmail in Chrome. Every Gmail feature is there because it is Gmail. Letterbox adds the parts a browser tab can't do.

- All your Google accounts as tabs, each one signed in and live
- Close, pin and rename tabs. Closing a tab never signs you out, and pinned tabs ask before closing
- Hover + to jump to any account, open or closed
- New-mail pop-ups for every open tab, even with the window closed, with a different sound for each account. Bring your own sound files too
- Quiet hours for each account, so a work account can stay silent in the evenings and at weekends
- AMOLED black, dark and light themes
- Comes back exactly as you left it: same tabs, same account, same Gmail view
- Unread count on the taskbar and in the tray
- Starts with Windows and waits in the tray
- Links in emails open in your normal browser, and it can open `mailto:` links as your email app
- Updates itself when a new version comes out

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/accounts.png" width="260" alt="Accounts panel"><br>Every account and the settings</td>
    <td align="center"><img src="docs/screenshots/notifications.png" width="260" alt="Notification settings"><br>A sound for each account</td>
    <td align="center"><img src="docs/screenshots/quick-switch.png" width="260" alt="Account list under the + button"><br>Hover + to jump anywhere</td>
  </tr>
</table>

## Install

Download the **Letterbox-Setup** installer from the [latest release](https://github.com/0NikhilSingh5/letterbox/releases/latest) and run it. It installs for your Windows user in a few seconds and needs no admin rights. It runs on any 64-bit Windows 10 or 11 PC, Windows 11 on ARM included.

Windows may say the app is unrecognised, because it isn't code-signed yet. Click **More info**, then **Run anyway**.

Notifications work straight away, no Gmail setting needed. Pick a sound for each account under **Accounts and settings → Notifications**. To use your own sounds, choose **Add a sound** there, or drop files into the sounds folder it opens. Quiet hours for each account are under **Accounts and settings → Quiet hours**.

## Shortcuts

| Keys | Does |
| --- | --- |
| Ctrl+1 … Ctrl+9 | Switch account |
| Ctrl+W | Close tab |
| Ctrl+Shift+T | Reopen the last closed tab |
| Ctrl+N | New email |
| Ctrl+R | Reload |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in, out, reset |
| F11 | Full screen |
| Alt+← / Alt+→ | Back, forward |

Gmail's own keyboard shortcuts work as usual.

## Build it yourself

You need Node.js 22 or newer on Windows.

```
npm install
npm start          # run it
npm run dist       # build the installer into release/
```

`npm run icons` redraws the icons after you change the SVGs in `assets/`. See [CONTRIBUTING.md](CONTRIBUTING.md) for the rest, including how releases work.

## How it works

Each account runs in its own isolated session, the same way a separate Chrome profile would. Every open tab stays loaded, so mail arrives for all of them at once. A closed tab stops running but keeps its sign-in on disk, so it opens again without signing in.

New mail is spotted the moment Gmail's unread count goes up. Letterbox then reads Gmail's own unread feed for that account to show who it's from, and clicking the pop-up opens that email. Gmail's own pop-ups are muted while this is on, so nothing shows twice. Nothing passes through any server other than Google's.

## Notes

Letterbox isn't made by Google or connected to it. Gmail is a trademark of Google LLC. The app's own interface uses Google Sans under the SIL Open Font License.
