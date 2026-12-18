import { useEffect, useState } from 'react';
import * as api from '../lib/api';
import { supabase } from '../lib/supabase';
import { AuthScreen } from './AuthScreen';
import { Spinner, useToast } from './ui';

type Info = Awaited<ReturnType<typeof api.getInvitation>>;

export function InviteScreen({ token, signedIn, onDone }: {
  token: string;
  signedIn: boolean;
  onDone: (spaceId: string | null) => void;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    api.getInvitation(token)
      .then((i) => {
        if (i?.already_member) onDone(i.space_id);
        else setInfo(i ?? null);
      })
      .catch(() => setInfo(null))
      .finally(() => setLoaded(true));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, signedIn]);

  if (!loaded) return <div className="fullscreen-center"><Spinner /></div>;

  if (!info || !info.is_valid) {
    return (
      <div className="auth-page">
        <div className="card auth-card">
          <h1>Приглашение недействительно</h1>
          <p className="muted">Ссылка устарела, была отозвана или уже использована. Попросите прислать новую.</p>
          <button className="btn btn-primary btn-block" onClick={() => onDone(null)}>Перейти в календарь</button>
        </div>
      </div>
    );
  }

  if (!signedIn) {
    return (
      <AuthScreen
        title={`Приглашение в «${info.space_name}»`}
        subtitle={`${info.inviter_name ?? 'Участник'} приглашает вас в общий календарь. Войдите или создайте аккаунт${info.email ? ` с адресом ${info.email}` : ''}, чтобы присоединиться.`}
      />
    );
  }

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const id = await api.acceptInvitation(token);
      toast({ text: `Вы присоединились к «${info!.space_name}»`, kind: 'success' });
      onDone(id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>«{info.space_name}»</h1>
        <p className="muted">
          {info.inviter_name ?? 'Участник'} приглашает вас в общий календарь
          {info.role === 'admin' ? ' в роли администратора' : ''}. По умолчанию остальные участники увидят только
          ваши совместные события, а не личные. Доступ для каждого человека можно настроить в любой момент.
        </p>
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary btn-block" onClick={accept} disabled={busy}>
          {busy ? <Spinner /> : 'Присоединиться'}
        </button>
        <div className="auth-links">
          <button className="link-btn" onClick={() => supabase.auth.signOut()}>Войти под другим аккаунтом</button>
          <button className="link-btn" onClick={() => onDone(null)}>Не сейчас</button>
        </div>
      </div>
    </div>
  );
}
