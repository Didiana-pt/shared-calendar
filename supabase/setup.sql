-- Shared Calendar: полная настройка базы. Вставьте целиком в Supabase → SQL Editor и нажмите Run.

-- =====================================================================
-- Shared Calendar — schema, privacy (RLS), notifications, reminders
-- =====================================================================
-- All access control lives here. The browser talks to the database
-- through the Supabase API, and every row it reads or writes is checked
-- by the Row Level Security policies below. Hiding things in the UI is
-- never relied upon.
-- =====================================================================

-- gen_random_uuid() is built into Postgres 13+, no extension needed.

-- Helpers live in a schema that the HTTP API does not expose, so a
-- client cannot call them to probe other people's permissions.
create schema if not exists private;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
-- Order matters: comparisons such as level >= 'view' use enum order.
create type public.access_level as enum ('none', 'shared', 'view', 'edit');
create type public.event_type as enum ('personal', 'shared');
-- default : follow the owner's per-person access settings
-- private : only the owner (+ participants of a shared event)
-- custom  : only people listed in event_access (+ participants)
-- space   : everybody in the calendar
create type public.event_visibility as enum ('default', 'private', 'custom', 'space');
create type public.member_role as enum ('owner', 'admin', 'member');
create type public.recurrence_freq as enum ('daily', 'weekly', 'monthly');

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text not null,
  display_name text not null check (char_length(display_name) between 1 and 80),
  color        text not null default '#4F46E5' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  timezone     text not null default 'UTC',
  avatar_url   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.spaces (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 80),
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- bumped on every change inside the calendar; clients listen to it to
  -- know when to re-fetch (also covers changes they can no longer see)
  revision   bigint not null default 0,
  created_at timestamptz not null default now()
);

create table public.space_members (
  space_id       uuid not null references public.spaces (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  role           public.member_role not null default 'member',
  color          text not null check (color ~ '^#[0-9A-Fa-f]{6}$'),
  -- what people without an explicit grant see of this member's calendar
  default_access public.access_level not null default 'shared',
  joined_at      timestamptz not null default now(),
  primary key (space_id, user_id)
);
create index on public.space_members (user_id);

-- Per-pair permissions: what grantee may see / do in owner's calendar.
create table public.access_grants (
  space_id   uuid not null,
  owner_id   uuid not null,
  grantee_id uuid not null,
  level      public.access_level not null,
  updated_at timestamptz not null default now(),
  primary key (space_id, owner_id, grantee_id),
  foreign key (space_id, owner_id) references public.space_members (space_id, user_id) on delete cascade,
  foreign key (space_id, grantee_id) references public.space_members (space_id, user_id) on delete cascade,
  check (owner_id <> grantee_id)
);
create index on public.access_grants (space_id, grantee_id);

create table public.events (
  id                  uuid primary key default gen_random_uuid(),
  space_id            uuid not null references public.spaces (id) on delete cascade,
  owner_id            uuid not null default auth.uid(),
  type                public.event_type not null default 'personal',
  title               text not null check (char_length(title) between 1 and 200),
  description         text check (char_length(description) <= 10000),
  location            text check (char_length(location) <= 500),
  url                 text check (char_length(url) <= 2000),
  starts_at           timestamptz not null,
  ends_at             timestamptz not null,
  all_day             boolean not null default false,
  timezone            text not null default 'UTC',
  recurrence_freq     public.recurrence_freq,
  recurrence_interval int not null default 1 check (recurrence_interval between 1 and 365),
  recurrence_until    timestamptz,
  recurrence_exdates  timestamptz[] not null default '{}',
  visibility          public.event_visibility not null default 'default',
  version             int not null default 1,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          uuid references public.profiles (id) on delete set null,
  check (ends_at >= starts_at),
  check (recurrence_until is null or recurrence_freq is not null),
  foreign key (space_id, owner_id) references public.space_members (space_id, user_id) on delete cascade
);
create index on public.events (space_id, starts_at);
create index on public.events (owner_id);

create table public.event_participants (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  can_edit boolean not null default true,
  added_by uuid references public.profiles (id) on delete set null default auth.uid(),
  added_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index on public.event_participants (user_id);

-- Explicit per-event sharing for personal events.
create table public.event_access (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  can_edit boolean not null default false,
  primary key (event_id, user_id)
);
create index on public.event_access (user_id);

-- Every person keeps their own reminders for an event.
create table public.event_reminders (
  event_id       uuid not null references public.events (id) on delete cascade,
  user_id        uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  minutes_before int not null check (minutes_before between 0 and 40320),
  primary key (event_id, user_id, minutes_before)
);

create table public.reminder_log (
  event_id       uuid not null references public.events (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  occurrence_at  timestamptz not null,
  minutes_before int not null,
  sent_at        timestamptz not null default now(),
  primary key (event_id, user_id, occurrence_at, minutes_before)
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  space_id   uuid references public.spaces (id) on delete cascade,
  event_id   uuid references public.events (id) on delete set null,
  actor_id   uuid references public.profiles (id) on delete set null,
  type       text not null check (type in (
               'shared_event_created', 'added_to_event', 'removed_from_event',
               'event_updated', 'event_time_changed', 'event_cancelled',
               'reminder', 'member_joined')),
  data       jsonb not null default '{}',
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

create table public.invitations (
  id         uuid primary key default gen_random_uuid(),
  space_id   uuid not null references public.spaces (id) on delete cascade,
  token      text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  email      text,
  role       public.member_role not null default 'member' check (role <> 'owner'),
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  max_uses   int check (max_uses is null or max_uses > 0),
  uses       int not null default 0,
  revoked_at timestamptz
);
create index on public.invitations (space_id);

-- ---------------------------------------------------------------------
-- Private helper functions (SECURITY DEFINER, bypass RLS internally so
-- policies do not recurse; never exposed over the API)
-- ---------------------------------------------------------------------
create or replace function private.is_member(p_space uuid, p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from space_members where space_id = p_space and user_id = p_user);
$$;

create or replace function private.member_role(p_space uuid, p_user uuid default auth.uid())
returns public.member_role language sql stable security definer set search_path = public as $$
  select role from space_members where space_id = p_space and user_id = p_user;
$$;

create or replace function private.is_admin(p_space uuid, p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(private.member_role(p_space, p_user) in ('owner', 'admin'), false);
$$;

create or replace function private.shares_space(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from space_members m1 join space_members m2 using (space_id)
    where m1.user_id = a and m2.user_id = b);
$$;

-- What `viewer` may do in `owner`'s calendar inside `space`.
create or replace function private.effective_access(p_space uuid, p_owner uuid, p_viewer uuid)
returns public.access_level language sql stable security definer set search_path = public as $$
  select case
    when p_viewer is null then 'none'::access_level
    when p_owner = p_viewer then 'edit'::access_level
    when not private.is_member(p_space, p_viewer) then 'none'::access_level
    else coalesce(
      (select level from access_grants
        where space_id = p_space and owner_id = p_owner and grantee_id = p_viewer),
      (select default_access from space_members
        where space_id = p_space and user_id = p_owner),
      'none'::access_level)
  end;
$$;

create or replace function private.can_view_event_row(
  p_id uuid, p_space uuid, p_owner uuid, p_type public.event_type,
  p_visibility public.event_visibility, p_user uuid default auth.uid())
returns boolean language plpgsql stable security definer set search_path = public as $$
declare lvl access_level;
begin
  if p_user is null or not private.is_member(p_space, p_user) then return false; end if;
  if p_owner = p_user then return true; end if;
  if exists (select 1 from event_participants where event_id = p_id and user_id = p_user) then return true; end if;
  if exists (select 1 from event_access where event_id = p_id and user_id = p_user) then return true; end if;
  if p_visibility = 'space' then return true; end if;
  if p_visibility <> 'default' then return false; end if;
  lvl := private.effective_access(p_space, p_owner, p_user);
  if p_type = 'shared' then return lvl >= 'shared'; end if;
  return lvl >= 'view';
end $$;

create or replace function private.can_edit_event_row(
  p_id uuid, p_space uuid, p_owner uuid, p_type public.event_type,
  p_visibility public.event_visibility, p_user uuid default auth.uid())
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if p_user is null or not private.is_member(p_space, p_user) then return false; end if;
  if p_owner = p_user then return true; end if;
  if p_type = 'shared' and exists (
      select 1 from event_participants where event_id = p_id and user_id = p_user and can_edit) then
    return true;
  end if;
  if exists (select 1 from event_access where event_id = p_id and user_id = p_user and can_edit) then
    return true;
  end if;
  return p_visibility in ('default', 'space')
     and private.effective_access(p_space, p_owner, p_user) = 'edit';
end $$;

create or replace function private.can_view_event(p_event uuid, p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select private.can_view_event_row(e.id, e.space_id, e.owner_id, e.type, e.visibility, p_user)
                     from events e where e.id = p_event), false);
$$;

create or replace function private.can_edit_event(p_event uuid, p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select private.can_edit_event_row(e.id, e.space_id, e.owner_id, e.type, e.visibility, p_user)
                     from events e where e.id = p_event), false);
$$;

create or replace function private.is_event_owner(p_event uuid, p_user uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from events where id = p_event and owner_id = p_user);
$$;

create or replace function private.palette()
returns text[] language sql immutable as $$
  select array['#4F46E5','#0EA5E9','#10B981','#F59E0B','#EF4444','#EC4899',
               '#8B5CF6','#14B8A6','#F97316','#84CC16','#06B6D4','#A855F7',
               '#E11D48','#22C55E','#3B82F6','#D946EF'];
$$;

create or replace function private.pick_color(p_space uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c from unnest(private.palette()) with ordinality as t(c, i)
      where c not in (select color from space_members where space_id = p_space)
      order by i limit 1),
    (private.palette())[1 + floor(random() * 16)::int]);
$$;

-- Bump the calendar revision so every connected client re-fetches.
create or replace function private.bump_space(p_space uuid)
returns void language sql security definer set search_path = public as $$
  update spaces set revision = revision + 1 where id = p_space;
$$;

create or replace function private.notify(
  p_user uuid, p_space uuid, p_event uuid, p_type text, p_data jsonb)
returns void language sql security definer set search_path = public as $$
  insert into notifications (user_id, space_id, event_id, actor_id, type, data)
  select p_user, p_space, p_event, auth.uid(), p_type, coalesce(p_data, '{}')
  where p_user is not null and p_user is distinct from auth.uid()
    and coalesce(current_setting('app.suppress_notify', true), 'off') <> 'on';
$$;

-- Occurrence start times of an event in [p_from, p_to].
create or replace function private.event_occurrences(
  p_start timestamptz, p_tz text, p_freq public.recurrence_freq, p_interval int,
  p_until timestamptz, p_exdates timestamptz[], p_from timestamptz, p_to timestamptz)
returns setof timestamptz language plpgsql stable as $$
declare
  local_start timestamp := p_start at time zone p_tz;
  unit interval;
  k int;
  occ timestamptz;
  guard int := 0;
begin
  if p_freq is null then
    if p_start between p_from and p_to and not (p_start = any (p_exdates)) then
      return next p_start;
    end if;
    return;
  end if;
  unit := case p_freq when 'daily' then interval '1 day'
                      when 'weekly' then interval '7 days'
                      else interval '1 month' end;
  if p_freq = 'monthly' then
    k := greatest(0, floor(((extract(year from age(p_from, p_start)) * 12
                            + extract(month from age(p_from, p_start))) / p_interval))::int - 1);
  else
    k := greatest(0, floor(extract(epoch from (p_from - p_start))
                           / extract(epoch from unit * p_interval))::int - 1);
  end if;
  loop
    occ := (local_start + unit * (k * p_interval)) at time zone p_tz;
    exit when occ > p_to or (p_until is not null and occ > p_until);
    if occ >= p_from and not (occ = any (p_exdates)) then return next occ; end if;
    k := k + 1;
    guard := guard + 1;
    exit when guard > 2000;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------

-- New auth user -> profile.
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, display_name, color)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
             split_part(coalesce(new.email, 'user'), '@', 1)),
    (private.palette())[1 + floor(random() * 16)::int]);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

create or replace function private.handle_user_email_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update profiles set email = coalesce(new.email, '') where id = new.id;
  return new;
end $$;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function private.handle_user_email_change();

create or replace function private.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();
create trigger grants_touch before update on public.access_grants
  for each row execute function private.touch_updated_at();

-- A new calendar gets its creator as owner.
create or replace function private.handle_new_space()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into space_members (space_id, user_id, role, color)
  values (new.id, new.created_by, 'owner',
          coalesce((select color from profiles where id = new.created_by), '#4F46E5'));
  return new;
end $$;
create trigger on_space_created after insert on public.spaces
  for each row execute function private.handle_new_space();

-- Membership edits: only admins change roles; nobody becomes or stops
-- being owner through an update; default_access is the member's own.
create or replace function private.guard_member_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;  -- service / migrations
  if new.space_id <> old.space_id or new.user_id <> old.user_id then
    raise exception 'Нельзя менять участника' using errcode = '42501';
  end if;
  if new.role <> old.role then
    if not private.is_admin(old.space_id) or old.role = 'owner' or new.role = 'owner' then
      raise exception 'Недостаточно прав для смены роли' using errcode = '42501';
    end if;
  end if;
  if new.default_access <> old.default_access and old.user_id <> auth.uid() then
    raise exception 'Доступ по умолчанию меняет только сам участник' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_member_update before update on public.space_members
  for each row execute function private.guard_member_update();

-- When someone leaves a calendar, hand their shared events to another
-- participant so the others keep them; drop their per-event rows.
create or replace function private.handle_member_leave()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record; heir uuid;
begin
  if not exists (select 1 from spaces where id = old.space_id) then return old; end if;
  perform set_config('app.bypass_event_guard', 'on', true);
  for r in select id from events
            where space_id = old.space_id and owner_id = old.user_id and type = 'shared' loop
    select p.user_id into heir from event_participants p
      join space_members m on m.space_id = old.space_id and m.user_id = p.user_id
     where p.event_id = r.id and p.user_id <> old.user_id
     order by p.added_at limit 1;
    if heir is not null then
      update events set owner_id = heir where id = r.id;
      delete from event_participants where event_id = r.id and user_id = heir;
    end if;
  end loop;
  perform set_config('app.bypass_event_guard', 'off', true);
  delete from event_participants p using events e
   where e.id = p.event_id and e.space_id = old.space_id and p.user_id = old.user_id;
  delete from event_access a using events e
   where e.id = a.event_id and e.space_id = old.space_id and a.user_id = old.user_id;
  delete from event_reminders r2 using events e
   where e.id = r2.event_id and e.space_id = old.space_id and r2.user_id = old.user_id;
  return old;
end $$;
create trigger on_member_leave before delete on public.space_members
  for each row execute function private.handle_member_leave();

-- Event integrity: only the owner changes visibility/type; nobody moves
-- an event to another calendar or another owner; versioning.
create or replace function private.guard_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
    new.updated_by := auth.uid();
    return new;
  end if;
  if coalesce(current_setting('app.bypass_event_guard', true), 'off') <> 'on'
     and auth.uid() is not null then
    if new.owner_id <> old.owner_id or new.space_id <> old.space_id then
      raise exception 'Нельзя менять автора или календарь события' using errcode = '42501';
    end if;
    if (new.visibility <> old.visibility or new.type <> old.type) and auth.uid() <> old.owner_id then
      raise exception 'Тип и видимость события меняет только автор' using errcode = '42501';
    end if;
  end if;
  new.version := old.version + 1;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), old.updated_by);
  new.created_at := old.created_at;
  return new;
end $$;
create trigger guard_event before insert or update on public.events
  for each row execute function private.guard_event();

-- Participants / per-event access must belong to the event's calendar.
create or replace function private.guard_event_people()
returns trigger language plpgsql security definer set search_path = public as $$
declare e events;
begin
  select * into e from events where id = new.event_id;
  if not private.is_member(e.space_id, new.user_id) then
    raise exception 'Пользователь не состоит в этом календаре' using errcode = '23514';
  end if;
  if new.user_id = e.owner_id then
    raise exception 'Автор события уже имеет к нему доступ' using errcode = '23514';
  end if;
  if tg_table_name = 'event_participants' then
    if e.type <> 'shared' then
      raise exception 'Участников можно добавлять только в совместное событие' using errcode = '23514';
    end if;
    -- Only the event owner may restrict a participant's editing right.
    if auth.uid() is not null and auth.uid() <> e.owner_id then
      if tg_op = 'INSERT' then new.can_edit := true;
      elsif new.can_edit <> old.can_edit then
        raise exception 'Права участника меняет только автор' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger guard_participants before insert or update on public.event_participants
  for each row execute function private.guard_event_people();
create trigger guard_event_access before insert or update on public.event_access
  for each row execute function private.guard_event_people();

-- Reminders only for events you can see.
create or replace function private.guard_reminder()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not private.can_view_event(new.event_id, new.user_id) then
    raise exception 'Нет доступа к событию' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_reminder before insert or update on public.event_reminders
  for each row execute function private.guard_reminder();

-- ----- notifications --------------------------------------------------
create or replace function private.event_recipients(p_event uuid, p_owner uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select p_owner union select user_id from event_participants where event_id = p_event;
$$;

create or replace function private.notify_participant_added()
returns trigger language plpgsql security definer set search_path = public as $$
declare e events;
begin
  select * into e from events where id = new.event_id;
  perform private.notify(new.user_id, e.space_id, e.id,
    case when e.created_at = now() then 'shared_event_created' else 'added_to_event' end,
    jsonb_build_object('title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at));
  perform private.bump_space(e.space_id);
  return new;
end $$;
create trigger notify_participant_added after insert on public.event_participants
  for each row execute function private.notify_participant_added();

create or replace function private.notify_participant_removed()
returns trigger language plpgsql security definer set search_path = public as $$
declare e events;
begin
  select * into e from events where id = old.event_id;
  if found then
    perform private.notify(old.user_id, e.space_id, null, 'removed_from_event',
      jsonb_build_object('title', e.title, 'starts_at', e.starts_at));
    perform private.bump_space(e.space_id);
  end if;
  return old;
end $$;
create trigger notify_participant_removed after delete on public.event_participants
  for each row execute function private.notify_participant_removed();

create or replace function private.notify_event_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  kind text;
  r uuid;
begin
  if tg_op = 'INSERT' then
    perform private.bump_space(new.space_id);
    return new;
  end if;

  if tg_op = 'DELETE' then
    -- whole calendar being deleted: nobody to notify
    if not exists (select 1 from spaces where id = old.space_id) then return old; end if;
    if old.type = 'shared' then
      for r in select private.event_recipients(old.id, old.owner_id) loop
        perform private.notify(r, old.space_id, null, 'event_cancelled',
          jsonb_build_object('title', old.title, 'starts_at', old.starts_at));
      end loop;
    end if;
    perform private.bump_space(old.space_id);
    return old;
  end if;

  -- UPDATE
  if new.starts_at <> old.starts_at or new.ends_at <> old.ends_at
     or new.all_day <> old.all_day
     or new.recurrence_freq is distinct from old.recurrence_freq
     or new.recurrence_interval <> old.recurrence_interval
     or new.recurrence_until is distinct from old.recurrence_until then
    kind := 'event_time_changed';
  elsif new.title <> old.title
     or new.description is distinct from old.description
     or new.location is distinct from old.location
     or new.url is distinct from old.url
     or new.type <> old.type then
    kind := 'event_updated';
  end if;

  if kind is not null then
    for r in select private.event_recipients(new.id, new.owner_id) loop
      perform private.notify(r, new.space_id, new.id, kind,
        jsonb_build_object('title', new.title,
                           'old_title', old.title,
                           'starts_at', new.starts_at, 'ends_at', new.ends_at,
                           'old_starts_at', old.starts_at, 'old_ends_at', old.ends_at));
    end loop;
  end if;
  perform private.bump_space(new.space_id);
  return new;
end $$;
create trigger notify_event_insert after insert on public.events
  for each row execute function private.notify_event_change();
create trigger notify_event_update after update on public.events
  for each row execute function private.notify_event_change();
-- BEFORE delete: participants are still there to be notified.
create trigger notify_event_delete before delete on public.events
  for each row execute function private.notify_event_change();

-- Any change to permissions or membership invalidates clients' views.
create or replace function private.bump_on_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare s uuid;
begin
  if tg_table_name = 'event_access' then
    select space_id into s from events where id = coalesce(new.event_id, old.event_id);
  else
    s := coalesce(new.space_id, old.space_id);
  end if;
  if s is not null then perform private.bump_space(s); end if;
  return coalesce(new, old);
end $$;
create trigger bump_grants after insert or update or delete on public.access_grants
  for each row execute function private.bump_on_change();
create trigger bump_members after insert or update or delete on public.space_members
  for each row execute function private.bump_on_change();
create trigger bump_event_access after insert or update or delete on public.event_access
  for each row execute function private.bump_on_change();

-- Profile changes (name, colour) also refresh every calendar they are in.
create or replace function private.bump_on_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update spaces set revision = revision + 1
   where id in (select space_id from space_members where user_id = new.id);
  return new;
end $$;
create trigger bump_profile after update on public.profiles
  for each row execute function private.bump_on_profile();

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles           enable row level security;
alter table public.spaces             enable row level security;
alter table public.space_members      enable row level security;
alter table public.access_grants      enable row level security;
alter table public.events             enable row level security;
alter table public.event_participants enable row level security;
alter table public.event_access       enable row level security;
alter table public.event_reminders    enable row level security;
alter table public.reminder_log       enable row level security;
alter table public.notifications      enable row level security;
alter table public.invitations        enable row level security;

-- profiles: yourself and people you share a calendar with
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or private.shares_space(id, auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- spaces
create policy spaces_select on public.spaces for select to authenticated
  using (private.is_member(id));
create policy spaces_insert on public.spaces for insert to authenticated
  with check (created_by = auth.uid());
create policy spaces_update on public.spaces for update to authenticated
  using (private.is_admin(id)) with check (private.is_admin(id));
create policy spaces_delete on public.spaces for delete to authenticated
  using (private.member_role(id) = 'owner');

-- space_members (joining happens only through accept_invitation())
create policy members_select on public.space_members for select to authenticated
  using (private.is_member(space_id));
create policy members_update on public.space_members for update to authenticated
  using (user_id = auth.uid() or private.is_admin(space_id))
  with check (user_id = auth.uid() or private.is_admin(space_id));
create policy members_delete on public.space_members for delete to authenticated
  using (role <> 'owner' and (user_id = auth.uid() or private.is_admin(space_id)));

-- access_grants: owner manages; grantee may see what they were given
create policy grants_select on public.access_grants for select to authenticated
  using (owner_id = auth.uid() or grantee_id = auth.uid());
create policy grants_insert on public.access_grants for insert to authenticated
  with check (owner_id = auth.uid());
create policy grants_update on public.access_grants for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy grants_delete on public.access_grants for delete to authenticated
  using (owner_id = auth.uid());

-- events
create policy events_select on public.events for select to authenticated
  using (private.can_view_event_row(id, space_id, owner_id, type, visibility));
create policy events_insert on public.events for insert to authenticated
  with check (owner_id = auth.uid() and private.is_member(space_id));
create policy events_update on public.events for update to authenticated
  using (private.can_edit_event_row(id, space_id, owner_id, type, visibility))
  with check (private.is_member(space_id));
create policy events_delete on public.events for delete to authenticated
  using (owner_id = auth.uid()
         or (visibility in ('default', 'space')
             and private.effective_access(space_id, owner_id, auth.uid()) = 'edit'));

-- participants
create policy participants_select on public.event_participants for select to authenticated
  using (private.can_view_event(event_id));
create policy participants_insert on public.event_participants for insert to authenticated
  with check (private.can_edit_event(event_id));
create policy participants_update on public.event_participants for update to authenticated
  using (private.can_edit_event(event_id)) with check (private.can_edit_event(event_id));
create policy participants_delete on public.event_participants for delete to authenticated
  using (user_id = auth.uid() or private.can_edit_event(event_id));

-- per-event access: managed by the event owner only
create policy event_access_select on public.event_access for select to authenticated
  using (user_id = auth.uid() or private.is_event_owner(event_id));
create policy event_access_insert on public.event_access for insert to authenticated
  with check (private.is_event_owner(event_id));
create policy event_access_update on public.event_access for update to authenticated
  using (private.is_event_owner(event_id)) with check (private.is_event_owner(event_id));
create policy event_access_delete on public.event_access for delete to authenticated
  using (private.is_event_owner(event_id));

-- reminders: strictly your own
create policy reminders_all on public.event_reminders for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- notifications: read / mark read / delete your own; created only by the server
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete on public.notifications for delete to authenticated
  using (user_id = auth.uid());

-- invitations: members invite (admins may invite admins)
create policy invitations_select on public.invitations for select to authenticated
  using (created_by = auth.uid() or private.is_admin(space_id));
create policy invitations_insert on public.invitations for insert to authenticated
  with check (created_by = auth.uid() and private.is_member(space_id)
              and (role = 'member' or private.is_admin(space_id)));
create policy invitations_update on public.invitations for update to authenticated
  using (created_by = auth.uid() or private.is_admin(space_id))
  with check (created_by = auth.uid() or private.is_admin(space_id));
create policy invitations_delete on public.invitations for delete to authenticated
  using (created_by = auth.uid() or private.is_admin(space_id));

-- reminder_log: no client access at all (no policies)

-- ---------------------------------------------------------------------
-- RPC (called by the app). SECURITY INVOKER unless stated: RLS applies.
-- ---------------------------------------------------------------------

-- Events overlapping [p_from, p_to), including recurring series.
create or replace function public.list_events(p_space uuid, p_from timestamptz, p_to timestamptz)
returns setof public.events language sql stable security invoker set search_path = public as $$
  select * from events e
   where e.space_id = p_space
     and e.starts_at < p_to
     and (e.ends_at >= p_from
          or (e.recurrence_freq is not null
              and (e.recurrence_until is null or e.recurrence_until >= p_from)));
$$;

-- Search by title, description, place and people.
create or replace function public.search_events(p_space uuid, p_query text)
returns setof public.events language sql stable security invoker set search_path = public as $$
  with q as (
    select '%' || replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat
  )
  select e.* from events e, q
   where e.space_id = p_space
     and length(trim(p_query)) > 0
     and (e.title ilike q.pat
          or e.description ilike q.pat
          or e.location ilike q.pat
          or exists (
               select 1 from profiles p
                where p.display_name ilike q.pat
                  and (p.id = e.owner_id
                       or p.id in (select user_id from event_participants where event_id = e.id))))
   order by e.starts_at desc
   limit 200;
$$;

-- Create or update an event with its participants, per-event access and
-- the caller's reminders in one transaction. Optimistic concurrency:
-- an update must carry the version the user was looking at.
create or replace function public.save_event(p jsonb)
returns public.events language plpgsql security invoker set search_path = public as $$
declare
  ev events;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_type event_type := coalesce(p ->> 'type', 'personal')::event_type;
  v_owner boolean;
  v_people jsonb := coalesce(p -> 'participants', '[]'::jsonb);
  v_access jsonb := coalesce(p -> 'access', '[]'::jsonb);
begin
  if auth.uid() is null then raise exception 'Не авторизован' using errcode = '42501'; end if;

  if v_id is null then
    insert into events (space_id, owner_id, type, title, description, location, url,
                        starts_at, ends_at, all_day, timezone,
                        recurrence_freq, recurrence_interval, recurrence_until, visibility)
    values ((p ->> 'space_id')::uuid, auth.uid(), v_type,
            p ->> 'title', nullif(p ->> 'description', ''), nullif(p ->> 'location', ''),
            nullif(p ->> 'url', ''),
            (p ->> 'starts_at')::timestamptz, (p ->> 'ends_at')::timestamptz,
            coalesce((p ->> 'all_day')::boolean, false), coalesce(p ->> 'timezone', 'UTC'),
            nullif(p ->> 'recurrence_freq', '')::recurrence_freq,
            coalesce((p ->> 'recurrence_interval')::int, 1),
            nullif(p ->> 'recurrence_until', '')::timestamptz,
            coalesce(p ->> 'visibility', 'default')::event_visibility)
    returning * into ev;
  else
    select * into ev from events where id = v_id;
    if not found then
      raise exception 'Событие не найдено или нет доступа' using errcode = 'P0002';
    end if;
    if ev.version <> (p ->> 'version')::int then
      raise exception 'version_conflict' using errcode = 'P0001',
        hint = 'Событие уже изменил другой участник. Обновите и повторите.';
    end if;
    v_owner := ev.owner_id = auth.uid();
    update events set
      title               = p ->> 'title',
      description         = nullif(p ->> 'description', ''),
      location            = nullif(p ->> 'location', ''),
      url                 = nullif(p ->> 'url', ''),
      starts_at           = (p ->> 'starts_at')::timestamptz,
      ends_at             = (p ->> 'ends_at')::timestamptz,
      all_day             = coalesce((p ->> 'all_day')::boolean, false),
      timezone            = coalesce(p ->> 'timezone', timezone),
      recurrence_freq     = nullif(p ->> 'recurrence_freq', '')::recurrence_freq,
      recurrence_interval = coalesce((p ->> 'recurrence_interval')::int, 1),
      recurrence_until    = nullif(p ->> 'recurrence_until', '')::timestamptz,
      type                = case when v_owner then v_type else type end,
      visibility          = case when v_owner then coalesce(p ->> 'visibility', 'default')::event_visibility
                                 else visibility end
    where id = v_id and version = ev.version
    returning * into ev;
    if not found then
      -- RLS refused the update (no edit right) or a concurrent write won.
      raise exception 'Нет прав на редактирование или событие изменилось' using errcode = '42501';
    end if;
  end if;

  -- participants
  if p ? 'participants' then
    if ev.type = 'shared' then
      delete from event_participants
       where event_id = ev.id
         and user_id not in (select (x ->> 'user_id')::uuid from jsonb_array_elements(v_people) x);
      insert into event_participants (event_id, user_id, can_edit)
      select ev.id, (x ->> 'user_id')::uuid, coalesce((x ->> 'can_edit')::boolean, true)
        from jsonb_array_elements(v_people) x
       where (x ->> 'user_id')::uuid <> ev.owner_id
      on conflict (event_id, user_id) do update
        set can_edit = excluded.can_edit
        where ev.owner_id = auth.uid() and event_participants.can_edit <> excluded.can_edit;
    else
      delete from event_participants where event_id = ev.id;
    end if;
  end if;

  -- per-event access (owner only)
  if p ? 'access' and ev.owner_id = auth.uid() then
    delete from event_access
     where event_id = ev.id
       and user_id not in (select (x ->> 'user_id')::uuid from jsonb_array_elements(v_access) x);
    insert into event_access (event_id, user_id, can_edit)
    select ev.id, (x ->> 'user_id')::uuid, coalesce((x ->> 'can_edit')::boolean, false)
      from jsonb_array_elements(v_access) x
     where (x ->> 'user_id')::uuid <> ev.owner_id
    on conflict (event_id, user_id) do update set can_edit = excluded.can_edit;
  end if;

  -- caller's reminders
  if p ? 'reminders' then
    delete from event_reminders where event_id = ev.id and user_id = auth.uid();
    insert into event_reminders (event_id, user_id, minutes_before)
    select distinct ev.id, auth.uid(), m::int from jsonb_array_elements_text(p -> 'reminders') m
    on conflict do nothing;
  end if;

  select * into ev from events where id = ev.id;
  return ev;
end $$;

-- Remove one occurrence from a series (delete "only this one").
create or replace function public.exclude_occurrence(p_event uuid, p_occurrence timestamptz)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if not private.can_edit_event(p_event) then
    raise exception 'Нет прав на редактирование' using errcode = '42501';
  end if;
  update events
     set recurrence_exdates = array_append(recurrence_exdates, p_occurrence)
   where id = p_event and not (p_occurrence = any (recurrence_exdates));
end $$;

-- Edit "only this one": cut the occurrence out of the series and turn it
-- into a separate event that keeps the series' author, visibility,
-- participants, access and reminders; then apply the edits in p.
create or replace function public.detach_occurrence(p_event uuid, p_occurrence timestamptz, p jsonb)
returns public.events language plpgsql security definer set search_path = public as $$
declare s events; ev events;
begin
  select * into s from events where id = p_event;
  if not found or not private.can_edit_event(p_event) then
    raise exception 'Нет прав на редактирование' using errcode = '42501';
  end if;
  if s.recurrence_freq is null then
    raise exception 'Событие не повторяется' using errcode = '22023';
  end if;
  update events set recurrence_exdates = array_append(recurrence_exdates, p_occurrence)
   where id = p_event and not (p_occurrence = any (recurrence_exdates));

  perform set_config('app.suppress_notify', 'on', true);
  insert into events (space_id, owner_id, type, title, description, location, url,
                      starts_at, ends_at, all_day, timezone, visibility)
  values (s.space_id, s.owner_id, s.type, s.title, s.description, s.location, s.url,
          p_occurrence, p_occurrence + (s.ends_at - s.starts_at), s.all_day, s.timezone, s.visibility)
  returning * into ev;
  insert into event_participants (event_id, user_id, can_edit, added_by)
    select ev.id, user_id, can_edit, added_by from event_participants where event_id = s.id;
  insert into event_access (event_id, user_id, can_edit)
    select ev.id, user_id, can_edit from event_access where event_id = s.id;
  insert into event_reminders (event_id, user_id, minutes_before)
    select ev.id, user_id, minutes_before from event_reminders where event_id = s.id;
  perform set_config('app.suppress_notify', 'off', true);

  return public.save_event(
    (p - 'recurrence_freq' - 'recurrence_until' - 'recurrence_interval')
    || jsonb_build_object('id', ev.id, 'version', ev.version, 'space_id', ev.space_id));
end $$;

-- Create a calendar; the creator becomes its owner.
create or replace function public.create_space(p_name text)
returns public.spaces language plpgsql security definer set search_path = public as $$
declare s spaces;
begin
  if auth.uid() is null then raise exception 'Не авторизован' using errcode = '42501'; end if;
  insert into spaces (name, created_by) values (trim(p_name), auth.uid()) returning * into s;
  return s;
end $$;

-- Leave a shared event you were added to.
create or replace function public.leave_event(p_event uuid)
returns void language sql security invoker set search_path = public as $$
  delete from event_participants where event_id = p_event and user_id = auth.uid();
$$;

-- Invitation preview for someone who is not a member yet.
create or replace function public.get_invitation(p_token text)
returns table (space_id uuid, space_name text, inviter_name text, email text,
               role public.member_role, is_valid boolean, already_member boolean)
language sql stable security definer set search_path = public as $$
  select i.space_id, s.name, p.display_name, i.email, i.role,
         (i.revoked_at is null and i.expires_at > now()
          and (i.max_uses is null or i.uses < i.max_uses)),
         private.is_member(i.space_id)
    from invitations i
    join spaces s on s.id = i.space_id
    left join profiles p on p.id = i.created_by
   where i.token = p_token;
$$;

create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  inv invitations;
  me profiles;
begin
  if auth.uid() is null then raise exception 'Не авторизован' using errcode = '42501'; end if;
  select * into me from profiles where id = auth.uid();
  select * into inv from invitations where token = p_token for update;
  if not found then raise exception 'Приглашение не найдено' using errcode = 'P0002'; end if;
  if private.is_member(inv.space_id) then return inv.space_id; end if;
  if inv.revoked_at is not null or inv.expires_at <= now()
     or (inv.max_uses is not null and inv.uses >= inv.max_uses) then
    raise exception 'Приглашение больше не действует' using errcode = '22023';
  end if;
  if inv.email is not null and lower(inv.email) <> lower(me.email) then
    raise exception 'Это приглашение отправлено на другой адрес' using errcode = '42501';
  end if;
  insert into space_members (space_id, user_id, role, color)
  values (inv.space_id, auth.uid(), inv.role, private.pick_color(inv.space_id));
  update invitations set uses = uses + 1 where id = inv.id;
  insert into notifications (user_id, space_id, actor_id, type, data)
  select m.user_id, inv.space_id, auth.uid(), 'member_joined',
         jsonb_build_object('name', me.display_name)
    from space_members m where m.space_id = inv.space_id and m.user_id <> auth.uid();
  return inv.space_id;
end $$;

-- Reminder dispatcher, run every minute by pg_cron (see next migration).
-- Turns due reminders into notifications; the app shows them in real time.
create or replace function public.dispatch_reminders()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  occ timestamptz;
  n int := 0;
  v_now timestamptz := now();
begin
  for r in
    select er.user_id, er.minutes_before, e.*
      from event_reminders er join events e on e.id = er.event_id
     where e.starts_at <= v_now + make_interval(mins => er.minutes_before) + interval '1 minute'
       and (e.recurrence_freq is not null or e.starts_at >= v_now - interval '15 minutes')
       and (e.recurrence_until is null or e.recurrence_until >= v_now - interval '1 day')
  loop
    for occ in
      select * from private.event_occurrences(
        r.starts_at, r.timezone, r.recurrence_freq, r.recurrence_interval,
        r.recurrence_until, r.recurrence_exdates,
        v_now + make_interval(mins => r.minutes_before) - interval '10 minutes',
        v_now + make_interval(mins => r.minutes_before))
    loop
      if private.can_view_event_row(r.id, r.space_id, r.owner_id, r.type, r.visibility, r.user_id) then
        insert into reminder_log (event_id, user_id, occurrence_at, minutes_before)
        values (r.id, r.user_id, occ, r.minutes_before)
        on conflict do nothing;
        if found then
          insert into notifications (user_id, space_id, event_id, type, data)
          values (r.user_id, r.space_id, r.id, 'reminder',
                  jsonb_build_object('title', r.title, 'starts_at', occ,
                                     'ends_at', occ + (r.ends_at - r.starts_at),
                                     'minutes_before', r.minutes_before,
                                     'location', r.location));
          n := n + 1;
        end if;
      end if;
    end loop;
  end loop;
  delete from reminder_log where sent_at < v_now - interval '60 days';
  return n;
end $$;

-- ---------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon, public;
revoke all on all functions in schema private from anon, public;

grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.reminder_log from authenticated;
revoke insert on public.notifications from authenticated;

grant execute on all functions in schema private to authenticated;
grant execute on function
  public.list_events(uuid, timestamptz, timestamptz),
  public.search_events(uuid, text),
  public.save_event(jsonb),
  public.exclude_occurrence(uuid, timestamptz),
  public.detach_occurrence(uuid, timestamptz, jsonb),
  public.leave_event(uuid),
  public.create_space(text),
  public.get_invitation(text),
  public.accept_invitation(text)
to authenticated;
revoke execute on function public.dispatch_reminders() from authenticated;
grant execute on function public.get_invitation(text) to anon;

-- ---------------------------------------------------------------------
-- Realtime: clients subscribe to their calendar row (revision bumps)
-- and to their own notifications. RLS decides who receives what.
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.spaces, public.notifications;
  end if;
end $$;

-- Run the reminder dispatcher every minute with pg_cron.
-- On Supabase pg_cron is available on every project; if this migration
-- fails because the extension is not allowed, enable "Cron" in
-- Dashboard -> Integrations, then re-run this file.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

select cron.schedule(
  'shared-calendar-reminders',
  '* * * * *',
  $$ select public.dispatch_reminders(); $$
);
