import { nativeImage, NativeImage } from 'electron';
import * as path from 'node:path';

const dir = path.join(__dirname, '../../assets/icons');

export function appIconPath(size: 16 | 24 | 32 | 48 | 64 | 128 | 256 | 512 = 256): string {
  return path.join(dir, `app-${size}.png`);
}

/** Tray icon. Electron picks up the @1.25x, @1.5x and @2x files next to it for scaled displays. */
export function trayIcon(unread: boolean): NativeImage {
  return nativeImage.createFromPath(path.join(dir, unread ? 'tray-unread.png' : 'tray.png'));
}
