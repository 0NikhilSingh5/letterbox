import { Notification } from 'electron';
import type { Account } from './accounts';
import { appIconPath } from './assets';
import { log } from './log';
import { DEFAULT_SOUND } from './sounds';
import { store } from './store';

/** One unread email from Gmail's feed. */
export interface FeedEntry {
  id: string;
  subject: string;
  snippet: string;
  sender: string;
  senderEmail: string;
  link: string;
  issued: number;
}

// Gmail's unread feed: the Primary tab first, the whole inbox as a fallback.
const PRIMARY_FEED = '/mail/u/0/feed/atom/%5Esmartlabel_personal';
const INBOX_FEED = '/mail/u/0/feed/atom';
/** The preload's own JavaScript world, so the check never runs inside Gmail's code. */
const PRELOAD_WORLD = 999;
const POLL_MS = 2 * 60_000;
const MAX_SEEN = 500;
const MAX_TOASTS = 3;

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, code: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    if (code[0] !== '#') return named[code.toLowerCase()] ?? match;
    const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : match;
  });
}

const escapeXml = (text: string) =>
  text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);

export function parseFeed(xml: string): FeedEntry[] {
  const entries: FeedEntry[] = [];
  for (const [, body] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const pick = (source: string, tag: string) => decodeXml(source.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1]?.trim() ?? '');
    const author = body.match(/<author>([\s\S]*?)<\/author>/)?.[1] ?? '';
    const id = pick(body, 'id');
    if (!id) continue;
    entries.push({
      id,
      subject: pick(body, 'title'),
      snippet: pick(body, 'summary'),
      sender: pick(author, 'name'),
      senderEmail: pick(author, 'email'),
      link: decodeXml(body.match(/<link[^>]*href="([^"]*)"/)?.[1] ?? ''),
      issued: Date.parse(pick(body, 'issued')) || 0,
    });
  }
  return entries;
}

interface WatchState {
  seen: Set<string>;
  primed: boolean;
  timer: NodeJS.Timeout | null;
  /** Mail Gmail has counted since the last check. */
  pending: number;
  checking: boolean;
}

export interface NotifierHooks {
  accounts(): Account[];
  label(account: Account): string;
  /** True when the window is in front and this account is the one on screen. */
  lookingAt(account: Account): boolean;
  open(account: Account, link: string): void;
  play(sound: string): void;
}

/**
 * The app's own new-mail pop-ups. Gmail's unread count rising is the signal, which comes
 * through Gmail's live connection within seconds. The feed then says what arrived.
 */
export class MailNotifier {
  private readonly watch = new Map<string, WatchState>();
  private readonly live = new Set<Notification>();

  constructor(private readonly hooks: NotifierHooks) {
    // A safety net in case a count change is ever missed.
    setInterval(() => {
      for (const account of hooks.accounts()) this.schedule(account, 0, 0);
    }, POLL_MS);
  }

  /** Called once an account reaches Gmail. Remembers what is already there, so only new mail pops up. */
  signedIn(account: Account): void {
    this.schedule(account, 0, 800);
  }

  unreadChanged(account: Account, count: number, previous: number): void {
    if (count > previous) this.schedule(account, count - previous, 1500);
  }

  forget(id: string): void {
    const state = this.watch.get(id);
    if (state?.timer) clearTimeout(state.timer);
    this.watch.delete(id);
  }

  private state(id: string): WatchState {
    let state = this.watch.get(id);
    if (!state) {
      state = { seen: new Set(), primed: false, timer: null, pending: 0, checking: false };
      this.watch.set(id, state);
    }
    return state;
  }

  private schedule(account: Account, newMail: number, delay: number): void {
    const state = this.state(account.id);
    state.pending += newMail;
    if (state.timer) clearTimeout(state.timer);
    // A short wait lets the feed catch up with Gmail's count.
    state.timer = setTimeout(() => {
      state.timer = null;
      void this.check(account);
    }, delay);
  }

  private async check(account: Account): Promise<void> {
    const state = this.state(account.id);
    if (state.checking || !account.signedIn || account.webContents.isDestroyed()) return;
    state.checking = true;
    const counted = state.pending;
    state.pending = 0;
    try {
      const primary = await this.fetchFeed(account, PRIMARY_FEED);
      if (!state.primed) {
        const inbox = await this.fetchFeed(account, INBOX_FEED);
        if (primary || inbox) {
          for (const entry of [...(primary ?? []), ...(inbox ?? [])]) state.seen.add(entry.id);
          state.primed = true;
        }
        log(`watching ${account.id}: primary feed ${primary ? `${primary.length} unread` : 'failed'}, inbox feed ${inbox ? `${inbox.length} unread` : 'failed'}`);
        return;
      }

      let fresh = (primary ?? []).filter((entry) => !state.seen.has(entry.id));
      let inbox: FeedEntry[] | null = null;
      if (fresh.length === 0 && counted > 0) {
        // Gmail counted new mail that the Primary feed doesn't show, for example with inbox
        // tabs switched off. Take the newest unread mail from the whole inbox instead.
        inbox = await this.fetchFeed(account, INBOX_FEED);
        fresh = (inbox ?? []).filter((entry) => !state.seen.has(entry.id)).slice(0, counted);
      }
      for (const entry of [...(primary ?? []), ...(inbox ?? [])]) state.seen.add(entry.id);
      if (state.seen.size > MAX_SEEN) state.seen = new Set([...state.seen].slice(-MAX_SEEN));
      if (fresh.length) this.announce(account, fresh.sort((a, b) => b.issued - a.issued));
    } finally {
      state.checking = false;
    }
  }

  private async fetchFeed(account: Account, feed: string): Promise<FeedEntry[] | null> {
    if (account.webContents.isDestroyed()) return null;
    try {
      const xml: unknown = await account.webContents.executeJavaScriptInIsolatedWorld(PRELOAD_WORLD, [
        {
          code: `fetch(${JSON.stringify(feed)}, { credentials: 'include', cache: 'no-store' }).then((r) => (r.ok ? r.text() : null)).catch(() => null)`,
        },
      ]);
      return typeof xml === 'string' && xml.includes('<feed') ? parseFeed(xml) : null;
    } catch {
      return null;
    }
  }

  private announce(account: Account, entries: FeedEntry[]): void {
    const off = store.data.appNotifications === false || account.stored.notify === false;
    // Like Gmail: no pop-up for the account you are already looking at.
    const onScreen = !off && this.hooks.lookingAt(account);
    log(`new mail for ${account.id}: ${entries.length}${off ? ', notifications off' : onScreen ? ', on screen so no pop-up' : ''}`);
    if (off || onScreen) return;
    const label = this.hooks.label(account);
    for (const entry of entries.slice(0, MAX_TOASTS)) this.toast(account, label, entry);
    if (entries.length > MAX_TOASTS) this.summary(account, label, entries.length - MAX_TOASTS);
    this.hooks.play(account.stored.sound ?? DEFAULT_SOUND);
  }

  private toast(account: Account, label: string, entry: FeedEntry): void {
    const sender = entry.sender || entry.senderEmail || 'New email';
    const subject = entry.subject || '(no subject)';
    this.show(
      sender,
      subject,
      [sender, subject, entry.snippet],
      label,
      () => this.hooks.open(account, entry.link),
    );
  }

  private summary(account: Account, label: string, more: number): void {
    const title = `${more} more new ${more === 1 ? 'email' : 'emails'}`;
    this.show(title, label, [title], label, () => this.hooks.open(account, ''));
  }

  /** A Windows notification with the account named underneath, and no sound of its own. */
  private show(title: string, body: string, lines: string[], account: string, onClick: () => void): void {
    if (!Notification.isSupported()) return;
    const text = lines
      .filter(Boolean)
      .map((line, i) => `<text${i < 2 ? ' hint-maxLines="1"' : ''}>${escapeXml(line)}</text>`)
      .join('');
    const toastXml =
      `<toast activationType="foreground"><visual><binding template="ToastGeneric">${text}` +
      `<text placement="attribution">${escapeXml(account)}</text></binding></visual><audio silent="true"/></toast>`;
    const notification = new Notification({ title, body, silent: true, icon: appIconPath(128), toastXml });
    this.live.add(notification);
    const release = () => this.live.delete(notification);
    notification.on('click', () => {
      release();
      onClick();
    });
    notification.on('close', release);
    notification.on('failed', release);
    notification.show();
  }
}
