import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface StoredAccount {
  id: string;
  email?: string;
  name?: string;
  avatar?: string;
  /** A name the user picked for the account, shown instead of the email. */
  label?: string;
  zoom?: number;
  /** Has a tab open. Missing means open, which is how older settings files read. */
  open?: boolean;
  pinned?: boolean;
  /** The Gmail view the account was on, to come back to the same place. */
  lastUrl?: string;
  /** New-mail pop-ups. Missing means on. */
  notify?: boolean;
  /** Notification sound id. Missing means the default chime. */
  sound?: string;
  /** Missing means off. */
  quiet?: QuietHours;
}

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

export interface Config {
  accounts: StoredAccount[];
  activeId?: string;
  window?: WindowState;
  /** Set once the login item has been written, so a choice made in Task Manager is never overwritten. */
  loginItemSet: boolean;
  /** The one-time "Start Letterbox with Windows?" row was answered, either way. */
  loginAsked?: boolean;
  trayHintShown: boolean;
  /** The app's own new-mail pop-ups with sounds. While on, Gmail's own pop-ups are muted. */
  appNotifications: boolean;
  theme: ThemeChoice;
}

const defaults = (): Config => ({ accounts: [], loginItemSet: false, trayHintShown: false, appNotifications: true, theme: 'amoled' });

class Store {
  private timer: NodeJS.Timeout | null = null;
  private loaded: Config | null = null;

  // Read lazily, so main.ts can point userData somewhere else before the first read.
  private get file(): string {
    return path.join(app.getPath('userData'), 'config.json');
  }

  get data(): Config {
    this.loaded ??= this.load();
    return this.loaded;
  }

  private load(): Config {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch {
      return defaults();
    }
    try {
      const parsed = JSON.parse(raw) as Partial<Config>;
      return {
        ...defaults(),
        ...parsed,
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts.filter((a) => typeof a?.id === 'string') : [],
      };
    } catch {
      // Keep the broken file around instead of silently losing the account list.
      try {
        fs.copyFileSync(this.file, `${this.file}.broken`);
      } catch {
        // Nothing more to do. The app starts fresh either way.
      }
      return defaults();
    }
  }

  save(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('Could not save settings:', err);
    }
  }
}

export const store = new Store();
