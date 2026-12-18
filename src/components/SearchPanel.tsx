import { useEffect, useState } from 'react';
import { addDays, startOfDay } from 'date-fns';
import * as api from '../lib/api';
import { formatRange } from '../lib/dates';
import { expandEvent } from '../lib/recurrence';
import type { CalendarEvent, Person } from '../lib/types';
import { Avatar, Icon, Spinner } from './ui';

/** Next (or most recent) occurrence of an event, for display in results. */
function nextOccurrence(ev: CalendarEvent) {
  if (!ev.recurrence_freq) return { start: new Date(ev.starts_at), end: new Date(ev.ends_at) };
  const now = startOfDay(new Date());
  const occ = expandEvent(ev, now, addDays(now, 400))[0];
  return occ ?? { start: new Date(ev.starts_at), end: new Date(ev.ends_at) };
}

export function SearchPanel({ spaceId, query, people, revision, onClose, onPick, onOnlyPerson }: {
  spaceId: string;
  query: string;
  people: Person[];
  revision: number;
  onClose: () => void;
  onPick: (ev: CalendarEvent, when: string) => void;
  onOnlyPerson: (userId: string) => void;
}) {
  const [results, setResults] = useState<CalendarEvent[] | null>(null);
  const q = query.trim().toLowerCase();

  useEffect(() => {
    let alive = true;
    setResults(null);
    const t = setTimeout(() => {
      api.searchEvents(spaceId, query.trim())
        .then((r) => alive && setResults(r))
        .catch(() => alive && setResults([]));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [spaceId, query, revision]);

  const matchedPeople = people.filter((p) => p.profile.display_name.toLowerCase().includes(q));
  const now = Date.now();
  const sorted = (results ?? [])
    .map((ev) => ({ ev, occ: nextOccurrence(ev) }))
    .sort((a, b) => {
      const af = a.occ.end.getTime() >= now;
      const bf = b.occ.end.getTime() >= now;
      if (af !== bf) return af ? -1 : 1;
      return af ? a.occ.start.getTime() - b.occ.start.getTime() : b.occ.start.getTime() - a.occ.start.getTime();
    });

  return (
    <div className="dropdown-panel search-panel">
      <div className="panel-head">
        <span className="strong">Поиск: «{query.trim()}»</span>
        <button className="icon-btn small" onClick={onClose} aria-label="Закрыть"><Icon name="x" size={14} /></button>
      </div>
      {matchedPeople.length > 0 && (
        <div className="search-people">
          {matchedPeople.map((p) => (
            <button key={p.user_id} className="person-chip on" style={{ ['--c' as any]: p.color }} onClick={() => onOnlyPerson(p.user_id)}>
              <Avatar name={p.profile.display_name} color={p.color} size={20} />
              Планы: {p.profile.display_name}
            </button>
          ))}
        </div>
      )}
      {results === null ? (
        <div className="panel-empty"><Spinner /></div>
      ) : sorted.length === 0 ? (
        <div className="panel-empty">Ничего не найдено</div>
      ) : (
        <ul className="search-list">
          {sorted.map(({ ev, occ }) => {
            const owner = people.find((p) => p.user_id === ev.owner_id);
            const past = occ.end.getTime() < now;
            return (
              <li key={ev.id}>
                <button className={`search-item ${past ? 'past' : ''}`} onClick={() => onPick(ev, occ.start.toISOString())}>
                  <span className={`dot ${ev.type === 'shared' ? 'dot-ring' : ''}`} style={{ ['--c' as any]: owner?.color ?? '#94A3B8' }} />
                  <span className="search-main">
                    <span className="strong">{ev.title}</span>
                    <span className="hint">
                      {formatRange(occ.start, occ.end, ev.all_day)}
                      {owner ? ` · ${owner.profile.display_name}` : ''}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </span>
                  </span>
                  {ev.recurrence_freq && <Icon name="repeat" size={13} className="muted" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
