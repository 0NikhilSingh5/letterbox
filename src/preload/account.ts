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

/** The inbox unread count, the same number Gmail shows next to "Inbox". */
function readUnread(): number | null {
  const link = document.querySelector('[role="navigation"] a[href$="#inbox"]');
  if (link) {
    const fromLink = firstNumber(link.getAttribute('aria-label') ?? '') ?? firstNumber(link.getAttribute('title') ?? '');
    if (fromLink !== null) return fromLink;
    // The number can also sit in its own element beside the link.
    const row = link.closest('[data-tooltip]') ?? link.parentElement?.parentElement;
    const count = row
      ? [...row.querySelectorAll('div, span')].find((el) => el.children.length === 0 && /^\d[\d.,\s]*$/.test(el.textContent?.trim() ?? ''))
      : undefined;
    return count ? firstNumber(count.textContent ?? '') : 0;
  }
  // Fallback: while the inbox list is open the tab title reads "Inbox (3) - you@gmail.com - Gmail".
  if (!/^(#inbox)?$/.test(location.hash)) return null;
  const match = document.title.match(/^[^-(]+\((\d[\d.,\s]*)\)\s-\s/);
  return match ? firstNumber(match[1]) : null;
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

/** The solid colour behind the top of the page, so the app's bar can match it. */
function readSurface(): string | null {
  const start = document.elementFromPoint(Math.floor(window.innerWidth / 2), 2);
  for (let node: Element | null = start; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.backgroundImage !== 'none' && !style.backgroundImage.startsWith('linear-gradient')) return null;
    const color = style.backgroundColor;
    if (/^rgb\(/.test(color) || /^rgba\(.*,\s*1\)$/.test(color)) return color;
  }
  return null;
}

if (window.top === window) {
  let unread: number | null = null;
  let profile = '';
  let surface = '';

  const tick = () => {
    if (location.hostname === 'mail.google.com') {
      const count = readUnread();
      if (count !== null && count !== unread) {
        unread = count;
        ipcRenderer.send('account:unread', count);
      }
      const next = readProfile();
      const key = JSON.stringify(next);
      if (next.email && key !== profile) {
        profile = key;
        ipcRenderer.send('account:profile', next);
      }
    }
    const color = readSurface();
    if (color && color !== surface) {
      surface = color;
      ipcRenderer.send('account:surface', color);
    }
  };

  const watch = () => {
    tick();
    // Gmail updates the title the moment mail arrives, so watch it for a fast count.
    const title = document.querySelector('title');
    if (title) new MutationObserver(tick).observe(title, { childList: true, characterData: true, subtree: true });
    // An account that was in the background reports its colour the moment it comes on screen.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') tick();
    });
    setInterval(tick, 2000);
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
}
