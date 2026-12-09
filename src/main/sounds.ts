import { app, BrowserWindow, dialog, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Sounds made in the app itself (see playBuiltIn in the bar page), so no audio files ship with it. */
const BUILT_IN: UiSound[] = [
  { id: 'builtin:chime', name: 'Chime' },
  { id: 'builtin:bubble', name: 'Bubble' },
  { id: 'builtin:bell', name: 'Bell' },
  { id: 'builtin:ping', name: 'Ping' },
  { id: 'builtin:soft', name: 'Soft' },
];

export const DEFAULT_SOUND = 'builtin:chime';
export const NO_SOUND = 'none';

const EXTENSIONS = ['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.webm'];
/** Notification sounds are short. Anything bigger is almost certainly a song by mistake. */
const MAX_BYTES = 5 * 1024 * 1024;

/** Where the user's own sounds live. Files dropped in here show up in the list too. */
export function soundsDir(): string {
  return path.join(app.getPath('userData'), 'sounds');
}

let cached: UiSound[] | null = null;

/** The built-in sounds and the user's own. Read from disk once, then kept until refreshSounds(). */
export function listSounds(): UiSound[] {
  return (cached ??= scanSounds());
}

/** Looks at the sounds folder again. Returns true if the list changed. */
export function refreshSounds(): boolean {
  const before = cached ? JSON.stringify(cached) : '';
  cached = scanSounds();
  return JSON.stringify(cached) !== before;
}

function scanSounds(): UiSound[] {
  let files: string[] = [];
  try {
    files = fs
      .readdirSync(soundsDir())
      .filter((file) => EXTENSIONS.includes(path.extname(file).toLowerCase()))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    // No folder yet means no sounds added yet.
  }
  return [...BUILT_IN, ...files.map((file) => ({ id: `file:${file}`, name: path.basename(file, path.extname(file)) }))];
}

export function isKnownSound(id: string): boolean {
  return id === NO_SOUND || listSounds().some((sound) => sound.id === id);
}

/** What the bar page needs to play a sound: its id, plus the bytes for a file the user added. */
export function soundCue(id: string): SoundCue | null {
  if (id === NO_SOUND) return null;
  if (!id.startsWith('file:')) return { id };
  // basename keeps the id from reaching outside the sounds folder.
  const file = path.join(soundsDir(), path.basename(id.slice('file:'.length)));
  try {
    return { id, bytes: fs.readFileSync(file) };
  } catch {
    return { id: DEFAULT_SOUND };
  }
}

/** Lets the user pick sound files and copies them into the sounds folder. Returns the new ids. */
export async function addSounds(win: BrowserWindow): Promise<string[]> {
  const result = await dialog.showOpenDialog(win, {
    title: 'Add a notification sound',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Sounds', extensions: EXTENSIONS.map((ext) => ext.slice(1)) }],
  });
  if (result.canceled) return [];
  fs.mkdirSync(soundsDir(), { recursive: true });
  const added: string[] = [];
  for (const source of result.filePaths) {
    const ext = path.extname(source).toLowerCase();
    if (!EXTENSIONS.includes(ext) || fs.statSync(source).size > MAX_BYTES) continue;
    const base = path.basename(source, path.extname(source));
    let name = `${base}${ext}`;
    for (let i = 1; fs.existsSync(path.join(soundsDir(), name)); i++) name = `${base} (${i})${ext}`;
    fs.copyFileSync(source, path.join(soundsDir(), name));
    added.push(`file:${name}`);
  }
  refreshSounds();
  return added;
}

export function openSoundsFolder(): void {
  fs.mkdirSync(soundsDir(), { recursive: true });
  void shell.openPath(soundsDir());
}
