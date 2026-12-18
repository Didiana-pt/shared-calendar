import { useEffect, useRef, useState } from 'react';
import { addDays, addMonths, isSameDay, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';
import { capitalize, fmt, timeLabel, WEEK } from '../lib/dates';
import type { Occurrence, Person, Profile, Space } from '../lib/types';
import type { Filters } from './CalendarShell';
import type { SettingsTab } from './Settings';
import { Checkbox, Icon } from './ui';

interface Props {
  me: Profile;
  spaces: Space[];
  space: Space;
  people: Person[];
  filters: Filters;
  setFilters: (f: Filters | ((f: Filters) => Filters)) => void;
  cursor: Date;
  onPickDate: (d: Date) => void;
  onSwitchSpace: (id: string) => void;
  onCreate: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  todayOccurrences: Occurrence[];
  onSelect: (o: Occurrence, anchor: DOMRect | null) => void;
  onClose: () => void;
}

export function Sidebar(p: Props) {
  const { filters, setFilters, people, me } = p;
  const meP = people.find((x) => x.user_id === me.id);
  const others = people.filter((x) => x.user_id !== me.id);
  const allIds = people.map((x) => x.user_id);

  const toggle = (id: string, on: boolean) =>
    setFilters((f) => ({ ...f, hidden: on ? f.hidden.filter((x) => x !== id) : [...new Set([...f.hidden, id])] }));

  const preset = (k: 'all' | 'mine' | 'shared') => {
    if (k === 'all') setFilters({ hidden: [], personal: true, shared: true });
    if (k === 'mine') setFilters({ hidden: allIds.filter((x) => x !== me.id), personal: true, shared: true });
    if (k === 'shared') setFilters({ hidden: [], personal: false, shared: true });
  };
  const activePreset =
    filters.hidden.length === 0 && filters.personal && filters.shared ? 'all'
      : filters.personal && filters.shared && filters.hidden.length === allIds.length - 1 && !filters.hidden.includes(me.id) ? 'mine'
      : filters.hidden.length === 0 && !filters.personal && filters.shared ? 'shared' : null;

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <SpaceSwitcher spaces={p.spaces} space={p.space} onSwitch={p.onSwitchSpace} onNew={() => p.onOpenSettings('calendar')} />
        <button className="icon-btn sidebar-close" onClick={p.onClose} aria-label="Закрыть">
          <Icon name="x" />
        </button>
      </div>

      <button className="btn btn-primary btn-create" onClick={p.onCreate}>
        <Icon name="plus" /> Создать
        <kbd>C</kbd>
      </button>

      <MiniMonth cursor={p.cursor} onPick={p.onPickDate} />

      <section className="side-section">
        <div className="side-title">Сегодня</div>
        {p.todayOccurrences.length === 0 ? (
          <div className="side-empty">Свободный день</div>
        ) : (
          <ul className="agenda-mini">
            {p.todayOccurrences.slice(0, 6).map((o) => {
              const c = people.find((x) => x.user_id === o.event.owner_id)?.color ?? '#94A3B8';
              return (
                <li key={o.key}>
                  <button onClick={(e) => p.onSelect(o, (e.currentTarget as HTMLElement).getBoundingClientRect())}>
                    <span className={`dot ${o.event.type === 'shared' ? 'dot-ring' : ''}`} style={{ ['--c' as any]: c }} />
                    <span className="agenda-time">{o.event.all_day ? 'весь день' : timeLabel(o.start)}</span>
                    <span className="agenda-title">{o.event.title}</span>
                  </button>
                </li>
              );
            })}
            {p.todayOccurrences.length > 6 && <li className="side-empty">и ещё {p.todayOccurrences.length - 6}</li>}
          </ul>
        )}
      </section>

      <section className="side-section">
        <div className="side-title">
          Люди
          <button className="link-btn small" onClick={() => p.onOpenSettings('members')}>Пригласить</button>
        </div>
        <div className="presets">
          <button className={activePreset === 'all' ? 'active' : ''} onClick={() => preset('all')}>Все</button>
          <button className={activePreset === 'mine' ? 'active' : ''} onClick={() => preset('mine')}>Только мои</button>
          <button className={activePreset === 'shared' ? 'active' : ''} onClick={() => preset('shared')}>Совместные</button>
        </div>
        {meP && (
          <Checkbox
            checked={!filters.hidden.includes(me.id)}
            onChange={(v) => toggle(me.id, v)}
            color={meP.color}
            label="Мои события"
          />
        )}
        {others.map((x) => (
          <PersonRow key={x.user_id} person={x} hidden={filters.hidden.includes(x.user_id)} onToggle={(v) => toggle(x.user_id, v)} onOnly={() => setFilters((f) => ({ ...f, hidden: allIds.filter((id) => id !== x.user_id) }))} />
        ))}
      </section>

      <section className="side-section">
        <div className="side-title">Типы событий</div>
        <Checkbox
          checked={filters.personal}
          onChange={(v) => setFilters((f) => ({ ...f, personal: v }))}
          color="#64748B"
          label="Личные события"
        />
        <Checkbox
          checked={filters.shared}
          onChange={(v) => setFilters((f) => ({ ...f, shared: v }))}
          color="#64748B"
          label={<span className="row-gap"><Icon name="users" size={14} /> Совместные события</span>}
        />
      </section>

      <div className="sidebar-foot">
        <button className="side-link" onClick={() => p.onOpenSettings('access')}>
          <Icon name="lock" size={16} /> Кто видит мой календарь
        </button>
        <button className="side-link" onClick={() => p.onOpenSettings('members')}>
          <Icon name="users" size={16} /> Участники и приглашения
        </button>
      </div>
    </aside>
  );
}

function PersonRow({ person, hidden, onToggle, onOnly }: { person: Person; hidden: boolean; onToggle: (v: boolean) => void; onOnly: () => void }) {
  return (
    <div className="person-row">
      <Checkbox checked={!hidden} onChange={onToggle} color={person.color} label={person.profile.display_name} />
      <button className="only-btn" onClick={onOnly} title="Показать только этого человека">только</button>
    </div>
  );
}

function SpaceSwitcher({ spaces, space, onSwitch, onNew }: { spaces: Space[]; space: Space; onSwitch: (id: string) => void; onNew: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div className="space-switcher" ref={ref}>
      <button className="space-btn" onClick={() => setOpen((v) => !v)}>
        <span className="logo-mark small" />
        <span className="space-name">{space.name}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open && (
        <div className="menu">
          {spaces.map((s) => (
            <button key={s.id} className={`menu-item ${s.id === space.id ? 'active' : ''}`} onClick={() => { onSwitch(s.id); setOpen(false); }}>
              <Icon name="calendar" size={16} /> {s.name}
              {s.id === space.id && <Icon name="check" size={14} className="ml-auto" />}
            </button>
          ))}
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => { setOpen(false); onNew(); }}>
            <Icon name="plus" size={16} /> Новый календарь
          </button>
        </div>
      )}
    </div>
  );
}

export function MiniMonth({ cursor, onPick }: { cursor: Date; onPick: (d: Date) => void }) {
  const [month, setMonth] = useState(() => startOfMonth(cursor));
  useEffect(() => setMonth(startOfMonth(cursor)), [cursor]);
  const start = startOfWeek(month, WEEK);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const today = new Date();
  return (
    <div className="mini-month">
      <div className="mini-head">
        <span>{capitalize(fmt(month, 'LLLL yyyy'))}</span>
        <div>
          <button className="icon-btn small" onClick={() => setMonth((m) => addMonths(m, -1))} aria-label="Предыдущий месяц">
            <Icon name="chevronLeft" size={16} />
          </button>
          <button className="icon-btn small" onClick={() => setMonth((m) => addMonths(m, 1))} aria-label="Следующий месяц">
            <Icon name="chevronRight" size={16} />
          </button>
        </div>
      </div>
      <div className="mini-grid">
        {['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((d) => (
          <span key={d} className="mini-dow">{d}</span>
        ))}
        {days.map((d) => (
          <button
            key={d.toISOString()}
            className={[
              'mini-day',
              isSameMonth(d, month) ? '' : 'other',
              isSameDay(d, today) ? 'today' : '',
              isSameDay(d, cursor) ? 'selected' : '',
            ].join(' ')}
            onClick={() => onPick(d)}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}
