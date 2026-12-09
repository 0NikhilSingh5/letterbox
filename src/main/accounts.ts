import { BrowserWindow, Input, session, Session, WebContents, WebContentsView } from 'electron';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { handleDownloads } from './downloads';
import { log } from './log';
import { GMAIL_URL, isGmail, isGmailMarketing, isGoogleOrigin, isGoogleSignIn, isWebUrl, parseUrl, SIGN_IN_URL } from './links';
import { applyWebPolicy } from './policy';
import { isQuiet } from './quiet';
import { store, StoredAccount } from './store';

/** Gmail's page background in the default light theme. */
export const DEFAULT_SURFACE = '#f6f8fc';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const SHAPE_PROBLEMS = new Set(['no-inbox-link', 'no-number-in-link', 'link-and-title-differ']);

const SOLID = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*(?:[,/]\s*(?:1(?:\.0+)?|100%)\s*)?\)$/;

/** #rrggbb from "#rrggbb", or from an rgb()/rgba() with an alpha of 1. Anything else is null. */
export function solidColour(color: string): string | null {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  const m = color.match(SOLID);
  if (!m) return null;
  const parts = [m[1], m[2], m[3]].map(Number);
  if (parts.some((n) => n > 255)) return null;
  return '#' + parts.map((n) => n.toString(16).padStart(2, '0')).join('');
}

// What Gmail, Chat and Meet inside Gmail need. Everything else is refused.
const ALLOWED_PERMISSIONS = new Set<string>([
  'notifications',
  'clipboard-sanitized-write',
  'fullscreen',
  'speaker-selection',
]);

// Camera, microphone and reading the clipboard go only to the pages that use them, by exact
// host. A page on any other google.com address, a Google Sites page for one, gets neither.
const PERMISSION_HOSTS: Record<string, string[]> = {
  media: ['meet.google.com', 'chat.google.com'],
  'clipboard-read': ['mail.google.com', 'chat.google.com'],
};

function hostAllowed(permission: string, origin: string): boolean {
  const hosts = PERMISSION_HOSTS[permission];
  if (!hosts) return true;
  const url = parseUrl(origin);
  return !!url && url.protocol === 'https:' && hosts.includes(url.hostname);
}

const preparedSessions = new WeakSet<Session>();

/** Each account keeps its cookies in its own folder, like a separate browser profile. */
export function partitionFor(id: string): string {
  return `persist:account-${id}`;
}

function allowPermission(permission: string, origin: string, account: StoredAccount): boolean {
  const known = ALLOWED_PERMISSIONS.has(permission) || permission in PERMISSION_HOSTS;
  if (!known || !isGoogleOrigin(origin) || !hostAllowed(permission, origin)) return false;
  if (permission === 'notifications') {
    // Quiet hours stop every pop-up from the account, Chat's too. Chromium asks again before
    // each one, so they come back by themselves when the quiet hours end.
    if (isQuiet(account.quiet)) return false;
    // While the app shows its own new-mail pop-ups, Gmail's own would be duplicates.
    // Chat and other Google pages inside Gmail keep theirs.
    const url = parseUrl(origin);
    if (store.data.appNotifications !== false && url && isGmail(url)) return false;
  }
  return true;
}

function prepareSession(ses: Session, getWindow: () => BrowserWindow, account: StoredAccount): void {
  if (preparedSessions.has(ses)) return;
  preparedSessions.add(ses);
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(allowPermission(permission, details.requestingUrl, account));
  });
  ses.setPermissionCheckHandler((_contents, permission, origin) => allowPermission(permission, origin, account));
  handleDownloads(ses, getWindow);
}

export interface AccountHooks {
  window(): BrowserWindow;
  changed(): void;
  input(event: Electron.Event, input: Input, account: Account): void;
  openMailto(url: string, account: Account): void;
  /** Gmail's inbox count moved. A rise means new mail. */
  unreadChanged(account: Account, count: number, previous: number): void;
  /** The account reached Gmail, signed in. */
  signedIn(account: Account): void;
}

/**
 * One open account tab: a Gmail page in the account's own session, so every account stays
 * signed in and keeps getting mail at the same time.
 */
export class Account {
  readonly view: WebContentsView;
  unread = 0;
  title = '';
  surface: string | null = null;
  signedIn = false;
  private host = '';
  private retries = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private retryUrl = '';
  private failedLoad = false;
  /** Set while the page can't load, so the bar can say so. Cleared by the next good load. */
  loadError: { retryAt: number | null } | null = null;

  constructor(
    readonly stored: StoredAccount,
    private readonly hooks: AccountHooks,
  ) {
    prepareSession(session.fromPartition(this.partition), hooks.window, stored);
    this.view = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        preload: path.join(__dirname, '../preload/account.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // Gmail and Chat can raise notifications from inside frames too.
        nodeIntegrationInSubFrames: true,
        // Left on, like a background tab in Chrome. Gmail's push connection isn't slowed by
        // it, and turning it off makes hidden pages claim to be on screen, which can stop
        // Gmail from showing notifications.
        backgroundThrottling: true,
        spellcheck: true,
      },
    });
    this.view.setBackgroundColor(DEFAULT_SURFACE);
    this.wire();
    this.load(this.startUrl());
  }

  get id(): string {
    return this.stored.id;
  }

  get partition(): string {
    return partitionFor(this.stored.id);
  }

  get webContents(): WebContents {
    return this.view.webContents;
  }

  get label(): string {
    return this.stored.label || this.stored.email || (this.signedIn ? 'Gmail' : 'Sign in');
  }

  /** A new account starts at sign-in. A known one comes back to the Gmail view it was on. */
  private startUrl(): string {
    if (!this.stored.email) return SIGN_IN_URL;
    const last = parseUrl(this.stored.lastUrl ?? '');
    return last && isGmail(last) ? last.toString() : GMAIL_URL;
  }

  private load(url: string): void {
    // Failures are handled by the did-fail-load listener.
    this.webContents.loadURL(url).catch(() => {});
  }

  private wire(): void {
    const contents = this.webContents;
    applyWebPolicy(contents, { openMailto: (url) => this.hooks.openMailto(url, this) });

    // Signed-out visits to Gmail can land on its sales page. Go to sign-in instead.
    contents.on('will-redirect', (details) => {
      const target = parseUrl(details.url);
      if (!details.isMainFrame || !target || !isGmailMarketing(target)) return;
      details.preventDefault();
      this.load(SIGN_IN_URL);
    });
    contents.on('did-navigate', (_e, url) => {
      const page = parseUrl(url);
      if (page && isGmailMarketing(page)) {
        this.load(SIGN_IN_URL);
        return;
      }
      // A new site means a new background colour. Drop the old one until the page reports.
      if (page && page.host !== this.host) {
        this.host = page.host;
        this.surface = null;
      }
      this.updateSignedIn(url);
      this.rememberUrl(url);
      this.pageNavigated();
    });
    contents.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
      this.pageNavigated();
      this.updateSignedIn(url);
      this.rememberUrl(url);
    });
    contents.on('did-start-loading', () => {
      this.failedLoad = false;
    });
    contents.on('did-finish-load', () => {
      // Chromium also reports a finished load for its own error page. That is not a good load.
      if (this.failedLoad) return;
      this.retries = 0;
      if (this.loadError) {
        this.loadError = null;
        this.hooks.changed();
      }
    });
    contents.on('dom-ready', () => {
      if (this.stored.zoom) contents.setZoomLevel(this.stored.zoom);
    });
    contents.on('did-fail-load', (_e, code, _description, url, isMainFrame) => {
      // -3 means another navigation replaced this one, which is not a failure.
      if (!isMainFrame || code === -3) return;
      this.failedLoad = true;
      this.retryLater(url, true);
    });
    contents.on('render-process-gone', (_e, details) => {
      if (details.reason !== 'clean-exit') this.retryLater(contents.getURL());
    });
    contents.on('page-title-updated', (_e, title) => {
      this.title = title;
      // The title reads "Inbox (3) - you@gmail.com - Gmail". A subject can hold an
      // address too, so take the last one.
      const email = this.onGmail() ? title.match(EMAIL)?.at(-1) : undefined;
      if (email && email !== this.stored.email) {
        this.stored.email = email;
        store.save();
      }
      this.hooks.changed();
    });
    contents.on('zoom-changed', (_e, direction) => this.zoomBy(direction === 'in' ? 0.5 : -0.5));
    contents.on('before-input-event', (event, input) => this.hooks.input(event, input, this));
  }

  /** Backs off from 1s up to 30s, so a PC that wakes up offline reconnects on its own. */
  private retryLater(url: string, showError = false): void {
    if (this.retryTimer) return;
    const delay = Math.min(30_000, 1_000 * 2 ** this.retries++);
    this.retryUrl = url;
    if (showError) {
      this.loadError = { retryAt: Date.now() + delay };
      this.hooks.changed();
    }
    this.retryTimer = setTimeout(() => this.retryNow(), delay);
  }

  /** Tries again at once, from the Retry now button or when the wait is over. */
  retryNow(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.webContents.isDestroyed()) return;
    if (this.loadError) {
      this.loadError = { retryAt: null };
      this.hooks.changed();
    }
    const target = parseUrl(this.retryUrl);
    this.load(target && isWebUrl(target) ? this.retryUrl : GMAIL_URL);
  }

  /** Tells the page's script to look at its colours again, as it has just moved somewhere. */
  private pageNavigated(): void {
    if (!this.webContents.isDestroyed()) this.webContents.send('account:navigated');
  }

  private updateSignedIn(url: string): void {
    const parsed = parseUrl(url);
    const signedIn = !!parsed && isGmail(parsed) && parsed.pathname.startsWith('/mail');
    if (signedIn === this.signedIn) return;
    this.signedIn = signedIn;
    if (signedIn) {
      this.flushCookies();
      this.hooks.signedIn(this);
    } else {
      this.unread = 0;
    }
    this.hooks.changed();
  }

  /** Remembers the Gmail view, minus any half-written email ("#inbox?compose=new" saves as "#inbox"). */
  private rememberUrl(raw: string): void {
    const url = parseUrl(raw);
    if (!url || !isGmail(url) || !url.pathname.startsWith('/mail/')) return;
    const clean = `${url.origin}${url.pathname}${url.hash.split('?')[0]}`;
    if (clean === this.stored.lastUrl) return;
    this.stored.lastUrl = clean;
    store.save();
  }

  private onGmail(): boolean {
    const current = parseUrl(this.webContents.getURL());
    return !!current && isGmail(current);
  }

  get onSignInPage(): boolean {
    const current = parseUrl(this.webContents.getURL());
    return !!current && isGoogleSignIn(current);
  }

  /** Writes the sign-in cookies to disk now instead of within the next 30 seconds. Resolves when done. */
  flushCookies(): Promise<void> {
    if (this.webContents.isDestroyed()) return Promise.resolve();
    return this.webContents.session.cookies.flushStore().catch(() => {});
  }

  setUnread(value: unknown): void {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 1_000_000) return;
    if (value === this.unread) return;
    const previous = this.unread;
    this.unread = value;
    this.hooks.unreadChanged(this, value, previous);
    this.hooks.changed();
  }

  /** Opens a Gmail link (a new-mail notification's email) in this tab. Anything else is ignored. */
  openLink(url: string): void {
    const target = parseUrl(url);
    if (target && isGmail(target)) this.load(target.toString());
  }

  applyProfile(profile: unknown): void {
    if (!profile || typeof profile !== 'object') return;
    const { email, name, avatar } = profile as Record<string, unknown>;
    let changed = false;
    if (typeof email === 'string' && email.length < 255 && new RegExp(`^${EMAIL.source}$`).test(email) && email !== this.stored.email) {
      this.stored.email = email;
      changed = true;
    }
    if (typeof name === 'string' && name.length <= 120 && name && name !== this.stored.name) {
      this.stored.name = name;
      changed = true;
    }
    const picture = typeof avatar === 'string' ? parseUrl(avatar) : null;
    if (picture && picture.protocol === 'https:' && picture.hostname.endsWith('.googleusercontent.com') && avatar !== this.stored.avatar) {
      this.stored.avatar = picture.toString();
      changed = true;
    }
    if (!changed) return;
    store.save();
    this.hooks.changed();
  }

  /**
   * Takes a solid colour as the preload sends it: #rrggbb, or rgb() or rgba() with an alpha of 1,
   * in any spacing. It is kept and handed to Electron as #rrggbb.
   */
  applySurface(color: unknown): void {
    const hex = typeof color === 'string' ? solidColour(color) : null;
    if (!hex || hex === this.surface) return;
    this.surface = hex;
    this.view.setBackgroundColor(hex);
    this.hooks.changed();
  }

  private shapeReported = false;

  /** Gmail's page doesn't look the way the unread reader expects. Logged once per account, with no content. */
  noteShape(problem: unknown): void {
    if (this.shapeReported || typeof problem !== 'string' || !SHAPE_PROBLEMS.has(problem)) return;
    this.shapeReported = true;
    log(`unread: Gmail's page looks different (${problem}), account ${this.id}`);
  }

  zoomBy(step: number): void {
    this.setZoom(this.webContents.getZoomLevel() + step);
  }

  setZoom(level: number): void {
    const clamped = Math.max(-3, Math.min(4, level));
    this.webContents.setZoomLevel(clamped);
    this.stored.zoom = clamped === 0 ? undefined : clamped;
    store.save();
  }

  /** Opens Gmail's own compose box over whatever is on screen. */
  compose(): void {
    this.webContents
      .executeJavaScript(`location.hash = (location.hash.split('?')[0] || '#inbox') + '?compose=new'`)
      .catch(() => {});
  }

  destroy(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (!this.webContents.isDestroyed()) this.webContents.close();
  }
}

export interface ManagerHooks {
  barHeight(): number;
  changed(): void;
  input(event: Electron.Event, input: Input, account: Account): void;
  openMailto(url: string, account: Account): void;
  /** Covers the page, runs swap() underneath, then uncovers it. */
  animate(color: string, swap: () => void): void;
  unreadChanged(account: Account, count: number, previous: number): void;
  signedIn(account: Account): void;
  /** The tab was closed and its page shut down. */
  unloaded(account: Account): void;
}

/**
 * All accounts the app knows about. Accounts with an open tab are loaded and keep running.
 * Closed ones keep their sign-in on disk and load again when reopened.
 */
export class AccountManager {
  private readonly loaded = new Map<string, Account>();
  private activeId: string | null = null;

  constructor(
    private readonly win: BrowserWindow,
    private readonly hooks: ManagerHooks,
  ) {}

  get active(): Account | undefined {
    return this.activeId ? this.loaded.get(this.activeId) : undefined;
  }

  /** Every account: pinned ones first, the rest in the order they were added. */
  ordered(): StoredAccount[] {
    const all = store.data.accounts;
    return [...all.filter((a) => a.pinned), ...all.filter((a) => !a.pinned)];
  }

  /** Accounts with an open tab, in tab order. */
  tabs(): Account[] {
    return this.ordered().flatMap((stored) => this.loaded.get(stored.id) ?? []);
  }

  loadedAccounts(): Account[] {
    return [...this.loaded.values()];
  }

  find(id: string): Account | undefined {
    return this.loaded.get(id);
  }

  storedFor(id: string): StoredAccount | undefined {
    return store.data.accounts.find((a) => a.id === id);
  }

  fromWebContents(contents: WebContents): Account | undefined {
    for (const account of this.loaded.values()) {
      if (!account.webContents.isDestroyed() && account.webContents.id === contents.id) return account;
    }
    return undefined;
  }

  totalUnread(): number {
    let sum = 0;
    for (const account of this.loaded.values()) sum += account.unread;
    return sum;
  }

  restore(): void {
    if (store.data.accounts.length === 0) store.data.accounts.push({ id: newId(), open: true });
    for (const stored of this.ordered()) if (stored.open !== false) this.load(stored);
    const saved = store.data.activeId;
    const target = saved && this.loaded.has(saved) ? saved : this.tabs()[0]?.id;
    if (target) this.switchTo(target);
    else this.hooks.changed();
  }

  add(): void {
    const stored: StoredAccount = { id: newId(), open: true };
    store.data.accounts.push(stored);
    store.save();
    this.load(stored);
    this.switchTo(stored.id, true);
  }

  /** Opens the account's tab if it was closed, then shows it. */
  open(id: string, animate = false): void {
    const stored = this.storedFor(id);
    if (!stored) return;
    if (!this.loaded.has(id)) {
      stored.open = true;
      store.save();
      this.load(stored);
    }
    this.switchTo(id, animate);
  }

  /** Closes the tab. The account stays signed in and listed, ready to open again. */
  close(id: string): void {
    const stored = this.storedFor(id);
    if (!stored) return;
    // An account that never signed in has nothing worth keeping.
    if (!stored.email) {
      void this.remove(id);
      return;
    }
    stored.open = false;
    // Like a browser: a closed pinned tab comes back unpinned and has to be pinned again.
    stored.pinned = undefined;
    store.save();
    this.dropTab(id);
  }

  /** Signs the account out of the app for good and forgets it. */
  async remove(id: string): Promise<void> {
    if (!this.storedFor(id)) return;
    this.dropTab(id);
    store.data.accounts = store.data.accounts.filter((a) => a.id !== id);
    if (store.data.activeId === id) store.data.activeId = undefined;
    store.save();
    this.hooks.changed();
    const ses = session.fromPartition(partitionFor(id));
    await ses.clearStorageData();
    await ses.clearCache();
  }

  pin(id: string, pinned: boolean): void {
    const stored = this.storedFor(id);
    if (!stored) return;
    stored.pinned = pinned || undefined;
    store.save();
    this.hooks.changed();
  }

  rename(id: string, label: string): void {
    const stored = this.storedFor(id);
    if (!stored) return;
    stored.label = label.trim().slice(0, 40) || undefined;
    store.save();
    this.hooks.changed();
  }

  /**
   * Shows an account. With animate, the page fades out and the new one fades in.
   * after() runs once the new account is on screen.
   */
  switchTo(id: string, animate = false, after?: () => void): void {
    const next = this.loaded.get(id);
    if (!next) {
      after?.();
      return;
    }
    const previous = this.active;
    this.activeId = id;
    if (store.data.activeId !== id) {
      store.data.activeId = id;
      store.save();
    }
    this.hooks.changed();

    const swap = () => {
      this.applyVisibility();
      after?.();
    };
    if (!animate || !previous || previous === next || !this.win.isVisible() || this.win.isMinimized()) {
      swap();
      return;
    }
    // Let the new page draw underneath the old one first, so the fade reveals a finished frame.
    this.win.contentView.addChildView(previous.view);
    next.view.setVisible(true);
    this.hooks.animate(previous.surface ?? DEFAULT_SURFACE, swap);
  }

  switchToIndex(index: number): void {
    const account = this.tabs()[index];
    if (account) this.switchTo(account.id, true);
  }

  layout(): void {
    const [width, height] = this.win.getContentSize();
    const top = this.hooks.barHeight();
    for (const account of this.loaded.values()) {
      account.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
    }
  }

  /** Takes the tab away, moving to the next tab first if it was the one on screen. */
  private dropTab(id: string): void {
    const account = this.loaded.get(id);
    if (!account) {
      this.hooks.changed();
      return;
    }
    if (this.activeId === id) {
      const next = this.neighbour(id);
      if (next) {
        this.switchTo(next.id, true, () => this.unload(account));
        return;
      }
      this.activeId = null;
    }
    this.unload(account);
  }

  /** The tab to the right, or to the left when it was the last one. */
  private neighbour(id: string): Account | undefined {
    const tabs = this.tabs();
    const index = tabs.findIndex((a) => a.id === id);
    return tabs[index + 1] ?? (index > 0 ? tabs[index - 1] : undefined);
  }

  /** Shows the active account and hides the rest. */
  private applyVisibility(): void {
    const active = this.active;
    active?.view.setVisible(true);
    for (const account of this.loaded.values()) if (account !== active) account.view.setVisible(false);
    if (active && this.win.isVisible()) active.webContents.focus();
  }

  private load(stored: StoredAccount): Account {
    const account = new Account(stored, { ...this.hooks, window: () => this.win });
    this.loaded.set(stored.id, account);
    account.view.setVisible(false);
    this.win.contentView.addChildView(account.view);
    this.layout();
    return account;
  }

  private unload(account: Account): void {
    if (this.loaded.get(account.id) !== account) return;
    // A quick click can bring a closing tab back on screen before its fade ends. Move off it.
    if (this.activeId === account.id) {
      const next = this.neighbour(account.id);
      if (next) this.switchTo(next.id);
      else this.activeId = null;
    }
    this.loaded.delete(account.id);
    this.win.contentView.removeChildView(account.view);
    account.destroy();
    this.hooks.unloaded(account);
    this.hooks.changed();
  }
}

function newId(): string {
  return randomUUID().replace(/-/g, '').slice(0, 12);
}
