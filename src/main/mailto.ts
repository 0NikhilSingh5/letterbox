import { app } from 'electron';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { store } from './store';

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

/**
 * Lists the app under Settings > Default apps so it can open mailto: links.
 * Only for the installed app, and only when its location changed since last time.
 */
export function registerMailtoHandler(): void {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const exe = process.execPath;
  if (store.data.mailtoRegisteredFor === exe) return;

  const quote = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const reg = [
    'Windows Registry Editor Version 5.00',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\Letterbox.mailto]',
    '@="Letterbox email link"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\Letterbox.mailto\\DefaultIcon]',
    `@="${quote(`${exe},0`)}"`,
    '',
    '[HKEY_CURRENT_USER\\Software\\Classes\\Letterbox.mailto\\shell\\open\\command]',
    `@="${quote(`"${exe}" "%1"`)}"`,
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\Mail\\Letterbox]',
    '@="Letterbox"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\Mail\\Letterbox\\Capabilities]',
    '"ApplicationName"="Letterbox"',
    '"ApplicationDescription"="Gmail on your desktop"',
    '',
    '[HKEY_CURRENT_USER\\Software\\Clients\\Mail\\Letterbox\\Capabilities\\URLAssociations]',
    '"mailto"="Letterbox.mailto"',
    '',
    '[HKEY_CURRENT_USER\\Software\\RegisteredApplications]',
    `"Letterbox"="${quote('Software\\Clients\\Mail\\Letterbox\\Capabilities')}"`,
    '',
  ].join('\r\n');

  const file = path.join(os.tmpdir(), `letterbox-mailto-${process.pid}.reg`);
  fs.writeFileSync(file, `﻿${reg}`, 'utf16le');
  execFile('reg', ['import', file], (error) => {
    fs.rm(file, { force: true }, () => {});
    if (error) {
      console.error('Could not register as an email app:', error);
      return;
    }
    store.data.mailtoRegisteredFor = exe;
    store.save();
  });
}
