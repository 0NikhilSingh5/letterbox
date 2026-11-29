// Copies the pages' HTML, CSS, font and icon next to the compiled JavaScript.
import { cpSync, mkdirSync } from 'node:fs';

const font = 'node_modules/@fontsource/google-sans';
mkdirSync('dist/renderer/fonts', { recursive: true });

for (const file of ['bar.html', 'overlay.html', 'common.css', 'bar.css', 'overlay.css']) {
  cpSync(`src/renderer/${file}`, `dist/renderer/${file}`);
}
cpSync('assets/icons/app-128.png', 'dist/renderer/icon.png');
for (const weight of [400, 500]) {
  const name = `google-sans-latin-${weight}-normal.woff2`;
  cpSync(`${font}/files/${name}`, `dist/renderer/fonts/${name}`);
}
cpSync(`${font}/LICENSE`, 'dist/renderer/fonts/OFL.txt');
