import { useMemo } from 'react';
import { isSameDay, isToday, isTomorrow, startOfDay } from 'date-fns';
import { capitalize, fmt, timeLabel, viewRange } from '../lib/dates';
import { eventPeople } from '../lib/permissions';
import type { Occurrence } from '../lib/types';
import { Avatar, Icon } from '../components/ui';
import { ownerColor } from '../components/eventStyle';
import type { ViewProps } from './MonthView';

export function ListView({ occurrences, people, cursor, onSelect, onCreate, onLoadMore }: ViewProps & { onLoadMore: () => void }) {
  const { from } = viewRange('list', cursor);
  const now = new Date();
  const groups = useMemo(() => {
    const m = new Map<string, { day: Date; items: Occurrence[] }>();
    for (const o of occurrences) {
      // multi-day events are listed on their first visible day
      const day = startOfDay(o.start < from ? from : o.start);
      const k = day.toDateString();
      if (!m.has(k)) m.set(k, { day, items: [] });
      m.get(k)!.items.push(o);
    }
    return [...m.values()].sort((a, b) => a.day.getTime() - b.day.getTime());
  }, [occurrences, from]);

  if (groups.length === 0) {
    return (
      <div className="empty-state">
        <Icon name="calendar" size={40} />
        <h3>Ничего не запланировано</h3>
        <p className="muted">В ближайшие 90 дней событий нет (с учётом фильтров слева).</p>
        <button className="btn btn-primary" onClick={() => onCreate()}>
          <Icon name="plus" /> Создать событие
        </button>
      </div>
    );
  }

  return (
    <div className="list-view">
      {groups.map(({ day, items }) => (
        <section key={day.toISOString()} className={`list-day ${isToday(day) ? 'today' : ''}`}>
          <div className="list-day-head">
            <span className="list-day-num">{day.getDate()}</span>
            <span className="list-day-name">
              {isToday(day) ? 'Сегодня' : isTomorrow(day) ? 'Завтра' : capitalize(fmt(day, 'EEEE'))}
              <span className="muted">{fmt(day, 'd MMMM yyyy')}</span>
            </span>
          </div>
          <ul>
            {items.map((o) => {
              const ev = o.event;
              const c = ownerColor(ev, people);
              const ppl = eventPeople(ev);
              const past = o.end < now;
              return (
                <li key={o.key}>
                  <button className={`list-item ${past ? 'past' : ''}`} onClick={(e) => onSelect(o, e.currentTarget.getBoundingClientRect())}>
                    <span className="list-time">
                      {ev.all_day ? 'весь день' : (
                        <>
                          {timeLabel(o.start)}
                          <span className="muted">{isSameDay(o.start, new Date(o.end.getTime() - 1)) ? timeLabel(o.end) : fmt(o.end, 'd MMM HH:mm')}</span>
                        </>
                      )}
                    </span>
                    <span className={`list-bar ${ev.type === 'shared' ? 'shared' : ''}`} style={{ ['--c' as any]: c }} />
                    <span className="list-main">
                      <span className="list-title">
                        {ev.title}
                        {ev.type === 'shared' && <span className="tag"><Icon name="users" size={12} /> совместное</span>}
                        {ev.recurrence_freq && <Icon name="repeat" size={12} className="muted" />}
                      </span>
                      <span className="list-meta">
                        {people.get(ev.owner_id)?.profile.display_name}
                        {ev.location && <> · <Icon name="pin" size={12} /> {ev.location}</>}
                      </span>
                    </span>
                    <span className="list-people">
                      {ppl.slice(0, 4).map((id) => {
                        const p = people.get(id);
                        return p ? <Avatar key={id} name={p.profile.display_name} color={p.color} size={22} /> : null;
                      })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <div className="list-more">
        <button className="btn btn-ghost" onClick={onLoadMore}>Показать следующие 90 дней</button>
      </div>
    </div>
  );
}
