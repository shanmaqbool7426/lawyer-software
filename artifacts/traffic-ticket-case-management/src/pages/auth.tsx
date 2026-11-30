import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { Eye, EyeOff, Loader2, LogIn, UserPlus, KeyRound } from 'lucide-react';
import { authPost, useAuthState } from '@/lib/auth';

const MIN_PASSWORD = 8;

function Brand({ testId }: { testId: string }) {
  return (
    <Link href="/" data-testid={testId} style={{ color: 'inherit', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 10 }}>
      <div className="brand-mark">TT</div>
      <div><div className="brand-name">Docketline</div><div className="brand-sub">Ontario traffic law</div></div>
    </Link>
  );
}

function PasswordField({ label, value, onChange, autoComplete, testId }: {
  label: string; value: string; onChange: (v: string) => void; autoComplete: string; testId: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="form-field">
      <label className="form-label" htmlFor={testId}>{label}</label>
      <div className="auth-password">
        <input id={testId} className="field" data-testid={testId} type={shown ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="auth-eye" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown((s) => !s)}>
          {shown ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      </div>
    </div>
  );
}

function AuthLayout({ quote, children }: { quote: string; children: React.ReactNode }) {
  return (
    <div className="login-page">
      <div className="login-signal">
        <Brand testId="link-login-brand" />
        <div className="login-quote">{quote}</div>
        <p className="login-note">A focused case desk for one practice, one source of truth, and fewer spreadsheet surprises.</p>
      </div>
      <div className="login-form-side"><div className="auth-card card">{children}</div></div>
    </div>
  );
}

export function SignInPage() {
  const { status, refresh } = useAuthState();
  const [, setLocation] = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password) { setError('Enter your email and password.'); return; }
    setBusy(true);
    setError('');
    try {
      await authPost('login', { email, password });
      await refresh();
      setLocation('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout quote="The calm behind every court date.">
      <div className="eyebrow">Welcome back</div>
      <h1 className="page-title" style={{ fontSize: 26 }}>Sign in</h1>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div className="form-field">
          <label className="form-label" htmlFor="input-login-email">Email</label>
          <input id="input-login-email" className="field" data-testid="input-login-email" type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" testId="input-login-password" />
        {error && <div className="auth-error" role="alert" data-testid="text-login-error">{error}</div>}
        <button className="button button-primary auth-submit" data-testid="button-login" disabled={busy} type="submit">
          {busy ? <Loader2 className="animate-spin" size={15} /> : <LogIn size={15} />} Sign in
        </button>
      </form>
      <div className="auth-foot">
        <Link href="/forgot-password" data-testid="link-to-forgot">Forgot your password?</Link>
        {status?.signupOpen
          ? <> New here? <Link href="/sign-up" data-testid="link-to-signup">Create a workspace</Link></>
          : <> Need an account? Ask the workspace owner — they add people from the Team page.</>}
      </div>
    </AuthLayout>
  );
}

export function SignUpPage() {
  const { status, refresh } = useAuthState();
  const [, setLocation] = useLocation();
  const [form, setForm] = useState({ name: '', firm: '', email: '', password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) { setError('Enter your name.'); return; }
    if (!form.email.trim()) { setError('Enter your email.'); return; }
    if (form.password.length < MIN_PASSWORD) { setError(`Use at least ${MIN_PASSWORD} characters for the password.`); return; }
    if (form.password !== form.confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    setError('');
    try {
      await authPost('signup', { name: form.name, firm: form.firm, email: form.email, password: form.password });
      await refresh();
      setLocation('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (status && !status.signupOpen) {
    return (
      <AuthLayout quote="One practice. One source of truth.">
        <div className="eyebrow">Accounts</div>
        <h1 className="page-title" style={{ fontSize: 26 }}>Ask the owner for access</h1>
        <p className="page-copy">This workspace is already set up. The owner adds each person from the Team page and gives them a password to sign in with.</p>
        <Link href="/sign-in" className="button button-primary auth-submit" data-testid="link-to-signin">Go to sign in</Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout quote="One practice. One source of truth.">
      <div className="eyebrow">New workspace</div>
      <h1 className="page-title" style={{ fontSize: 26 }}>Create your workspace</h1>
      <p className="page-copy" style={{ marginTop: 6 }}>You will be the owner of this workspace, and it starts empty. You can add your staff afterwards from the Team page.</p>
      <form className="auth-form" onSubmit={submit} noValidate>
        <div className="form-field">
          <label className="form-label" htmlFor="input-signup-name">Your name</label>
          <input id="input-signup-name" className="field" data-testid="input-signup-name" autoComplete="name" autoFocus value={form.name} onChange={(e) => set('name')(e.target.value)} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="input-signup-firm">Firm name</label>
          <input id="input-signup-firm" className="field" data-testid="input-signup-firm" autoComplete="organization" placeholder="Stephenson Traffic Law" value={form.firm} onChange={(e) => set('firm')(e.target.value)} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="input-signup-email">Email</label>
          <input id="input-signup-email" className="field" data-testid="input-signup-email" type="email" autoComplete="email" value={form.email} onChange={(e) => set('email')(e.target.value)} />
        </div>
        <PasswordField label={`Password (at least ${MIN_PASSWORD} characters)`} value={form.password} onChange={set('password')} autoComplete="new-password" testId="input-signup-password" />
        <PasswordField label="Type the password again" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" testId="input-signup-confirm" />
        {error && <div className="auth-error" role="alert" data-testid="text-signup-error">{error}</div>}
        <button className="button button-primary auth-submit" data-testid="button-signup" disabled={busy} type="submit">
          {busy ? <Loader2 className="animate-spin" size={15} /> : <UserPlus size={15} />} Create account
        </button>
      </form>
      <div className="auth-foot">Already have an account? <Link href="/sign-in" data-testid="link-to-signin">Sign in</Link></div>
    </AuthLayout>
  );
}

/** Ask for a reset link. The API answers the same way for unknown addresses. */
export function ForgotPasswordPage() {
  const { status } = useAuthState();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ message: string; resetUrl?: string } | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email.trim()) { setError('Enter the email you sign in with.'); return; }
    setBusy(true);
    setError('');
    try {
      setDone(await authPost<{ message: string; resetUrl?: string }>('forgot', { email }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout quote="Locked out is not the same as left out.">
      <div className="eyebrow">Password</div>
      <h1 className="page-title" style={{ fontSize: 26 }}>Reset your password</h1>
      {done ? (
        <>
          <p className="page-copy" style={{ marginTop: 6 }} data-testid="text-forgot-sent">{done.message} Check the spam folder too.</p>
          {done.resetUrl && (
            <p className="page-copy" style={{ marginTop: 6 }}>
              No mail provider is configured on this deployment, so open the link directly:{' '}
              <a href={done.resetUrl} data-testid="link-dev-reset">choose a new password</a>.
            </p>
          )}
          <Link href="/sign-in" className="button button-primary auth-submit" data-testid="link-back-to-signin">Back to sign in</Link>
        </>
      ) : (
        <>
          <p className="page-copy" style={{ marginTop: 6 }}>Enter the email this account signs in with. We send a one-time link that expires in an hour.</p>
          <form className="auth-form" onSubmit={submit} noValidate>
            <div className="form-field">
              <label className="form-label" htmlFor="input-forgot-email">Email</label>
              <input id="input-forgot-email" className="field" data-testid="input-forgot-email" type="email" autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            {status && !status.emailReady && (
              <div className="auth-error" role="alert" data-testid="text-email-not-configured">Email sending is not set up on this deployment, so the link cannot go out. Ask the owner to reset your password from the Team page.</div>
            )}
            {error && <div className="auth-error" role="alert" data-testid="text-forgot-error">{error}</div>}
            <button className="button button-primary auth-submit" data-testid="button-forgot" disabled={busy} type="submit">
              {busy ? <Loader2 className="animate-spin" size={15} /> : <KeyRound size={15} />} Send reset link
            </button>
          </form>
          <div className="auth-foot"><Link href="/sign-in" data-testid="link-forgot-to-signin">Back to sign in</Link></div>
        </>
      )}
    </AuthLayout>
  );
}

/** Spend a one-time reset token from the email link. */
export function ResetPasswordPage() {
  const { refresh } = useAuthState();
  const [, setLocation] = useLocation();
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (form.password.length < MIN_PASSWORD) { setError(`Use at least ${MIN_PASSWORD} characters for the password.`); return; }
    if (form.password !== form.confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    setError('');
    try {
      await authPost('reset', { token, password: form.password });
      await refresh();
      setLocation('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthLayout quote="Links expire. Requests do not.">
        <div className="eyebrow">Password</div>
        <h1 className="page-title" style={{ fontSize: 26 }}>This link is incomplete</h1>
        <p className="page-copy" style={{ marginTop: 6 }}>Open the newest link from your email, or ask for a fresh one.</p>
        <Link href="/forgot-password" className="button button-primary auth-submit" data-testid="link-request-new">Request a new link</Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout quote="A new password, and every other device signed out.">
      <div className="eyebrow">Password</div>
      <h1 className="page-title" style={{ fontSize: 26 }}>Choose a new password</h1>
      <p className="page-copy" style={{ marginTop: 6 }}>This signs you in here and signs out every other device.</p>
      <form className="auth-form" onSubmit={submit} noValidate>
        <PasswordField label={`New password (at least ${MIN_PASSWORD} characters)`} value={form.password} onChange={set('password')} autoComplete="new-password" testId="input-reset-password" />
        <PasswordField label="Type the password again" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" testId="input-reset-confirm" />
        {error && (
          <div className="auth-error" role="alert" data-testid="text-reset-error">
            {error}{' '}
            {error.includes('expired') && <Link href="/forgot-password" data-testid="link-request-new">Request a new link</Link>}
          </div>
        )}
        <button className="button button-primary auth-submit" data-testid="button-reset" disabled={busy} type="submit">
          {busy ? <Loader2 className="animate-spin" size={15} /> : <KeyRound size={15} />} Save and sign in
        </button>
      </form>
    </AuthLayout>
  );
}

/** Change your own password. Signs out every other device. */
export function AccountPage() {
  const { status } = useAuthState();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (form.next.length < MIN_PASSWORD) { setMessage({ ok: false, text: `Use at least ${MIN_PASSWORD} characters for the new password.` }); return; }
    if (form.next !== form.confirm) { setMessage({ ok: false, text: 'The two new passwords do not match.' }); return; }
    setBusy(true);
    setMessage(null);
    try {
      await authPost('password', { currentPassword: form.current, newPassword: form.next });
      setForm({ current: '', next: '', confirm: '' });
      setMessage({ ok: true, text: 'Password changed. Other devices have been signed out.' });
    } catch (err) {
      setMessage({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="section-head" style={{ alignItems: 'flex-start', marginBottom: 25 }}><div><div className="eyebrow">Account</div><h1 className="page-title">Your account</h1><p className="page-copy">{status?.user ? `${status.user.name} · ${status.user.email ?? ''}` : ''}</p></div></div>
      <section className="card detail-card" style={{ maxWidth: 460 }}>
        <div className="section-title">Change password</div>
        <div className="section-kicker">Do this after the owner gives you a temporary password.</div>
        <form className="auth-form" onSubmit={submit} noValidate>
          <PasswordField label="Current password" value={form.current} onChange={set('current')} autoComplete="current-password" testId="input-current-password" />
          <PasswordField label={`New password (at least ${MIN_PASSWORD} characters)`} value={form.next} onChange={set('next')} autoComplete="new-password" testId="input-new-password" />
          <PasswordField label="Type the new password again" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" testId="input-confirm-password" />
          {message && <div className={message.ok ? 'auth-ok' : 'auth-error'} role="status" data-testid="text-password-result">{message.text}</div>}
          <button className="button button-primary auth-submit" data-testid="button-change-password" disabled={busy || status?.demo} type="submit">
            {busy ? <Loader2 className="animate-spin" size={15} /> : <KeyRound size={15} />} Change password
          </button>
        </form>
      </section>
    </>
  );
}
