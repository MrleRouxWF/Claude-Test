// Start-up and sign-in. The app must open at the bar with no signal, so a
// phone that has signed in before goes straight in using what it has stored,
// even when the login token has expired and can't be refreshed yet.
import { initSupabase, loadConfig, sb } from './config';
import { getState, setState } from './store';
import { loadLocal, startAutoSync, syncNow } from './sync';

const LAST_USER = 'beer1000-user';

interface LastUser {
  id: string;
  email: string | null;
}

function rememberUser(u: LastUser | null) {
  if (u) localStorage.setItem(LAST_USER, JSON.stringify(u));
  else localStorage.removeItem(LAST_USER);
}

function lastUser(): LastUser | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER) ?? 'null') as LastUser | null;
  } catch {
    return null;
  }
}

/** supabase-js keeps the session (with its refresh token) under our storage key. */
function hasStoredSession(): boolean {
  try {
    const raw = localStorage.getItem('beer1000-auth');
    return !!raw && !!(JSON.parse(raw) as { refresh_token?: string }).refresh_token;
  } catch {
    return false;
  }
}

async function enter(user: LastUser) {
  const s = getState();
  if (s.phase === 'ready' && s.userId === user.id) return;
  rememberUser(user);
  setState({ userId: user.id, email: user.email });
  await loadLocal(user.id);
  setState({ phase: 'ready' });
  startAutoSync();
  void syncNow(!getState().data.serverTime);
}

export async function boot() {
  const cfg = await loadConfig();
  if (!cfg) {
    setState({ phase: 'unconfigured' });
    return;
  }
  const client = initSupabase(cfg);

  client.auth.onAuthStateChange((event, session) => {
    // supabase-js asks that no auth calls are awaited inside this callback
    setTimeout(() => {
      if (event === 'SIGNED_OUT') {
        rememberUser(null);
        setState({ phase: 'signedOut', userId: null, email: null });
      } else if (session?.user && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED')) {
        if (getState().userId !== session.user.id) void enter({ id: session.user.id, email: session.user.email ?? null });
        else if (event === 'TOKEN_REFRESHED' && getState().sync.offline) void syncNow();
      }
    }, 0);
  });

  const { data } = await client.auth.getSession();
  if (data.session?.user) {
    await enter({ id: data.session.user.id, email: data.session.user.email ?? null });
    return;
  }
  // No usable session. If one is stored (the token just couldn't be refreshed
  // without signal), carry on offline; supabase-js refreshes it once online.
  const last = lastUser();
  if (last && hasStoredSession()) {
    await enter(last);
    setState((s) => ({ sync: { ...s.sync, offline: true } }));
    return;
  }
  setState({ phase: 'signedOut' });
}

export async function signIn(email: string, password: string) {
  const { data, error } = await sb().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password' : error.message);
  if (data.user) await enter({ id: data.user.id, email: data.user.email ?? null });
}

export async function signUp(email: string, password: string, displayName: string, inviteCode: string) {
  const { data, error } = await sb().auth.signUp({
    email: email.trim(),
    password,
    options: { data: { display_name: displayName.trim(), invite_code: inviteCode.trim() } },
  });
  if (error) {
    // the database trigger's message arrives wrapped ("Database error saving new user")
    const m = error.message;
    if (/invite code/i.test(m) || /group is full/i.test(m) || /closed/i.test(m)) throw new Error(m);
    if (/database error/i.test(m)) throw new Error('Sign-up was refused. Check the invite code, or the group may be full.');
    throw new Error(m);
  }
  if (!data.session) {
    throw new Error('Account made, but email confirmation is switched on in Supabase. Turn it off (see README) or confirm the email, then sign in.');
  }
  if (data.user) await enter({ id: data.user.id, email: data.user.email ?? null });
}

export async function changePassword(password: string) {
  const { error } = await sb().auth.updateUser({ password });
  if (error) throw new Error(error.message);
}
