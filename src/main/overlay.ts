import { BrowserWindow, WebContents, WebContentsView } from 'electron';
import * as path from 'node:path';

type Phase = 'covering' | 'revealing';

/**
 * A see-through layer over the whole window for the app's own UI: the accounts panel,
 * menus, confirmations, and the fade between accounts. It is hidden whenever none of
 * those is on screen, so it never gets in the way of Gmail.
 */
export class Overlay {
  readonly view: WebContentsView;
  private ready = false;
  private uiOpen = false;
  private pending: OverlayCommand | null = null;
  private transition: { phase: Phase; swap: () => void; timer: NodeJS.Timeout } | null = null;

  constructor(
    private readonly win: BrowserWindow,
    private readonly onHidden: () => void,
  ) {
    this.view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, '../preload/overlay.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        // This page is only ever hidden by the app. Throttling it would make a fade or a panel
        // stall the first time it opens after a while. Gmail's own pages keep throttling on.
        backgroundThrottling: false,
      },
    });
    this.view.setBackgroundColor('#00000000');
    this.view.setVisible(false);
    this.win.contentView.addChildView(this.view);
    this.layout();
    void this.view.webContents.loadFile(path.join(__dirname, '../renderer/overlay.html'));
  }

  get contents(): WebContents {
    return this.view.webContents;
  }

  get visible(): boolean {
    return this.uiOpen || this.transition !== null;
  }

  markReady(): void {
    this.ready = true;
    const command = this.pending;
    this.pending = null;
    if (command) this.show(command);
  }

  layout(): void {
    const [width, height] = this.win.getContentSize();
    this.view.setBounds({ x: 0, y: 0, width, height });
  }

  /** Opens the accounts panel, a menu or a confirmation. */
  show(command: OverlayCommand): void {
    if (!this.ready) {
      this.pending = command;
      return;
    }
    this.uiOpen = true;
    this.raise();
    this.contents.send('overlay:command', command);
    // The + list opens on hover, which shouldn't take typing focus away from Gmail.
    if (command.kind !== 'switcher') this.contents.focus();
  }

  /** The page reports that everything it showed is closed again. */
  idle(): void {
    this.uiOpen = false;
    this.hideIfDone();
  }

  /** Fades the page out to its own background colour, runs swap() underneath, then fades back in. */
  animate(color: string, top: number, swap: () => void): void {
    // A second switch during a fade just happens at once.
    if (!this.ready || this.transition) {
      swap();
      return;
    }
    this.transition = { phase: 'covering', swap, timer: setTimeout(() => this.covered(), 500) };
    this.raise();
    this.contents.send('overlay:command', { kind: 'cover', color, top } satisfies OverlayCommand);
  }

  covered(): void {
    const t = this.transition;
    if (!t || t.phase !== 'covering') return;
    clearTimeout(t.timer);
    t.swap();
    t.phase = 'revealing';
    t.timer = setTimeout(() => this.revealed(), 800);
    this.contents.send('overlay:command', { kind: 'reveal' } satisfies OverlayCommand);
  }

  revealed(): void {
    const t = this.transition;
    if (!t || t.phase !== 'revealing') return;
    clearTimeout(t.timer);
    this.transition = null;
    this.hideIfDone();
  }

  private raise(): void {
    this.layout();
    // Adding a view that is already there moves it to the top.
    this.win.contentView.addChildView(this.view);
    this.view.setVisible(true);
  }

  private hideIfDone(): void {
    if (this.visible) return;
    this.view.setVisible(false);
    this.onHidden();
  }
}
