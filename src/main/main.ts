import {
  app,
  BrowserWindow,
  Input,
  ipcMain,
  IpcMainEvent,
  Menu,
  MenuItemConstructorOptions,
  nativeImage,
  nativeTheme,
  screen,
  shell,
  Tray,
} from 'electron';
import * as path from 'node:path';
import { Account, AccountManager, DEFAULT_SURFACE } from './accounts';
import { appIconPath, trayIcon } from './assets';
import { isGoogleOrigin } from './links';
import { log } from './log';
import { composeUrl, findMailto } from './mailto';
import { MailNotifier } from './notifier';
import { notify } from './notify';
import { Overlay } from './overlay';
import { applyWebPolicy, windowShortcuts } from './policy';
import { isQuietHours, readQuiet } from './quiet';
import { addSounds, DEFAULT_SOUND, isKnownSound, listSounds, openSoundsFolder, refreshSounds, soundCue } from './sounds';
import { store, StoredAccount, WindowState } from './store';
import { restartToUpdate, startUpdates, updateReady } from './updates';

const APP_ID = 'app.letterbox.desktop';
const BAR_HEIGHT = 40;
const SYMBOLS_LIGHT = '#444746';
const SYMBOLS_DARK = '#e3e3e3';
const LOGIN_ARGS = ['--hidden'];
/** Where the accounts panel opens when it isn't opened from its button: just under it. */
const MANAGER_ANCHOR: Point = { x: 6, y: BAR_HEIGHT };

// `npm start` keeps its accounts apart from the installed app's.
if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Letterbox Dev'));

// One bad promise or timer callback must not take the app down while mail is arriving.
// What goes in the log is the error's type and top frame, with any address cut out.
let errorsLogged = 0;
function logProblem(kind: string, error: unknown): void {
  if (errorsLogged++ >= 25) return;
  const frame = error instanceof Error ? (error.stack?.split('\n')[1]?.trim() ?? '') : '';
  const text = error instanceof Error ? `${error.name}: ${error.message} ${frame}` : String(error);
  log(`${kind}: ${text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<address>').slice(0, 300)}`);
}
process.on('uncaughtException', (error) => logProblem('uncaught error', error));
process.on('unhandledRejection', (reason) => logProblem('unhandled rejection', reason));

// Notifications and taskbar grouping are tied to this id. The installer gives the
// Start menu shortcut the same one.
app.setAppUserModelId(app.isPackaged ? APP_ID : process.execPath);

// The user agent is left exactly as Electron sets it. Google's sign-in can tell when
// Electron claims to be Chrome and blocks it as "This browser or app may not be secure".
// The honest one still carries Chrome/<version>, so Gmail treats it as Chrome.

let win: BrowserWindow;
let accounts: AccountManager;
let overlay: Overlay;
let notifier: MailNotifier;
let tray: Tray | null = null;
let quitting = false;
/** Where a quit is in waiting for the cookies to reach the disk. */
let quitState: 'open' | 'flushing' | 'done' = 'open';
let shownOnce = false;
let trayHasUnread: boolean | null = null;
let trayMenuKey = '';
let broadcastTimer: NodeJS.Timeout | null = null;
/** Recently closed tabs, newest last, for Ctrl+Shift+T. */
const recentlyClosed: string[] = [];

// A second launch hands its arguments to the running copy: a mailto link, --quit to close
// it properly (used before updates), or nothing, which brings the window up.
const hasLock = app.requestSingleInstanceLock();
if (!hasLock || process.argv.includes('--quit')) app.quit();
else start();

function start(): void {
  const startHidden = process.argv.includes('--hidden');
  let pendingMailto = findMailto(process.argv);

  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--quit')) {
      app.quit();
      return;
    }
    const mailto = findMailto(argv);
    if (!accounts) {
      pendingMailto = mailto ?? pendingMailto;
      return;
    }
    if (mailto) openCompose(mailto);
    else showWindow();
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
    // Gmail pages swap this for their own rules in applyWebPolicy.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  // Sign-in cookies are written to disk in the background, so quitting waits for each account
  // to finish writing them. A quit that is already waiting, or that has waited, is let through.
  app.on('before-quit', (event) => {
    quitting = true;
    saveWindowState();
    store.flush();
    if (quitState !== 'open') {
      if (quitState === 'flushing') event.preventDefault();
      return;
    }
    const loaded = accounts?.loadedAccounts() ?? [];
    if (loaded.length === 0) return;
    quitState = 'flushing';
    event.preventDefault();
    const finish = () => {
      if (quitState === 'done') return;
      quitState = 'done';
      app.quit();
    };
    // A page that never answers must not keep the app from closing.
    setTimeout(finish, 3000).unref();
    void Promise.all(loaded.map((account) => account.flushCookies())).then(finish, finish);
  });

  // Closing the window only hides it. Mail keeps arriving until Quit.
  app.on('window-all-closed', () => {});

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    win = createWindow();
    overlay = new Overlay(win, () => accounts?.active?.webContents.focus());
    // The app's keys work while a panel is open too. Esc is left to the panel.
    overlay.contents.on('before-input-event', (event, input) => handleShortcut(event, input));
    accounts = new AccountManager(win, {
      barHeight,
      changed: scheduleBroadcast,
      input: handleShortcut,
      openMailto: (url, account) => openCompose(url, account),
      animate: (color, swap) => overlay.animate(color, barHeight(), swap),
      unreadChanged: (account, count, previous) => notifier?.unreadChanged(account, count, previous),
      signedIn: (account) => notifier?.signedIn(account),
      unloaded: (account) => notifier?.forget(account.id),
    });
    notifier = new MailNotifier({
      accounts: () => accounts.loadedAccounts(),
      label: (account) => account.label,
      lookingAt: (account) => win.isVisible() && win.isFocused() && accounts.active === account,
      open: (account, link) => {
        showWindow();
        accounts.switchTo(account.id);
        account.openLink(link);
      },
      play: playSound,
    });
    accounts.restore();
    createTray();
    registerIpc();

    startUpdates(() => {
      trayMenuKey = '';
      updateTray();
    });

    if (!startHidden) win.once('ready-to-show', showWindow);
    if (pendingMailto) openCompose(pendingMailto);
  });
}

function barHeight(): number {
  return win.isFullScreen() ? 0 : BAR_HEIGHT;
}

function createWindow(): BrowserWindow {
  const saved = store.data.window;
  const bounds = saved && isOnScreen(saved) ? saved : undefined;
  const theme = currentTheme();
  applyNativeTheme();
  const window = new BrowserWindow({
    width: bounds?.width ?? 1280,
    height: bounds?.height ?? 860,
    x: bounds?.x,
    y: bounds?.y,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'Letterbox',
    icon: appIconPath(),
    backgroundColor: SURFACES[theme],
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: SURFACES[theme],
      symbolColor: theme === 'light' ? SYMBOLS_LIGHT : SYMBOLS_DARK,
      height: BAR_HEIGHT,
    },
    webPreferences: {
      preload: path.join(__dirname, '../preload/bar.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      // The bar page plays the notification sounds, which come with no click to unlock audio.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  // The theme goes in the address so the page paints in the right colours from the first frame.
  void window.loadFile(path.join(__dirname, '../renderer/bar.html'), { query: { mode: theme } });
  window.on('page-title-updated', (event) => event.preventDefault());
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('before-input-event', (event, input) => handleShortcut(event, input));

  // Back from Explorer or Task Manager: pick up sounds dropped into the folder, and a change
  // to the Start with Windows entry. Both are otherwise remembered.
  window.on('focus', () => {
    const before = loginCache;
    loginCache = null;
    if (refreshSounds() || (before !== null && before !== launchesAtLogin())) scheduleBroadcast();
  });

  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    saveWindowState();
    window.hide();
    showTrayHintOnce();
  });
  // Windows is shutting down or signing out. Let the window close for real so the
  // hide-to-tray rule never holds up the shutdown.
  window.on('query-session-end', () => {
    quitting = true;
  });
  window.on('session-end', () => {
    quitting = true;
    // Windows is not going to wait.
    quitState = 'done';
    saveWindowState();
    store.flush();
  });

  const relayout = () => {
    accounts?.layout();
    overlay?.layout();
  };
  window.on('resize', relayout);
  window.on('maximize', relayout);
  window.on('unmaximize', relayout);
  window.on('enter-full-screen', relayout);
  window.on('leave-full-screen', relayout);

  // The back and forward buttons on a mouse.
  window.on('app-command', (_event, command) => {
    const history = accounts?.active?.webContents.navigationHistory;
    if (command === 'browser-backward' && history?.canGoBack()) history.goBack();
    if (command === 'browser-forward' && history?.canGoForward()) history.goForward();
  });

  return window;
}

function isOnScreen(state: WindowState): boolean {
  const { x, y, width } = state;
  if (x === undefined || y === undefined) return true;
  return screen
    .getAllDisplays()
    .some(({ workArea: a }) => x < a.x + a.width - 100 && x + width > a.x + 100 && y >= a.y - 10 && y < a.y + a.height - 50);
}

function saveWindowState(): void {
  // A window that started hidden at login and was never opened has nothing worth saving.
  if (!shownOnce || !win || win.isDestroyed()) return;
  const { x, y, width, height } = win.getNormalBounds();
  store.data.window = { x, y, width, height, maximized: win.isMaximized() };
  store.save();
}

function showWindow(): void {
  if (!shownOnce) {
    shownOnce = true;
    if (store.data.window?.maximized) win.maximize();
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (!overlay.visible) accounts.active?.webContents.focus();
}

function showTrayHintOnce(): void {
  if (store.data.trayHintShown) return;
  store.data.trayHintShown = true;
  store.save();
  notify('Letterbox is still running', 'New mail will keep popping up. To quit, right-click the tray icon.');
}

// ---------------------------------------------------------------------------
// Theme and the state both pages draw from

/** The colour behind the bar in each theme. common.css has the same ones. */
const SURFACES: Record<ThemeChoice, string> = {
  amoled: '#000000',
  dark: '#1f1f1f',
  light: DEFAULT_SURFACE,
};

/** The app's chosen look. The bar keeps it whatever theme Gmail uses inside. */
function currentTheme(): ThemeChoice {
  const theme = store.data.theme;
  return theme === 'dark' || theme === 'light' ? theme : 'amoled';
}

/**
 * Tells Chromium which way the app leans, so Google's sign-in pages, scrollbars and the
 * right-click menus match the app.
 */
function applyNativeTheme(): void {
  nativeTheme.themeSource = currentTheme() === 'light' ? 'light' : 'dark';
}

/** Recolours the window behind the bar, and its window buttons, after the theme changes. */
function applyTheme(): void {
  const theme = currentTheme();
  applyNativeTheme();
  win.setBackgroundColor(SURFACES[theme]);
  win.setTitleBarOverlay({
    color: SURFACES[theme],
    symbolColor: theme === 'light' ? SYMBOLS_LIGHT : SYMBOLS_DARK,
    height: BAR_HEIGHT,
  });
}

function scheduleBroadcast(): void {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    broadcast();
  }, 16);
}

function uiAccount(stored: StoredAccount): UiAccount {
  const live = accounts.find(stored.id);
  return {
    id: stored.id,
    label: live?.label ?? (stored.label || stored.email || 'Sign in'),
    email: stored.email ?? null,
    name: stored.name ?? null,
    avatar: stored.avatar ?? null,
    unread: live?.unread ?? 0,
    signedIn: live ? live.signedIn : !!stored.email,
    needsSignIn: !!live && !live.signedIn && live.onSignInPage,
    loadError: live?.loadError ?? null,
    open: !!live,
    pinned: !!stored.pinned,
    notify: stored.notify !== false,
    sound: stored.sound ?? DEFAULT_SOUND,
    quiet: readQuiet(stored.quiet),
  };
}

/** Plays a sound through the bar page, which stays loaded even while the window is hidden. */
function playSound(id: string): void {
  const cue = soundCue(id);
  if (cue && !win.isDestroyed()) win.webContents.send('sound:play', cue);
}

function broadcast(): void {
  if (win.isDestroyed()) return;
  const state: UiState = {
    accounts: accounts.ordered().map(uiAccount),
    activeId: accounts.active?.id ?? null,
    theme: currentTheme(),
    settings: {
      startAtLogin: launchesAtLogin(),
      askStartAtLogin: shouldAskLogin(),
      installed: app.isPackaged,
      notifications: store.data.appNotifications !== false,
      sounds: listSounds(),
    },
  };
  win.webContents.send('ui:state', state);
  if (!overlay.contents.isDestroyed()) overlay.contents.send('ui:state', state);
  // Gmail's own title carries the address, so the window never shows it.
  const unread = accounts.totalUnread();
  win.setTitle(unread > 0 ? `Letterbox · ${unread} unread` : 'Letterbox');
  updateTray();
}

// ---------------------------------------------------------------------------
// Tray

const menuText = (value: string) => value.replace(/&/g, '&&');

function createTray(): void {
  tray = new Tray(trayIcon(false));
  tray.setToolTip('Letterbox');
  tray.on('click', showWindow);
  updateTray();
}

function updateTray(): void {
  if (!tray) return;
  const total = accounts.totalUnread();
  if (trayHasUnread !== total > 0) {
    trayHasUnread = total > 0;
    tray.setImage(trayIcon(trayHasUnread));
  }
  tray.setToolTip(total > 0 ? `Letterbox · ${total} unread` : 'Letterbox');

  // Gmail changes its title on every click, so only rebuild the menu when it would differ.
  const tabs = accounts.tabs();
  const startsAtLogin = launchesAtLogin();
  const update = updateReady();
  const key = JSON.stringify([accounts.active?.id, startsAtLogin, update, tabs.map((a) => [a.id, a.label, a.unread])]);
  if (key === trayMenuKey) return;
  trayMenuKey = key;

  const tabItems = tabs.map(
    (account): MenuItemConstructorOptions => ({
      label: menuText(account.unread ? `${account.label}  (${account.unread})` : account.label),
      type: 'radio',
      checked: account === accounts.active,
      click: () => {
        accounts.switchTo(account.id, win.isVisible());
        showWindow();
      },
    }),
  );

  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Letterbox', click: showWindow },
      { label: 'New email', click: () => openCompose(null) },
      { type: 'separator' },
      ...tabItems,
      {
        label: 'Manage accounts…',
        click: () => {
          showWindow();
          overlay.show({ kind: 'manager', anchor: MANAGER_ANCHOR });
        },
      },
      { type: 'separator' },
      {
        label: 'Start with Windows',
        type: 'checkbox',
        checked: startsAtLogin,
        enabled: app.isPackaged,
        click: (item) => setLaunchAtLogin(item.checked),
      },
      { type: 'separator' },
      ...(update
        ? ([{ label: `Restart to update to ${update}`, click: restartToUpdate }] satisfies MenuItemConstructorOptions[])
        : []),
      { label: 'Quit Letterbox', click: () => app.quit() },
    ]),
  );
}

let loginCache: boolean | null = null;

/** Asks Windows once and remembers. The menu and the panel ask often, and it is a registry read. */
function launchesAtLogin(): boolean {
  return (loginCache ??= app.isPackaged && app.getLoginItemSettings({ args: LOGIN_ARGS }).executableWillLaunchAtLogin);
}

/**
 * Whether to show the one-time question. A copy that has ever written the setting, or answered,
 * or already starts with Windows, is left exactly as it is.
 */
function shouldAskLogin(): boolean {
  return app.isPackaged && !store.data.loginItemSet && !store.data.loginAsked && !launchesAtLogin();
}

function setLaunchAtLogin(enabled: boolean): void {
  app.setLoginItemSettings({ openAtLogin: enabled, enabled, args: LOGIN_ARGS });
  loginCache = null;
  store.data.loginItemSet = true;
  store.save();
  scheduleBroadcast();
}

// ---------------------------------------------------------------------------
// What the bar and the accounts panel can ask for

function act(action: AccountAction): void {
  switch (action.type) {
    case 'open':
      showWindow();
      accounts.open(action.id, true);
      break;
    case 'close': {
      const stored = accounts.storedFor(action.id);
      if (!stored) break;
      if (stored.pinned && !action.confirmed) {
        overlay.show({ kind: 'confirm-close', id: action.id });
        break;
      }
      if (stored.email) rememberClosed(action.id);
      accounts.close(action.id);
      break;
    }
    case 'remove': {
      const stored = accounts.storedFor(action.id);
      if (!stored) break;
      if (stored.email && !action.confirmed) {
        overlay.show({ kind: 'confirm-remove', id: action.id });
        break;
      }
      void accounts.remove(action.id);
      break;
    }
    case 'pin':
      accounts.pin(action.id, action.pinned);
      break;
    case 'rename':
      accounts.rename(action.id, action.label);
      if (!overlay.visible) accounts.active?.webContents.focus();
      break;
    case 'reload':
      accounts.find(action.id)?.webContents.reload();
      break;
    case 'retry':
      accounts.find(action.id)?.retryNow();
      break;
    case 'add':
      showWindow();
      accounts.add();
      break;
    case 'start-at-login':
      setLaunchAtLogin(action.enabled);
      break;
    case 'start-at-login-answer':
      if (action.yes) setLaunchAtLogin(true);
      store.data.loginAsked = true;
      store.save();
      scheduleBroadcast();
      break;
    case 'email-app':
      void shell.openExternal('ms-settings:defaultapps?registeredAppUser=Letterbox');
      break;
    case 'quit':
      app.quit();
      break;
    case 'notifications':
      store.data.appNotifications = action.enabled;
      store.save();
      scheduleBroadcast();
      break;
    case 'account-notify': {
      const stored = accounts.storedFor(action.id);
      if (!stored) break;
      stored.notify = action.enabled ? undefined : false;
      store.save();
      scheduleBroadcast();
      break;
    }
    case 'account-sound': {
      const stored = accounts.storedFor(action.id);
      if (!stored || !isKnownSound(action.sound)) break;
      stored.sound = action.sound === DEFAULT_SOUND ? undefined : action.sound;
      store.save();
      scheduleBroadcast();
      // Let the choice be heard straight away.
      playSound(action.sound);
      break;
    }
    case 'account-quiet': {
      const stored = accounts.storedFor(action.id);
      if (!stored) break;
      stored.quiet = action.quiet;
      store.save();
      scheduleBroadcast();
      break;
    }
    case 'add-sound':
      void addSounds(win)
        .catch((error: Error) => {
          log(`could not add a sound: ${error.message}`);
          notify("Couldn't add that sound", 'Letterbox could not copy it into the sounds folder.');
        })
        .finally(scheduleBroadcast);
      break;
    case 'open-sounds':
      openSoundsFolder();
      break;
    case 'theme':
      store.data.theme = action.theme;
      store.save();
      applyTheme();
      scheduleBroadcast();
      break;
  }
}

function rememberClosed(id: string): void {
  const index = recentlyClosed.indexOf(id);
  if (index !== -1) recentlyClosed.splice(index, 1);
  recentlyClosed.push(id);
}

function reopenLastClosed(): void {
  while (recentlyClosed.length) {
    const id = recentlyClosed.pop() as string;
    if (accounts.storedFor(id) && !accounts.find(id)) {
      accounts.open(id, true);
      return;
    }
  }
}

const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{6,32}$/.test(value);

const isPoint = (value: unknown): value is Point => {
  const p = value as Point | null;
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
};

const isRect = (value: unknown): value is Rect => {
  const r = value as Rect | null;
  return !!r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.width) && Number.isFinite(r.height);
};

const isSoundId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;

/** Messages from the pages are checked field by field before anything acts on them. */
function parseAction(raw: unknown): AccountAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  switch (a.type) {
    case 'open':
    case 'reload':
    case 'retry':
      return isId(a.id) ? { type: a.type, id: a.id } : null;
    case 'notifications':
      return typeof a.enabled === 'boolean' ? { type: 'notifications', enabled: a.enabled } : null;
    case 'account-notify':
      return isId(a.id) && typeof a.enabled === 'boolean' ? { type: 'account-notify', id: a.id, enabled: a.enabled } : null;
    case 'account-sound':
      return isId(a.id) && isSoundId(a.sound) ? { type: 'account-sound', id: a.id, sound: a.sound } : null;
    case 'account-quiet':
      return isId(a.id) && isQuietHours(a.quiet) ? { type: 'account-quiet', id: a.id, quiet: readQuiet(a.quiet) } : null;
    case 'add-sound':
    case 'open-sounds':
      return { type: a.type };
    case 'close':
    case 'remove':
      return isId(a.id) ? { type: a.type, id: a.id, confirmed: a.confirmed === true } : null;
    case 'pin':
      return isId(a.id) && typeof a.pinned === 'boolean' ? { type: 'pin', id: a.id, pinned: a.pinned } : null;
    case 'rename':
      return isId(a.id) && typeof a.label === 'string' ? { type: 'rename', id: a.id, label: a.label } : null;
    case 'start-at-login':
      return typeof a.enabled === 'boolean' ? { type: 'start-at-login', enabled: a.enabled } : null;
    case 'start-at-login-answer':
      return typeof a.yes === 'boolean' ? { type: 'start-at-login-answer', yes: a.yes } : null;
    case 'theme':
      return a.theme === 'amoled' || a.theme === 'dark' || a.theme === 'light' ? { type: 'theme', theme: a.theme } : null;
    case 'add':
    case 'email-app':
    case 'quit':
      return { type: a.type };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Compose

/** No link: Gmail's own compose box. A mailto link: a compose window with the fields filled in. */
function openCompose(mailto: string | null, account: Account | undefined = accounts.active): void {
  if (!account) return;
  if (!mailto) {
    accounts.switchTo(account.id);
    showWindow();
    account.compose();
    return;
  }
  const compose = new BrowserWindow({
    width: 760,
    height: 680,
    minWidth: 480,
    minHeight: 400,
    title: 'New message',
    icon: appIconPath(),
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      partition: account.partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  applyWebPolicy(compose.webContents, { openMailto: (url) => openCompose(url, account) });
  windowShortcuts(compose);
  compose.loadURL(composeUrl(mailto)).catch(() => {});
}

// ---------------------------------------------------------------------------
// Keyboard

function handleShortcut(event: Electron.Event, input: Input, from?: Account): void {
  if (input.type !== 'keyDown') return;
  const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
  const ctrl = input.control && !input.alt && !input.meta;
  const target = from ?? accounts.active;
  const contents = target?.webContents;

  if (ctrl && !input.shift && key >= '1' && key <= '9') accounts.switchToIndex(Number(key) - 1);
  else if (ctrl && !input.shift && key === 'n') openCompose(null, target);
  else if (ctrl && !input.shift && key === 'w') {
    if (accounts.active) act({ type: 'close', id: accounts.active.id });
  } else if (ctrl && input.shift && key === 't') reopenLastClosed();
  else if ((ctrl && key === 'r') || key === 'F5') {
    if (input.shift || (input.control && key === 'F5')) contents?.reloadIgnoringCache();
    else contents?.reload();
  } else if (ctrl && (key === '=' || key === '+')) target?.zoomBy(0.5);
  else if (ctrl && key === '-') target?.zoomBy(-0.5);
  else if (ctrl && key === '0') target?.setZoom(0);
  else if (key === 'F11') win.setFullScreen(!win.isFullScreen());
  else if ((ctrl && input.shift && key === 'i') || key === 'F12') contents?.toggleDevTools();
  else if (input.alt && !input.control && key === 'ArrowLeft' && contents?.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
  else if (input.alt && !input.control && key === 'ArrowRight' && contents?.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
  else return;
  event.preventDefault();
}

// ---------------------------------------------------------------------------
// Messages from the bar, the overlay and the Gmail pages

function registerIpc(): void {
  const fromBar = (event: IpcMainEvent) => event.sender === win.webContents;
  const fromOverlay = (event: IpcMainEvent) => event.sender === overlay.contents;
  const fromUi = (event: IpcMainEvent) => fromBar(event) || fromOverlay(event);
  const fromAccount = (event: IpcMainEvent, topFrameOnly = false) => {
    if (topFrameOnly && event.senderFrame?.parent) return undefined;
    return accounts.fromWebContents(event.sender);
  };
  // Account details only count when they come from Gmail itself.
  const fromGmail = (event: IpcMainEvent) => (event.senderFrame?.origin === 'https://mail.google.com' ? fromAccount(event, true) : undefined);

  ipcMain.on('bar:ready', (event) => {
    if (fromBar(event)) broadcast();
  });
  ipcMain.on('overlay:ready', (event) => {
    if (!fromOverlay(event)) return;
    overlay.markReady();
    broadcast();
  });
  ipcMain.on('ui:act', (event, raw: unknown) => {
    if (!fromUi(event)) return;
    const action = parseAction(raw);
    if (action) act(action);
  });
  ipcMain.on('bar:manager', (event, anchor: unknown) => {
    if (fromBar(event)) overlay.show({ kind: 'manager', anchor: isPoint(anchor) ? anchor : MANAGER_ANCHOR });
  });
  ipcMain.on('bar:menu', (event, id: unknown, anchor: unknown) => {
    if (fromBar(event) && isId(id) && isPoint(anchor)) overlay.show({ kind: 'menu', id, anchor });
  });
  ipcMain.on('bar:switcher', (event, rect: unknown) => {
    if (fromBar(event) && isRect(rect)) overlay.show({ kind: 'switcher', rect });
  });
  ipcMain.on('bar:badge', (event, images: unknown) => {
    if (fromBar(event)) setTaskbarBadge(images);
  });
  ipcMain.on('overlay:covered', (event) => {
    if (fromOverlay(event)) overlay.covered();
  });
  ipcMain.on('overlay:revealed', (event) => {
    if (fromOverlay(event)) overlay.revealed();
  });
  ipcMain.on('overlay:idle', (event) => {
    if (fromOverlay(event)) overlay.idle();
  });

  ipcMain.on('account:unread', (event, count: unknown) => fromGmail(event)?.setUnread(count));
  ipcMain.on('account:profile', (event, profile: unknown) => fromGmail(event)?.applyProfile(profile));
  ipcMain.on('account:shape', (event, problem: unknown) => fromGmail(event)?.noteShape(problem));
  ipcMain.on('account:surface', (event, color: unknown) => fromAccount(event, true)?.applySurface(color));
  ipcMain.on('account:notification-click', (event) => {
    // Only Google pages can bring the window forward, not a frame inside an email.
    const account = isGoogleOrigin(event.senderFrame?.origin ?? '') ? fromAccount(event) : undefined;
    if (!account) return;
    accounts.switchTo(account.id);
    showWindow();
  });
}

function setTaskbarBadge(images: unknown): void {
  const { x1, x2 } = (images ?? {}) as Partial<BadgeImages>;
  const isPng = (value: unknown): value is string => typeof value === 'string' && value.startsWith('data:image/png;base64,');
  if (!isPng(x1) || !isPng(x2)) {
    win.setOverlayIcon(null, '');
    return;
  }
  const badge = nativeImage.createEmpty();
  badge.addRepresentation({ scaleFactor: 1, dataURL: x1 });
  badge.addRepresentation({ scaleFactor: 2, dataURL: x2 });
  win.setOverlayIcon(badge, `${accounts.totalUnread()} unread`);
}
