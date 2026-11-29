import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

const MAX_BYTES = 512 * 1024;

/**
 * A small log in the app's data folder, for finding out why something didn't happen
 * (a notification that never showed, a feed that stopped answering). It records counts
 * and states only, never addresses, names or subjects.
 */
export function log(message: string): void {
  try {
    const file = path.join(app.getPath('userData'), 'letterbox.log');
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`);
  } catch {
    // Logging must never break the app.
  }
}
