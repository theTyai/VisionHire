import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Card, ErrorBox, Field, Input, Notice } from '../components/ui';
import { Header, adminLinks, participantLinks } from '../components/Header';

export function AccountPage() {
  const { user, refresh } = useAuth();
  const nav = useNavigate();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    if (next !== again) return setError(new Error('The two new passwords are different.'));
    setBusy(true);
    try {
      const forced = user?.mustChangePassword;
      await post('/auth/change-password', { currentPassword: cur, newPassword: next });
      await refresh();
      setDone(true);
      setCur('');
      setNext('');
      setAgain('');
      if (forced) nav('/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen">
      <Header links={user?.role === 'ADMIN' ? adminLinks : participantLinks} />
      <main className="mx-auto max-w-[640px] px-8 py-10">
        <h1 className="wide mb-6 text-3xl font-bold">Your account</h1>
        {user?.mustChangePassword && (
          <div className="mb-5">
            <Notice tone="warn">Please choose your own password before you continue. The one you were given is temporary.</Notice>
          </div>
        )}
        <Card className="mb-6">
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
            <dt className="text-muted">Name</dt>
            <dd>{user?.name}</dd>
            <dt className="text-muted">Email</dt>
            <dd>{user?.email}</dd>
            {user?.scholarNo && (
              <>
                <dt className="text-muted">Scholar number</dt>
                <dd className="nums">{user.scholarNo}</dd>
              </>
            )}
          </dl>
          <p className="mt-4 text-[15px] text-muted">To change your name or email, ask an organiser.</p>
        </Card>
        <Card>
          <h2 className="wide mb-4 text-xl font-bold">Change password</h2>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <ErrorBox error={error} />
            {done && <Notice tone="ok">Password changed. Other devices were signed out.</Notice>}
            <Field label="Current password">
              {(id) => (
                <Input id={id} type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} />
              )}
            </Field>
            <Field label="New password" hint="At least 8 characters.">
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                />
              )}
            </Field>
            <Field label="New password again">
              {(id) => (
                <Input id={id} type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
              )}
            </Field>
            <div>
              <Button type="submit" busy={busy}>
                Change password
              </Button>
            </div>
          </form>
        </Card>
      </main>
    </div>
  );
}
