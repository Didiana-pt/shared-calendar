import { addDays, addMonths, differenceInCalendarMonths } from 'date-fns';
import { TZDate } from '@date-fns/tz';
import type { CalendarEvent, Occurrence } from './types';

const DAY = 86_400_000;
const MAX_STEPS = 2000;

export const localTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

function safeTz(tz: string): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

function overlaps(start: number, end: number, from: number, to: number) {
  return start < to && (end > from || start >= from);
}

/**
 * Expand an event (possibly recurring) into the concrete occurrences that
 * overlap [from, to). Mirrors private.event_occurrences() in the database:
 * steps are taken in the event's own time zone, so a 09:00 meeting stays at
 * 09:00 local time across daylight-saving changes, and monthly events on the
 * 31st clamp to the last day of shorter months without drifting.
 */
export function expandEvent(ev: CalendarEvent, from: Date, to: Date): Occurrence[] {
  const start = new Date(ev.starts_at).getTime();
  const end = new Date(ev.ends_at).getTime();
  const dur = Math.max(0, end - start);
  const f = from.getTime();
  const t = to.getTime();

  if (!ev.recurrence_freq) {
    return overlaps(start, end, f, t)
      ? [{ key: ev.id, event: ev, start: new Date(start), end: new Date(end), seriesStart: null }]
      : [];
  }

  const tz = safeTz(ev.timezone);
  const base = new TZDate(start, tz);
  const n = Math.max(1, ev.recurrence_interval || 1);
  const until = ev.recurrence_until ? new Date(ev.recurrence_until).getTime() : Infinity;
  const excluded = new Set(ev.recurrence_exdates.map((d) => new Date(d).getTime()));

  const step = (k: number): number => {
    switch (ev.recurrence_freq) {
      case 'daily':
        return addDays(base, k * n).getTime();
      case 'weekly':
        return addDays(base, k * n * 7).getTime();
      default:
        return addMonths(base, k * n).getTime();
    }
  };

  // Jump close to the window instead of iterating from the first occurrence.
  let k = 0;
  const target = f - dur;
  if (target > start) {
    if (ev.recurrence_freq === 'monthly') {
      k = Math.floor(differenceInCalendarMonths(new Date(target), new Date(start)) / n) - 1;
    } else {
      const unit = (ev.recurrence_freq === 'weekly' ? 7 : 1) * DAY * n;
      k = Math.floor((target - start) / unit) - 1;
    }
    k = Math.max(0, k);
  }

  const out: Occurrence[] = [];
  for (let i = 0; i < MAX_STEPS; i++, k++) {
    const s = step(k);
    if (s >= t || s > until) break;
    if (excluded.has(s)) continue;
    if (overlaps(s, s + dur, f, t)) {
      out.push({
        key: `${ev.id}:${s}`,
        event: ev,
        start: new Date(s),
        end: new Date(s + dur),
        seriesStart: new Date(s),
      });
    }
  }
  return out;
}

export function expandAll(events: CalendarEvent[], from: Date, to: Date): Occurrence[] {
  const all = events.flatMap((e) => expandEvent(e, from, to));
  return all.sort((a, b) => a.start.getTime() - b.start.getTime() || b.end.getTime() - a.end.getTime());
}

export function describeRecurrence(ev: Pick<CalendarEvent, 'recurrence_freq' | 'recurrence_interval'>): string {
  const n = ev.recurrence_interval || 1;
  switch (ev.recurrence_freq) {
    case 'daily':
      return n === 1 ? 'Каждый день' : `Каждые ${n} дн.`;
    case 'weekly':
      return n === 1 ? 'Каждую неделю' : `Каждые ${n} нед.`;
    case 'monthly':
      return n === 1 ? 'Каждый месяц' : `Каждые ${n} мес.`;
    default:
      return 'Не повторяется';
  }
}
