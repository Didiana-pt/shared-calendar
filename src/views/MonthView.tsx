import { useMemo, useState } from 'react';
import { addDays, differenceInCalendarDays, isSameDay, isSameMonth, setHours, startOfDay } from 'date-fns';
import { daysBetween, timeLabel, touchesDay, viewRange } from '../lib/dates';
import type { CalendarEvent, Occurrence, Person } from '../lib/types';
import { eventStyle } from '../components/eventStyle';
import { Icon } from '../components/ui';

export interface ViewProps {
  occurrences: Occurrence[];
  people: Map<string, Person>;
  me: string;
  cursor: Date;
  canEdit: (ev: CalendarEvent) => boolean;
  onSelect: (o: Occurrence, anchor: DOMRect | null) => void;
  onCreate: (start?: Date, end?: Date, allDay?: boolean) => void;
  onMove: (o: Occurrence, start: Date, end: Date) => void;
  onOpenDay: (d: Date) => void;
}

const MAX_CHIPS = 3;

export function MonthView({ occurrences, people, cursor, canEdit, onSelect, onCreate, onMove, onOpenDay }: ViewProps) {
  const { from, to } = viewRange('month', cursor);
  const days = useMemo(() => daysBetween(from, to), [from.getTime(), to.getTime()]); // eslint-disable-line
  const today = new Date();
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropDay, setDropDay] = useState<string | null>(null);

  const byDay = useMemo(() => {
    const m = new Map<string, Occurrence[]>();
    for (const d of days) {
      m.set(d.toDateString(), occurrences.filter((o) => touchesDay(o.start, o.end, d)));
    }
    return m;
  }, [days, occurrences]);

  const findOcc = (key: string) => occurrences.find((o) => o.key === key);

  return (
    <div className="month">
      <div className="month-dow">
        {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="month-grid">
        {days.map((d) => {
          const list = byDay.get(d.toDateString()) ?? [];
          const key = d.toDateString();
          return (
            <div
              key={key}
              className={[
                'month-cell',
                isSameMonth(d, cursor) ? '' : 'other',
                isSameDay(d, today) ? 'today' : '',
                dropDay === key ? 'drop' : '',
                d.getDay() === 0 || d.getDay() === 6 ? 'weekend' : '',
              ].join(' ')}
              onClick={(e) => {
                if (e.target === e.currentTarget) onCreate(setHours(startOfDay(d), 9));
              }}
              onDragOver={(e) => {
                if (dragKey) {
                  e.preventDefault();
                  setDropDay(key);
                }
              }}
              onDragLeave={() => setDropDay((k) => (k === key ? null : k))}
              onDrop={(e) => {
                e.preventDefault();
                const o = dragKey ? findOcc(dragKey) : undefined;
                setDragKey(null);
                setDropDay(null);
                if (!o) return;
                const shift = differenceInCalendarDays(d, o.start);
                if (shift !== 0) onMove(o, addDays(o.start, shift), addDays(o.end, shift));
              }}
            >
              <button className="month-daynum" onClick={() => onOpenDay(d)} title="Открыть день">
                {d.getDate() === 1 ? d.toLocaleDateString('ru', { day: 'numeric', month: 'short' }) : d.getDate()}
              </button>
              <div className="month-chips" onClick={(e) => e.target === e.currentTarget && onCreate(setHours(startOfDay(d), 9))}>
                {list.slice(0, MAX_CHIPS).map((o) => (
                  <MonthChip
                    key={o.key}
                    o={o}
                    people={people}
                    draggable={canEdit(o.event)}
                    onDragStart={() => setDragKey(o.key)}
                    onDragEnd={() => {
                      setDragKey(null);
                      setDropDay(null);
                    }}
                    onClick={(rect) => onSelect(o, rect)}
                  />
                ))}
                {list.length > MAX_CHIPS && (
                  <button className="more-btn" onClick={() => onOpenDay(d)}>
                    ещё {list.length - MAX_CHIPS}
                  </button>
                )}
              </div>
              {list.length > 0 && (
                <div className="month-dots" onClick={() => onOpenDay(d)}>
                  {list.slice(0, 4).map((o) => (
                    <span key={o.key} className="dot" style={{ ['--c' as any]: people.get(o.event.owner_id)?.color ?? '#94A3B8' }} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MonthChip({ o, people, draggable, onDragStart, onDragEnd, onClick }: {
  o: Occurrence;
  people: Map<string, Person>;
  draggable: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  onClick: (rect: DOMRect) => void;
}) {
  const ev = o.event;
  const timed = !ev.all_day;
  return (
    <button
      className={`chip chip-${ev.type} ${timed ? 'chip-timed' : ''}`}
      style={eventStyle(ev, people, { past: o.end < new Date() })}
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', o.key);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e.currentTarget.getBoundingClientRect());
      }}
      title={ev.title}
    >
      {timed && <span className="chip-time">{timeLabel(o.start)}</span>}
      <span className="chip-title">{ev.title}</span>
      {ev.type === 'shared' && <Icon name="users" size={12} className="chip-icon" />}
      {ev.recurrence_freq && <Icon name="repeat" size={11} className="chip-icon" />}
    </button>
  );
}
