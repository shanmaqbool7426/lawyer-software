import { createContext, useCallback, useContext, useEffect, useState } from 'react';

// Built-in sign-in: the API keeps the session in an httpOnly cookie, so the
// browser only ever asks "who am I" and posts a form. Nothing to configure.

export type AuthUser = { id: string; name: string; email: string | null };
export type AuthStatus = {
  demo: boolean;
  signedIn: boolean;
  user: AuthUser | null;
  /** True only until the first account exists (see the API's signup rule). */
  signupOpen: boolean;
  /** False when this deployment has no mail provider, so reset links cannot go out. */
  emailReady: boolean;
};

type AuthContextValue = {
  status: AuthStatus | null;
  error: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

/** POST JSON to the auth API. Resolves with the body, or throws its message. */
export async function authPost<T = unknown>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${basePath}/api/auth/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Something went wrong. Try again.');
  return data as T;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${basePath}/api/auth/status`, { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      setStatus(await res.json());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  const signOut = useCallback(async () => {
    try { await authPost('logout', {}); } catch { /* the cookie is cleared server-side; carry on */ }
    setStatus((current) => (current ? { ...current, signedIn: false, user: null } : current));
    window.location.assign(`${basePath}/sign-in`);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  return <AuthContext.Provider value={{ status, error, refresh, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuthState(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuthState must be used inside AuthProvider');
  return value;
}
