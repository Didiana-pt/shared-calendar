import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import * as api from '../lib/api';
import type { AccessGrant, AppNotification, CalendarEvent, Person, Profile, Space } from '../lib/types';

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return { session, loading, recovery, clearRecovery: () => setRecovery(false) };
}

export function useProfile(userId: string | undefined) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const reload = useCallback(async () => {
    if (!userId) return;
    // the profile row is created by a trigger right after sign-up
    for (let i = 0; i < 5; i++) {
      try {
        setProfile(await api.getProfile(userId));
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }, [userId]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { profile, setProfile, reload };
}

export function useSpaces(userId: string | undefined) {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const reload = useCallback(async () => {
    if (!userId) return;
    setSpaces(await api.listSpaces());
  }, [userId]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { spaces, reload };
}

/**
 * Members, permissions and a live "revision" of one calendar.
 * Every change in the calendar (events, participants, permissions,
 * membership) bumps spaces.revision in the database; we listen to that row
 * over Supabase Realtime and re-fetch. Because the re-fetch goes through
 * RLS again, revoked access disappears instantly as well.
 */
export function useSpaceLive(space: Space | null, onSpaceGone: () => void) {
  const [people, setPeople] = useState<Person[]>([]);
  const [grants, setGrants] = useState<AccessGrant[]>([]);
  const [revision, setRevision] = useState(0);
  const [online, setOnline] = useState(true);
  const goneRef = useRef(onSpaceGone);
  goneRef.current = onSpaceGone;

  const spaceId = space?.id;

  const reloadMeta = useCallback(async () => {
    if (!spaceId) return;
    const [p, g] = await Promise.all([api.listPeople(spaceId), api.listGrants(spaceId)]);
    setPeople(p);
    setGrants(g);
  }, [spaceId]);

  useEffect(() => {
    if (!spaceId) return;
    reloadMeta();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setRevision((r) => r + 1);
        reloadMeta().catch(() => goneRef.current());
      }, 120);
    };
    const channel = supabase
      .channel(`space-${spaceId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'spaces', filter: `id=eq.${spaceId}` }, bump)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'spaces' }, (payload) => {
        if ((payload.old as any)?.id === spaceId) goneRef.current();
      })
      .subscribe((status) => {
        setOnline(status === 'SUBSCRIBED');
        // after a reconnect, catch up on anything missed
        if (status === 'SUBSCRIBED') bump();
      });
    const onFocus = () => bump();
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', onFocus);
      supabase.removeChannel(channel);
    };
  }, [spaceId, reloadMeta]);

  const peopleById = useMemo(() => new Map(people.map((p) => [p.user_id, p])), [people]);
  return { people, peopleById, grants, revision, online, reloadMeta, bump: () => setRevision((r) => r + 1) };
}

/** Events of the visible range, re-fetched on every revision bump. */
export function useEvents(spaceId: string | undefined, from: Date, to: Date, revision: number) {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const fromMs = from.getTime();
  const toMs = to.getTime();

  const load = useCallback(async () => {
    if (!spaceId) return;
    const my = ++seq.current;
    setLoading(true);
    try {
      const data = await api.listEvents(spaceId, new Date(fromMs), new Date(toMs));
      if (my === seq.current) {
        setEvents(data);
        setError(null);
      }
    } catch (e: any) {
      if (my === seq.current) setError(e.message);
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [spaceId, fromMs, toMs]);

  useEffect(() => {
    load();
  }, [load, revision]);

  return { events, setEvents, loading, error, reload: load };
}

export function useNotifications(userId: string | undefined, onNew: (n: AppNotification) => void) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const cb = useRef(onNew);
  cb.current = onNew;

  const reload = useCallback(async () => {
    if (!userId) return;
    setItems(await api.listNotifications());
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    reload();
    const channel = supabase
      .channel(`notifications-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        (payload) => {
          const n = payload.new as AppNotification;
          setItems((prev) => (prev.some((x) => x.id === n.id) ? prev : [n, ...prev]));
          cb.current(n);
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, reload]);

  const unread = items.filter((n) => !n.read_at).length;
  const markAllRead = async () => {
    const ids = items.filter((n) => !n.read_at).map((n) => n.id);
    setItems((prev) => prev.map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })));
    await api.markNotificationsRead(ids);
  };
  const clear = async () => {
    setItems([]);
    await api.clearNotifications();
  };
  return { items, unread, markAllRead, clear, reload };
}

export function useMediaQuery(q: string) {
  const [match, setMatch] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const h = () => setMatch(m.matches);
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, [q]);
  return match;
}

export function useLocalState<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  }, [key, v]);
  return [v, setV] as const;
}
