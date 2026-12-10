import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import {
  getMultiFactorResolver,
  signInWithEmailAndPassword,
  TotpMultiFactorGenerator,
  type MultiFactorError,
  type MultiFactorResolver,
} from 'firebase/auth';
import { Button, Card, CardContent, CardHeader, CardTitle, Field, Input } from '@ro/shared-ui';
import { auth } from '../services/firebase';
import { useAuth } from '../hooks/useAuth';

const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 60_000;

/** Maps Firebase Auth errors to messages that do not reveal whether an email exists. */
function authMessage(code: string): string {
  switch (code) {
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/user-disabled':
      return 'This account has been deactivated.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection.';
    case 'auth/invalid-verification-code':
      return 'Invalid authenticator code.';
    default:
      return 'Incorrect email or password.';
  }
}

export function LoginPage() {
  const { session, error: sessionError, loading } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [resolver, setResolver] = useState<MultiFactorResolver | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (lockedUntil <= now) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [lockedUntil, now]);

  if (!loading && session) {
    const from = (location.state as { from?: string } | null)?.from ?? '/dashboard';
    return <Navigate to={from} replace />;
  }
  const locked = lockedUntil > now;

  const fail = (code: string) => {
    const n = failures + 1;
    setFailures(n);
    if (n >= MAX_ATTEMPTS) {
      setLockedUntil(Date.now() + LOCKOUT_MS);
      setNow(Date.now());
      setFailures(0);
    }
    setError(authMessage(code));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (locked) return;
    setBusy(true);
    setError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const c = (err as { code?: string }).code ?? '';
      if (c === 'auth/multi-factor-auth-required') {
        setResolver(getMultiFactorResolver(auth, err as MultiFactorError));
      } else {
        fail(c);
      }
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  const submitMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolver) return;
    const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
    if (!hint) {
      setError('Unsupported second factor. Contact the restaurant owner.');
      return;
    }
    setBusy(true);
    try {
      await resolver.resolveSignIn(
        TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.trim()),
      );
    } catch (err) {
      fail((err as { code?: string }).code ?? '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">Administrator sign in</CardTitle>
          <p className="text-sm text-muted-foreground">Authorised restaurant staff only.</p>
        </CardHeader>
        <CardContent>
          {resolver ? (
            <form onSubmit={submitMfa} className="space-y-4">
              <Field label="Authenticator code" htmlFor="code">
                <Input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
              </Field>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              <Button type="submit" className="w-full" disabled={busy || locked}>
                Verify
              </Button>
            </form>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Field label="Email" htmlFor="email">
                <Input
                  id="email"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </Field>
              <Field label="Password" htmlFor="password">
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </Field>
              {error || sessionError ? (
                <p role="alert" className="text-sm text-destructive">
                  {error ?? sessionError}
                </p>
              ) : null}
              {locked ? (
                <p className="text-sm text-muted-foreground">
                  Too many failed attempts. Try again in {Math.ceil((lockedUntil - now) / 1000)}s.
                </p>
              ) : null}
              <Button type="submit" className="w-full" disabled={busy || locked}>
                {busy ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
