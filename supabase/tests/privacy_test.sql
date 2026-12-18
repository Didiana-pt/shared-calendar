-- Privacy & permission tests. Runs against a database where
-- supabase_stub.sql and the migrations were applied:
--   psql -v ON_ERROR_STOP=1 -f tests/privacy_test.sql
-- Each check raises an exception on failure, so the script stops there.
\set QUIET on
set client_min_messages = notice;
set timezone = 'UTC';

create schema if not exists test;
grant usage on schema test to authenticated;

create or replace function test.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is distinct from true then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- runs a statement and returns true if it raised an error
create or replace function test.fails(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
grant execute on all functions in schema test to authenticated;

-- ---- users -----------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'anna@example.com',  '{"display_name":"Анна"}'),
  ('00000000-0000-0000-0000-00000000000b', 'boris@example.com', '{"display_name":"Борис"}'),
  ('00000000-0000-0000-0000-00000000000c', 'vera@example.com',  '{"display_name":"Вера"}'),
  ('00000000-0000-0000-0000-00000000000d', 'dan@example.com',   '{"display_name":"Дэн"}');

create or replace function test.login(name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', case name
    when 'A' then '00000000-0000-0000-0000-00000000000a'
    when 'B' then '00000000-0000-0000-0000-00000000000b'
    when 'C' then '00000000-0000-0000-0000-00000000000c'
    when 'D' then '00000000-0000-0000-0000-00000000000d' end, false);
end $$;
grant execute on all functions in schema test to authenticated;

-- shared state between steps (owned by superuser, read via \gset)
\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''
\set C '''00000000-0000-0000-0000-00000000000c'''
\set D '''00000000-0000-0000-0000-00000000000d'''

select test.ok((select count(*) from profiles) = 4, 'profiles are created on sign-up');

-- ---- A creates a calendar and invites B and C -----------------------
set role authenticated;
select test.login('A');
select id as space from create_space('Семья') \gset
select test.ok((select role from space_members where space_id = :'space' and user_id = :A) = 'owner',
               'creator becomes owner');
insert into invitations (space_id) values (:'space') returning token as link_token \gset
insert into invitations (space_id, email, max_uses) values (:'space', 'vera@example.com', 1)
  returning token as vera_token \gset

select test.login('D');
select test.ok(not exists (select 1 from spaces), 'outsider sees no calendars');
select test.ok(test.fails($$insert into space_members (space_id, user_id, color)
  values ((select '$$ || :'space' || $$')::uuid, auth.uid(), '#000000')$$),
  'outsider cannot add himself as a member');
select test.ok(test.fails(format('select accept_invitation(%L)', :'vera_token')),
  'email invitation cannot be used by another address');

select test.login('B');
select test.ok(accept_invitation(:'link_token') = :'space', 'B joins by link');
select test.login('C');
select test.ok(accept_invitation(:'vera_token') = :'space', 'C joins by personal email invite');
select test.ok((select count(*) from space_members where space_id = :'space') = 3, 'calendar has 3 members');
select test.ok((select count(distinct color) from space_members where space_id = :'space') = 3,
  'each member gets a distinct colour');

-- ---- permissions -----------------------------------------------------
select test.login('A');
insert into access_grants (space_id, owner_id, grantee_id, level) values (:'space', :A, :B, 'edit');
select test.login('C');
insert into access_grants (space_id, owner_id, grantee_id, level) values (:'space', :C, :A, 'none');
select test.login('B');
select test.ok(test.fails(format(
  'insert into access_grants (space_id, owner_id, grantee_id, level) values (%L, %L, %L, ''view'')',
  :'space', :A, :C)), 'B cannot grant access to A''s calendar');
select test.ok(test.fails(format(
  'update access_grants set level = ''edit'' where owner_id = %L', :C)) or
  (select count(*) from access_grants where owner_id = :C) = 0,
  'B cannot see or change C''s grants');

-- ---- A's events ------------------------------------------------------
select test.login('A');
select id as pa from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Стоматолог', 'starts_at', '2027-01-10T10:00:00Z',
  'ends_at', '2027-01-10T11:00:00Z', 'type', 'personal')) \gset
select id as priv_a from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Secret surprise', 'starts_at', '2027-01-11T10:00:00Z',
  'ends_at', '2027-01-11T11:00:00Z', 'visibility', 'private')) \gset
select id as custom_a from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Подарок для Бориса', 'starts_at', '2027-01-12T10:00:00Z',
  'ends_at', '2027-01-12T11:00:00Z', 'visibility', 'custom',
  'access', jsonb_build_array(jsonb_build_object('user_id', :C)))) \gset
select id as sab from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Ужин с Борисом', 'type', 'shared',
  'starts_at', '2027-01-13T18:00:00Z', 'ends_at', '2027-01-13T20:00:00Z',
  'participants', jsonb_build_array(jsonb_build_object('user_id', :B)),
  'reminders', jsonb_build_array(30))) \gset

-- ---- C's events ------------------------------------------------------
select test.login('C');
select id as pc from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Йога', 'starts_at', '2027-01-10T07:00:00Z',
  'ends_at', '2027-01-10T08:00:00Z')) \gset
select id as sc from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Кино с Борисом', 'type', 'shared',
  'starts_at', '2027-01-14T18:00:00Z', 'ends_at', '2027-01-14T20:00:00Z',
  'participants', jsonb_build_array(jsonb_build_object('user_id', :B)))) \gset

-- ---- visibility checks ----------------------------------------------
select test.login('B');
select test.ok(exists (select 1 from events where id = :'pa'), 'B (edit grant) sees A''s personal event');
select test.ok(exists (select 1 from events where id = :'sab'), 'B sees shared event he participates in');
select test.ok(not exists (select 1 from events where id = :'priv_a'), 'B does not see A''s private event');
select test.ok(not exists (select 1 from events where id = :'custom_a'),
  'B does not see A''s event shared only with C, despite full access');
select test.ok(not exists (select 1 from events where id = :'pc'),
  'B does not see C''s personal event (default = shared only)');
select test.ok(exists (select 1 from events where id = :'sc'), 'B sees C''s shared event with him');
select test.ok(not exists (select 1 from search_events(:'space', 'secret')), 'search does not leak private events');
select test.ok((select count(*) from list_events(:'space', '2027-01-01', '2027-02-01')) = 3,
  'B lists exactly his 3 visible events');
select test.ok(not exists (select 1 from event_reminders where event_id = :'sab'),
  'B does not see A''s reminders');

select test.login('C');
select test.ok(not exists (select 1 from events where id = :'pa'), 'C does not see A''s personal event');
select test.ok(exists (select 1 from events where id = :'sab'),
  'C sees A''s shared event (A''s default access = shared only)');
select test.ok(exists (select 1 from events where id = :'custom_a'), 'C sees event A shared with her personally');
select test.ok(not exists (select 1 from events where id = :'priv_a'), 'C does not see A''s private event');

select test.login('A');
select test.ok(not exists (select 1 from events where id = :'pc'), 'A does not see C''s personal event (no access)');
select test.ok(not exists (select 1 from events where id = :'sc'), 'A does not see C''s shared events (no access)');
select test.ok(not exists (select 1 from event_participants where event_id = :'sc'),
  'A cannot read participants of an event hidden from her');

select test.login('D');
select test.ok(not exists (select 1 from events), 'outsider sees no events');
select test.ok((select count(*) from profiles) = 1, 'outsider sees only his own profile');
select test.ok(test.fails(format($$select save_event(jsonb_build_object('space_id', %L, 'title', 'x',
  'starts_at', now(), 'ends_at', now()))$$, :'space')), 'outsider cannot create events in the calendar');

-- ---- editing ---------------------------------------------------------
select test.login('B');
select version as pa_v from events where id = :'pa' \gset
select test.ok((select title from save_event(jsonb_build_object(
  'id', :'pa', 'version', :pa_v, 'title', 'Стоматолог (перенос)',
  'starts_at', '2027-01-10T12:00:00Z', 'ends_at', '2027-01-10T13:00:00Z'))) = 'Стоматолог (перенос)',
  'B edits A''s event thanks to the edit grant');
select test.ok(test.fails(format('update events set visibility = ''space'' where id = %L', :'pa')),
  'B cannot change visibility of A''s event');
select test.ok(test.fails(format('update events set owner_id = %L where id = %L', :B, :'pa')),
  'B cannot take over A''s event');
select test.ok(test.fails(format($$select save_event(jsonb_build_object('id', %L, 'version', %s,
  'title', 'stale', 'starts_at', '2027-01-10T12:00:00Z', 'ends_at', '2027-01-10T13:00:00Z'))$$,
  :'pa', :pa_v)), 'stale version is rejected (no silent overwrite)');

select test.login('C');
select test.ok(test.fails(format($$select save_event(jsonb_build_object('id', %L, 'version', 1,
  'title', 'hack', 'starts_at', '2027-01-13T18:00:00Z', 'ends_at', '2027-01-13T20:00:00Z'))$$, :'sab')),
  'C (view-only on shared) cannot edit A''s shared event');
update events set title = 'hack' where id = :'sab';
select test.ok((select title from events where id = :'sab') = 'Ужин с Борисом', 'direct update by C has no effect');
select test.ok(test.fails(format('insert into event_participants (event_id, user_id) values (%L, %L)', :'sab', :C)),
  'C cannot add herself to A''s shared event');
delete from events where id = :'sab';
select test.login('A');
select test.ok(exists (select 1 from events where id = :'sab'), 'C cannot delete A''s shared event');

-- participant B edits the shared event: everyone is notified
select test.login('B');
select version as sab_v from events where id = :'sab' \gset
select null from save_event(jsonb_build_object('id', :'sab', 'version', :sab_v, 'title', 'Ужин с Борисом',
  'type', 'shared', 'starts_at', '2027-01-13T19:00:00Z', 'ends_at', '2027-01-13T21:00:00Z',
  'participants', jsonb_build_array(jsonb_build_object('user_id', :B), jsonb_build_object('user_id', :C))));
select test.ok(test.fails(format('update event_participants set can_edit = false where event_id = %L', :'sab')),
  'only the author can restrict a participant''s editing right');
select test.ok(test.fails(format('insert into notifications (user_id, type) values (%L, ''reminder'')', :A)),
  'clients cannot forge notifications');

select test.login('A');
select test.ok(exists (select 1 from notifications where event_id = :'sab' and type = 'event_time_changed'
  and actor_id = :B), 'A is notified that B moved the shared event');
select test.ok((select count(*) from notifications where type = 'member_joined') = 2,
  'A is notified when B and C join');
select test.ok(not exists (select 1 from notifications where user_id <> auth.uid()),
  'A reads only her own notifications');
select test.login('C');
select test.ok(exists (select 1 from notifications where event_id = :'sab' and type = 'added_to_event'),
  'C is notified about being added');

select test.login('B');
select test.ok(exists (select 1 from notifications where event_id = :'sab' and type = 'shared_event_created'),
  'B was notified about the new shared event');
select test.ok(not exists (select 1 from notifications where event_id = :'sab' and type = 'event_time_changed'),
  'the person who made a change is not notified about it');

-- ---- grant revocation is immediate ----------------------------------
select test.login('A');
update access_grants set level = 'none' where owner_id = :A and grantee_id = :B;
select test.login('B');
select test.ok(not exists (select 1 from events where id = :'pa'), 'revoking access hides events immediately');
select test.ok(exists (select 1 from events where id = :'sab'), 'shared events with B stay visible');

-- ---- recurrence ------------------------------------------------------
select test.ok((select array_agg(o order by o)::text from private.event_occurrences(
  '2027-01-31T09:00:00Z', 'UTC', 'monthly', 1, null, '{}', '2027-01-01', '2027-05-01') as t(o))
  = '{"2027-01-31 09:00:00+00","2027-02-28 09:00:00+00","2027-03-31 09:00:00+00","2027-04-30 09:00:00+00"}',
  'monthly recurrence clamps to month end without drifting');
select test.ok((select count(*) from private.event_occurrences(
  '2027-03-20T08:00:00Z', 'Europe/Berlin', 'daily', 1, null, '{}', '2027-03-20', '2027-04-02')) = 13,
  'daily recurrence across DST');
select test.ok((select min(o) from private.event_occurrences(
  '2027-03-20T08:00:00Z', 'Europe/Berlin', 'daily', 1, null, '{}', '2027-03-30', '2027-04-02') as t(o))
  = '2027-03-30T07:00:00Z', 'daily recurrence keeps local wall-clock time after DST switch');
select test.ok((select count(*) from private.event_occurrences(
  '2027-01-04T08:00:00Z', 'UTC', 'weekly', 2, '2027-03-01', '{2027-01-18 08:00:00+00}', '2027-01-01', '2027-12-31')) = 3,
  'bi-weekly recurrence honours "until" and exclusions');

select test.login('A');
select id as series, version as series_v from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Планёрка', 'type', 'shared', 'starts_at', '2026-11-02T09:00:00Z',
  'ends_at', '2026-11-02T09:30:00Z', 'recurrence_freq', 'weekly',
  'participants', jsonb_build_array(jsonb_build_object('user_id', :B)))) \gset
select test.ok(exists (select 1 from list_events(:'space', '2027-06-01', '2027-06-30') where id = :'series'),
  'recurring series appears in later ranges');
select test.login('B');
select id as detached from detach_occurrence(:'series', '2026-11-16T09:00:00Z',
  jsonb_build_object('title', 'Планёрка (перенесена)', 'type', 'shared',
    'starts_at', '2026-11-16T11:00:00Z', 'ends_at', '2026-11-16T11:30:00Z')) \gset
select test.ok((select owner_id from events where id = :'detached') = :A,
  'detached occurrence keeps the series'' author');
select test.ok((select '2026-11-16T09:00:00Z' = any (recurrence_exdates) from events where id = :'series'),
  'detached occurrence is excluded from the series');
select test.ok(exists (select 1 from event_participants where event_id = :'detached' and user_id = :B),
  'detached occurrence keeps participants');

-- ---- reminders -------------------------------------------------------
select test.login('A');
select id as soon from save_event(jsonb_build_object(
  'space_id', :'space', 'title', 'Скоро', 'starts_at', now() + interval '5 minutes',
  'ends_at', now() + interval '35 minutes', 'reminders', jsonb_build_array(10, 60))) \gset
reset role;
select test.ok(dispatch_reminders() >= 1, 'dispatcher fires due reminders');
select test.ok(dispatch_reminders() = 0, 'each reminder fires only once');
select test.ok(exists (select 1 from notifications where event_id = :'soon' and type = 'reminder'
  and (data ->> 'minutes_before')::int = 10), 'reminder notification created');
select test.ok(not exists (select 1 from notifications where event_id = :'soon' and type = 'reminder'
  and (data ->> 'minutes_before')::int = 60), 'reminder that was due long ago is not sent late');
set role authenticated;
select test.login('A');
select test.ok(test.fails('select dispatch_reminders()'), 'clients cannot run the dispatcher');

-- ---- leaving and deleting -------------------------------------------
select test.login('C');
delete from space_members where space_id = :'space' and user_id = auth.uid();
reset role;
select test.ok(exists (select 1 from events where id = :'sc' and owner_id = :B),
  'when C leaves, her shared event passes to participant B');
select test.ok(not exists (select 1 from events where id = :'pc'), 'C''s personal events leave with her');
select test.ok(not exists (select 1 from event_participants where user_id = :C), 'C removed from participants');
set role authenticated;

select test.login('B');
select test.ok(test.fails(format('delete from space_members where space_id = %L and user_id = %L', :'space', :A))
  or exists (select 1 from space_members where user_id = :A), 'member cannot remove the owner');

select test.login('A');
delete from events where id = :'sab';
select test.login('B');
select test.ok(exists (select 1 from notifications where type = 'event_cancelled'
  and data ->> 'title' = 'Ужин с Борисом'), 'participants are told when a shared event is deleted');

select test.login('A');
delete from spaces where id = :'space';
reset role;
select test.ok(not exists (select 1 from events where space_id = :'space'), 'deleting a calendar removes its events');

\echo ALL PRIVACY TESTS PASSED
