import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import { log } from './log';
import { notify } from './notify';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let readyVersion: string | null = null;

/** The version waiting to be installed, if an update has downloaded. */
export function updateReady(): string | null {
  return readyVersion;
}

/**
 * Checks GitHub Releases for a newer version, downloads it in the background, and installs
 * it the next time the app restarts. Only for the installed app, not `npm start`.
 */
export function startUpdates(onReady: () => void): void {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (error) => log(`update check failed: ${error.message}`));
  autoUpdater.on('update-downloaded', (info) => {
    readyVersion = info.version;
    log(`update ${info.version} downloaded`);
    notify('Letterbox update ready', `Version ${info.version} installs when Letterbox restarts. Click to restart now.`, restartToUpdate);
    onReady();
  });

  const check = () => {
    autoUpdater.checkForUpdates().catch((error: Error) => log(`update check failed: ${error.message}`));
  };
  // Give the accounts a moment to load before reaching out.
  setTimeout(check, 30_000);
  setInterval(check, CHECK_EVERY_MS);
}

export function restartToUpdate(): void {
  // Silent install, then start the new version straight away.
  if (readyVersion) autoUpdater.quitAndInstall(true, true);
}
