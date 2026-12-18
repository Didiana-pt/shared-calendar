import { useState } from 'react';
import * as api from '../lib/api';
import type { Profile } from '../lib/types';
import { Spinner, useToast } from './ui';

export function Onboarding({ profile, onCreated }: { profile: Profile; onCreated: (id: string) => void }) {
  const [name, setName] = useState('Семья');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>Привет, {profile.display_name}!</h1>
        <p className="muted">
          Создайте общий календарь, а затем пригласите в него людей по ссылке или email. Если вас уже пригласили,
          откройте ссылку из приглашения.
        </p>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const s = await api.createSpace(name);
              onCreated(s.id);
            } catch (err: any) {
              toast({ text: err.message, kind: 'error' });
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field">
            <span>Название календаря</span>
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="Например, «Семья» или «Команда»" />
          </label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? <Spinner /> : 'Создать календарь'}</button>
        </form>
      </div>
    </div>
  );
}
