// Helpers shared by the top bar and the overlay. Loaded as a plain script before each page's own.

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** A new element with a class name and, if given, its text. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Resolves when the element's own transition ends (just this property, if given), or after ms at the latest. */
function lbAfterTransition(node: HTMLElement, ms: number, property?: string): Promise<void> {
  return new Promise((resolve) => {
    const done = (event?: TransitionEvent) => {
      if (event && (event.target !== node || (property && event.propertyName !== property))) return;
      node.removeEventListener('transitionend', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, ms);
    node.addEventListener('transitionend', done);
  });
}

/** Line icons on a 24px grid, drawn with round 2px strokes. */
const LB_ICONS: Record<string, string> = {
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  close: '<path d="M7 7l10 10M17 7 7 17"/>',
  pin: '<path d="M9 3.75h6"/><path d="M10 3.75v5.1L7.2 12.2a.8.8 0 0 0 .6 1.3h8.4a.8.8 0 0 0 .6-1.3L14 8.85V3.75"/><path d="M12 13.5v6.75"/>',
  unpin: '<path d="M9 3.75h6"/><path d="M10 3.75v5.1L7.2 12.2a.8.8 0 0 0 .6 1.3h8.4a.8.8 0 0 0 .6-1.3L14 8.85V3.75"/><path d="M12 13.5v6.75"/><path d="M4 4l16 16"/>',
  more: '<circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  check: '<path d="m5.5 12.5 4.2 4.2 8.8-9.4"/>',
  chevron: '<path d="m9.5 6 6 6-6 6"/>',
  sliders: '<path d="M4 7.5h9.5M17.5 7.5H20M4 16.5h2.5M10.5 16.5H20"/><circle cx="15.5" cy="7.5" r="2"/><circle cx="8.5" cy="16.5" r="2"/>',
  person: '<circle cx="12" cy="8.75" r="3.5"/><path d="M5.5 19.25c1.1-3.1 3.6-4.75 6.5-4.75s5.4 1.65 6.5 4.75"/>',
  edit: '<path d="M4.5 19.5h4l10-10a2.12 2.12 0 0 0-3-3l-10 10z"/><path d="m13.5 7.5 3 3"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5h-14z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  moon: '<path d="M20 12.2A8 8 0 1 1 11.8 4a6 6 0 0 0 8.2 8.2z"/>',
  reload: '<path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19 5v4h-4"/>',
  logout: '<path d="M14 4.5h3.5a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H14"/><path d="M10 16.5 5.5 12 10 7.5"/><path d="M5.5 12h10"/>',
  open: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="m10.5 9.5 3 2.5-3 2.5"/>',
  bolt: '<path d="M13 3.5 6 13h5l-1 7.5L17 11h-5z"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4.5 7 7.5 6 7.5-6"/>',
  power: '<path d="M12 4v7"/><path d="M7.4 6.9a7 7 0 1 0 9.2 0"/>',
  theme: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>',
  back: '<path d="m14.5 6-6 6 6 6"/>',
  down: '<path d="m7.5 10 4.5 4.5 4.5-4.5"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
};

function lbIcon(name: string, size = 20): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LB_ICONS[name] ?? ''}</svg>`;
}

// Google's letter-avatar colours, picked from the address so each account keeps its own.
const LB_AVATAR_COLORS = ['#1a73e8', '#d93025', '#188038', '#e37400', '#a142f4', '#007b83', '#b06000', '#5f6368'];

/** Fills an avatar with the account photo, a coloured initial, or a person outline. */
function lbFillAvatar(el: HTMLElement, account: { email: string | null; avatar: string | null }): void {
  const key = account.avatar ?? `letter:${account.email ?? ''}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;

  const letter = () => {
    const seed = account.email ?? '';
    el.replaceChildren();
    el.classList.toggle('empty', !seed);
    if (!seed) {
      el.style.removeProperty('background-color');
      el.innerHTML = lbIcon('person', 16);
      return;
    }
    let hash = 0;
    for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    el.style.backgroundColor = LB_AVATAR_COLORS[hash % LB_AVATAR_COLORS.length];
    el.textContent = seed[0].toUpperCase();
  };

  if (!account.avatar) {
    letter();
    return;
  }
  const img = new Image();
  img.alt = '';
  img.draggable = false;
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', letter, { once: true });
  img.src = account.avatar;
  el.classList.remove('empty');
  el.style.removeProperty('background-color');
  el.replaceChildren(img);
}

const lbReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const LB_MARQUEE_WAIT = 10_000;

/**
 * Names too long for their space glide sideways to show the rest, rest a moment, and glide
 * back. The first glide comes 10 seconds after the name appears, then every 10 seconds.
 */
function lbMarquee(scope: ParentNode): void {
  for (const el of scope.querySelectorAll<HTMLElement>('.marquee')) {
    if (el.dataset.marquee) continue;
    el.dataset.marquee = 'on';
    const loop = () => {
      if (!el.isConnected) return;
      const distance = el.scrollWidth - el.clientWidth;
      const visible = el.offsetParent !== null;
      if (distance > 2 && visible && !lbReducedMotion.matches) {
        void lbRoll(el, distance).then(() => window.setTimeout(loop, LB_MARQUEE_WAIT));
      } else {
        window.setTimeout(loop, LB_MARQUEE_WAIT);
      }
    };
    window.setTimeout(loop, LB_MARQUEE_WAIT);
  }
}

function lbRoll(el: HTMLElement, distance: number): Promise<void> {
  // An easy reading pace there, never rushed for short overflows. A rest, then a quicker way back.
  const there = Math.max(1400, (distance / 45) * 1000);
  const total = there + 1400 + 900;
  const end = `-${distance}px`;
  el.classList.add('rolling');
  return el
    .animate(
      [
        { textIndent: '0px', easing: 'ease-in-out' },
        { textIndent: end, offset: there / total },
        { textIndent: end, offset: (there + 1400) / total, easing: 'ease-in-out' },
        { textIndent: '0px' },
      ],
      total,
    )
    .finished.then(() => el.classList.remove('rolling'));
}

/** A soft highlight that glides to whichever item the pointer is over. */
function lbGlide(container: HTMLElement, selector: string, pill: HTMLElement): void {
  container.addEventListener('pointerover', (event) => {
    const item = (event.target as Element).closest<HTMLElement>(selector);
    if (!item || !container.contains(item) || item.classList.contains('leaving')) return;
    const place = () => {
      pill.style.transform = `translate(${item.offsetLeft}px, ${item.offsetTop}px)`;
      pill.style.width = `${item.offsetWidth}px`;
      pill.style.height = `${item.offsetHeight}px`;
    };
    if (pill.classList.contains('on')) {
      place();
      return;
    }
    // Fade in where the pointer is, rather than sliding over from where it was last.
    pill.style.transition = 'none';
    place();
    void pill.offsetWidth;
    pill.style.transition = '';
    pill.classList.add('on');
  });
  container.addEventListener('pointerleave', () => pill.classList.remove('on'));
}
