// The top bar: the accounts button, one tab per open account, and the add button.
(() => {
  const api = window.letterbox;
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const tabsEl = byId<HTMLDivElement>('tabs');
  const indicator = byId<HTMLDivElement>('indicator');
  const glide = byId<HTMLDivElement>('glide');
  const manageButton = byId<HTMLButtonElement>('manage');
  const addButton = byId<HTMLButtonElement>('add');
  const empty = byId<HTMLElement>('empty');
  const emptyTitle = byId<HTMLElement>('empty-title');
  const emptyText = byId<HTMLElement>('empty-text');
  const emptyList = byId<HTMLDivElement>('empty-list');
  const emptyAdd = byId<HTMLButtonElement>('empty-add');
  const tabs = new Map<string, HTMLElement>();

  let state: UiState | null = null;
  let renamingId: string | null = null;
  let badgeTotal = -1;
  let painted = false;
  let indicatorFrame = 0;
  const pill = { x: 0, w: 0 };

  manageButton.innerHTML = lbIcon('sliders');
  addButton.innerHTML = lbIcon('plus');
  manageButton.addEventListener('click', () => {
    const r = manageButton.getBoundingClientRect();
    api.openManager({ x: r.left, y: r.bottom });
  });
  addButton.addEventListener('click', () => api.act({ type: 'add' }));
  emptyAdd.addEventListener('click', () => api.act({ type: 'add' }));

  // Resting on + drops down every account. A quick click still adds one.
  // After the list has shown, the pointer has to leave + before it can show again, or it
  // would pop straight back up when the list closes with the pointer still on +.
  let switcherTimer = 0;
  let switcherArmed = true;
  addButton.addEventListener('pointerenter', () => {
    window.clearTimeout(switcherTimer);
    if (!switcherArmed) return;
    switcherTimer = window.setTimeout(() => {
      switcherArmed = false;
      const r = addButton.getBoundingClientRect();
      api.openSwitcher({ x: r.left, y: r.top, width: r.width, height: r.height });
    }, 150);
  });
  addButton.addEventListener('pointerleave', () => {
    window.clearTimeout(switcherTimer);
    switcherArmed = true;
  });
  addButton.addEventListener('pointerdown', () => window.clearTimeout(switcherTimer));
  // The pointer can leave + while the list covers the bar, so re-arm on any move elsewhere.
  document.addEventListener('pointermove', (event) => {
    if (!addButton.contains(event.target as Node)) switcherArmed = true;
  });
  lbGlide(tabsEl, '.tab', glide);
  new ResizeObserver(() => placeIndicator(false)).observe(tabsEl);

  api.onState((next) => {
    state = next;
    render();
  });
  api.onSound((cue) => void playCue(cue));
  void document.fonts.load('500 13px "Google Sans"').finally(() => api.ready());

  function render(): void {
    if (!state) return;
    lbApplyTheme(state.theme);
    const open = state.accounts.filter((a) => a.open);
    const openIds = new Set(open.map((a) => a.id));

    for (const [id, tab] of tabs) {
      if (openIds.has(id)) continue;
      tabs.delete(id);
      leave(tab);
    }

    open.forEach((account, index) => {
      let tab = tabs.get(account.id);
      const isNew = !tab;
      if (!tab) {
        tab = createTab(account.id);
        tabs.set(account.id, tab);
        if (painted && !lbReducedMotion.matches) tab.classList.add('entering');
      }
      updateTab(tab, account, index);
      const placed = [...tabsEl.querySelectorAll<HTMLElement>('.tab:not(.leaving)')];
      if (placed[index] !== tab) tabsEl.insertBefore(tab, placed[index] ?? null);
      if (isNew && tab.classList.contains('entering')) {
        const entering = tab;
        void entering.offsetWidth;
        requestAnimationFrame(() => entering.classList.remove('entering'));
      }
    });

    renderEmpty(open.length === 0);
    placeIndicator(painted);
    painted = true;
    updateBadge(open.reduce((sum, a) => sum + a.unread, 0));
  }

  function createTab(id: string): HTMLElement {
    const tab = document.createElement('div');
    tab.className = 'tab';
    tab.dataset.id = id;
    tab.tabIndex = 0;
    tab.setAttribute('role', 'tab');

    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    const label = document.createElement('span');
    label.className = 'label';
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.hidden = true;
    const pin = document.createElement('span');
    pin.className = 'pin';
    pin.innerHTML = lbIcon('pin');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close';
    close.setAttribute('aria-label', 'Close tab');
    close.innerHTML = lbIcon('close');
    tab.append(avatar, label, badge, pin, close);

    tab.addEventListener('click', () => {
      if (renamingId !== id) api.switchTo(id);
    });
    tab.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && renamingId !== id) api.switchTo(id);
    });
    // Middle click closes, like a browser tab.
    tab.addEventListener('mousedown', (event) => {
      if (event.button === 1) event.preventDefault();
    });
    tab.addEventListener('auxclick', (event) => {
      if (event.button === 1) api.act({ type: 'close', id });
    });
    tab.addEventListener('dblclick', (event) => {
      if (!(event.target as Element).closest('.close')) startRename(id);
    });
    tab.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      api.openMenu(id, { x: event.clientX, y: event.clientY });
    });
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      api.act({ type: 'close', id });
    });
    close.addEventListener('dblclick', (event) => event.stopPropagation());
    return tab;
  }

  function updateTab(tab: HTMLElement, account: UiAccount, index: number): void {
    const active = account.id === state?.activeId;
    tab.classList.toggle('active', active);
    tab.classList.toggle('pinned', account.pinned);
    tab.setAttribute('aria-selected', String(active));
    const parts = [account.email ?? 'Not signed in yet'];
    if (account.unread) parts.push(`${account.unread} unread`);
    if (account.pinned) parts.push('pinned');
    tab.title = parts.join(' · ') + (index < 9 ? `  (Ctrl+${index + 1})` : '');

    lbFillAvatar(tab.querySelector('.avatar') as HTMLElement, account);
    const label = tab.querySelector('.label');
    if (label && renamingId !== account.id) label.textContent = account.label;
    const badge = tab.querySelector('.badge') as HTMLElement;
    badge.hidden = account.unread === 0;
    badge.textContent = account.unread > 999 ? '999+' : String(account.unread);
    tab.classList.toggle('has-badge', account.unread > 0);
    const close = tab.querySelector('.close') as HTMLElement;
    close.title = account.pinned ? 'Close pinned tab' : 'Close tab (Ctrl+W)';
  }

  function leave(tab: HTMLElement): void {
    if (lbReducedMotion.matches || !painted) {
      tab.remove();
      return;
    }
    tab.classList.add('leaving');
    let gone = false;
    const remove = () => {
      if (gone) return;
      gone = true;
      tab.remove();
    };
    tab.addEventListener('transitionend', (event) => {
      if (event.propertyName === 'max-width') remove();
    });
    setTimeout(remove, 450);
  }

  /**
   * Slides the selected pill to the active tab. It re-reads the tab's place every frame, so it
   * also follows tabs that are still growing in or shrinking away.
   */
  function placeIndicator(animate: boolean): void {
    cancelAnimationFrame(indicatorFrame);
    const active = state?.activeId ? tabs.get(state.activeId) : undefined;
    if (!active) {
      indicator.classList.remove('on');
      return;
    }
    const target = () => ({ x: active.offsetLeft, w: active.offsetWidth });
    const slide = animate && indicator.classList.contains('on') && !lbReducedMotion.matches;
    indicator.classList.add('on');
    const from = slide ? { ...pill } : target();
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 320);
      const ease = slide ? 1 - Math.pow(1 - t, 4) : 1;
      const to = target();
      pill.x = from.x + (to.x - from.x) * ease;
      pill.w = from.w + (to.w - from.w) * ease;
      indicator.style.transform = `translateX(${pill.x}px)`;
      indicator.style.width = `${pill.w}px`;
      if (now - start < 460) indicatorFrame = requestAnimationFrame(step);
    };
    step(start);
  }

  function renderEmpty(show: boolean): void {
    empty.hidden = !show;
    if (!show || !state) return;
    const closed = state.accounts.filter((a) => !a.open);
    emptyTitle.textContent = closed.length ? 'No tabs open' : 'Add your Gmail';
    emptyText.textContent = closed.length
      ? 'Closed accounts stay signed in. Open one to pick up where you left off.'
      : 'Sign in once and Letterbox keeps you signed in, with notifications for every account.';
    emptyList.replaceChildren(
      ...closed.map((account) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'empty-account';
        const avatar = document.createElement('span');
        avatar.className = 'avatar';
        lbFillAvatar(avatar, account);
        const name = document.createElement('span');
        name.className = 'empty-name';
        name.textContent = account.label;
        const go = document.createElement('span');
        go.className = 'empty-go';
        go.textContent = 'Open';
        button.append(avatar, name, go);
        button.addEventListener('click', () => api.act({ type: 'open', id: account.id }));
        return button;
      }),
    );
  }

  function startRename(id: string): void {
    const tab = tabs.get(id);
    const label = tab?.querySelector('.label');
    if (!tab || !label || renamingId) return;
    renamingId = id;

    const input = document.createElement('input');
    input.className = 'rename';
    input.value = label.textContent ?? '';
    input.maxLength = 40;
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Account name');
    label.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      renamingId = null;
      const account = state?.accounts.find((a) => a.id === id);
      const span = document.createElement('span');
      span.className = 'label';
      span.textContent = save ? input.value.trim() || account?.email || account?.label || '' : (account?.label ?? '');
      input.replaceWith(span);
      if (save) api.act({ type: 'rename', id, label: input.value });
      placeIndicator(true);
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (event) => event.stopPropagation());
    input.addEventListener('dblclick', (event) => event.stopPropagation());
  }

  /** Renders the red unread badge for the taskbar button at 1x and 2x. */
  function updateBadge(total: number): void {
    if (total === badgeTotal) return;
    badgeTotal = total;
    api.setBadge(total > 0 ? { x1: drawBadge(16, total), x2: drawBadge(32, total) } : null);
  }

  function drawBadge(size: number, count: number): string {
    const text = count > 99 ? '99+' : String(count);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const g = canvas.getContext('2d') as CanvasRenderingContext2D;
    g.fillStyle = '#d93025';
    g.beginPath();
    g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    const scale = text.length === 1 ? 0.68 : text.length === 2 ? 0.56 : 0.4;
    g.font = `500 ${Math.round(size * scale)}px "Google Sans", "Segoe UI", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, size / 2, size / 2 + size * 0.04);
    return canvas.toDataURL('image/png');
  }

  // ---- Notification sounds ----------------------------------------------------
  // This page is always loaded, even with the window hidden, so it plays every sound.

  let audio: AudioContext | null = null;
  let output: GainNode | null = null;
  const decoded = new Map<string, AudioBuffer>();

  /** One soft note: a quick fade in, then a smooth fade out, so there are no clicks. */
  function note(ctx: AudioContext, freq: number, at: number, duration: number, peak: number, type: OscillatorType = 'sine', attack = 0.012): void {
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain).connect(output as GainNode);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }

  /** The built-in sounds are made here, so no audio files ship with the app. */
  const BUILT_IN: Record<string, (ctx: AudioContext) => void> = {
    chime: (ctx) => {
      note(ctx, 880, 0, 0.45, 0.22);
      note(ctx, 1318.5, 0.11, 0.6, 0.2);
    },
    bubble: (ctx) => {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(380, t);
      osc.frequency.exponentialRampToValueAtTime(980, t + 0.09);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.26, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      osc.connect(gain).connect(output as GainNode);
      osc.start(t);
      osc.stop(t + 0.2);
    },
    bell: (ctx) => {
      note(ctx, 1046.5, 0, 1.2, 0.2, 'sine', 0.004);
      note(ctx, 2093, 0, 0.7, 0.07, 'sine', 0.004);
      note(ctx, 2888, 0, 0.45, 0.05, 'sine', 0.004);
    },
    ping: (ctx) => {
      note(ctx, 1568, 0, 0.28, 0.22, 'triangle', 0.005);
    },
    soft: (ctx) => {
      note(ctx, 523.25, 0, 0.7, 0.18, 'sine', 0.06);
      note(ctx, 659.25, 0.14, 0.8, 0.15, 'sine', 0.06);
    },
  };

  async function playCue(cue: SoundCue): Promise<void> {
    if (cue.id === 'none') return;
    if (!audio) {
      audio = new AudioContext();
      output = audio.createGain();
      output.gain.value = 0.9;
      output.connect(audio.destination);
    }
    const ctx = audio;
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});

    const builtIn = cue.id.startsWith('builtin:') ? BUILT_IN[cue.id.slice('builtin:'.length)] : undefined;
    if (builtIn) {
      builtIn(ctx);
      return;
    }

    let buffer = decoded.get(cue.id);
    if (!buffer && cue.bytes) {
      try {
        // Decoding takes over the buffer it is given, so hand it a copy.
        buffer = await ctx.decodeAudioData(cue.bytes.slice().buffer);
        decoded.set(cue.id, buffer);
      } catch {
        buffer = undefined;
      }
    }
    if (!buffer) {
      BUILT_IN.chime(ctx);
      return;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(output as GainNode);
    source.start();
  }
})();
