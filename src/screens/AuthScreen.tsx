import { useState, type FormEvent } from 'react';
import { Banner } from '../components/common';
import { Icon } from '../components/Icon';
import { signIn, signUp } from '../lib/session';
import { checkInvite, errorText } from '../lib/sync';

export function AuthScreen() {
  const [mode, setMode] = useState<'in' | 'join'>('in');
  return (
    <main className="app" style={{ paddingBottom: 40 }}>
      <div className="center-page">
        <div className="row" style={{ gap: 14 }}>
          <img className="brand-mark" src="./icons/icon.svg" alt="" />
          <div>
            <h1 style={{ fontSize: 26 }}>Beer 1000</h1>
            <div className="muted">1000 different beers. One year. Three mates.</div>
          </div>
        </div>
        <div className="segmented" role="group" aria-label="Sign in or join">
          <button aria-pressed={mode === 'in'} onClick={() => setMode('in')}>
            Sign in
          </button>
          <button aria-pressed={mode === 'join'} onClick={() => setMode('join')}>
            Join the group
          </button>
        </div>
        {mode === 'in' ? <SignIn /> : <Join />}
      </div>
    </main>
  );
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <label className="field">
        Email
        <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="field">
        Password
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && <Banner kind="bad">{error}</Banner>}
      <button className="btn primary block" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <button type="button" className="btn ghost small" onClick={() => setForgot(!forgot)}>
        Forgotten your password?
      </button>
      {forgot && (
        <Banner kind="info">
          There are no reset emails (Supabase’s free email service only sends to its own account holders). Ask whoever set the app up
          to reset it: the README has a one-line fix.
        </Banner>
      )}
    </form>
  );
}

function Join() {
  const [code, setCode] = useState('');
  const [codeOk, setCodeOk] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function verify(): Promise<boolean> {
    if (!code.trim()) return false;
    try {
      const r = await checkInvite(code.trim());
      setCodeOk(r.ok);
      if (!r.ok) setError(r.reason ?? 'That invite code is wrong.');
      else setError(null);
      return r.ok;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!(await verify())) return;
      await signUp(email, password, name, code);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack" onSubmit={submit}>
      <label className="field">
        Invite code
        <div className="row">
          <input
            className="input"
            required
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setCodeOk(null);
            }}
            onBlur={() => void verify()}
          />
          {codeOk && <Icon name="checkCircle" className="good-icon" label="Code accepted" size={22} />}
        </div>
      </label>
      <label className="field">
        Your name (as your mates know you)
        <input className="input" required maxLength={24} autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        Email
        <input className="input" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="field">
        Password (8+ characters)
        <input
          className="input"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && <Banner kind="bad">{error}</Banner>}
      <button className="btn primary block" disabled={busy}>
        {busy ? 'Joining…' : 'Join'}
      </button>
      <p className="small muted" style={{ margin: 0 }}>
        Your email is only used to sign in. Your mates see your name, your logs, their photos and the place you logged them.
      </p>
    </form>
  );
}

export function NotConfigured() {
  return (
    <main className="app">
      <div className="center-page">
        <h1>Almost there</h1>
        <Banner kind="warn">
          This copy of Beer 1000 isn’t connected to a database yet: <code>app-config.json</code> is empty.
        </Banner>
        <p className="muted">
          Whoever is setting it up: follow “Set up the backend” in the README, then deploy again. Nothing you do on this screen
          is saved.
        </p>
      </div>
    </main>
  );
}
