// Decides which URLs stay inside the app and which go to the default browser.

export const GMAIL_URL = 'https://mail.google.com/mail/u/0/';

/** Google's sign-in page, coming back to Gmail afterwards. */
export const SIGN_IN_URL = `https://accounts.google.com/ServiceLogin?service=mail&continue=${encodeURIComponent(GMAIL_URL)}`;

/** The Gmail sales page Google sometimes shows a signed-out visitor instead of sign-in. */
export function isGmailMarketing(url: URL): boolean {
  return (
    (url.hostname === 'workspace.google.com' && url.pathname.includes('/gmail')) ||
    (url.hostname === 'www.google.com' && url.pathname.includes('/gmail/about'))
  );
}

export function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function isWebUrl(url: URL): boolean {
  return url.protocol === 'https:' || url.protocol === 'http:';
}

export function isGmail(url: URL): boolean {
  return url.protocol === 'https:' && url.hostname === 'mail.google.com';
}

/** Hosts that Google's sign-in flow passes through, country domains included. */
export function isGoogleSignIn(url: URL): boolean {
  if (url.protocol !== 'https:') return false;
  const host = url.hostname;
  return (
    /^accounts\.google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host) ||
    host === 'accounts.youtube.com' ||
    host === 'gds.google.com' ||
    (host === 'www.google.com' && url.pathname.startsWith('/accounts'))
  );
}

/** Any https page on google.com or a subdomain. Used for permission checks. */
export function isGoogleOrigin(raw: string): boolean {
  const url = parseUrl(raw);
  if (!url || url.protocol !== 'https:') return false;
  return url.hostname === 'google.com' || url.hostname.endsWith('.google.com');
}

/** Gmail sends link clicks through https://www.google.com/url?q=<target>. Returns the real target. */
export function unwrapGoogleRedirect(url: URL): string | null {
  if (!/^(www\.)?google\.[a-z.]+$/.test(url.hostname) || url.pathname !== '/url') return null;
  const target = parseUrl(url.searchParams.get('q') ?? url.searchParams.get('url') ?? '');
  return target && isWebUrl(target) ? target.toString() : null;
}

/** The URL to hand to the default browser, or null if it should not leave the app at all. */
export function externalTarget(raw: string): string | null {
  const url = parseUrl(raw);
  if (!url) return null;
  return unwrapGoogleRedirect(url) ?? (isWebUrl(url) ? url.toString() : null);
}
