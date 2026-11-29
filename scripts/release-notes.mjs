// Prints the GitHub release notes for one version: its section of CHANGELOG.md plus how to
// install. Used by the release workflow. Usage: node scripts/release-notes.mjs v0.2.0
import { readFileSync } from 'node:fs';

const version = (process.argv[2] ?? '').replace(/^v/, '');
const lines = readFileSync('CHANGELOG.md', 'utf8').split(/\r?\n/);
const start = lines.findIndex((line) => line === `## ${version}` || line.startsWith(`## ${version} `));
const end = start === -1 ? -1 : lines.findIndex((line, i) => i > start && line.startsWith('## '));
const changes = start === -1 ? '' : lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();

console.log(
  [
    changes,
    `**Download** \`Letterbox-Setup-${version}.exe\` below. It installs for your Windows user in a few seconds, no admin rights needed. Windows may say the app is unrecognised because it isn't code-signed yet. Click **More info**, then **Run anyway**.`,
    'Already installed? Letterbox updates itself.',
  ]
    .filter(Boolean)
    .join('\n\n'),
);
