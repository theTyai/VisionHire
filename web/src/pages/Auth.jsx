import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, get, post } from '../lib/api';
import { useAuth } from '../lib/auth';

import { Button, ErrorBox, Field, Input, Logo, SlowHint } from '../components/ui';

/** The answer-sheet "V": a grid of bubbles where the filled ones draw the logo. */
function BubbleArt() {
  const dots = [];
  for (let r = 0; r < 13; r++) {
    for (let c = 0; c < 15; c++) {
      const on = r > 0 && Math.abs(Math.abs(c - 7) - (12 - r) * 0.52) < 1.02;
      dots.push(
        <span key={`${r}-${c}`} className={`aspect-square rounded-full border-[1.5px] ${on ? 'border-white bg-white' : 'border-[#3F7C6B]'}`} />,
      );
    }
  }
  return (
    <div aria-hidden="true" className="flex min-w-0 flex-[1.25_1_480px] items-center justify-center bg-brand-dark p-12 max-md:hidden">
      <div className="grid w-full max-w-[620px] grid-cols-[repeat(15,minmax(0,1fr))] gap-3">{dots}</div>
    </div>
  );
}

function AuthLayout({ title, intro, children }) {
  return (
    <div className="flex min-h-screen flex-wrap bg-white">
      <BubbleArt />
      <main className="flex min-w-0 flex-[1_1_420px] flex-col justify-center px-8 py-12">
        <div className="mx-auto w-full max-w-[400px]">
          <div className="mb-12">
            <Logo />
          </div>
          <h1 className="wide mb-2 text-[38px] leading-tight font-bold">{title}</h1>
          <p className="mb-8 text-sub">{intro}</p>
          {children}
        </div>
      </main>
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        required
        className="pr-20"
      />
      <button
        type="button"
        onClick={() => setShow(!show)}
        className="absolute top-1 right-1 min-h-11 px-3.5 text-[15px] font-semibold text-brand-ink"
      >
        {show ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

const useSelfRegistration = () => useQuery({ queryKey: ['auth-config'], queryFn: () => get('/auth/config') });

export function LoginPage() {
  const { user, refresh } = useAuth();
  const nav = useNavigate();
  const from = useLocation().state?.from;
  const cfg = useSelfRegistration();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={from ?? (user.role === 'ADMIN' ? '/admin' : '/')} replace />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/auth/login', { email, password });
      await refresh();
      nav(from ?? '/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Sign in" intro="Exams, coding rounds and results for Vision Club.">
      <form onSubmit={submit} className="flex flex-col gap-5">
        <ErrorBox error={error} />
        <Field label="Email">
          {(id) => <Input id={id} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field label="Password">{(id) => <PasswordInput id={id} value={password} onChange={setPassword} autoComplete="current-password" />}</Field>
        <Button type="submit" size="lg" busy={busy}>
          Sign in
        </Button>
        <SlowHint active={busy} />
      </form>
      <p className="mt-6 text-base text-sub">Forgot your password? Ask a Vision Club organiser to reset it.</p>
      <p className="mt-2 text-base text-sub">
        Exam soon?{' '}
        <Link to="/system-check" className="font-semibold">
          Check your laptop
        </Link>
      </p>
      {cfg.data?.selfRegistration && (
        <p className="mt-7 border-t border-line pt-6 text-base">
          New here?{' '}
          <Link to="/register" className="font-semibold">
            Create an account
          </Link>
        </p>
      )}
    </AuthLayout>
  );
}

/** Scholar number shown as an answer-sheet roll-number grid that fills in as you type. */
function ScholarBubbles({ value }) {
  const digits = value.padEnd(8, ' ').slice(0, 8).split('');
  return (
    <div aria-hidden="true" className="mt-2 flex gap-1.5 overflow-x-auto">
      {digits.map((d, col) => (
        <div key={col} className="flex flex-col items-center gap-[3px]">
          <span className="nums mb-0.5 h-6 w-6 rounded border border-line text-center text-sm leading-6 font-semibold">{d.trim()}</span>
          {Array.from({ length: 10 }, (_, n) => (
            <span key={n} className={`h-[13px] w-[13px] rounded-full border ${d === String(n) ? 'border-ink bg-ink' : 'border-[#9DBDB1]'}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function RegisterPage() {
  const { user, refresh } = useAuth();
  const nav = useNavigate();
  const cfg = useSelfRegistration();
  const [form, setForm] = useState({ name: '', email: '', scholarNo: '', password: '' });
  const [error, setError] = useState(null);
  const [fields, setFields] = useState({});
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;
  const set = (k) => (v) => setForm({ ...form, [k]: v });

  if (cfg.data && !cfg.data.selfRegistration) {
    return (
      <AuthLayout
        title="Accounts are made for you"
        intro="For this event, Vision Club creates every account. Your organiser will give you your email and a first password."
      >
        <Link to="/login" className="font-semibold">
          Back to sign in
        </Link>
      </AuthLayout>
    );
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await post('/auth/register', { ...form, scholarNo: form.scholarNo || undefined });
      await refresh();
      nav('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.data.fields) setFields(err.data.fields);
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Create your account" intro="Use your college email, so organisers can find you.">
      <form onSubmit={submit} className="flex flex-col gap-5">
        <ErrorBox error={error} />
        <Field label="Full name" error={fields.name}>
          {(id) => <Input id={id} autoComplete="name" required value={form.name} onChange={(e) => set('name')(e.target.value)} />}
        </Field>
        <Field label="Email" error={fields.email}>
          {(id) => <Input id={id} type="email" autoComplete="email" required value={form.email} onChange={(e) => set('email')(e.target.value)} />}
        </Field>
        <Field label="Scholar number" hint="Optional. As printed on your ID card." error={fields.scholarNo}>
          {(id) => (
            <>
              <Input
                id={id}
                inputMode="numeric"
                value={form.scholarNo}
                maxLength={20}
                onChange={(e) => set('scholarNo')(e.target.value.replace(/[^A-Za-z0-9-]/g, ''))}
              />
              <ScholarBubbles value={form.scholarNo} />
            </>
          )}
        </Field>
        <Field label="Password" hint="At least 8 characters." error={fields.password}>
          {(id) => <PasswordInput id={id} value={form.password} onChange={set('password')} autoComplete="new-password" />}
        </Field>
        <Button type="submit" size="lg" busy={busy}>
          Create account
        </Button>
      </form>
      <p className="mt-7 border-t border-line pt-6 text-base">
        Already registered?{' '}
        <Link to="/login" className="font-semibold">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
