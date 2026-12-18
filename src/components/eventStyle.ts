import type { CSSProperties } from 'react';
import type { CalendarEvent, Person } from '../lib/types';
import { shade, tint } from './ui';

export function ownerColor(ev: CalendarEvent, people: Map<string, Person>) {
  return people.get(ev.owner_id)?.color ?? '#94A3B8';
}

/**
 * Personal events: soft fill in the author's colour with a solid bar.
 * Shared events: white card with a coloured outline and participant dots,
 * so the two kinds are distinguishable at a glance.
 */
export function eventStyle(ev: CalendarEvent, people: Map<string, Person>, opts: { past?: boolean } = {}): CSSProperties {
  const c = ownerColor(ev, people);
  const base: CSSProperties =
    ev.type === 'shared'
      ? { background: '#fff', borderColor: tint(c, 0.55), color: shade(c, 0.5), ['--bar' as any]: c }
      : { background: tint(c, 0.14), borderColor: 'transparent', color: shade(c, 0.5), ['--bar' as any]: c };
  if (opts.past) base.opacity = 0.62;
  return base;
}
