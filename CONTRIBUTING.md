# Contributing

Thanks for wanting to help. Bug reports, ideas and pull requests are all welcome.

## Running it

You need Node.js 22 or newer on Windows.

```
npm install
npm start
```

`npm start` keeps its accounts in `%APPDATA%\Letterbox Dev`, apart from an installed copy, so you can work on it without touching your real sign-ins.

## Before a pull request

- `npm run check` passes.
- Try the change in the running app. The tabs, panels and notifications are visual, so a screenshot or short clip in the PR helps.
- Keep comments short and about why, not what.

## Where things live

| Folder | What's there |
| --- | --- |
| `src/main` | The app itself: window, accounts, tray, notifications, updates |
| `src/preload` | The small bridges between pages and the app |
| `src/renderer` | The top bar and the overlay (accounts panel, menus, dialogs) |
| `assets` | Icon sources. `npm run icons` redraws the PNGs |

## Releasing

Bump `version` in package.json, add a section to CHANGELOG.md, then push a tag like `v0.2.0`. GitHub Actions builds the installer and publishes the release, and installed copies update themselves.
