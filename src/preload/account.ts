// Runs alongside every Gmail page. Nothing is exposed to the page itself.
import { contextBridge, ipcRenderer } from 'electron';

const CHANNEL = '__letterbox';
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/**
 * Runs in the page's own world. Gmail's notifications stay exactly as Gmail makes them.
 * This only listens for clicks, so the app can come to the front on the right account.
 * It is copied into the page as text, so it can't use anything from outside itself.
 */
function hookNotifications(channel: string): void {
  const Native = window.Notification;
  if (typeof Native !== 'function' || Object.prototype.hasOwnProperty.call(Native, '__letterbox')) return;
  class LetterboxNotification extends Native {
    constructor(title: string, options?: NotificationOptions) {
      super(title, options);
      this.addEventListener('click', () => {
        // A Chat frame hands the click up to Gmail's page, which is the only one that listens.
        if (window.top && window.top !== window) window.top.postMessage({ [channel]: 'notification-click' }, 'https://mail.google.com');
        else window.postMessage({ [channel]: 'notification-click' }, '*');
      });
    }
  }
  Object.defineProperty(LetterboxNotification, 'permission', { get: () => Native.permission });
  Object.defineProperty(LetterboxNotification, 'requestPermission', { value: Native.requestPermission.bind(Native) });
  Object.defineProperty(LetterboxNotification, '__letterbox', { value: true });
  Object.defineProperty(window, 'Notification', { value: LetterboxNotification, writable: true, configurable: true });
}

// Only Gmail and the Chat panel inside it get the hook. Google's sign-in pages are left
// exactly as they are, because changed browser functions are what its bot checks look for.
if (location.hostname === 'mail.google.com' || location.hostname === 'chat.google.com') {
  try {
    contextBridge.executeInMainWorld({ func: hookNotifications, args: [CHANNEL] });
  } catch {
    // Without the hook, clicking one of Gmail's own pop-ups just doesn't bring the app forward.
  }
}

// Frames get this script too (Chat's needs the hook above), but only the top page talks to the app.
if (window.top === window) {
  window.addEventListener('message', (event) => {
    if (event.origin !== 'https://mail.google.com' && event.origin !== 'https://chat.google.com') return;
    const data: unknown = event.data;
    if (data && typeof data === 'object' && (data as Record<string, unknown>)[CHANNEL] === 'notification-click') {
      ipcRenderer.send('account:notification-click');
    }
  });
}

// ---------------------------------------------------------------------------
// Everything below reads the top-level page only.

function firstNumber(text: string): number | null {
  const match = text.match(/\d[\d.,\s  ]*/);
  if (!match) return null;
  const value = parseInt(match[0].replace(/\D/g, ''), 10);
  return Number.isFinite(value) ? value : null;
}

interface UnreadReading {
  /** The count from the Inbox link in the side bar, if the link was found with a readable number. */
  link: number | null;
  linkFound: boolean;
  /** The count in the tab title. Only the inbox list's title carries it. */
  title: number | null;
}

function readUnreadSources(): UnreadReading {
  const link = document.querySelector('[role="navigation"] a[href$="#inbox"]');
  let fromLink: number | null = null;
  if (link) {
    fromLink = firstNumber(link.getAttribute('aria-label') ?? '') ?? firstNumber(link.getAttribute('title') ?? '');
    if (fromLink === null) {
      // The number can also sit in its own element beside the link.
      const row = link.closest('[data-tooltip]') ?? link.parentElement?.parentElement;
      const count = row
        ? [...row.querySelectorAll('div, span')].find((el) => el.children.length === 0 && /^\d[\d.,\s]*$/.test(el.textContent?.trim() ?? ''))
        : undefined;
      fromLink = count ? firstNumber(count.textContent ?? '') : null;
    }
  }
  // While the inbox list is open the tab title reads "Inbox (3) - you@gmail.com - Gmail".
  let fromTitle: number | null = null;
  if (/^(#inbox)?$/.test(location.hash)) {
    const match = document.title.match(/^[^-(]+\((\d[\d.,\s]*)\)\s-\s/);
    fromTitle = match ? firstNumber(match[1]) : null;
  }
  return { link: fromLink, linkFound: !!link, title: fromTitle };
}

/**
 * The inbox unread count, the same number Gmail shows next to "Inbox". The side bar link and
 * the tab title can each be wrong or missing, so the one that shows unread mail wins.
 * A link with no number at all means nothing is unread.
 */
function readUnread(): number | null {
  const { link, linkFound, title } = readUnreadSources();
  const found = [link, title].filter((n): n is number => n !== null);
  const nonZero = found.find((n) => n > 0);
  if (nonZero !== undefined) return nonZero;
  if (found.length) return 0;
  return linkFound ? 0 : null;
}

/** What went wrong with the page, if it doesn't look the way this code expects. Never any content. */
function pageShape(): string | null {
  if (!/^\/mail\//.test(location.pathname) || !/^Inbox\b/.test(document.title) || !/^(#inbox)?$/.test(location.hash)) return null;
  const { link, linkFound, title } = readUnreadSources();
  if (!linkFound) return 'no-inbox-link';
  if (link === null && title) return 'no-number-in-link';
  if (link !== null && title !== null && link !== title) return 'link-and-title-differ';
  return null;
}

/** Name, address and photo from the account button at the top right of Gmail. */
function readProfile(): { email: string | null; name: string | null; avatar: string | null } {
  const button = document.querySelector('a[href*="accounts.google.com/SignOutOptions"]');
  const label = button?.getAttribute('aria-label') ?? '';
  const email = label.match(EMAIL)?.[0] ?? document.title.match(EMAIL)?.at(-1) ?? null;
  // The label reads "Google Account: Your Name (you@gmail.com)".
  const name = label.includes(':') ? label.slice(label.indexOf(':') + 1).split('(')[0].trim() || null : null;
  const src = button?.querySelector('img')?.src ?? null;
  const avatar = src ? src.replace(/=s\d+(-[a-z0-9]+)*$/i, '=s96-c') : null;
  return { email, name, avatar };
}

const COLOR = /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*(?:[,/]\s*(?:1(?:\.0+)?|100%)\s*)?\)$/;

/** "rgb(246, 248, 252)", "rgb(246 248 252)" or the same with an alpha of 1, as #f6f8fc. Anything see-through is null. */
function solidHex(color: string): string | null {
  const m = color.match(COLOR);
  if (!m) return null;
  const parts = [m[1], m[2], m[3]].map(Number);
  if (parts.some((n) => n > 255)) return null;
  return '#' + parts.map((n) => n.toString(16).padStart(2, '0')).join('');
}

/** The solid colour behind the top of the page, so the app's bar can match it. */
function readSurface(): string | null {
  const start = document.elementFromPoint(Math.floor(window.innerWidth / 2), 2);
  for (let node: Element | null = start; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.backgroundImage !== 'none' && !style.backgroundImage.startsWith('linear-gradient')) return null;
    const hex = solidHex(style.backgroundColor);
    if (hex) return hex;
  }
  return null;
}

if (window.top === window) {
  let unread: number | null = null;
  let profile = '';
  let surface = '';
  let lastTitle: string | null = null;
  let reported = false;
  let timers: number[] = [];

  // With a message open, Gmail's title is the subject and doesn't change when mail arrives.
  // So the Inbox row is watched directly. The row can be replaced, so it is found again
  // on every read, and a slow check backs this up.
  let row: Element | null = null;
  const rowWatcher = new MutationObserver(() => readCount());
  const watchRow = () => {
    const link = document.querySelector('[role="navigation"] a[href$="#inbox"]');
    const next = link ? (link.closest('[data-tooltip]') ?? link.parentElement?.parentElement ?? link) : null;
    if (next === row && row?.isConnected) return;
    rowWatcher.disconnect();
    row = next;
    if (row) rowWatcher.observe(row, { attributes: true, characterData: true, childList: true, subtree: true });
  };

  const readCount = () => {
    if (location.hostname !== 'mail.google.com') return;
    watchRow();
    const count = readUnread();
    if (count !== null && count !== unread) {
      unread = count;
      ipcRenderer.send('account:unread', count);
    }
  };

  const readProfileNow = () => {
    if (location.hostname !== 'mail.google.com') return;
    const next = readProfile();
    const key = JSON.stringify(next);
    if (next.email && key !== profile) {
      profile = key;
      ipcRenderer.send('account:profile', next);
    }
  };

  const readColour = () => {
    const color = readSurface();
    if (color && color !== surface) {
      surface = color;
      ipcRenderer.send('account:surface', color);
    }
  };

  const checkShape = () => {
    if (reported || location.hostname !== 'mail.google.com') return;
    const problem = pageShape();
    if (!problem) return;
    reported = true;
    ipcRenderer.send('account:shape', problem);
  };

  /**
   * Gmail draws its page well after the document loads, so a new page is read a few times
   * while it settles. After that nothing runs until the title changes, the page is
   * navigated or it comes back on screen.
   */
  let wantAll = false;
  const settle = (all: boolean) => {
    // A navigation must not cancel the first full read of a page that is still loading.
    wantAll ||= all;
    for (const id of timers) window.clearTimeout(id);
    timers = [0, 400, 1500, 4000].map((delay) =>
      window.setTimeout(() => {
        readColour();
        if (wantAll) {
          readCount();
          readProfileNow();
        }
        if (delay === 4000) {
          wantAll = false;
          checkShape();
        }
      }, delay),
    );
  };

  const onTitle = () => {
    if (document.title === lastTitle) return;
    lastTitle = document.title;
    // Gmail changes the title the moment mail arrives, so this is the fast path for the count.
    readCount();
    readProfileNow();
  };

  const watch = () => {
    lastTitle = document.title;
    settle(true);
    // The title element can be replaced, so watch the whole head.
    new MutationObserver(onTitle).observe(document.head, { childList: true, characterData: true, subtree: true });
    // An account that was in the background reports its colour the moment it comes on screen.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') settle(false);
    });
    // The safety net: the count only, no colour and no profile.
    window.setInterval(readCount, 15_000);
    // The app tells this page when it navigated: a new page, or Gmail moving between views.
    ipcRenderer.on('account:navigated', () => settle(false));
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
}
