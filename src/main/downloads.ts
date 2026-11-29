import { app, BrowserWindow, DownloadItem, Session, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { notify } from './notify';

const active = new Set<DownloadItem>();
const reserved = new Set<string>();

/** Saves attachments straight to Downloads, like Chrome does, with progress on the taskbar. */
export function handleDownloads(ses: Session, getWindow: () => BrowserWindow): void {
  ses.on('will-download', (_event, item) => {
    const file = uniquePath(app.getPath('downloads'), item.getFilename());
    reserved.add(file);
    item.setSavePath(file);
    active.add(item);

    const showProgress = () => {
      const win = getWindow();
      if (win.isDestroyed()) return;
      let received = 0;
      let total = 0;
      for (const download of active) {
        received += download.getReceivedBytes();
        total += download.getTotalBytes();
      }
      // Below 0 removes the bar, above 1 shows it as busy when the size is unknown.
      win.setProgressBar(active.size === 0 ? -1 : total > 0 ? received / total : 2);
    };

    item.on('updated', showProgress);
    item.once('done', (_e, state) => {
      active.delete(item);
      reserved.delete(file);
      showProgress();
      const name = path.basename(file);
      if (state === 'completed') notify('Download complete', name, () => shell.showItemInFolder(file));
      else if (state === 'interrupted') notify('Download failed', name);
    });
  });
}

function uniquePath(dir: string, filename: string): string {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext) || 'download';
  let candidate = path.join(dir, base + ext);
  for (let i = 1; reserved.has(candidate) || fs.existsSync(candidate); i++) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
  }
  return candidate;
}
