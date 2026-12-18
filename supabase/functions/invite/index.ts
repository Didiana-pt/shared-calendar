// Sends an invitation e-mail for a row in public.invitations.
// Deploy: supabase functions deploy invite
// Optional secret APP_URL (e.g. https://calendar.example.com) pins the link target.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { invitation_id, app_url } = await req.json();
    const url = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // Read the invitation *as the caller*: RLS only returns invitations the
    // caller created or administers, so nobody can mail someone else's link.
    const asCaller = createClient(url, anonKey, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: inv, error } = await asCaller
      .from('invitations')
      .select('id, token, email, revoked_at, expires_at')
      .eq('id', invitation_id)
      .maybeSingle();
    if (error || !inv) return json({ ok: false, message: 'Приглашение не найдено' }, 404);
    if (!inv.email) return json({ ok: false, message: 'У приглашения нет адреса' }, 400);
    if (inv.revoked_at || new Date(inv.expires_at) < new Date()) {
      return json({ ok: false, message: 'Приглашение больше не действует' }, 400);
    }

    const base = (Deno.env.get('APP_URL') || app_url || '').replace(/\/$/, '');
    const redirectTo = `${base}/invite/${inv.token}`;

    // New person: Supabase sends its "You have been invited" e-mail.
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(inv.email, { redirectTo });
    if (inviteError) {
      // Already has an account: send a sign-in link that lands on the invitation.
      if (/already|registered|exists/i.test(inviteError.message)) {
        const anon = createClient(url, anonKey, { auth: { persistSession: false } });
        const { error: otpError } = await anon.auth.signInWithOtp({
          email: inv.email,
          options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
        });
        if (otpError) throw otpError;
      } else {
        throw inviteError;
      }
    }
    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, message: String((e as Error)?.message ?? e) }, 500);
  }
});
