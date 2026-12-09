// Shapes shared by the main process, the preload scripts and the two pages (bar and overlay).

interface UiAccount {
  id: string;
  /** What the tab shows: the user's own name for it, else the address. */
  label: string;
  email: string | null;
  name: string | null;
  avatar: string | null;
  unread: number;
  signedIn: boolean;
  /** Open on Google's sign-in page, for a new account or one Google signed out. */
  needsSignIn: boolean;
  /** The page can't load. retryAt is when the next try starts (ms since 1970), null while one is running. */
  loadError: { retryAt: number | null } | null;
  /** Has a tab open. A closed account stays signed in. */
  open: boolean;
  pinned: boolean;
  /** New-mail pop-ups for this account. */
  notify: boolean;
  /** Sound id, see UiSound. */
  sound: string;
  quiet: QuietHours;
}

/** Times an account makes no pop-ups or sounds. Times are "HH:MM" on a 24-hour clock. */
interface QuietHours {
  on: boolean;
  from: string;
  to: string;
  /** Quiet all day on Saturday and Sunday as well. */
  weekends: boolean;
}

interface UiSound {
  /** "builtin:chime", "file:name.mp3" or "none". */
  id: string;
  name: string;
}

/** A sound for the bar page to play. Files added by the user come with their bytes. */
interface SoundCue {
  id: string;
  bytes?: Uint8Array;
}

/** The app's own look. The top bar and panels follow it whatever theme Gmail uses inside. */
type ThemeChoice = 'amoled' | 'dark' | 'light';

interface UiSettings {
  startAtLogin: boolean;
  /** Show the one-time "Start Letterbox with Windows?" row. */
  askStartAtLogin: boolean;
  /** Running from the installer, so start-at-login and email links are available. */
  installed: boolean;
  /** The app's own new-mail pop-ups. While on, Gmail's own pop-ups are muted. */
  notifications: boolean;
  sounds: UiSound[];
}

interface UiState {
  /** Every account, pinned ones first, the rest in the order they were added. */
  accounts: UiAccount[];
  activeId: string | null;
  theme: ThemeChoice;
  settings: UiSettings;
}

interface Point {
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type OverlayCommand =
  | { kind: 'manager'; anchor: Point }
  /** The quick account list that drops down from the + button. rect is the button. */
  | { kind: 'switcher'; rect: Rect }
  | { kind: 'menu'; id: string; anchor: Point }
  | { kind: 'confirm-close'; id: string }
  | { kind: 'confirm-remove'; id: string }
  | { kind: 'cover'; color: string; top: number }
  | { kind: 'reveal' };

type AccountAction =
  | { type: 'open'; id: string }
  | { type: 'close'; id: string; confirmed?: boolean }
  | { type: 'remove'; id: string; confirmed?: boolean }
  | { type: 'pin'; id: string; pinned: boolean }
  | { type: 'rename'; id: string; label: string }
  | { type: 'reload'; id: string }
  | { type: 'retry'; id: string }
  | { type: 'add' }
  | { type: 'start-at-login'; enabled: boolean }
  | { type: 'start-at-login-answer'; yes: boolean }
  | { type: 'email-app' }
  | { type: 'quit' }
  | { type: 'notifications'; enabled: boolean }
  | { type: 'account-notify'; id: string; enabled: boolean }
  | { type: 'account-sound'; id: string; sound: string }
  | { type: 'account-quiet'; id: string; quiet: QuietHours }
  | { type: 'add-sound' }
  | { type: 'open-sounds' }
  | { type: 'theme'; theme: ThemeChoice };

/** Taskbar badge images as PNG data URLs, at 1x (16px) and 2x (32px). */
interface BadgeImages {
  x1: string;
  x2: string;
}

interface LetterboxBarApi {
  onState(callback: (state: UiState) => void): void;
  onSound(callback: (cue: SoundCue) => void): void;
  act(action: AccountAction): void;
  openManager(anchor: Point): void;
  openMenu(id: string, anchor: Point): void;
  /** Hovering the + button: drop down every account. rect is the button. */
  openSwitcher(rect: Rect): void;
  setBadge(images: BadgeImages | null): void;
  ready(): void;
}

interface LetterboxOverlayApi {
  onState(callback: (state: UiState) => void): void;
  onCommand(callback: (command: OverlayCommand) => void): void;
  act(action: AccountAction): void;
  covered(): void;
  revealed(): void;
  idle(): void;
  ready(): void;
}

interface Window {
  letterbox: LetterboxBarApi;
  letterboxOverlay: LetterboxOverlayApi;
}
