// Renders the SVG sources in assets/ into the PNGs the app and the installer use.
// Run with `npm run icons` after changing an SVG. The output is committed.
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const render = (svg, size) =>
  new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();

const read = (name) => readFileSync(`assets/${name}.svg`, 'utf8');

mkdirSync('assets/icons', { recursive: true });
mkdirSync('build', { recursive: true });

const app = read('icon');
for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
  writeFileSync(`assets/icons/app-${size}.png`, render(app, size));
}
writeFileSync('build/icon.png', render(app, 512));

// Tray sizes for 100%, 125%, 150% and 200% display scaling. Electron finds the
// @Nx files on its own when the app loads tray.png.
const traySizes = { '': 16, '@1.25x': 20, '@1.5x': 24, '@2x': 32 };
for (const name of ['tray', 'tray-unread']) {
  const svg = read(name);
  for (const [suffix, size] of Object.entries(traySizes)) {
    writeFileSync(`assets/icons/${name}${suffix}.png`, render(svg, size));
  }
}

console.log('Icons written to assets/icons and build/icon.png');
