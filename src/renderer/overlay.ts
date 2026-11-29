// The app's own panels, drawn over Gmail: accounts and settings, menus, confirmations,
// the quick account list under the + button, and the fade between accounts.
(() => {
  const api = window.letterboxOverlay;
  const cover = byId<HTMLDivElement>('cover');
  const scrim = byId<HTMLDivElement>('scrim');
  const manager = byId<HTMLElement>('manager');
  const menu = byId<HTMLDivElement>('menu');
  const dialog = byId<HTMLDivElement>('dialog');
  const MANAGER_WIDTH = 368;
  const SWITCHER_WIDTH = 320;
  /** How long the pointer can stray from the quick list before it closes. */
  const LEAVE_GRACE_MS = 120;

  type Page = 'accounts' | 'notifications' | 'quiet';

  let state: UiState | null = null;
  /** Quiet hours changed on the page, in case it redraws before the app sends them back. */
  const quietDrafts = new Map<string, QuietHours>();
  let managerAnchor: Point = { x: 6, y: 40 };
  let managerOpen = false;
  let managerKey = '';
  let page: Page = 'accounts';
  let pageMotion: 'forward' | 'back' | null = null;
  let menuFor: string | null = null;
  let dialogOpen = false;
  let dialogCancel: (() => void) | null = null;
  let renamingId: string | null = null;
  let switcherOpen = false;
  let switcherRect: Rect | null = null;
  let switcherKey = '';
  let leaveTimer = 0;
  // A switch flips at once when clicked. Redraws wait until its slide has finished.
  let holdUntil = 0;
  let heldRender = 0;

  // The quick list and a stand-in for the + button underneath it. The overlay covers the
  // bar while the list is open, so the stand-in keeps the button looking hovered.
  const hotspot = el('button', 'hotspot');
  hotspot.type = 'button';
  hotspot.hidden = true;
  hotspot.title = 'Add another account';
  hotspot.setAttribute('aria-label', 'Add another account');
  hotspot.innerHTML = lbIcon('plus');
  hotspot.addEventListener('click', () => {
    closeSwitcher();
    api.act({ type: 'add' });
  });
  const switcher = el('div', 'popover switcher');
  switcher.id = 'switcher';
  switcher.hidden = true;
  switcher.setAttribute('role', 'menu');
  switcher.setAttribute('aria-label', 'Accounts');
  document.body.append(hotspot, switcher);

  api.onState((next) => {
    state = next;
    document.documentElement.dataset.mode = next.theme;
    redraw();
  });

  api.onCommand((command) => {
    switch (command.kind) {
      case 'manager':
        openManager(command.anchor);
        break;
      case 'switcher':
        openSwitcher(command.rect);
        break;
      case 'menu':
        openMenu(command.id, command.anchor);
        break;
      case 'confirm-close':
        confirmClose(command.id);
        break;
      case 'confirm-remove':
        confirmRemove(command.id);
        break;
      case 'cover':
        coverPage(command.color, command.top);
        break;
      case 'reveal':
        revealPage();
        break;
    }
  });

  // A click outside a panel closes it, like a popover on a Mac.
  document.addEventListener('pointerdown', (event) => {
    if (dialogOpen) return;
    const target = event.target as Element;
    if (switcherOpen && !switcher.contains(target) && !hotspot.contains(target)) closeSwitcher();
    if (menuFor && !menu.contains(target)) {
      closeMenu();
      if (!manager.contains(target)) closeManager();
      return;
    }
    if (managerOpen && !manager.contains(target)) closeManager();
  });

  // The quick list stays while the pointer is on the + button, the list, or the gap between
  // them, and closes a moment after it leaves.
  document.addEventListener('pointermove', (event) => {
    if (!switcherOpen) return;
    if (insideSwitcherZone(event.clientX, event.clientY)) cancelLeave();
    else armLeave();
  });
  document.documentElement.addEventListener('pointerleave', () => {
    if (switcherOpen) armLeave();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (dialogOpen) dialogCancel?.();
    else if (menuFor) closeMenu();
    else if (switcherOpen) closeSwitcher();
    else closeManager();
  });

  // Switching to another app closes panels, but not a question that still needs an answer.
  window.addEventListener('blur', () => {
    if (!dialogOpen) closeAll();
  });

  api.ready();

  // ---- Small helpers -------------------------------------------------------------

  function icon(name: string, className = 'icon'): HTMLSpanElement {
    const span = el('span', className);
    span.innerHTML = lbIcon(name);
    return span;
  }

  function accountFor(id: string): UiAccount | undefined {
    return state?.accounts.find((a) => a.id === id);
  }

  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

  function show(layer: HTMLElement): void {
    layer.hidden = false;
    layer.classList.remove('closing');
    void layer.offsetWidth;
    layer.classList.add('open');
  }

  function hide(layer: HTMLElement, done?: () => void): void {
    if (layer.hidden) {
      done?.();
      return;
    }
    layer.classList.remove('open');
    layer.classList.add('closing');
    const finish = () => {
      // It may have been opened again while it was closing.
      if (layer.classList.contains('closing')) {
        layer.hidden = true;
        layer.classList.remove('closing');
      }
      done?.();
    };
    if (lbReducedMotion.matches) finish();
    else void lbAfterTransition(layer, 240).then(finish);
  }

  /** Tells the app when nothing is left on screen, so the overlay can step aside. */
  function settle(): void {
    if (!managerOpen && !menuFor && !dialogOpen && !switcherOpen) api.idle();
  }

  function closeAll(): void {
    closeMenu();
    closeManager();
    closeSwitcher();
  }

  /** A switch knob, the same in every row that has one. */
  function knob(on: boolean): HTMLSpanElement {
    return el('span', on ? 'switch on' : 'switch');
  }

  /** A switch on its own at the end of a row. It flips at once, then tells the app. */
  function switchButton(on: boolean, label: string, onChange: (on: boolean) => void): HTMLButtonElement {
    const button = el('button', 'switch-button');
    button.type = 'button';
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-checked', String(on));
    button.setAttribute('aria-label', label);
    const switchKnob = knob(on);
    button.append(switchKnob);
    button.addEventListener('click', () => {
      const next = !switchKnob.classList.contains('on');
      holdRedraws();
      switchKnob.classList.toggle('on', next);
      button.setAttribute('aria-checked', String(next));
      onChange(next);
    });
    return button;
  }

  function holdRedraws(): void {
    holdUntil = performance.now() + 380;
  }

  function redraw(): void {
    const wait = holdUntil - performance.now();
    if (wait > 0) {
      clearTimeout(heldRender);
      heldRender = window.setTimeout(redraw, wait);
      return;
    }
    if (managerOpen && !renamingId) renderManager();
    if (switcherOpen) renderSwitcher();
  }

  // ---- The fade between accounts --------------------------------------------------

  function fade(to: number, ms: number, easing: string, done: () => void): void {
    if (ms === 0 || lbReducedMotion.matches) {
      cover.style.transition = 'none';
      cover.style.opacity = String(to);
      done();
      return;
    }
    cover.style.transition = `opacity ${ms}ms ${easing}`;
    cover.style.opacity = String(to);
    void lbAfterTransition(cover, ms + 60).then(done);
  }

  function coverPage(color: string, top: number): void {
    cover.style.transition = 'none';
    cover.style.top = `${top}px`;
    cover.style.backgroundColor = color;
    cover.style.opacity = '0';
    void cover.offsetWidth;
    // Out quickly, in slowly: the Material "fade through" for switching between places.
    fade(1, 110, 'cubic-bezier(0.3, 0, 0.8, 0.15)', () => api.covered());
  }

  function revealPage(): void {
    fade(0, 240, 'cubic-bezier(0.05, 0.7, 0.1, 1)', () => api.revealed());
  }

  // ---- What every account row ends with ---------------------------------------------

  /**
   * What every row ends with: the unread count, Closed tag or Open hint at the far right
   * edge, with a check beside it for the account on screen. The counts line up in one column.
   */
  function trailing(account: UiAccount, where: 'manager' | 'switcher'): HTMLElement {
    const count = el('span', 'count');
    if (account.id === state?.activeId) count.append(icon('check', 'check-slot'));
    if (account.open && account.unread > 0) count.append(el('span', 'badge', account.unread > 999 ? '999+' : String(account.unread)));
    else if (!account.open) count.append(where === 'manager' ? el('span', 'tag', 'Closed') : el('span', 'hint', 'Open'));
    return count;
  }

  function nameLine(account: UiAccount): HTMLSpanElement {
    const name = el('span', 'name');
    if (account.pinned) name.append(icon('pin', 'pin-mark'));
    name.append(el('span', 'text marquee', account.label));
    return name;
  }

  // ---- Accounts panel -------------------------------------------------------------

  function openManager(anchor: Point): void {
    closeSwitcher();
    managerAnchor = anchor;
    managerOpen = true;
    managerKey = '';
    page = 'accounts';
    pageMotion = null;
    quietDrafts.clear();
    renderManager();
    manager.style.left = `${clamp(anchor.x, 8, innerWidth - MANAGER_WIDTH - 8)}px`;
    manager.style.top = `${anchor.y + 4}px`;
    manager.style.maxHeight = `${Math.max(200, innerHeight - anchor.y - 16)}px`;
    show(manager);
  }

  function closeManager(): void {
    if (!managerOpen) return;
    managerOpen = false;
    renamingId = null;
    hide(manager, settle);
  }

  /** Slides from the accounts page to a settings page, or back. */
  function goTo(next: Page): void {
    if (page === next) return;
    closeMenu();
    pageMotion = next === 'accounts' ? 'back' : 'forward';
    page = next;
    managerKey = '';
    quietDrafts.clear();
    renderManager();
  }

  /** The top of a settings page: a back button and the title. */
  function pageHead(title: string): HTMLElement {
    const head = el('div', 'page-head');
    const back = el('button', 'back');
    back.type = 'button';
    back.title = 'Back';
    back.setAttribute('aria-label', 'Back to accounts');
    back.innerHTML = lbIcon('back');
    back.addEventListener('click', () => goTo('accounts'));
    head.append(back, el('div', 'manager-title', title));
    return head;
  }

  /**
   * What the open page draws from. The quiet hours page leaves out unread counts and its own
   * settings, so new mail or a saved time never redraws it while you type a time.
   */
  function pageKey(s: UiState): string {
    if (page !== 'quiet') return JSON.stringify([page, s.accounts, s.activeId, s.settings, s.theme]);
    const accounts = s.accounts.map((a) => [a.id, a.label, a.email, a.avatar, a.pinned]);
    return JSON.stringify([page, accounts, s.settings.notifications]);
  }

  function renderManager(): void {
    if (!state) return;
    // The app sends state on every Gmail title change. Only redraw when the panel would differ.
    const key = pageKey(state);
    if (key === managerKey) return;
    managerKey = key;

    const content = el('div', 'page');
    const pages: Record<Page, () => HTMLElement[]> = { accounts: accountsPage, notifications: notificationsPage, quiet: quietPage };
    content.append(...pages[page]());
    const motion = pageMotion;
    pageMotion = null;
    if (motion) content.classList.add(motion === 'forward' ? 'page-forward' : 'page-back');

    const before = manager.hidden ? 0 : manager.offsetHeight;
    manager.replaceChildren(content);
    lbMarquee(manager);
    if (motion) resizeSmoothly(before);
    if (menuFor) manager.querySelector(`.row[data-id="${menuFor}"]`)?.classList.add('menu-open');
  }

  /** The panel grows or shrinks to the new page instead of jumping. */
  function resizeSmoothly(from: number): void {
    if (lbReducedMotion.matches || !from) return;
    const to = manager.offsetHeight;
    if (Math.abs(to - from) < 2) return;
    manager.style.height = `${from}px`;
    void manager.offsetHeight;
    manager.style.transition = 'height 340ms var(--ease)';
    manager.style.height = `${to}px`;
    void lbAfterTransition(manager, 420, 'height').then(() => {
      manager.style.height = '';
      manager.style.transition = '';
    });
  }

  function accountsPage(): HTMLElement[] {
    const accounts = (state as UiState).accounts;
    const open = accounts.filter((a) => a.open).length;
    const closed = accounts.length - open;
    const head = el('div', 'manager-head');
    head.append(el('div', 'manager-title', 'Accounts'), el('div', 'manager-count', closed ? `${open} open · ${closed} closed` : `${open} open`));

    const rows = el('div', 'rows');
    const glide = el('div', 'glide');
    rows.append(glide, ...accounts.map(accountRow));
    lbGlide(rows, '.row', glide);

    const add = el('button', 'add-row');
    add.type = 'button';
    add.append(icon('plus', 'plus'), el('span', '', 'Add another account'));
    add.addEventListener('click', () => {
      closeManager();
      api.act({ type: 'add' });
    });

    return [head, rows, add, el('div', 'sep'), ...settingRows()];
  }

  function subtitle(account: UiAccount): string {
    if (!account.email) return 'Not signed in yet';
    if (account.needsSignIn) return 'Needs you to sign in again';
    if (account.label !== account.email) return account.email;
    if (!account.open) return 'Tab closed, still signed in';
    return account.name ?? 'Signed in';
  }

  function accountRow(account: UiAccount): HTMLElement {
    const row = el('div', 'row');
    row.dataset.id = account.id;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.classList.toggle('active', account.id === state?.activeId);
    row.classList.toggle('closed', !account.open);

    const avatar = el('span', 'avatar');
    lbFillAvatar(avatar, account);
    const who = el('span', 'who');
    who.append(nameLine(account), el('span', 'sub', subtitle(account)));

    const more = el('button', 'more');
    more.type = 'button';
    more.title = 'More';
    more.setAttribute('aria-label', `More for ${account.label}`);
    more.innerHTML = lbIcon('more', 18);
    more.addEventListener('click', (event) => {
      event.stopPropagation();
      const r = more.getBoundingClientRect();
      openMenu(account.id, { x: r.right, y: r.bottom + 4 }, true);
    });

    row.append(avatar, who, trailing(account, 'manager'), more);
    row.addEventListener('click', () => {
      if (renamingId !== account.id) choose(account);
    });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && renamingId !== account.id) choose(account);
    });
    row.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openMenu(account.id, { x: event.clientX, y: event.clientY });
    });
    return row;
  }

  function choose(account: UiAccount): void {
    closeAll();
    api.act({ type: 'open', id: account.id });
  }

  function settingRows(): HTMLElement[] {
    const settings = (state as UiState).settings;

    // Theme: a segmented control whose thumb slides to the picked option.
    const theme = el('div', 'setting static');
    const segmented = el('div', 'segmented');
    segmented.setAttribute('role', 'radiogroup');
    segmented.setAttribute('aria-label', 'Theme');
    const thumb = el('span', 'thumb');
    const choices: [ThemeChoice, string][] = [
      ['amoled', 'AMOLED'],
      ['dark', 'Dark'],
      ['light', 'Light'],
    ];
    const placeThumb = (target: HTMLElement, animate: boolean) => {
      if (!animate) thumb.style.transition = 'none';
      thumb.style.transform = `translateX(${target.offsetLeft}px)`;
      thumb.style.width = `${target.offsetWidth}px`;
      if (!animate) {
        void thumb.offsetWidth;
        thumb.style.transition = '';
      }
    };
    const options = choices.map(([value, label]) => {
      const option = el('button', '', label);
      option.type = 'button';
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', String(state?.theme === value));
      option.addEventListener('click', () => {
        if (option.getAttribute('aria-checked') === 'true') return;
        holdRedraws();
        for (const other of options) other.setAttribute('aria-checked', String(other === option));
        placeThumb(option, true);
        api.act({ type: 'theme', theme: value });
      });
      return option;
    });
    segmented.append(thumb, ...options);
    theme.append(icon('theme'), el('span', 'grow', 'Theme'), segmented);
    requestAnimationFrame(() => placeThumb(options.find((o) => o.getAttribute('aria-checked') === 'true') ?? options[0], false));

    const notifications = el('button', 'setting');
    notifications.type = 'button';
    notifications.append(icon('bell'), el('span', 'grow', 'Notifications'), el('span', 'value', settings.notifications ? 'On' : 'Off'), icon('chevron'));
    notifications.addEventListener('click', () => goTo('notifications'));

    const quietCount = (state as UiState).accounts.filter((a) => a.email && a.quiet.on).length;
    const quiet = el('button', 'setting');
    quiet.type = 'button';
    quiet.append(
      icon('moon'),
      el('span', 'grow', 'Quiet hours'),
      el('span', 'value', quietCount ? `${quietCount} ${quietCount === 1 ? 'account' : 'accounts'}` : 'Off'),
      icon('chevron'),
    );
    quiet.addEventListener('click', () => goTo('quiet'));

    const login = el('button', 'setting');
    login.type = 'button';
    login.setAttribute('role', 'switch');
    login.setAttribute('aria-checked', String(settings.startAtLogin));
    const loginKnob = knob(settings.startAtLogin);
    login.append(icon('bolt'), el('span', 'grow', 'Start with Windows'), loginKnob);
    if (!settings.installed) {
      login.setAttribute('aria-disabled', 'true');
      login.title = 'Available in the installed app';
    }
    login.addEventListener('click', () => {
      if (!settings.installed) return;
      const next = !loginKnob.classList.contains('on');
      holdRedraws();
      loginKnob.classList.toggle('on', next);
      login.setAttribute('aria-checked', String(next));
      api.act({ type: 'start-at-login', enabled: next });
    });

    const rows: HTMLElement[] = [theme, notifications, quiet, login];
    if (settings.installed) {
      const links = el('button', 'setting');
      links.type = 'button';
      links.append(icon('mail'), el('span', 'grow', 'Use for email links'), icon('chevron'));
      links.addEventListener('click', () => {
        closeAll();
        api.act({ type: 'email-app' });
      });
      rows.push(links);
    }

    const quit = el('button', 'setting');
    quit.type = 'button';
    quit.append(icon('power'), el('span', 'grow', 'Quit Letterbox'));
    quit.addEventListener('click', () => api.act({ type: 'quit' }));
    rows.push(el('div', 'sep'), quit);
    return rows;
  }

  // ---- Notifications page ---------------------------------------------------------

  function soundName(id: string): string {
    if (id === 'none') return 'None';
    return state?.settings.sounds.find((sound) => sound.id === id)?.name ?? 'Chime';
  }

  function notificationsPage(): HTMLElement[] {
    const settings = (state as UiState).settings;

    const list = el('div', 'sound-list');
    list.classList.toggle('muted', !settings.notifications);

    const master = el('button', 'setting master');
    master.type = 'button';
    master.setAttribute('role', 'switch');
    master.setAttribute('aria-checked', String(settings.notifications));
    const masterKnob = knob(settings.notifications);
    master.append(icon('bell'), el('span', 'grow', 'New mail notifications'), masterKnob);
    master.addEventListener('click', () => {
      const next = !masterKnob.classList.contains('on');
      holdRedraws();
      masterKnob.classList.toggle('on', next);
      master.setAttribute('aria-checked', String(next));
      list.classList.toggle('muted', !next);
      api.act({ type: 'notifications', enabled: next });
    });
    const help = el('p', 'help', "Pop-ups with your own sound for each account. Gmail's own pop-ups are muted while this is on.");

    const accounts = (state as UiState).accounts.filter((a) => a.email);
    if (accounts.length) list.append(...accounts.map(soundRow));
    else list.append(el('p', 'help', 'Sign in to an account to choose its sound.'));

    const add = el('button', 'setting');
    add.type = 'button';
    add.append(icon('plus'), el('span', 'grow', 'Add a sound'));
    add.addEventListener('click', () => api.act({ type: 'add-sound' }));

    const folder = el('button', 'setting');
    folder.type = 'button';
    folder.append(icon('folder'), el('span', 'grow', 'Open sounds folder'));
    folder.addEventListener('click', () => api.act({ type: 'open-sounds' }));

    return [pageHead('Notifications'), master, help, el('div', 'sep'), el('div', 'section-label', 'Sound for each account'), list, el('div', 'sep'), add, folder];
  }

  function soundRow(account: UiAccount): HTMLElement {
    const row = el('div', 'sound-row');
    row.dataset.id = account.id;
    row.classList.toggle('off', !account.notify);

    const avatar = el('span', 'avatar');
    lbFillAvatar(avatar, account);
    const who = el('span', 'who');
    who.append(nameLine(account));
    if (account.email && account.label !== account.email) who.append(el('span', 'sub', account.email));

    const pick = el('button', 'sound-pick');
    pick.type = 'button';
    pick.title = 'Sound for this account';
    pick.setAttribute('aria-haspopup', 'menu');
    pick.append(el('span', 'sound-name', soundName(account.sound)), icon('down', 'caret'));
    pick.addEventListener('click', (event) => {
      event.stopPropagation();
      const r = pick.getBoundingClientRect();
      openSoundMenu(account.id, { x: r.right, y: r.bottom + 4 });
    });

    const toggle = switchButton(account.notify, `Notifications for ${account.label}`, (on) => {
      row.classList.toggle('off', !on);
      api.act({ type: 'account-notify', id: account.id, enabled: on });
    });

    row.append(avatar, who, pick, toggle);
    return row;
  }

  function openSoundMenu(accountId: string, anchor: Point): void {
    const account = accountFor(accountId);
    if (!account || !state) return;
    const item = (sound: UiSound): HTMLButtonElement => {
      const chosen = sound.id === account.sound;
      const button = el('button', 'menu-item');
      button.type = 'button';
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', String(chosen));
      const mark = el('span', 'mark');
      if (chosen) mark.innerHTML = lbIcon('check');
      button.append(mark, el('span', '', sound.name));
      button.addEventListener('click', () => {
        closeMenu();
        // The app plays the sound as a preview once it is saved.
        api.act({ type: 'account-sound', id: accountId, sound: sound.id });
      });
      return button;
    };
    const builtIn = state.settings.sounds.filter((sound) => sound.id.startsWith('builtin:'));
    const own = state.settings.sounds.filter((sound) => !sound.id.startsWith('builtin:'));
    const items: HTMLElement[] = builtIn.map(item);
    if (own.length) items.push(el('div', 'menu-sep'), ...own.map(item));
    items.push(el('div', 'menu-sep'), item({ id: 'none', name: 'None' }));
    showMenu(`sound:${accountId}`, items, anchor, true);
  }

  // ---- Quiet hours page -------------------------------------------------------------

  function quietPage(): HTMLElement[] {
    const settings = (state as UiState).settings;
    const help = el(
      'p',
      'help',
      settings.notifications
        ? 'No pop-ups or sounds from an account during its quiet hours. Its mail still comes in.'
        : 'New mail notifications are off, so nothing pops up anyway.',
    );
    const list = el('div', 'quiet-list');
    list.classList.toggle('muted', !settings.notifications);
    const accounts = (state as UiState).accounts.filter((a) => a.email);
    if (accounts.length) list.append(...accounts.map(quietRow));
    else list.append(el('p', 'help', 'Sign in to an account to give it quiet hours.'));
    return [pageHead('Quiet hours'), help, list];
  }

  /** One account's quiet hours. Switching them on opens up the times below. */
  function quietRow(account: UiAccount): HTMLElement {
    const quiet = { ...(quietDrafts.get(account.id) ?? account.quiet) };
    const save = () => {
      quietDrafts.set(account.id, { ...quiet });
      api.act({ type: 'account-quiet', id: account.id, quiet: { ...quiet } });
    };

    const row = el('div', 'quiet-row');
    row.dataset.id = account.id;
    row.classList.toggle('on', quiet.on);

    const avatar = el('span', 'avatar');
    lbFillAvatar(avatar, account);
    const who = el('span', 'who');
    who.append(nameLine(account));
    if (account.email && account.label !== account.email) who.append(el('span', 'sub', account.email));

    const detail = el('div', 'quiet-detail');
    // Folded away while off, so Tab skips the times too.
    detail.inert = !quiet.on;
    const toggle = switchButton(quiet.on, `Quiet hours for ${account.label}`, (on) => {
      quiet.on = on;
      row.classList.toggle('on', on);
      detail.inert = !on;
      save();
    });
    const head = el('div', 'quiet-head');
    head.append(avatar, who, toggle);

    const times = el('div', 'quiet-times');
    times.append(
      el('span', '', 'From'),
      timeField(quiet.from, `Quiet hours for ${account.label} start at`, (time) => {
        quiet.from = time;
        save();
      }),
      el('span', '', 'to'),
      timeField(quiet.to, `Quiet hours for ${account.label} end at`, (time) => {
        quiet.to = time;
        save();
      }),
    );

    const weekends = el('button', 'quiet-chip');
    weekends.type = 'button';
    weekends.setAttribute('role', 'checkbox');
    weekends.setAttribute('aria-checked', String(quiet.weekends));
    weekends.title = 'Quiet all day on Saturday and Sunday';
    weekends.append(icon('check', 'tick'), el('span', '', 'All weekend'));
    weekends.addEventListener('click', () => {
      quiet.weekends = !quiet.weekends;
      weekends.setAttribute('aria-checked', String(quiet.weekends));
      save();
    });

    const inner = el('div', 'quiet-inner');
    inner.append(times, weekends);
    detail.append(inner);
    row.append(head, detail);
    return row;
  }

  /** A time box that saves each whole time as soon as it's picked or typed. */
  function timeField(value: string, label: string, onChange: (time: string) => void): HTMLInputElement {
    const input = el('input', 'time');
    input.type = 'time';
    input.required = true;
    input.value = value;
    input.setAttribute('aria-label', label);
    let saved = value;
    input.addEventListener('change', () => {
      if (!input.value || input.value === saved) return;
      saved = input.value;
      onChange(saved);
    });
    // A half-cleared box goes back to the last whole time.
    input.addEventListener('blur', () => {
      if (!input.value) input.value = saved;
    });
    return input;
  }

  // ---- Quick list under the + button ------------------------------------------------

  function openSwitcher(rect: Rect): void {
    if (!state) return;
    closeMenu();
    closeManager();
    cancelLeave();
    switcherOpen = true;
    switcherRect = rect;
    switcherKey = '';
    renderSwitcher();

    hotspot.style.left = `${rect.x}px`;
    hotspot.style.top = `${rect.y}px`;
    hotspot.style.width = `${rect.width}px`;
    hotspot.style.height = `${rect.height}px`;
    hotspot.hidden = false;

    const left = clamp(rect.x, 8, innerWidth - SWITCHER_WIDTH - 8);
    const top = rect.y + rect.height + 4;
    switcher.style.left = `${left}px`;
    switcher.style.top = `${top}px`;
    switcher.style.maxHeight = `${Math.max(160, innerHeight - top - 12)}px`;
    // Grow out of the + button.
    switcher.style.transformOrigin = `${Math.round(rect.x + rect.width / 2 - left)}px top`;
    show(switcher);
  }

  function closeSwitcher(): void {
    if (!switcherOpen) return;
    switcherOpen = false;
    cancelLeave();
    hide(switcher, () => {
      if (!switcherOpen) hotspot.hidden = true;
      settle();
    });
  }

  function renderSwitcher(): void {
    if (!state) return;
    const key = JSON.stringify([state.accounts, state.activeId, state.theme]);
    if (key === switcherKey) return;
    switcherKey = key;

    // Open tabs first, in tab order, then the closed accounts.
    const ordered = [...state.accounts.filter((a) => a.open), ...state.accounts.filter((a) => !a.open)];
    const rows = el('div', 'rows');
    const glide = el('div', 'glide');
    rows.append(glide, ...ordered.map(switcherRow));
    lbGlide(rows, '.row', glide);

    const add = el('button', 'add-row');
    add.type = 'button';
    add.append(icon('plus', 'plus'), el('span', '', 'Add another account'));
    add.addEventListener('click', () => {
      closeSwitcher();
      api.act({ type: 'add' });
    });
    switcher.replaceChildren(rows, el('div', 'sep'), add);
    lbMarquee(switcher);
  }

  function switcherRow(account: UiAccount): HTMLElement {
    const row = el('div', 'row');
    row.dataset.id = account.id;
    row.tabIndex = 0;
    row.setAttribute('role', 'menuitem');
    row.classList.toggle('active', account.id === state?.activeId);
    row.classList.toggle('closed', !account.open);

    const avatar = el('span', 'avatar');
    lbFillAvatar(avatar, account);
    const who = el('span', 'who');
    who.append(nameLine(account));
    row.append(avatar, who, trailing(account, 'switcher'));

    const pick = () => {
      closeSwitcher();
      api.act({ type: 'open', id: account.id });
    };
    row.addEventListener('click', pick);
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') pick();
    });
    return row;
  }

  function insideSwitcherZone(x: number, y: number): boolean {
    const within = (r: { x: number; y: number; width: number; height: number }, pad: number) =>
      x >= r.x - pad && x <= r.x + r.width + pad && y >= r.y - pad && y <= r.y + r.height + pad;
    const list = switcher.getBoundingClientRect();
    if (within(list, 2)) return true;
    if (!switcherRect) return false;
    if (within(switcherRect, 2)) return true;
    // The gap between the button and the top of the list.
    return x >= switcherRect.x - 2 && x <= switcherRect.x + switcherRect.width + 2 && y >= switcherRect.y && y <= list.top + 2;
  }

  function armLeave(): void {
    if (leaveTimer) return;
    leaveTimer = window.setTimeout(() => {
      leaveTimer = 0;
      closeSwitcher();
    }, LEAVE_GRACE_MS);
  }

  function cancelLeave(): void {
    clearTimeout(leaveTimer);
    leaveTimer = 0;
  }

  // ---- Rename ---------------------------------------------------------------------

  function startRename(id: string): void {
    if (!managerOpen) openManager(managerAnchor);
    else if (page !== 'accounts') goTo('accounts');
    const row = manager.querySelector<HTMLElement>(`.row[data-id="${id}"]`);
    const text = row?.querySelector('.name .text');
    const account = accountFor(id);
    if (!row || !text || !account) return;
    renamingId = id;

    const input = el('input', 'rename');
    input.value = account.label;
    input.placeholder = account.email ?? 'Account name';
    input.maxLength = 40;
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Account name');
    text.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      renamingId = null;
      if (save) api.act({ type: 'rename', id, label: input.value });
      managerKey = '';
      if (managerOpen) renderManager();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (event) => event.stopPropagation());
  }

  // ---- Menus ----------------------------------------------------------------------

  function menuItem(iconName: string, label: string, onPick: () => void, danger = false): HTMLButtonElement {
    const item = el('button', danger ? 'menu-item danger' : 'menu-item');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.innerHTML = lbIcon(iconName);
    item.append(el('span', '', label));
    item.addEventListener('click', onPick);
    return item;
  }

  /** Shows the shared menu card with these items, kept on screen. */
  function showMenu(owner: string, items: HTMLElement[], anchor: Point, alignRight: boolean): void {
    menuFor = owner;
    menu.replaceChildren(...items);
    // Measure before placing.
    menu.hidden = false;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const left = clamp(alignRight ? anchor.x - width : anchor.x, 8, innerWidth - width - 8);
    const top = anchor.y + height + 8 > innerHeight ? Math.max(8, anchor.y - height - 4) : anchor.y;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.transformOrigin = `${alignRight ? 'right' : 'left'} top`;
    show(menu);
  }

  function openMenu(id: string, anchor: Point, alignRight = false): void {
    const account = accountFor(id);
    if (!account) return;
    manager.querySelectorAll('.row.menu-open').forEach((row) => row.classList.remove('menu-open'));
    manager.querySelector(`.row[data-id="${id}"]`)?.classList.add('menu-open');

    const items: (HTMLElement | null)[] = [
      account.id !== state?.activeId
        ? menuItem('open', account.open ? 'Switch to this account' : 'Open tab', () => {
            closeAll();
            api.act({ type: 'open', id });
          })
        : null,
      account.open
        ? menuItem(account.pinned ? 'unpin' : 'pin', account.pinned ? 'Unpin tab' : 'Pin tab', () => {
            closeMenu();
            api.act({ type: 'pin', id, pinned: !account.pinned });
          })
        : null,
      menuItem('edit', 'Rename', () => {
        closeMenu();
        startRename(id);
      }),
      account.open
        ? menuItem('reload', 'Reload', () => {
            closeAll();
            api.act({ type: 'reload', id });
          })
        : null,
      account.open
        ? menuItem('close', 'Close tab', () => {
            closeAll();
            api.act({ type: 'close', id });
          })
        : null,
      el('div', 'menu-sep'),
      menuItem(
        'logout',
        account.email ? 'Sign out and remove' : 'Remove',
        () => {
          closeAll();
          api.act({ type: 'remove', id });
        },
        true,
      ),
    ];
    showMenu(
      id,
      items.filter((item): item is HTMLElement => item !== null),
      anchor,
      alignRight,
    );
  }

  function closeMenu(): void {
    if (!menuFor) return;
    menuFor = null;
    manager.querySelectorAll('.row.menu-open').forEach((row) => row.classList.remove('menu-open'));
    hide(menu, settle);
  }

  // ---- Confirmations --------------------------------------------------------------

  function openDialog(options: { title: string; body: string; confirm: string; danger?: boolean; onConfirm: () => void }): void {
    closeAll();
    dialogOpen = true;
    const cancel = el('button', 'button quiet', 'Cancel');
    cancel.type = 'button';
    const confirm = el('button', options.danger ? 'button danger' : 'button primary', options.confirm);
    confirm.type = 'button';
    const actions = el('div', 'actions');
    actions.append(cancel, confirm);
    dialog.replaceChildren(el('h2', '', options.title), el('p', '', options.body), actions);

    const close = () => {
      if (!dialogOpen) return;
      dialogOpen = false;
      dialogCancel = null;
      hide(scrim);
      hide(dialog, settle);
    };
    dialogCancel = close;
    cancel.addEventListener('click', close);
    confirm.addEventListener('click', () => {
      options.onConfirm();
      close();
    });
    show(scrim);
    show(dialog);
    // Focus the card, not a button, so no focus ring shows until the keyboard is used.
    dialog.tabIndex = -1;
    dialog.focus({ preventScroll: true });
  }

  function confirmClose(id: string): void {
    const account = accountFor(id);
    if (!account) return;
    openDialog({
      title: 'Close this pinned tab?',
      body: `You stay signed in to ${account.email ?? account.label}. The tab loses its pin, and new mail alerts stop until you open it again.`,
      confirm: 'Close tab',
      onConfirm: () => api.act({ type: 'close', id, confirmed: true }),
    });
  }

  function confirmRemove(id: string): void {
    const account = accountFor(id);
    if (!account) return;
    openDialog({
      title: `Sign out of ${account.email ?? account.label}?`,
      body: 'This removes the account from Letterbox and signs it out here. Your mail stays safe in Gmail.',
      confirm: 'Sign out',
      danger: true,
      onConfirm: () => api.act({ type: 'remove', id, confirmed: true }),
    });
  }
})();
