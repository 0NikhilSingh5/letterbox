import { BrowserWindow, Input, shell, WebContents } from 'electron';
import { appIconPath } from './assets';
import { showContextMenu } from './context-menu';
import { externalTarget, isGmail, isGoogleSignIn, parseUrl, unwrapGoogleRedirect } from './links';

export interface PolicyHooks {
  openMailto(url: string): void;
}

/** Pages that stay inside the app. Everything else opens in the default browser. */
function staysInApp(url: URL): boolean {
  return !unwrapGoogleRedirect(url) && (isGmail(url) || isGoogleSignIn(url));
}

/**
 * Keys for a pop-up window (pop-out compose, print). They act on that window, not on the
 * account tab behind it.
 */
export function windowShortcuts(child: BrowserWindow): void {
  child.webContents.on('before-input-event', (event, input: Input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
    const ctrl = input.control && !input.alt && !input.meta;
    const contents = child.webContents;
    if (ctrl && !input.shift && key === 'w') child.close();
    else if ((ctrl && key === 'r') || key === 'F5') {
      if (input.shift) contents.reloadIgnoringCache();
      else contents.reload();
    } else if (ctrl && (key === '=' || key === '+')) contents.setZoomLevel(Math.min(4, contents.getZoomLevel() + 0.5));
    else if (ctrl && key === '-') contents.setZoomLevel(Math.max(-3, contents.getZoomLevel() - 0.5));
    else if (ctrl && key === '0') contents.setZoomLevel(0);
    else if (key === 'F11') child.setFullScreen(!child.isFullScreen());
    else return;
    event.preventDefault();
  });
}

/**
 * Link and pop-up rules for a Gmail page and every window it opens.
 * Gmail's own windows (pop-out compose, print, a thread in a new window) stay in the app
 * and share the account's session. Links in emails go to the default browser.
 */
export function applyWebPolicy(contents: WebContents, hooks: PolicyHooks): void {
  contents.setWindowOpenHandler(({ url }) => {
    const parsed = parseUrl(url);
    // Gmail pops out compose windows as about:blank and fills them in itself.
    if (parsed && (parsed.protocol === 'about:' || parsed.protocol === 'blob:' || staysInApp(parsed))) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: appIconPath(), backgroundColor: '#ffffff' },
      };
    }
    if (parsed?.protocol === 'mailto:') {
      hooks.openMailto(url);
      return { action: 'deny' };
    }
    const target = externalTarget(url);
    if (target) void shell.openExternal(target);
    return { action: 'deny' };
  });

  contents.on('did-create-window', (child) => {
    applyWebPolicy(child.webContents, hooks);
    windowShortcuts(child);
  });

  contents.on('will-navigate', (event, url) => {
    const parsed = parseUrl(url);
    if (!parsed) {
      event.preventDefault();
      return;
    }
    if (parsed.protocol === 'mailto:') {
      event.preventDefault();
      hooks.openMailto(url);
      return;
    }
    if (staysInApp(parsed)) return;

    const current = parseUrl(contents.getURL());
    const inGmail = !!current && (current.protocol === 'about:' || isGmail(current));
    // Outside Gmail the page is still signing in. Work accounts can sign in through
    // their company's own login page, so let those through.
    if (!inGmail && !unwrapGoogleRedirect(parsed)) return;

    event.preventDefault();
    const target = externalTarget(url);
    if (target) void shell.openExternal(target);

    // A pop-up that only existed to open this link has nothing left to show.
    const owner = BrowserWindow.fromWebContents(contents);
    if (current?.protocol === 'about:' && owner?.webContents === contents && !contents.navigationHistory.canGoBack()) {
      owner.close();
    }
  });

  contents.on('context-menu', (_event, params) => showContextMenu(contents, params));
}
