import { useEffect, useState } from 'react';
import * as api from '../lib/api';
import { supabase } from '../lib/supabase';
import { localTimeZone } from '../lib/recurrence';
import type { AccessGrant, AccessLevel, Invitation, MemberRole, Person, Profile, Space } from '../lib/types';
import { ACCESS_HINTS, ACCESS_LABELS } from '../lib/types';
import { relativeTime } from '../lib/dates';
import { Avatar, ColorPicker, Icon, Modal, Spinner, useToast } from './ui';

export type SettingsTab = 'profile' | 'members' | 'access' | 'calendar';

interface Props {
  tab: SettingsTab;
  setTab: (t: SettingsTab) => void;
  me: Profile;
  onProfileChange: (p: Profile) => void;
  space: Space;
  spaces: Space[];
  people: Person[];
  grants: AccessGrant[];
  reloadMeta: () => Promise<void>;
  reloadSpaces: () => Promise<void> | void;
  onSwitchSpace: (id: string) => void;
  onSignOut: () => void;
  onClose: () => void;
}

const LEVELS: AccessLevel[] = ['none', 'shared', 'view', 'edit'];

export function SettingsModal(p: Props) {
  return (
    <Modal onClose={p.onClose} wide title="Настройки" className="settings">
      <div className="settings-layout">
        <nav className="settings-nav">
          {([
            ['access', 'lock', 'Доступ к моему календарю'],
            ['members', 'users', 'Участники'],
            ['profile', 'user', 'Профиль'],
            ['calendar', 'calendar', 'Календари'],
          ] as const).map(([k, icon, label]) => (
            <button key={k} className={p.tab === k ? 'active' : ''} onClick={() => p.setTab(k)}>
              <Icon name={icon} size={16} /> {label}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {p.tab === 'access' && <AccessTab {...p} />}
          {p.tab === 'members' && <MembersTab {...p} />}
          {p.tab === 'profile' && <ProfileTab {...p} />}
          {p.tab === 'calendar' && <CalendarTab {...p} />}
        </div>
      </div>
    </Modal>
  );
}

// ---- access: per-pair permissions ---------------------------------------------
function AccessTab({ me, space, people, grants, reloadMeta }: Props) {
  const toast = useToast();
  const mine = people.find((x) => x.user_id === me.id);
  const others = people.filter((x) => x.user_id !== me.id);
  const [saving, setSaving] = useState<string | null>(null);

  const myGrant = (uid: string) => grants.find((g) => g.owner_id === me.id && g.grantee_id === uid);
  const theirGrant = (uid: string) => grants.find((g) => g.owner_id === uid && g.grantee_id === me.id);

  async function change(uid: string, value: string) {
    setSaving(uid);
    try {
      await api.setGrant(space.id, me.id, uid, value === 'default' ? null : (value as AccessLevel));
      await reloadMeta();
      toast({ text: 'Доступ обновлён', kind: 'success' });
    } catch (e: any) {
      toast({ text: e.message, kind: 'error' });
    } finally {
      setSaving(null);
    }
  }

  async function changeDefault(level: AccessLevel) {
    setSaving('default');
    try {
      await api.updateMember(space.id, me.id, { default_access: level });
      await reloadMeta();
    } catch (e: any) {
      toast({ text: e.message, kind: 'error' });
    } finally {
      setSaving(null);
    }
  }

  if (!mine) return <Spinner />;

  return (
    <div className="stack">
      <div>
        <h3>Кто что видит в моём календаре</h3>
        <p className="muted">
          Настройки работают для каждой пары людей отдельно и проверяются на сервере, в базе данных. Совместные события,
          в которых человек участвует, он видит всегда. Отдельные события можно скрыть ото всех через «Кто видит» → «Только я».
        </p>
      </div>

      <div className="access-default">
        <div>
          <div className="label">По умолчанию для всех</div>
          <div className="hint">Действует для людей без отдельной настройки, в том числе для новых участников.</div>
        </div>
        <select value={mine.default_access} onChange={(e) => changeDefault(e.target.value as AccessLevel)} disabled={saving === 'default'}>
          {LEVELS.map((l) => (
            <option key={l} value={l}>{ACCESS_LABELS[l]}</option>
          ))}
        </select>
      </div>

      <div className="access-table">
        {others.length === 0 && <div className="muted">В календаре пока только вы. Пригласите людей на вкладке «Участники».</div>}
        {others.map((x) => {
          const g = myGrant(x.user_id);
          const effective = g?.level ?? mine.default_access;
          const back = theirGrant(x.user_id)?.level ?? x.default_access;
          return (
            <div key={x.user_id} className="access-row">
              <div className="access-person">
                <Avatar name={x.profile.display_name} color={x.color} size={32} />
                <div>
                  <div className="strong">{x.profile.display_name}</div>
                  <div className="hint">Вам у {x.profile.display_name}: {ACCESS_LABELS[back].toLowerCase()}</div>
                </div>
              </div>
              <div className="access-control">
                <select value={g?.level ?? 'default'} onChange={(e) => change(x.user_id, e.target.value)} disabled={saving === x.user_id}>
                  <option value="default">По умолчанию ({ACCESS_LABELS[mine.default_access].toLowerCase()})</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>{ACCESS_LABELS[l]}</option>
                  ))}
                </select>
                <div className="hint">{ACCESS_HINTS[effective]}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---- members & invitations ------------------------------------------------------
function MembersTab({ me, space, people, reloadMeta, reloadSpaces, onClose }: Props) {
  const toast = useToast();
  const myRole = people.find((x) => x.user_id === me.id)?.role ?? 'member';
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const [invites, setInvites] = useState<Invitation[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('member');
  const [busy, setBusy] = useState(false);

  const loadInvites = () => api.listInvitations(space.id).then(setInvites).catch(() => {});
  useEffect(() => {
    loadInvites();
  }, [space.id]); // eslint-disable-line

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast({ text: 'Ссылка скопирована', kind: 'success' });
    } catch {
      window.prompt('Скопируйте ссылку', text);
    }
  }

  async function inviteByEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const inv = await api.createInvitation(space.id, { email, role });
      const res = await api.sendInviteEmail(inv.id);
      if (res.ok) toast({ text: `Приглашение отправлено на ${email}`, kind: 'success' });
      else {
        await copy(api.inviteUrl(inv.token));
        toast({ text: 'Письмо не отправилось (почтовая функция не настроена). Ссылка скопирована, отправьте её сами.', kind: 'info' });
      }
      setEmail('');
      loadInvites();
    } catch (err: any) {
      toast({ text: err.message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function createLink() {
    setBusy(true);
    try {
      const inv = await api.createInvitation(space.id, { role });
      await copy(api.inviteUrl(inv.token));
      loadInvites();
    } catch (err: any) {
      toast({ text: err.message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function updateMember(uid: string, patch: Parameters<typeof api.updateMember>[2]) {
    try {
      await api.updateMember(space.id, uid, patch);
      await reloadMeta();
    } catch (e: any) {
      toast({ text: e.message, kind: 'error' });
    }
  }

  async function remove(uid: string) {
    const self = uid === me.id;
    if (!window.confirm(self ? `Выйти из календаря «${space.name}»? Ваши личные события в нём будут удалены, совместные перейдут к участникам.` : 'Удалить участника из календаря?')) return;
    try {
      await api.removeMember(space.id, uid);
      if (self) {
        onClose();
        await reloadSpaces();
      } else await reloadMeta();
    } catch (e: any) {
      toast({ text: e.message, kind: 'error' });
    }
  }

  return (
    <div className="stack">
      <div>
        <h3>Пригласить в «{space.name}»</h3>
        <form className="invite-form" onSubmit={inviteByEmail}>
          <input type="email" placeholder="email@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
          {isAdmin && (
            <select value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
              <option value="member">Участник</option>
              <option value="admin">Администратор</option>
            </select>
          )}
          <button className="btn btn-primary" disabled={busy}>
            <Icon name="mail" size={16} /> Отправить
          </button>
        </form>
        <button className="btn btn-ghost" onClick={createLink} disabled={busy}>
          <Icon name="link" size={16} /> Создать ссылку-приглашение
        </button>
        <p className="hint">Ссылка действует 14 дней, по ней может присоединиться любое число людей. Приглашение на email работает только для этого адреса.</p>
      </div>

      {invites.length > 0 && (
        <div>
          <div className="label">Активные приглашения</div>
          <ul className="invite-list">
            {invites.map((i) => (
              <li key={i.id}>
                <span>
                  {i.email ?? 'Ссылка'} <span className="hint">· {relativeTime(i.created_at)}{i.uses ? ` · использовано ${i.uses}` : ''}</span>
                </span>
                <span className="row-gap">
                  <button className="icon-btn small" title="Копировать ссылку" onClick={() => copy(api.inviteUrl(i.token))}>
                    <Icon name="copy" size={15} />
                  </button>
                  <button className="icon-btn small" title="Отозвать" onClick={async () => { await api.revokeInvitation(i.id); loadInvites(); }}>
                    <Icon name="x" size={15} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <div className="label">Участники ({people.length})</div>
        <ul className="member-list">
          {people.map((x) => {
            const canColor = x.user_id === me.id || isAdmin;
            return (
              <li key={x.user_id}>
                <div className="member-main">
                  <Avatar name={x.profile.display_name} color={x.color} size={32} />
                  <div>
                    <div className="strong">
                      {x.profile.display_name} {x.user_id === me.id && <span className="muted">(вы)</span>}
                    </div>
                    <div className="hint">{x.profile.email} · {x.role === 'owner' ? 'владелец' : x.role === 'admin' ? 'администратор' : 'участник'}</div>
                  </div>
                  <div className="member-actions">
                    {isAdmin && x.role !== 'owner' && x.user_id !== me.id && (
                      <select value={x.role} onChange={(e) => updateMember(x.user_id, { role: e.target.value as MemberRole })}>
                        <option value="member">участник</option>
                        <option value="admin">администратор</option>
                      </select>
                    )}
                    {x.role !== 'owner' && (x.user_id === me.id || isAdmin) && (
                      <button className="icon-btn small" title={x.user_id === me.id ? 'Выйти из календаря' : 'Удалить'} onClick={() => remove(x.user_id)}>
                        <Icon name={x.user_id === me.id ? 'leave' : 'trash'} size={15} />
                      </button>
                    )}
                  </div>
                </div>
                {canColor && <ColorPicker value={x.color} onChange={(c) => updateMember(x.user_id, { color: c })} />}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

// ---- profile -------------------------------------------------------------------
function ProfileTab({ me, onProfileChange, onSignOut }: Props) {
  const toast = useToast();
  const [name, setName] = useState(me.display_name);
  const [tz, setTz] = useState(me.timezone === 'UTC' ? localTimeZone() : me.timezone);
  const [color, setColor] = useState(me.color);
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? [tz];

  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          onProfileChange(await api.updateProfile(me.id, { display_name: name.trim(), timezone: tz, color }));
          toast({ text: 'Профиль сохранён', kind: 'success' });
        } catch (err: any) {
          toast({ text: err.message, kind: 'error' });
        }
      }}
    >
      <h3>Профиль</h3>
      <label className="field">
        <span>Имя</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
      </label>
      <label className="field">
        <span>Email</span>
        <input value={me.email} disabled />
      </label>
      <label className="field">
        <span>Часовой пояс</span>
        <select value={tz} onChange={(e) => setTz(e.target.value)}>
          {zones.map((z) => (
            <option key={z} value={z}>{z}</option>
          ))}
        </select>
      </label>
      <div className="field">
        <span>Цвет для новых календарей</span>
        <ColorPicker value={color} onChange={setColor} />
        <span className="hint">Цвет в конкретном календаре меняется на вкладке «Участники».</span>
      </div>
      <div className="field">
        <span>Уведомления в браузере</span>
        {perm === 'granted' ? (
          <span className="hint">Включены. Напоминания придут, даже если вкладка свёрнута.</span>
        ) : perm === 'denied' ? (
          <span className="hint">Запрещены в настройках браузера для этого сайта.</span>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={async () => setPerm(await Notification.requestPermission())}>
            <Icon name="bell" size={16} /> Разрешить уведомления
          </button>
        )}
      </div>
      <PasswordField />
      <div className="row-between">
        <button type="button" className="btn btn-ghost" onClick={onSignOut}>
          <Icon name="logout" size={16} /> Выйти из аккаунта
        </button>
        <button className="btn btn-primary">Сохранить</button>
      </div>
    </form>
  );
}

function PasswordField() {
  const toast = useToast();
  const [pw, setPw] = useState('');
  return (
    <div className="field">
      <span>Пароль</span>
      <div className="invite-form">
        <input type="password" placeholder="Новый пароль" minLength={6} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
        <button
          type="button"
          className="btn btn-ghost"
          disabled={pw.length < 6}
          onClick={async () => {
            const { error } = await supabase.auth.updateUser({ password: pw });
            if (error) toast({ text: error.message, kind: 'error' });
            else {
              setPw('');
              toast({ text: 'Пароль изменён', kind: 'success' });
            }
          }}
        >
          Сменить
        </button>
      </div>
      <span className="hint">Если вы вошли по ссылке из приглашения, задайте пароль, чтобы входить по нему.</span>
    </div>
  );
}

// ---- calendars -----------------------------------------------------------------
function CalendarTab({ me, space, spaces, people, reloadSpaces, onSwitchSpace, onClose }: Props) {
  const toast = useToast();
  const [name, setName] = useState(space.name);
  const [newName, setNewName] = useState('');
  const role = people.find((x) => x.user_id === me.id)?.role;
  const isAdmin = role === 'owner' || role === 'admin';

  return (
    <div className="stack">
      <h3>Текущий календарь</h3>
      {isAdmin ? (
        <form
          className="invite-form"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.renameSpace(space.id, name.trim());
              await reloadSpaces();
              toast({ text: 'Сохранено', kind: 'success' });
            } catch (err: any) {
              toast({ text: err.message, kind: 'error' });
            }
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          <button className="btn btn-ghost">Переименовать</button>
        </form>
      ) : (
        <p>{space.name}</p>
      )}

      <h3>Новый календарь</h3>
      <p className="hint">Отдельное пространство со своими участниками, например «Работа» или «Друзья». У вас сейчас {spaces.length}.</p>
      <form
        className="invite-form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const s = await api.createSpace(newName.trim());
            await reloadSpaces();
            onSwitchSpace(s.id);
            onClose();
          } catch (err: any) {
            toast({ text: err.message, kind: 'error' });
          }
        }}
      >
        <input placeholder="Название" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} required />
        <button className="btn btn-primary">Создать</button>
      </form>

      {role === 'owner' && (
        <>
          <h3 className="danger-title">Удаление</h3>
          <button
            className="btn btn-danger"
            onClick={async () => {
              if (window.prompt(`Это удалит календарь и все его события у всех участников. Введите название «${space.name}» для подтверждения.`) !== space.name) return;
              try {
                await api.deleteSpace(space.id);
                onClose();
                await reloadSpaces();
              } catch (err: any) {
                toast({ text: err.message, kind: 'error' });
              }
            }}
          >
            <Icon name="trash" size={16} /> Удалить календарь
          </button>
        </>
      )}
    </div>
  );
}
