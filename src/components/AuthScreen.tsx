import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';
import { Segmented, Spinner, useToast } from './ui';

type Mode = 'signin' | 'signup' | 'magic' | 'reset';

export function AuthScreen({ title, subtitle }: { title?: string; subtitle?: string }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const redirect = window.location.origin + window.location.pathname;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { display_name: name.trim() }, emailRedirectTo: redirect },
        });
        if (error) throw error;
        if (!data.session) setSent('Мы отправили письмо для подтверждения адреса. Откройте ссылку из письма, чтобы войти.');
      } else if (mode === 'magic') {
        const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } });
        if (error) throw error;
        setSent('Ссылка для входа отправлена на почту.');
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
        if (error) throw error;
        setSent('Ссылка для смены пароля отправлена на почту.');
      }
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      setError(
        msg.includes('Invalid login') ? 'Неверный email или пароль'
          : msg.includes('already registered') ? 'Этот email уже зарегистрирован. Войдите.'
          : msg.includes('Password should') ? 'Пароль должен быть не короче 6 символов'
          : msg,
      );
      toast({ text: 'Не получилось', kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-brand">
        <div className="logo-mark" />
        <span>Общий календарь</span>
      </div>
      <div className="card auth-card">
        <h1>{title ?? (mode === 'signup' ? 'Создать аккаунт' : 'Добро пожаловать')}</h1>
        <p className="muted">{subtitle ?? 'Планируйте вместе и сохраняйте личное пространство.'}</p>

        {sent ? (
          <div className="notice">
            {sent}
            <button className="link-btn" onClick={() => setSent(null)}>Назад</button>
          </div>
        ) : (
          <>
            {(mode === 'signin' || mode === 'signup') && (
              <Segmented
                value={mode}
                onChange={(v) => setMode(v)}
                options={[
                  { value: 'signin', label: 'Вход' },
                  { value: 'signup', label: 'Регистрация' },
                ]}
              />
            )}
            <form onSubmit={submit} className="form">
              {mode === 'signup' && (
                <label className="field">
                  <span>Имя</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="Как вас показывать другим" />
                </label>
              )}
              <label className="field">
                <span>Email</span>
                <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </label>
              {(mode === 'signin' || mode === 'signup') && (
                <label className="field">
                  <span>Пароль</span>
                  <input
                    type="password"
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                  />
                </label>
              )}
              {error && <div className="form-error">{error}</div>}
              <button className="btn btn-primary btn-block" disabled={busy}>
                {busy ? <Spinner /> : mode === 'signin' ? 'Войти' : mode === 'signup' ? 'Зарегистрироваться'
                  : mode === 'magic' ? 'Прислать ссылку' : 'Сбросить пароль'}
              </button>
            </form>
            <div className="auth-links">
              {mode === 'signin' && (
                <>
                  <button className="link-btn" onClick={() => setMode('magic')}>Войти по ссылке из письма</button>
                  <button className="link-btn" onClick={() => setMode('reset')}>Забыли пароль?</button>
                </>
              )}
              {(mode === 'magic' || mode === 'reset') && (
                <button className="link-btn" onClick={() => setMode('signin')}>← Вход по паролю</button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function NewPasswordScreen({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>Новый пароль</h1>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const { error } = await supabase.auth.updateUser({ password });
            setBusy(false);
            if (error) toast({ text: error.message, kind: 'error' });
            else {
              toast({ text: 'Пароль обновлён', kind: 'success' });
              onDone();
            }
          }}
        >
          <label className="field">
            <span>Пароль</span>
            <input type="password" minLength={6} required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </label>
          <button className="btn btn-primary btn-block" disabled={busy}>Сохранить</button>
        </form>
      </div>
    </div>
  );
}
