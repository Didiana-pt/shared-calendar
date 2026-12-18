export type AccessLevel = 'none' | 'shared' | 'view' | 'edit';
export type EventType = 'personal' | 'shared';
export type Visibility = 'default' | 'private' | 'custom' | 'space';
export type MemberRole = 'owner' | 'admin' | 'member';
export type RecurrenceFreq = 'daily' | 'weekly' | 'monthly';
export type ViewMode = 'month' | 'week' | 'day' | 'list';

export interface Profile {
  id: string;
  email: string;
  display_name: string;
  color: string;
  timezone: string;
  avatar_url: string | null;
}

export interface Space {
  id: string;
  name: string;
  created_by: string;
  revision: number;
  created_at: string;
}

export interface SpaceMember {
  space_id: string;
  user_id: string;
  role: MemberRole;
  color: string;
  default_access: AccessLevel;
  joined_at: string;
}

/** A member joined with their profile. */
export interface Person extends SpaceMember {
  profile: Profile;
}

export interface AccessGrant {
  space_id: string;
  owner_id: string;
  grantee_id: string;
  level: AccessLevel;
}

export interface Participant {
  event_id: string;
  user_id: string;
  can_edit: boolean;
}

export interface EventAccess {
  event_id: string;
  user_id: string;
  can_edit: boolean;
}

export interface Reminder {
  event_id: string;
  user_id: string;
  minutes_before: number;
}

export interface CalendarEvent {
  id: string;
  space_id: string;
  owner_id: string;
  type: EventType;
  title: string;
  description: string | null;
  location: string | null;
  url: string | null;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  timezone: string;
  recurrence_freq: RecurrenceFreq | null;
  recurrence_interval: number;
  recurrence_until: string | null;
  recurrence_exdates: string[];
  visibility: Visibility;
  version: number;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  event_participants: Participant[];
  event_access: EventAccess[];
  event_reminders: Reminder[];
}

/** One concrete appearance of an event on the calendar. */
export interface Occurrence {
  key: string;
  event: CalendarEvent;
  start: Date;
  end: Date;
  /** start of this occurrence in the original series (for recurring events) */
  seriesStart: Date | null;
}

export interface Invitation {
  id: string;
  space_id: string;
  token: string;
  email: string | null;
  role: MemberRole;
  created_by: string;
  created_at: string;
  expires_at: string;
  max_uses: number | null;
  uses: number;
  revoked_at: string | null;
}

export type NotificationType =
  | 'shared_event_created'
  | 'added_to_event'
  | 'removed_from_event'
  | 'event_updated'
  | 'event_time_changed'
  | 'event_cancelled'
  | 'reminder'
  | 'member_joined';

export interface AppNotification {
  id: string;
  user_id: string;
  space_id: string | null;
  event_id: string | null;
  actor_id: string | null;
  type: NotificationType;
  data: Record<string, any>;
  read_at: string | null;
  created_at: string;
}

/** Payload accepted by the save_event RPC. */
export interface EventDraft {
  id?: string;
  version?: number;
  space_id: string;
  type: EventType;
  title: string;
  description: string;
  location: string;
  url: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  timezone: string;
  recurrence_freq: RecurrenceFreq | null;
  recurrence_interval: number;
  recurrence_until: string | null;
  visibility: Visibility;
  participants: { user_id: string; can_edit: boolean }[];
  access: { user_id: string; can_edit: boolean }[];
  reminders: number[];
}

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  none: 'Нет доступа',
  shared: 'Только совместные',
  view: 'Весь календарь',
  edit: 'Полный доступ',
};

export const ACCESS_HINTS: Record<AccessLevel, string> = {
  none: 'Не видит ваши личные планы. Видит только события, где сам участник.',
  shared: 'Видит ваши совместные события, но не личные.',
  view: 'Видит все ваши события, но не может их менять.',
  edit: 'Видит все ваши события и может их редактировать.',
};

export const VISIBILITY_LABELS: Record<Visibility, string> = {
  default: 'По моим настройкам доступа',
  private: 'Только я',
  custom: 'Выбранные люди',
  space: 'Все в календаре',
};
