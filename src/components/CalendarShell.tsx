import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, addHours, setHours, startOfDay, startOfHour } from 'date-fns';
import * as api from '../lib/api';
import { expandAll, localTimeZone } from '../lib/recurrence';
import { viewRange, shiftCursor } from '../lib/dates';
import { canDeleteEvent, canEditEvent, eventPeople, isParticipant } from '../lib/permissions';
import type { AppNotification, CalendarEvent, EventDraft, Occurrence, Profile, Space, ViewMode } from '../lib/types';
import { useEvents, useLocalState, useMediaQuery, useNotifications, useSpaceLive } from '../hooks/data';
import { Sidebar } from './Sidebar';
import { Toolbar } from './Toolbar';
import { MonthView } from '../views/MonthView';
import { TimeGrid } from '../views/TimeGrid';
import { ListView } from '../views/ListView';
import { EventDetails } from './EventDetails';
import { EventEditor, type SaveScope } from './EventEditor';
import { SettingsModal, type SettingsTab } from './Settings';
import { NotificationsPanel, notificationText } from './Notifications';
import { SearchPanel } from './SearchPanel';
import { Icon, useToast } from './ui';

export interface Filters {
  hidden: string[];
  personal: boolean;
  shared: boolean;
}

interface EditorState {
  draft: EventDraft;
  event?: CalendarEvent;
  occurrence?: Occurrence;
}

export interface ShellProps {
  me: Profile;
  onProfileChange: (p: Profile) => void;
  spaces: Space[];
  space: Space;
  onSwitchSpace: (id: string) => void;
  reloadSpaces: () => Promise<void> | void;
  onSignOut: () => void;
}

export function CalendarShell(props: ShellProps) {
  const { me, space } = props;
  const toast = useToast();
  const isMobile = useMediaQuery('(max-width: 760px)');
  const [view, setView] = useLocalState<ViewMode>('view', window.innerWidth <= 760 ? 'list' : 'week');
  const [cursor, setCursor] = useState(() => new Date());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [filters, setFilters] = useLocalState<Filters>(`filters:${space.id}`, { hidden: [], personal: true, shared: true });
  const [selected, setSelected] = useState<{ occ: Occurrence; anchor: DOMRect | null } | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [settings, setSettings] = useState<SettingsTab | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const live = useSpaceLive(space, () => {
    toast({ text: 'Календарь больше недоступен', kind: 'error' });
    props.reloadSpaces();
  });
  const { people, peopleById, grants, revision } = live;

  const range = useMemo(() => viewRange(view, cursor), [view, cursor]);
  const { events, setEvents, reload, error } = useEvents(space.id, range.from, range.to, revision);

  // "Today" agenda in the sidebar, independent of the current view.
  const todayStart = useMemo(() => startOfDay(new Date()), []);
  const today = useEvents(space.id, todayStart, addDays(todayStart, 1), revision);

  const passes = useCallback(
    (ev: CalendarEvent) => {
      if (ev.type === 'shared' ? !filters.shared : !filters.personal) return false;
      return eventPeople(ev).some((id) => !filters.hidden.includes(id));
    },
    [filters],
  );

  const occurrences = useMemo(
    () => expandAll(events.filter(passes), range.from, range.to),
    [events, passes, range],
  );
  const todayOccurrences = useMemo(
    () => expandAll(today.events.filter(passes), todayStart, addDays(todayStart, 1)),
    [today.events, passes, todayStart],
  );

  const can = useMemo(
    () => ({
      edit: (ev: CalendarEvent) => canEditEvent(ev, me.id, grants, peopleById),
      delete: (ev: CalendarEvent) => canDeleteEvent(ev, me.id, grants, peopleById),
    }),
    [me.id, grants, peopleById],
  );

  // ---- notifications -------------------------------------------------------
  const onNotification = useCallback(
    (n: AppNotification) => {
      const text = notificationText(n, peopleById);
      toast({ text, kind: 'info' });
      if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
        try {
          new Notification('Общий календарь', { body: text, tag: n.id });
        } catch {
          /* some mobile browsers only allow notifications from a service worker */
        }
      }
    },
    [peopleById, toast],
  );
  const notifications = useNotifications(me.id, onNotification);

  // ---- actions -------------------------------------------------------------
  const blankDraft = useCallback(
    (start: Date, end: Date, allDay = false): EventDraft => ({
      space_id: space.id,
      type: 'personal',
      title: '',
      description: '',
      location: '',
      url: '',
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      all_day: allDay,
      timezone: me.timezone && me.timezone !== 'UTC' ? me.timezone : localTimeZone(),
      recurrence_freq: null,
      recurrence_interval: 1,
      recurrence_until: null,
      visibility: 'default',
      participants: [],
      access: [],
      reminders: [10],
    }),
    [space.id, me.timezone],
  );

  const openCreate = useCallback(
    (start?: Date, end?: Date, allDay = false) => {
      let s = start;
      if (!s) {
        const base = view === 'day' || view === 'week' || view === 'month' ? cursor : new Date();
        const now = new Date();
        s = startOfDay(base).getTime() === startOfDay(now).getTime()
          ? startOfHour(addHours(now, 1))
          : setHours(startOfDay(base), 9);
      }
      const e = end ?? (allDay ? addDays(startOfDay(s), 1) : addHours(s, 1));
      setSelected(null);
      setEditor({ draft: blankDraft(allDay ? startOfDay(s) : s, e, allDay) });
    },
    [blankDraft, cursor, view],
  );

  const openEdit = useCallback((occ: Occurrence) => {
    setSelected(null);
    const d = api.draftFromEvent(occ.event);
    // the editor works with the clicked occurrence's dates
    setEditor({ draft: { ...d, starts_at: occ.start.toISOString(), ends_at: occ.end.toISOString() }, event: occ.event, occurrence: occ });
  }, []);

  const handleError = useCallback(
    (e: any) => {
      toast({ text: e?.message ?? 'Ошибка', kind: 'error' });
      if (e?.code === 'conflict' || e?.code === 'forbidden') reload();
    },
    [reload, toast],
  );

  const save = useCallback(
    async (draft: EventDraft, scope: SaveScope, state: EditorState) => {
      try {
        const occ = state.occurrence;
        const ev = state.event;
        if (ev && occ?.seriesStart && scope === 'single') {
          await api.detachOccurrence(ev.id, occ.seriesStart, draft);
        } else if (ev && occ?.seriesStart && scope === 'series') {
          // shift the whole series by the same amount the occurrence moved
          const dStart = new Date(draft.starts_at).getTime() - occ.start.getTime();
          const dEnd = new Date(draft.ends_at).getTime() - occ.end.getTime();
          await api.saveEvent({
            ...draft,
            starts_at: new Date(new Date(ev.starts_at).getTime() + dStart).toISOString(),
            ends_at: new Date(new Date(ev.ends_at).getTime() + dEnd).toISOString(),
          });
        } else {
          await api.saveEvent(draft);
        }
        setEditor(null);
        toast({ text: draft.id ? 'Изменения сохранены' : 'Событие создано', kind: 'success' });
        reload();
        today.reload();
      } catch (e) {
        handleError(e);
        throw e;
      }
    },
    [handleError, reload, toast, today],
  );

  const remove = useCallback(
    async (occ: Occurrence, scope: SaveScope) => {
      const ev = occ.event;
      try {
        if (occ.seriesStart && scope === 'single') {
          await api.excludeOccurrence(ev.id, occ.seriesStart);
        } else if (can.delete(ev)) {
          await api.deleteEvent(ev.id);
        } else if (isParticipant(ev, me.id)) {
          await api.leaveEvent(ev.id);
        } else {
          throw new Error('Недостаточно прав для удаления');
        }
        setSelected(null);
        setEditor(null);
        setEvents((prev) => (scope === 'single' && occ.seriesStart ? prev : prev.filter((e) => e.id !== ev.id)));
        toast({ text: can.delete(ev) || scope === 'single' ? 'Событие удалено' : 'Вы вышли из события', kind: 'success' });
        reload();
        today.reload();
      } catch (e) {
        handleError(e);
      }
    },
    [can, handleError, me.id, reload, setEvents, toast, today],
  );

  /** drag & drop / resize */
  const move = useCallback(
    async (occ: Occurrence, start: Date, end: Date) => {
      const ev = occ.event;
      if (start.getTime() === occ.start.getTime() && end.getTime() === occ.end.getTime()) return;
      // optimistic update for single events
      if (!occ.seriesStart) {
        setEvents((prev) => prev.map((e) => (e.id === ev.id ? { ...e, starts_at: start.toISOString(), ends_at: end.toISOString() } : e)));
      }
      try {
        if (occ.seriesStart) {
          const d = api.draftFromEvent(ev);
          await api.detachOccurrence(ev.id, occ.seriesStart, { ...d, starts_at: start.toISOString(), ends_at: end.toISOString() });
          toast({ text: 'Перенесено только это повторение', kind: 'success' });
        } else {
          await api.moveEvent(ev, start, end);
        }
        reload();
        today.reload();
      } catch (e) {
        handleError(e);
        reload();
      }
    },
    [handleError, reload, setEvents, toast, today],
  );

  const select = useCallback((occ: Occurrence, anchor: DOMRect | null) => setSelected({ occ, anchor }), []);

  const goTo = useCallback(
    (date: Date, v?: ViewMode) => {
      setCursor(date);
      if (v) setView(v);
      if (isMobile) setSidebarOpen(false);
    },
    [isMobile, setView],
  );

  const openEventById = useCallback(
    async (eventId: string, when?: string) => {
      const ev = await api.getEvent(eventId).catch(() => null);
      if (!ev) {
        toast({ text: 'Событие удалено или недоступно', kind: 'info' });
        return;
      }
      const date = when ? new Date(when) : new Date(ev.starts_at);
      setCursor(date);
      const occ = expandAll([ev], startOfDay(date), addDays(startOfDay(date), 1))[0] ?? {
        key: ev.id, event: ev, start: new Date(ev.starts_at), end: new Date(ev.ends_at), seriesStart: null,
      };
      setSelected({ occ, anchor: null });
    },
    [toast],
  );

  // ---- keyboard shortcuts ----------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (editor || settings) return;
      const k = e.key.toLowerCase();
      if (k === 'c' || k === 'с') { e.preventDefault(); openCreate(); }
      else if (k === 't' || k === 'е') setCursor(new Date());
      else if (k === 'm' || k === 'ь') setView('month');
      else if (k === 'w' || k === 'ц') setView('week');
      else if (k === 'd' || k === 'в') setView('day');
      else if (k === 'l' || k === 'д') setView('list');
      else if (k === '/') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === 'ArrowLeft') setCursor((c) => shiftCursor(view, c, -1));
      else if (e.key === 'ArrowRight') setCursor((c) => shiftCursor(view, c, 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor, settings, openCreate, setView, view]);

  const viewProps = {
    occurrences,
    people: peopleById,
    me: me.id,
    cursor,
    canEdit: can.edit,
    onSelect: select,
    onCreate: openCreate,
    onMove: move,
    onOpenDay: (d: Date) => goTo(d, 'day'),
  };

  return (
    <div className={`app ${sidebarOpen ? 'sidebar-open' : ''}`}>
      <Sidebar
        me={me}
        spaces={props.spaces}
        space={space}
        people={people}
        filters={filters}
        setFilters={setFilters}
        cursor={cursor}
        onPickDate={(d) => goTo(d)}
        onSwitchSpace={props.onSwitchSpace}
        onCreate={() => openCreate()}
        onOpenSettings={(tab) => setSettings(tab)}
        todayOccurrences={todayOccurrences}
        onSelect={select}
        onClose={() => setSidebarOpen(false)}
      />
      {sidebarOpen && <div className="scrim" onClick={() => setSidebarOpen(false)} />}

      <main className="main">
        <Toolbar
          view={view}
          setView={setView}
          cursor={cursor}
          setCursor={setCursor}
          onMenu={() => setSidebarOpen(true)}
          query={query}
          setQuery={setQuery}
          searchRef={searchRef}
          unread={notifications.unread}
          onBell={() => setNotifOpen((v) => !v)}
          online={live.online}
          onCreate={() => openCreate()}
          me={me}
          onProfile={() => setSettings('profile')}
        />
        {error && <div className="banner banner-error">Не удалось загрузить события: {error}</div>}
        <div className="view-container">
          {view === 'month' && <MonthView {...viewProps} />}
          {(view === 'week' || view === 'day') && <TimeGrid {...viewProps} days={view === 'day' ? 1 : 7} />}
          {view === 'list' && <ListView {...viewProps} onLoadMore={() => setCursor((c) => addDays(c, 90))} />}
        </div>

        {query.trim().length >= 2 && (
          <SearchPanel
            spaceId={space.id}
            query={query}
            people={people}
            revision={revision}
            onClose={() => setQuery('')}
            onPick={(ev, when) => {
              setQuery('');
              openEventById(ev.id, when);
            }}
            onOnlyPerson={(id) => {
              setFilters((f) => ({ ...f, hidden: people.map((p) => p.user_id).filter((x) => x !== id) }));
              setQuery('');
              setView('list');
              setCursor(new Date());
            }}
          />
        )}

        {notifOpen && (
          <NotificationsPanel
            items={notifications.items}
            people={peopleById}
            onClose={() => {
              setNotifOpen(false);
              notifications.markAllRead();
            }}
            onClear={notifications.clear}
            onOpen={(n) => {
              setNotifOpen(false);
              notifications.markAllRead();
              if (n.space_id && n.space_id !== space.id) {
                props.onSwitchSpace(n.space_id);
                return;
              }
              if (n.event_id) openEventById(n.event_id, n.data?.starts_at);
              else if (n.data?.starts_at) goTo(new Date(n.data.starts_at), 'day');
            }}
          />
        )}
      </main>

      <button className="fab" onClick={() => openCreate()} aria-label="Новое событие">
        <Icon name="plus" size={24} />
      </button>

      {selected && (
        <EventDetails
          occ={selected.occ}
          anchor={isMobile ? null : selected.anchor}
          people={peopleById}
          me={me.id}
          canEdit={can.edit(selected.occ.event)}
          canDelete={can.delete(selected.occ.event)}
          onClose={() => setSelected(null)}
          onEdit={() => openEdit(selected.occ)}
          onDelete={(scope) => remove(selected.occ, scope)}
        />
      )}

      {editor && (
        <EventEditor
          key={editor.event?.id ?? 'new'}
          initial={editor.draft}
          event={editor.event}
          occurrence={editor.occurrence}
          me={me}
          people={people}
          peopleById={peopleById}
          canEdit={editor.event ? can.edit(editor.event) : true}
          canDelete={editor.event ? can.delete(editor.event) : false}
          onClose={() => setEditor(null)}
          onSave={(d, scope) => save(d, scope, editor)}
          onDelete={editor.occurrence ? (scope) => remove(editor.occurrence!, scope) : undefined}
        />
      )}

      {settings && (
        <SettingsModal
          tab={settings}
          setTab={setSettings}
          me={me}
          onProfileChange={props.onProfileChange}
          space={space}
          spaces={props.spaces}
          people={people}
          grants={grants}
          reloadMeta={live.reloadMeta}
          reloadSpaces={props.reloadSpaces}
          onSwitchSpace={props.onSwitchSpace}
          onSignOut={props.onSignOut}
          onClose={() => setSettings(null)}
        />
      )}
    </div>
  );
}
