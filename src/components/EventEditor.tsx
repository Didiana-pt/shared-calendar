import { useMemo, useState, type FormEvent } from 'react';
import { addDays, addMinutes, differenceInMinutes, endOfDay, startOfDay } from 'date-fns';
import { fromInputs, toDateInput, toTimeInput } from '../lib/dates';
import type { CalendarEvent, EventDraft, Occurrence, Person, Profile, RecurrenceFreq, Visibility } from '../lib/types';
import { VISIBILITY_LABELS } from '../lib/types';
import { Avatar, Icon, Modal, Segmented, Spinner } from './ui';

export type SaveScope = 'single' | 'series';

const REMINDER_OPTIONS = [
  { m: 0, label: 'В начале' },
  { m: 5, label: '5 мин' },
  { m: 10, label: '10 мин' },
  { m: 30, label: '30 мин' },
  { m: 60, label: '1 час' },
  { m: 1440, label: '1 день' },
];

interface Props {
  initial: EventDraft;
  event?: CalendarEvent;
  occurrence?: Occurrence;
  me: Profile;
  people: Person[];
  peopleById: Map<string, Person>;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onSave: (d: EventDraft, scope: SaveScope) => Promise<void>;
  onDelete?: (scope: SaveScope) => void;
}

export function EventEditor({ initial, event, occurrence, me, people, peopleById, canEdit, onClose, onSave }: Props) {
  const isNew = !event;
  const isOwner = isNew || event!.owner_id === me.id;
  const ownerId = event?.owner_id ?? me.id;
  const recurringOcc = Boolean(event?.recurrence_freq && occurrence?.seriesStart);

  const [d, setD] = useState<EventDraft>(initial);
  const [scope, setScope] = useState<SaveScope>('series');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(!isNew || Boolean(initial.description || initial.location || initial.url));

  const start = new Date(d.starts_at);
  const end = new Date(d.ends_at);
  // all-day events are stored with an exclusive end (midnight after the last day)
  const endForInput = d.all_day ? addDays(end, -1) : end;

  const set = <K extends keyof EventDraft>(k: K, v: EventDraft[K]) => setD((p) => ({ ...p, [k]: v }));

  const others = useMemo(() => people.filter((p) => p.user_id !== ownerId), [people, ownerId]);

  function setStart(date: string, time: string) {
    const s = d.all_day ? startOfDay(fromInputs(date, '00:00')) : fromInputs(date, time);
    const dur = Math.max(d.all_day ? 1440 : 0, differenceInMinutes(end, start));
    setD((p) => ({ ...p, starts_at: s.toISOString(), ends_at: addMinutes(s, dur).toISOString() }));
  }
  function setEnd(date: string, time: string) {
    const e = d.all_day ? addDays(startOfDay(fromInputs(date, '00:00')), 1) : fromInputs(date, time);
    setD((p) => ({ ...p, ends_at: e.toISOString() }));
  }
  function setAllDay(v: boolean) {
    if (v) {
      const s = startOfDay(start);
      const e = addDays(startOfDay(end <= start ? start : addMinutes(end, -1)), 1);
      setD((p) => ({ ...p, all_day: true, starts_at: s.toISOString(), ends_at: e.toISOString() }));
    } else {
      const s = new Date(startOfDay(start));
      s.setHours(9);
      setD((p) => ({ ...p, all_day: false, starts_at: s.toISOString(), ends_at: addMinutes(s, 60).toISOString() }));
    }
  }

  const toggleParticipant = (id: string) =>
    setD((p) => ({
      ...p,
      participants: p.participants.some((x) => x.user_id === id)
        ? p.participants.filter((x) => x.user_id !== id)
        : [...p.participants, { user_id: id, can_edit: true }],
    }));

  const setParticipantEdit = (id: string, v: boolean) =>
    setD((p) => ({ ...p, participants: p.participants.map((x) => (x.user_id === id ? { ...x, can_edit: v } : x)) }));

  const accessOf = (id: string) => d.access.find((a) => a.user_id === id);
  const setAccess = (id: string, mode: 'none' | 'view' | 'edit') =>
    setD((p) => {
      const rest = p.access.filter((a) => a.user_id !== id);
      return { ...p, access: mode === 'none' ? rest : [...rest, { user_id: id, can_edit: mode === 'edit' }] };
    });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!d.title.trim()) return setError('Введите название');
    if (new Date(d.ends_at) < new Date(d.starts_at)) return setError('Окончание раньше начала');
    if (d.type === 'shared' && d.participants.length === 0) return setError('Добавьте хотя бы одного участника совместного события');
    if (d.url && !/^(https?:\/\/)?[^\s]+\.[^\s]+/i.test(d.url)) return setError('Проверьте ссылку');
    setBusy(true);
    setError(null);
    try {
      const payload: EventDraft = {
        ...d,
        title: d.title.trim(),
        participants: d.type === 'shared' ? d.participants : [],
        access: d.visibility === 'custom' || d.access.some((a) => a.can_edit) ? d.access : [],
      };
      await onSave(payload, recurringOcc ? scope : 'series');
    } catch (err: any) {
      setError(err?.message ?? 'Не удалось сохранить');
      setBusy(false);
    }
  }

  const readOnly = !canEdit;
  const ownerP = peopleById.get(ownerId);
  const visibilityOptions: Visibility[] = d.type === 'shared' ? ['default', 'private'] : ['default', 'private', 'custom', 'space'];

  return (
    <Modal
      onClose={onClose}
      wide
      className="editor"
      title={isNew ? 'Новое событие' : readOnly ? 'Событие' : 'Редактирование'}
      footer={
        <>
          {recurringOcc && !readOnly && (
            <div className="scope">
              <Segmented
                size="sm"
                value={scope}
                onChange={setScope}
                options={[
                  { value: 'single', label: 'Только это' },
                  { value: 'series', label: 'Вся серия' },
                ]}
              />
            </div>
          )}
          <div className="spacer" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>Отмена</button>
          {!readOnly && (
            <button type="submit" form="event-form" className="btn btn-primary" disabled={busy}>
              {busy ? <Spinner /> : 'Сохранить'}
            </button>
          )}
        </>
      }
    >
      <form id="event-form" onSubmit={submit} className="form editor-form">
        <fieldset disabled={readOnly} className="plain">
          <input
            className="title-input"
            placeholder="Название события"
            value={d.title}
            onChange={(e) => set('title', e.target.value)}
            maxLength={200}
            autoFocus
            required
          />

          <div className="type-row">
            <Segmented
              value={d.type}
              onChange={(v) => {
                if (!isOwner) return;
                setD((p) => ({ ...p, type: v, visibility: v === 'shared' && (p.visibility === 'custom' || p.visibility === 'space') ? 'default' : p.visibility }));
              }}
              options={[
                { value: 'personal', label: <><Icon name="user" size={15} /> Личное</> },
                { value: 'shared', label: <><Icon name="users" size={15} /> Совместное</> },
              ]}
            />
            {ownerP && (
              <span className="author muted">
                Автор: <Avatar name={ownerP.profile.display_name} color={ownerP.color} size={18} /> {ownerP.profile.display_name}
              </span>
            )}
          </div>

          <div className="row-icon">
            <Icon name="clock" />
            <div className="when">
              <div className="when-line">
                <input type="date" value={toDateInput(start)} onChange={(e) => e.target.value && setStart(e.target.value, toTimeInput(start))} required />
                {!d.all_day && <input type="time" step={300} value={toTimeInput(start)} onChange={(e) => setStart(toDateInput(start), e.target.value)} required />}
                <span className="muted">—</span>
                {!d.all_day && <input type="time" step={300} value={toTimeInput(end)} onChange={(e) => setEnd(toDateInput(end), e.target.value)} required />}
                <input type="date" value={toDateInput(endForInput)} min={toDateInput(start)} onChange={(e) => e.target.value && setEnd(e.target.value, toTimeInput(end))} required />
              </div>
              <div className="when-line">
                <label className="inline-check">
                  <input type="checkbox" checked={d.all_day} onChange={(e) => setAllDay(e.target.checked)} /> Весь день
                </label>
                {!(recurringOcc && scope === 'single') && (
                  <>
                    <select
                      value={d.recurrence_freq ?? ''}
                      onChange={(e) => set('recurrence_freq', (e.target.value || null) as RecurrenceFreq | null)}
                    >
                      <option value="">Не повторять</option>
                      <option value="daily">Ежедневно</option>
                      <option value="weekly">Еженедельно</option>
                      <option value="monthly">Ежемесячно</option>
                    </select>
                    {d.recurrence_freq && (
                      <>
                        <label className="inline">
                          каждые
                          <input
                            type="number"
                            min={1}
                            max={365}
                            value={d.recurrence_interval}
                            onChange={(e) => set('recurrence_interval', Math.max(1, Number(e.target.value) || 1))}
                            className="num"
                          />
                          {d.recurrence_freq === 'daily' ? 'дн.' : d.recurrence_freq === 'weekly' ? 'нед.' : 'мес.'}
                        </label>
                        <label className="inline">
                          до
                          <input
                            type="date"
                            value={d.recurrence_until ? toDateInput(new Date(d.recurrence_until)) : ''}
                            min={toDateInput(start)}
                            onChange={(e) =>
                              set('recurrence_until', e.target.value ? endOfDay(fromInputs(e.target.value, '00:00')).toISOString() : null)
                            }
                          />
                        </label>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          {d.type === 'shared' && (
            <div className="row-icon">
              <Icon name="users" />
              <div className="grow">
                <div className="label">Участники</div>
                <div className="people-picker">
                  {others.map((p) => {
                    const on = d.participants.some((x) => x.user_id === p.user_id);
                    return (
                      <button
                        type="button"
                        key={p.user_id}
                        className={`person-chip ${on ? 'on' : ''}`}
                        style={{ ['--c' as any]: p.color }}
                        onClick={() => toggleParticipant(p.user_id)}
                      >
                        <Avatar name={p.profile.display_name} color={p.color} size={20} />
                        {p.profile.display_name}
                        {on && <Icon name="check" size={13} />}
                      </button>
                    );
                  })}
                  {others.length === 0 && <span className="muted">Пригласите людей в календарь, чтобы создавать совместные события.</span>}
                </div>
                {isOwner && d.participants.length > 0 && (
                  <div className="perm-list">
                    {d.participants.map((x) => {
                      const p = peopleById.get(x.user_id);
                      if (!p) return null;
                      return (
                        <label key={x.user_id} className="perm-item">
                          <span>{p.profile.display_name}</span>
                          <span className="inline-check">
                            <input type="checkbox" checked={x.can_edit} onChange={(e) => setParticipantEdit(x.user_id, e.target.checked)} />
                            может редактировать
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="row-icon">
            <Icon name="bell" />
            <div className="grow">
              <div className="label">Мои напоминания</div>
              <div className="chips-row">
                {REMINDER_OPTIONS.map((r) => {
                  const on = d.reminders.includes(r.m);
                  return (
                    <button
                      type="button"
                      key={r.m}
                      className={`pill ${on ? 'on' : ''}`}
                      onClick={() => set('reminders', on ? d.reminders.filter((x) => x !== r.m) : [...d.reminders, r.m])}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {!more && (
            <button type="button" className="link-btn add-more" onClick={() => setMore(true)}>
              + Место, ссылка, описание
            </button>
          )}
          {more && (
            <>
              <div className="row-icon">
                <Icon name="pin" />
                <input className="grow" placeholder="Место проведения" value={d.location} onChange={(e) => set('location', e.target.value)} maxLength={500} />
              </div>
              <div className="row-icon">
                <Icon name="link" />
                <input className="grow" placeholder="Ссылка (Zoom, билет, сайт)" value={d.url} onChange={(e) => set('url', e.target.value)} maxLength={2000} inputMode="url" />
              </div>
              <div className="row-icon">
                <Icon name="text" />
                <textarea className="grow" rows={3} placeholder="Описание" value={d.description} onChange={(e) => set('description', e.target.value)} maxLength={10000} />
              </div>
            </>
          )}

          <div className="row-icon">
            <Icon name="lock" />
            <div className="grow">
              <div className="label">Кто видит {d.type === 'personal' ? 'и может менять' : ''}</div>
              <select
                value={d.visibility}
                disabled={!isOwner}
                onChange={(e) => set('visibility', e.target.value as Visibility)}
                title={isOwner ? '' : 'Видимость меняет только автор'}
              >
                {visibilityOptions.map((v) => (
                  <option key={v} value={v}>
                    {d.type === 'shared' && v === 'default' ? 'Участники и те, кому открыты мои совместные' : d.type === 'shared' && v === 'private' ? 'Только участники' : VISIBILITY_LABELS[v]}
                  </option>
                ))}
              </select>
              <div className="hint">
                {d.visibility === 'default' && d.type === 'personal' && 'Видят те, кому вы дали доступ «Весь календарь» или «Полный доступ» в настройках доступа.'}
                {d.visibility === 'private' && (d.type === 'personal' ? 'Никто, кроме вас, даже с полным доступом.' : 'Только вы и участники.')}
                {d.visibility === 'custom' && 'Только отмеченные ниже люди.'}
                {d.visibility === 'space' && 'Все участники календаря.'}
              </div>
              {isOwner && d.type === 'personal' && d.visibility !== 'private' && others.length > 0 && (
                <div className="perm-list">
                  {d.visibility !== 'custom' && <div className="hint">Дополнительно разрешить редактирование:</div>}
                  {others.map((p) => {
                    const a = accessOf(p.user_id);
                    const mode = a ? (a.can_edit ? 'edit' : 'view') : 'none';
                    return (
                      <div key={p.user_id} className="perm-item">
                        <span className="row-gap">
                          <Avatar name={p.profile.display_name} color={p.color} size={18} /> {p.profile.display_name}
                        </span>
                        {d.visibility === 'custom' ? (
                          <select value={mode} onChange={(e) => setAccess(p.user_id, e.target.value as any)}>
                            <option value="none">не видит</option>
                            <option value="view">видит</option>
                            <option value="edit">видит и редактирует</option>
                          </select>
                        ) : (
                          <label className="inline-check">
                            <input type="checkbox" checked={mode === 'edit'} onChange={(e) => setAccess(p.user_id, e.target.checked ? 'edit' : 'none')} />
                            может редактировать
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {error && <div className="form-error">{error}</div>}
        </fieldset>
      </form>
    </Modal>
  );
}
