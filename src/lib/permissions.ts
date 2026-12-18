// UI-side mirror of the database rules (private.can_edit_event_row etc).
// Only used to decide which buttons to show: the database enforces the
// real rules and rejects anything not allowed regardless of the UI.
import type { AccessGrant, AccessLevel, CalendarEvent, Person } from './types';

const ORDER: AccessLevel[] = ['none', 'shared', 'view', 'edit'];
export const atLeast = (a: AccessLevel, b: AccessLevel) => ORDER.indexOf(a) >= ORDER.indexOf(b);

export function effectiveAccess(
  ownerId: string, viewerId: string, grants: AccessGrant[], people: Map<string, Person>,
): AccessLevel {
  if (ownerId === viewerId) return 'edit';
  const g = grants.find((x) => x.owner_id === ownerId && x.grantee_id === viewerId);
  if (g) return g.level;
  return people.get(ownerId)?.default_access ?? 'none';
}

export function canEditEvent(
  ev: CalendarEvent, me: string, grants: AccessGrant[], people: Map<string, Person>,
): boolean {
  if (ev.owner_id === me) return true;
  if (ev.type === 'shared' && ev.event_participants.some((p) => p.user_id === me && p.can_edit)) return true;
  if (ev.event_access.some((a) => a.user_id === me && a.can_edit)) return true;
  return (ev.visibility === 'default' || ev.visibility === 'space')
    && effectiveAccess(ev.owner_id, me, grants, people) === 'edit';
}

export function canDeleteEvent(
  ev: CalendarEvent, me: string, grants: AccessGrant[], people: Map<string, Person>,
): boolean {
  if (ev.owner_id === me) return true;
  return (ev.visibility === 'default' || ev.visibility === 'space')
    && effectiveAccess(ev.owner_id, me, grants, people) === 'edit';
}

export const isParticipant = (ev: CalendarEvent, me: string) =>
  ev.event_participants.some((p) => p.user_id === me);

/** Everyone attached to the event: author + participants. */
export const eventPeople = (ev: CalendarEvent): string[] =>
  [ev.owner_id, ...ev.event_participants.map((p) => p.user_id).filter((id) => id !== ev.owner_id)];
