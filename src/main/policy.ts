import { BrowserWindow, shell, WebContents } from 'electron';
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

  contents.on('did-create-window', (child) => applyWebPolicy(child.webContents, hooks));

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
