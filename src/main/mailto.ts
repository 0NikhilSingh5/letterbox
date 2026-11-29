export function findMailto(argv: string[]): string | null {
  return argv.find((arg) => /^mailto:/i.test(arg)) ?? null;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function splitOnce(value: string, separator: string): [string, string] {
  const i = value.indexOf(separator);
  return i === -1 ? [value, ''] : [value.slice(0, i), value.slice(i + 1)];
}

/** Turns a mailto: link into Gmail's compose-only page, with the fields filled in. */
export function composeUrl(mailto: string): string {
  const params = new URLSearchParams({ view: 'cm', fs: '1', tf: '1' });
  const [to, query] = splitOnce(mailto.replace(/^mailto:/i, ''), '?');
  const recipients = to ? [decode(to)] : [];

  // Split by hand: in mailto links a + is a literal plus, not a space.
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const [rawKey, rawValue] = splitOnce(pair, '=');
    const key = decode(rawKey).toLowerCase();
    const value = decode(rawValue);
    if (key === 'to') recipients.push(value);
    else if (key === 'subject') params.set('su', value);
    else if (key === 'body' || key === 'cc' || key === 'bcc') params.set(key, value);
  }
  if (recipients.length) params.set('to', recipients.join(','));
  return `https://mail.google.com/mail/u/0/?${params}`;
}
