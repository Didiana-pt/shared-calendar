import { useEffect, useRef } from 'react';
import { fmt, relativeTime } from '../lib/dates';
import type { AppNotification, Person } from '../lib/types';
import { Avatar, Icon } from './ui';

const when = (iso?: string) => (iso ? fmt(new Date(iso), 'd MMM, HH:mm') : '');

export function notificationText(n: AppNotification, people: Map<string, Person>): string {
  const who = (n.actor_id && people.get(n.actor_id)?.profile.display_name) || 'Кто-то';
  const t = n.data?.title ? `«${n.data.title}»` : 'событие';
  switch (n.type) {
    case 'shared_event_created':
      return `${who} создал(а) совместное событие ${t} на ${when(n.data.starts_at)}`;
    case 'added_to_event':
      return `${who} добавил(а) вас в ${t} (${when(n.data.starts_at)})`;
    case 'removed_from_event':
      return `${who} убрал(а) вас из ${t}`;
    case 'event_time_changed':
      return `${who} перенёс(ла) ${t}: ${when(n.data.old_starts_at)} → ${when(n.data.starts_at)}`;
    case 'event_updated':
      return n.data.old_title && n.data.old_title !== n.data.title
        ? `${who} переименовал(а) «${n.data.old_title}» в ${t}`
        : `${who} изменил(а) ${t}`;
    case 'event_cancelled':
      return `${who} отменил(а) ${t} (${when(n.data.starts_at)})`;
    case 'reminder': {
      const m = Number(n.data.minutes_before ?? 0);
      const lead = m === 0 ? 'начинается сейчас' : m < 60 ? `через ${m} мин` : m < 1440 ? `через ${m / 60} ч` : `через ${m / 1440} дн.`;
      return `Напоминание: ${t} ${lead}${n.data.location ? `, ${n.data.location}` : ''}`;
    }
    case 'member_joined':
      return `${n.data.name ?? who} присоединился(-ась) к календарю`;
    default:
      return 'Новое уведомление';
  }
}

export function NotificationsPanel({ items, people, onClose, onOpen, onClear }: {
  items: AppNotification[];
  people: Map<string, Person>;
  onClose: () => void;
  onOpen: (n: AppNotification) => void;
  onClear: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as HTMLElement).closest('.bell')) onClose();
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('mousedown', h);
      window.removeEventListener('keydown', k);
    };
  }, [onClose]);

  return (
    <div className="dropdown-panel notif-panel" ref={ref}>
      <div className="panel-head">
        <span className="strong">Уведомления</span>
        {items.length > 0 && <button className="link-btn small" onClick={onClear}>Очистить</button>}
      </div>
      {items.length === 0 ? (
        <div className="panel-empty">
          <Icon name="bell" size={28} />
          <div>Пока ничего нового</div>
        </div>
      ) : (
        <ul className="notif-list">
          {items.map((n) => {
            const actor = n.actor_id ? people.get(n.actor_id) : undefined;
            return (
              <li key={n.id}>
                <button className={`notif ${n.read_at ? '' : 'unread'}`} onClick={() => onOpen(n)}>
                  {n.type === 'reminder' ? (
                    <span className="notif-icon"><Icon name="clock" size={16} /></span>
                  ) : actor ? (
                    <Avatar name={actor.profile.display_name} color={actor.color} size={28} />
                  ) : (
                    <span className="notif-icon"><Icon name="calendar" size={16} /></span>
                  )}
                  <span className="notif-body">
                    <span>{notificationText(n, people)}</span>
                    <span className="hint">{relativeTime(n.created_at)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
