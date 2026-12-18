import { supabase } from './supabase';
import type {
  AccessGrant, AccessLevel, AppNotification, CalendarEvent, EventDraft, Invitation,
  MemberRole, Person, Profile, Space, SpaceMember,
} from './types';

const EVENT_SELECT = '*, event_participants(*), event_access(*), event_reminders(*)';

export class ApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

function check<T>(res: { data: T | null; error: any }): T {
  if (res.error) {
    const e = res.error;
    if (e.message === 'version_conflict') {
      throw new ApiError('Событие уже изменил другой участник. Данные обновлены, повторите правку.', 'conflict');
    }
    if (e.code === '42501') throw new ApiError(e.message?.includes('row-level') ? 'Недостаточно прав' : e.message, 'forbidden');
    throw new ApiError(e.message || 'Ошибка сервера', e.code);
  }
  return res.data as T;
}

// ---- profile -----------------------------------------------------------
export async function getProfile(id: string): Promise<Profile> {
  return check(await supabase.from('profiles').select('*').eq('id', id).single());
}

export async function updateProfile(id: string, patch: Partial<Pick<Profile, 'display_name' | 'color' | 'timezone'>>) {
  return check(await supabase.from('profiles').update(patch).eq('id', id).select().single()) as Profile;
}

// ---- spaces ------------------------------------------------------------
export async function listSpaces(): Promise<Space[]> {
  return check(await supabase.from('spaces').select('*').order('created_at'));
}

export async function createSpace(name: string): Promise<Space> {
  return check(await supabase.rpc('create_space', { p_name: name })) as Space;
}

export async function renameSpace(id: string, name: string) {
  check(await supabase.from('spaces').update({ name }).eq('id', id));
}

export async function deleteSpace(id: string) {
  check(await supabase.from('spaces').delete().eq('id', id));
}

export async function listPeople(spaceId: string): Promise<Person[]> {
  const members = check(
    await supabase.from('space_members').select('*').eq('space_id', spaceId).order('joined_at'),
  ) as SpaceMember[];
  const ids = members.map((m) => m.user_id);
  const profiles = ids.length
    ? (check(await supabase.from('profiles').select('*').in('id', ids)) as Profile[])
    : [];
  const byId = new Map(profiles.map((p) => [p.id, p]));
  return members
    .filter((m) => byId.has(m.user_id))
    .map((m) => ({ ...m, profile: byId.get(m.user_id)! }));
}

export async function updateMember(spaceId: string, userId: string, patch: Partial<Pick<SpaceMember, 'color' | 'role' | 'default_access'>>) {
  check(await supabase.from('space_members').update(patch).eq('space_id', spaceId).eq('user_id', userId));
}

export async function removeMember(spaceId: string, userId: string) {
  check(await supabase.from('space_members').delete().eq('space_id', spaceId).eq('user_id', userId));
}

// ---- access grants -----------------------------------------------------
export async function listGrants(spaceId: string): Promise<AccessGrant[]> {
  return check(await supabase.from('access_grants').select('*').eq('space_id', spaceId));
}

export async function setGrant(spaceId: string, ownerId: string, granteeId: string, level: AccessLevel | null) {
  if (level === null) {
    check(await supabase.from('access_grants').delete()
      .eq('space_id', spaceId).eq('owner_id', ownerId).eq('grantee_id', granteeId));
  } else {
    check(await supabase.from('access_grants').upsert(
      { space_id: spaceId, owner_id: ownerId, grantee_id: granteeId, level },
      { onConflict: 'space_id,owner_id,grantee_id' },
    ));
  }
}

// ---- events ------------------------------------------------------------
export async function listEvents(spaceId: string, from: Date, to: Date): Promise<CalendarEvent[]> {
  return check(
    await supabase
      .rpc('list_events', { p_space: spaceId, p_from: from.toISOString(), p_to: to.toISOString() })
      .select(EVENT_SELECT),
  ) as unknown as CalendarEvent[];
}

export async function getEvent(id: string): Promise<CalendarEvent | null> {
  const res = await supabase.from('events').select(EVENT_SELECT).eq('id', id).maybeSingle();
  return check(res) as unknown as CalendarEvent | null;
}

export async function searchEvents(spaceId: string, query: string): Promise<CalendarEvent[]> {
  return check(
    await supabase.rpc('search_events', { p_space: spaceId, p_query: query }).select(EVENT_SELECT),
  ) as unknown as CalendarEvent[];
}

export async function saveEvent(draft: EventDraft): Promise<CalendarEvent> {
  return check(await supabase.rpc('save_event', { p: draft })) as CalendarEvent;
}

export async function detachOccurrence(eventId: string, occurrence: Date, draft: EventDraft): Promise<CalendarEvent> {
  return check(
    await supabase.rpc('detach_occurrence', {
      p_event: eventId, p_occurrence: occurrence.toISOString(), p: draft,
    }),
  ) as CalendarEvent;
}

export async function excludeOccurrence(eventId: string, occurrence: Date) {
  check(await supabase.rpc('exclude_occurrence', { p_event: eventId, p_occurrence: occurrence.toISOString() }));
}

export async function deleteEvent(id: string) {
  const res = await supabase.from('events').delete().eq('id', id).select('id');
  const rows = check(res) as { id: string }[];
  if (!rows.length) throw new ApiError('Недостаточно прав для удаления', 'forbidden');
}

export async function leaveEvent(id: string) {
  check(await supabase.rpc('leave_event', { p_event: id }));
}

/** Move an event (or a single occurrence) to a new time keeping its data. */
export async function moveEvent(ev: CalendarEvent, start: Date, end: Date) {
  return check(await supabase.rpc('save_event', { p: { ...draftFromEvent(ev), starts_at: start.toISOString(), ends_at: end.toISOString() } })) as CalendarEvent;
}

export function draftFromEvent(ev: CalendarEvent): EventDraft {
  return {
    id: ev.id,
    version: ev.version,
    space_id: ev.space_id,
    type: ev.type,
    title: ev.title,
    description: ev.description ?? '',
    location: ev.location ?? '',
    url: ev.url ?? '',
    starts_at: ev.starts_at,
    ends_at: ev.ends_at,
    all_day: ev.all_day,
    timezone: ev.timezone,
    recurrence_freq: ev.recurrence_freq,
    recurrence_interval: ev.recurrence_interval,
    recurrence_until: ev.recurrence_until,
    visibility: ev.visibility,
    participants: ev.event_participants.map((p) => ({ user_id: p.user_id, can_edit: p.can_edit })),
    access: ev.event_access.map((a) => ({ user_id: a.user_id, can_edit: a.can_edit })),
    reminders: ev.event_reminders.map((r) => r.minutes_before),
  };
}

// ---- invitations -------------------------------------------------------
export async function listInvitations(spaceId: string): Promise<Invitation[]> {
  return check(
    await supabase.from('invitations').select('*').eq('space_id', spaceId).is('revoked_at', null)
      .gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }),
  );
}

export async function createInvitation(spaceId: string, opts: { email?: string; role?: MemberRole }): Promise<Invitation> {
  const { data: u } = await supabase.auth.getUser();
  return check(
    await supabase.from('invitations').insert({
      space_id: spaceId,
      email: opts.email?.trim() || null,
      max_uses: opts.email ? 1 : null,
      role: opts.role ?? 'member',
      created_by: u.user?.id,
    }).select().single(),
  ) as Invitation;
}

export async function revokeInvitation(id: string) {
  check(await supabase.from('invitations').update({ revoked_at: new Date().toISOString() }).eq('id', id));
}

export const inviteUrl = (token: string) => `${window.location.origin}/invite/${token}`;

/** Ask the `invite` Edge Function to e-mail the link. Returns false if the function is not deployed. */
export async function sendInviteEmail(invitationId: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke('invite', {
      body: { invitation_id: invitationId, app_url: window.location.origin },
    });
    if (error) return { ok: false, message: error.message };
    return { ok: Boolean(data?.ok), message: data?.message };
  } catch (e: any) {
    return { ok: false, message: e?.message };
  }
}

export async function getInvitation(token: string) {
  const rows = check(await supabase.rpc('get_invitation', { p_token: token })) as any[];
  return rows?.[0] as
    | { space_id: string; space_name: string; inviter_name: string; email: string | null; role: MemberRole; is_valid: boolean; already_member: boolean }
    | undefined;
}

export async function acceptInvitation(token: string): Promise<string> {
  return check(await supabase.rpc('accept_invitation', { p_token: token })) as string;
}

// ---- notifications -----------------------------------------------------
export async function listNotifications(): Promise<AppNotification[]> {
  return check(
    await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(100),
  );
}

export async function markNotificationsRead(ids: string[]) {
  if (!ids.length) return;
  check(await supabase.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids));
}

export async function clearNotifications() {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  check(await supabase.from('notifications').delete().eq('user_id', u.user.id));
}
