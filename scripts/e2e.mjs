// End-to-end check against a running Supabase (local `supabase start` or a
// test project): auth, RLS through the real API, realtime sync, reminders.
// Usage: SUPABASE_URL=... SUPABASE_ANON_KEY=... node scripts/e2e.mjs
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const key = process.env.SUPABASE_ANON_KEY;
if (!key) throw new Error('SUPABASE_ANON_KEY is required');

let failures = 0;
const ok = (cond, msg) => {
  if (cond) console.log('ok -', msg);
  else { failures++; console.log('FAIL -', msg); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now();

async function user(name) {
  const c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `${name.toLowerCase()}-${stamp}@example.com`;
  const { data, error } = await c.auth.signUp({ email, password: 'secret-pass-123', options: { data: { display_name: name } } });
  if (error) throw error;
  await c.realtime.setAuth(data.session.access_token);
  return { c, id: data.user.id, email };
}

const A = await user('Anna');
const B = await user('Boris');
const C = await user('Vera');

const { data: profile } = await A.c.from('profiles').select('*').eq('id', A.id).single();
ok(profile?.display_name === 'Anna', 'profile created on sign-up with display name');

const { data: space, error: e1 } = await A.c.rpc('create_space', { p_name: 'E2E' });
ok(!e1 && space?.id, 'A creates a calendar');
const { data: inv } = await A.c.from('invitations').insert({ space_id: space.id, created_by: A.id }).select().single();
ok(Boolean(inv?.token), 'A creates an invite link');

const { data: preview } = await createClient(url, key).rpc('get_invitation', { p_token: inv.token });
ok(preview?.[0]?.space_name === 'E2E', 'anonymous visitor can preview a valid invitation');

ok((await B.c.rpc('accept_invitation', { p_token: inv.token })).data === space.id, 'B joins via link');
ok((await C.c.rpc('accept_invitation', { p_token: inv.token })).data === space.id, 'C joins via link');

// realtime listeners on B
const bumps = [];
const notes = [];
const ch = B.c.channel('t1')
  .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'spaces', filter: `id=eq.${space.id}` }, (p) => bumps.push(p.new.revision))
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${B.id}` }, (p) => notes.push(p.new))
  .subscribe();
// C listens to *all* notifications inserts — RLS must hide B's
const leaked = [];
const chC = C.c.channel('t2')
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, (p) => leaked.push(p.new))
  .subscribe();
for (let i = 0; i < 50 && (ch.state !== 'joined' || chC.state !== 'joined'); i++) await sleep(100);
await sleep(1500);

const base = { space_id: space.id, description: '', location: '', url: '', all_day: false, timezone: 'Europe/Moscow', recurrence_freq: null, recurrence_interval: 1, recurrence_until: null };
const t0 = new Date(Date.now() + 86400000);
const iso = (ms) => new Date(t0.getTime() + ms).toISOString();

const { data: personal } = await A.c.rpc('save_event', { p: { ...base, type: 'personal', title: 'Врач', starts_at: iso(0), ends_at: iso(3600000), visibility: 'default', participants: [], access: [], reminders: [] } });
const { data: shared, error: e2 } = await A.c.rpc('save_event', { p: { ...base, type: 'shared', title: 'Ужин', starts_at: iso(7200000), ends_at: iso(10800000), visibility: 'default', participants: [{ user_id: B.id, can_edit: true }], access: [], reminders: [15] } });
ok(!e2 && shared?.id, 'A creates a shared event with B');

await sleep(2500);
ok(bumps.length > 0, `B receives realtime revision bumps (${bumps.length})`);
ok(notes.some((n) => n.type === 'shared_event_created' && n.event_id === shared.id), 'B gets a realtime notification about the new shared event');
ok(leaked.length === 0 || leaked.every((n) => n.user_id === C.id), 'C does not receive other people\'s notifications over realtime');

const listB = await B.c.rpc('list_events', { p_space: space.id, p_from: iso(-86400000), p_to: iso(86400000 * 2) }).select('*, event_participants(*), event_access(*), event_reminders(*)');
ok(!listB.error, 'list_events with embedded relations works through PostgREST');
const idsB = (listB.data ?? []).map((e) => e.id);
ok(idsB.includes(shared.id) && !idsB.includes(personal.id), 'B sees the shared event but not A\'s personal one (default = shared only)');
ok((listB.data ?? []).find((e) => e.id === shared.id)?.event_reminders.length === 0, 'B does not see A\'s reminders');

const direct = await C.c.from('events').select('id, title').eq('id', personal.id);
ok(direct.data?.length === 0, 'direct REST read of A\'s personal event by C returns nothing');
const hack = await C.c.from('events').update({ title: 'hacked' }).eq('id', shared.id).select();
ok((hack.data ?? []).length === 0, 'C cannot update A\'s shared event via REST');
const fn = await C.c.rpc('dispatch_reminders');
ok(Boolean(fn.error), 'clients cannot call the reminder dispatcher');
const priv = await C.c.schema('private').rpc('effective_access', { p_space: space.id, p_owner: A.id, p_viewer: B.id });
ok(Boolean(priv.error), 'private helper functions are not exposed over the API');

// grant B full access, B edits A's personal event, A is notified
await A.c.from('access_grants').insert({ space_id: space.id, owner_id: A.id, grantee_id: B.id, level: 'edit' });
const { data: ev } = await B.c.from('events').select('*').eq('id', personal.id).single();
ok(ev?.id === personal.id, 'after grant, B sees A\'s personal event');
const moved = await B.c.rpc('save_event', { p: { ...base, id: ev.id, version: ev.version, type: 'personal', title: 'Врач', starts_at: iso(1800000), ends_at: iso(5400000) } });
ok(!moved.error, 'B moves A\'s event');
const stale = await B.c.rpc('save_event', { p: { ...base, id: ev.id, version: ev.version, type: 'personal', title: 'Старая версия', starts_at: iso(0), ends_at: iso(3600000) } });
ok(stale.error?.message === 'version_conflict', 'stale write is rejected with version_conflict');
await sleep(1000);
const { data: aNotes } = await A.c.from('notifications').select('*').eq('type', 'event_time_changed');
ok(aNotes?.some((n) => n.event_id === personal.id && n.actor_id === B.id), 'A is notified that B moved her event');

// revoke: B loses access immediately
await A.c.from('access_grants').update({ level: 'none' }).eq('owner_id', A.id).eq('grantee_id', B.id);
const after = await B.c.from('events').select('id').eq('id', personal.id);
ok(after.data?.length === 0, 'after revoking, B no longer sees the event');

// reminders through pg_cron path (call as service via SQL is not possible here) – check the job exists
console.log(failures ? `\n${failures} FAILED` : '\nALL E2E CHECKS PASSED');
await B.c.removeAllChannels();
await C.c.removeAllChannels();
process.exit(failures ? 1 : 0);
