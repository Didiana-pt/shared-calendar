import { useEffect, useState } from 'react';
import { isConfigured, supabase } from './lib/supabase';
import { useProfile, useSession, useSpaces } from './hooks/data';
import { AuthScreen, NewPasswordScreen } from './components/AuthScreen';
import { InviteScreen } from './components/InviteScreen';
import { Onboarding } from './components/Onboarding';
import { CalendarShell } from './components/CalendarShell';
import { Spinner } from './components/ui';

const INVITE_KEY = 'pending-invite';

function inviteTokenFromUrl(): string | null {
  const m = window.location.pathname.match(/^\/invite\/([A-Za-z0-9]+)/);
  return m ? m[1] : null;
}

export default function App() {
  const { session, loading, recovery, clearRecovery } = useSession();
  const userId = session?.user.id;
  const { profile, setProfile } = useProfile(userId);
  const { spaces, reload: reloadSpaces } = useSpaces(userId);
  const [inviteToken, setInviteToken] = useState<string | null>(
    () => inviteTokenFromUrl() ?? sessionStorage.getItem(INVITE_KEY),
  );
  const [activeSpace, setActiveSpace] = useState<string | null>(() => localStorage.getItem('active-space'));

  useEffect(() => {
    if (inviteToken) sessionStorage.setItem(INVITE_KEY, inviteToken);
  }, [inviteToken]);

  useEffect(() => {
    if (activeSpace) localStorage.setItem('active-space', activeSpace);
  }, [activeSpace]);

  if (!isConfigured) return <SetupHint />;
  if (loading) return <FullscreenSpinner />;
  if (recovery && session) return <NewPasswordScreen onDone={clearRecovery} />;

  if (inviteToken) {
    return (
      <InviteScreen
        token={inviteToken}
        signedIn={Boolean(session)}
        onDone={(spaceId) => {
          sessionStorage.removeItem(INVITE_KEY);
          window.history.replaceState(null, '', '/');
          setInviteToken(null);
          if (spaceId) setActiveSpace(spaceId);
          reloadSpaces();
        }}
      />
    );
  }

  if (!session) return <AuthScreen />;
  if (!profile || spaces === null) return <FullscreenSpinner />;

  if (spaces.length === 0) {
    return (
      <Onboarding
        profile={profile}
        onCreated={(id) => {
          setActiveSpace(id);
          reloadSpaces();
        }}
      />
    );
  }

  const space = spaces.find((s) => s.id === activeSpace) ?? spaces[0];

  return (
    <CalendarShell
      key={space.id}
      me={profile}
      onProfileChange={setProfile}
      spaces={spaces}
      space={space}
      onSwitchSpace={setActiveSpace}
      reloadSpaces={reloadSpaces}
      onSignOut={() => supabase.auth.signOut()}
    />
  );
}

function FullscreenSpinner() {
  return (
    <div className="fullscreen-center">
      <Spinner />
    </div>
  );
}

function SetupHint() {
  return (
    <div className="fullscreen-center">
      <div className="card auth-card">
        <h1>Почти готово</h1>
        <p className="muted">
          Приложению нужен проект Supabase. Создайте файл <code>.env</code> по образцу <code>.env.example</code> и
          укажите <code>VITE_SUPABASE_URL</code> и <code>VITE_SUPABASE_ANON_KEY</code>. Подробная инструкция есть в README.
        </p>
      </div>
    </div>
  );
}
