import {
  addDays, addMonths, addWeeks, endOfDay, endOfWeek, format,
  isSameDay, startOfDay, startOfMonth, startOfWeek,
} from 'date-fns';
import { ru } from 'date-fns/locale';
import type { ViewMode } from './types';

export const WEEK = { weekStartsOn: 1 as const, locale: ru };

export const fmt = (d: Date, pattern: string) => format(d, pattern, { locale: ru });

export const timeLabel = (d: Date) => fmt(d, 'HH:mm');

export function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Visible date range for a view. `to` is exclusive. */
export function viewRange(view: ViewMode, cursor: Date): { from: Date; to: Date } {
  switch (view) {
    case 'month': {
      const from = startOfWeek(startOfMonth(cursor), WEEK);
      return { from, to: addDays(from, 42) };
    }
    case 'week': {
      const from = startOfWeek(cursor, WEEK);
      return { from, to: addDays(from, 7) };
    }
    case 'day': {
      const from = startOfDay(cursor);
      return { from, to: addDays(from, 1) };
    }
    case 'list': {
      const from = startOfDay(cursor);
      return { from, to: addDays(from, 90) };
    }
  }
}

export function shiftCursor(view: ViewMode, cursor: Date, dir: 1 | -1): Date {
  switch (view) {
    case 'month':
      return addMonths(cursor, dir);
    case 'week':
      return addWeeks(cursor, dir);
    case 'day':
      return addDays(cursor, dir);
    case 'list':
      return addMonths(cursor, dir);
  }
}

export function viewTitle(view: ViewMode, cursor: Date): string {
  switch (view) {
    case 'month':
      return capitalize(fmt(cursor, 'LLLL yyyy'));
    case 'week': {
      const s = startOfWeek(cursor, WEEK);
      const e = endOfWeek(cursor, WEEK);
      if (s.getMonth() === e.getMonth()) return `${fmt(s, 'd')}–${fmt(e, 'd MMMM yyyy')}`;
      if (s.getFullYear() === e.getFullYear()) return `${fmt(s, 'd MMM')} – ${fmt(e, 'd MMM yyyy')}`;
      return `${fmt(s, 'd MMM yyyy')} – ${fmt(e, 'd MMM yyyy')}`;
    }
    case 'day':
      return capitalize(fmt(cursor, 'EEEE, d MMMM yyyy'));
    case 'list':
      return `Предстоящие с ${fmt(cursor, 'd MMMM')}`;
  }
}

export function daysBetween(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let d = startOfDay(from); d < to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Does an occurrence touch this calendar day? */
export function touchesDay(start: Date, end: Date, day: Date): boolean {
  const ds = startOfDay(day).getTime();
  const de = endOfDay(day).getTime();
  const s = start.getTime();
  const e = end.getTime();
  if (s === e) return s >= ds && s <= de;
  return s <= de && e > ds;
}

export function formatRange(start: Date, end: Date, allDay: boolean): string {
  if (allDay) {
    const last = addDays(end, -1);
    if (isSameDay(start, last) || end <= start) return capitalize(fmt(start, 'EEEE, d MMMM')) + ' · весь день';
    return `${fmt(start, 'd MMM')} – ${fmt(last, 'd MMM')} · весь день`;
  }
  // an event that ends exactly at midnight still belongs to its start day
  if (isSameDay(start, new Date(Math.max(start.getTime(), end.getTime() - 1)))) {
    return `${capitalize(fmt(start, 'EEEE, d MMMM'))} · ${timeLabel(start)}–${timeLabel(end)}`;
  }
  return `${fmt(start, 'd MMM, HH:mm')} – ${fmt(end, 'd MMM, HH:mm')}`;
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин назад`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ч назад`;
  return fmt(new Date(iso), 'd MMM, HH:mm');
}

/** yyyy-MM-dd / HH:mm for <input> values */
export const toDateInput = (d: Date) => format(d, 'yyyy-MM-dd');
export const toTimeInput = (d: Date) => format(d, 'HH:mm');
export function fromInputs(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0);
}
