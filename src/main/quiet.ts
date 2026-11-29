// Quiet hours: times an account makes no pop-ups or sounds. Its mail still comes in as usual.

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Off, with night-time hours ready for when it's switched on. */
const DEFAULT_QUIET: QuietHours = { on: false, from: '22:00', to: '07:00', weekends: false };

export function isQuietHours(value: unknown): value is QuietHours {
  const q = value as Partial<QuietHours> | null;
  return (
    !!q &&
    typeof q === 'object' &&
    typeof q.on === 'boolean' &&
    typeof q.weekends === 'boolean' &&
    typeof q.from === 'string' &&
    TIME.test(q.from) &&
    typeof q.to === 'string' &&
    TIME.test(q.to)
  );
}

/** A clean copy of saved quiet hours. Missing or broken ones read as the default. */
export function readQuiet(value: unknown): QuietHours {
  const q = isQuietHours(value) ? value : DEFAULT_QUIET;
  return { on: q.on, from: q.from, to: q.to, weekends: q.weekends };
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/**
 * Whether the quiet hours cover this moment. "22:00 to 07:00" runs past midnight, and the same
 * time at both ends means all day.
 */
export function isQuiet(value: unknown, now = new Date()): boolean {
  const quiet = readQuiet(value);
  if (!quiet.on) return false;
  const day = now.getDay();
  if (quiet.weekends && (day === 0 || day === 6)) return true;
  const from = minutes(quiet.from);
  const to = minutes(quiet.to);
  const time = now.getHours() * 60 + now.getMinutes();
  if (from === to) return true;
  return from < to ? time >= from && time < to : time >= from || time < to;
}
