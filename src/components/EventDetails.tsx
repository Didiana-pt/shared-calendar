import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatRange, relativeTime } from '../lib/dates';
import { describeRecurrence } from '../lib/recurrence';
import { eventPeople, isParticipant } from '../lib/permissions';
import type { Occurrence, Person } from '../lib/types';
import { VISIBILITY_LABELS } from '../lib/types';
import { Avatar, Icon } from './ui';
import type { SaveScope } from './EventEditor';

const REMINDER_LABEL = (m: number) =>
  m === 0 ? 'в момент начала' : m < 60 ? `за ${m} мин` : m < 1440 ? `за ${m / 60} ч` : `за ${m / 1440} дн.`;

export function EventDetails({ occ, anchor, people, me, canEdit, canDelete, onClose, onEdit, onDelete }: {
  occ: Occurrence;
  anchor: DOMRect | null;
  people: Map<string, Person>;
  me: string;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: (scope: SaveScope) => void;
}) {
  const ev = occ.event;
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' });
  const [confirm, setConfirm] = useState(false);
  const owner = people.get(ev.owner_id);
  const participant = isParticipant(ev, me);
  const ppl = eventPeople(ev);
  const recurring = Boolean(ev.recurrence_freq && occ.seriesStart);
  const canRemove = canDelete || participant || (recurring && canEdit);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!anchor) {
      setStyle({});
      return;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = anchor.right + 10;
    if (left + w > vw - 12) left = anchor.left - w - 10;
    if (left < 12) left = Math.max(12, Math.min(vw - w - 12, anchor.left));
    let top = anchor.top;
    if (top + h > vh - 12) top = vh - h - 12;
    setStyle({ position: 'fixed', left, top: Math.max(12, top) });
  }, [anchor, confirm]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.key === 'e' || e.key === 'у') && canEdit && !(e.target as HTMLElement).closest('input,textarea')) onEdit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onEdit, canEdit]);

  const access = ev.owner_id === me
    ? VISIBILITY_LABELS[ev.visibility]
    : ev.type === 'shared'
      ? participant ? 'Вы участник' : 'Совместное событие'
      : canEdit ? 'Вам разрешено редактировать' : 'Только просмотр';

  return (
    <div className={`popover-layer ${anchor ? '' : 'centered'}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="popover" ref={ref} style={style} role="dialog">
        <div className="popover-actions">
          {canEdit && (
            <button className="icon-btn" onClick={onEdit} title="Редактировать (E)">
              <Icon name="edit" />
            </button>
          )}
          {canRemove && (
            <button className="icon-btn" onClick={() => setConfirm(true)} title={canDelete ? 'Удалить' : 'Выйти из события'}>
              <Icon name={canDelete || recurring ? 'trash' : 'leave'} />
            </button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="x" />
          </button>
        </div>

        <div className="pop-title-row">
          <span className={`pop-swatch ${ev.type === 'shared' ? 'ring' : ''}`} style={{ ['--c' as any]: owner?.color ?? '#94A3B8' }} />
          <div>
            <h3 className="pop-title">{ev.title}</h3>
            <div className="pop-when">{formatRange(occ.start, occ.end, ev.all_day)}</div>
            {ev.recurrence_freq && <div className="pop-sub"><Icon name="repeat" size={13} /> {describeRecurrence(ev)}</div>}
          </div>
        </div>

        <div className="pop-rows">
          <div className="pop-row">
            <Icon name={ev.type === 'shared' ? 'users' : 'user'} size={16} />
            <div>
              <div>{ev.type === 'shared' ? 'Совместное событие' : 'Личное событие'}</div>
              <div className="pop-people">
                {ppl.map((id) => {
                  const p = people.get(id);
                  if (!p) return null;
                  return (
                    <span key={id} className="pop-person">
                      <Avatar name={p.profile.display_name} color={p.color} size={20} />
                      {p.profile.display_name}
                      {id === ev.owner_id && <span className="muted"> · автор</span>}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
          {ev.location && (
            <div className="pop-row">
              <Icon name="pin" size={16} />
              <div>{ev.location}</div>
            </div>
          )}
          {ev.url && (
            <div className="pop-row">
              <Icon name="link" size={16} />
              <a href={/^https?:\/\//i.test(ev.url) ? ev.url : `https://${ev.url}`} target="_blank" rel="noreferrer noopener">
                {ev.url.replace(/^https?:\/\//, '')}
              </a>
            </div>
          )}
          {ev.description && (
            <div className="pop-row">
              <Icon name="text" size={16} />
              <div className="pop-desc">{ev.description}</div>
            </div>
          )}
          {ev.event_reminders.length > 0 && (
            <div className="pop-row">
              <Icon name="bell" size={16} />
              <div>{ev.event_reminders.map((r) => REMINDER_LABEL(r.minutes_before)).join(', ')}</div>
            </div>
          )}
          <div className="pop-row muted">
            <Icon name={ev.visibility === 'private' ? 'lock' : 'eye'} size={16} />
            <div>{access}</div>
          </div>
          {ev.updated_by && ev.updated_at !== ev.created_at && (
            <div className="pop-foot muted">
              Изменено {relativeTime(ev.updated_at)}
              {people.get(ev.updated_by) ? ` · ${people.get(ev.updated_by)!.profile.display_name}` : ''}
            </div>
          )}
        </div>

        {confirm && (
          <div className="confirm">
            {recurring ? (
              <>
                <div>Удалить повторяющееся событие?</div>
                <div className="confirm-actions">
                  {canEdit && <button className="btn btn-ghost" onClick={() => onDelete('single')}>Только это</button>}
                  {(canDelete || participant) && (
                    <button className="btn btn-danger" onClick={() => onDelete('series')}>
                      {canDelete ? 'Всю серию' : 'Выйти из серии'}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div>{canDelete ? (ev.type === 'shared' ? 'Удалить событие у всех участников?' : 'Удалить событие?') : 'Выйти из события? Оно исчезнет из вашего календаря.'}</div>
                <div className="confirm-actions">
                  <button className="btn btn-ghost" onClick={() => setConfirm(false)}>Отмена</button>
                  <button className="btn btn-danger" onClick={() => onDelete('series')}>{canDelete ? 'Удалить' : 'Выйти'}</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
