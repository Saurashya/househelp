'use client';

import { AuthUserView, OtpRequest, OtpVerify } from '@househelp/contracts';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';

const RESEND_COOLDOWN_SECONDS = 60;

function endpoint(path: string): string {
  const origin = process.env.NEXT_PUBLIC_API_URL;
  if (!origin) throw new Error('NEXT_PUBLIC_API_URL is not configured');
  return `${origin}${path}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function apiError(response: Response): Promise<string> {
  const fallback = `Request failed (${response.status}). Please try again.`;
  const body: unknown = await response.json().catch(() => null);
  if (!isRecord(body)) return fallback;

  if (Array.isArray(body.errors)) {
    const fieldErrors = body.errors.flatMap((item) => {
      if (!isRecord(item) || typeof item.message !== 'string') return [];
      return [typeof item.path === 'string' && item.path ? `${item.path}: ${item.message}` : item.message];
    });
    if (fieldErrors.length) return fieldErrors.join(' ');
  }

  return typeof body.message === 'string' ? body.message : fallback;
}

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('+977');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<'request' | 'verify' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown === 0) return;
    const timer = window.setInterval(() => setCooldown((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function requestCode() {
    const parsed = OtpRequest.safeParse({ phone });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a valid mobile number.');
      return;
    }

    setPending('request');
    setError(null);
    try {
      const response = await fetch(endpoint('/auth/otp/request'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok) {
        setError(await apiError(response));
        return;
      }
      setStep('code');
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch {
      setError('Unable to connect. Check your connection and try again.');
    } finally {
      setPending(null);
    }
  }

  async function submitPhone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await requestCode();
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = OtpVerify.safeParse({ phone, code });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter the 6-digit code.');
      return;
    }

    setPending('verify');
    setError(null);
    try {
      const response = await fetch(endpoint('/auth/otp/verify'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok) {
        setError(await apiError(response));
        return;
      }

      const user: unknown = await response.json();
      if (!AuthUserView.safeParse(user).success) {
        setError('The server returned an unexpected response. Please try again.');
        return;
      }
      router.replace('/');
      router.refresh();
    } catch {
      setError('Unable to connect. Check your connection and try again.');
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="mt-8">
      {step === 'phone' ? (
        <form onSubmit={submitPhone} noValidate aria-busy={pending === 'request'}>
          <label htmlFor="phone" className="block text-sm font-medium text-slate-800">
            Mobile number
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            aria-describedby="phone-hint form-error"
            aria-invalid={Boolean(error)}
            className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-lg text-slate-950 outline-none transition focus:border-emerald-700 focus:ring-3 focus:ring-emerald-700/15"
            placeholder="+97798XXXXXXXX"
            autoFocus
          />
          <p id="phone-hint" className="mt-2 text-sm leading-5 text-slate-500">
            Use Nepal E.164 format, for example +97798XXXXXXXX.
          </p>
          <ErrorRegion message={error} />
          <button
            type="submit"
            disabled={pending !== null}
            className="mt-5 min-h-12 w-full rounded-xl bg-emerald-700 px-5 font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus:ring-3 focus:ring-emerald-700/30 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending === 'request' ? 'Sending code…' : 'Send code'}
          </button>
        </form>
      ) : (
        <form onSubmit={submitCode} noValidate aria-busy={pending !== null}>
          <p className="text-sm leading-6 text-slate-600">
            We sent a 6-digit code to <span className="font-semibold text-slate-900">{phone}</span>.
          </p>
          <label htmlFor="code" className="mt-5 block text-sm font-medium text-slate-800">
            Verification code
          </label>
          <input
            id="code"
            name="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            maxLength={6}
            aria-describedby="code-hint form-error"
            aria-invalid={Boolean(error)}
            className="mt-2 min-h-14 w-full rounded-xl border border-slate-300 bg-white px-4 text-center text-2xl font-semibold tracking-[0.35em] text-slate-950 outline-none transition focus:border-emerald-700 focus:ring-3 focus:ring-emerald-700/15"
            autoFocus
          />
          <p id="code-hint" className="mt-2 text-sm leading-5 text-slate-500">
            Codes can be requested up to 3 times per phone each hour.
          </p>
          <ErrorRegion message={error} />
          <button
            type="submit"
            disabled={pending !== null}
            className="mt-5 min-h-12 w-full rounded-xl bg-emerald-700 px-5 font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus:ring-3 focus:ring-emerald-700/30 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending === 'verify' ? 'Verifying…' : 'Verify and continue'}
          </button>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={() => void requestCode()}
              disabled={pending !== null || cooldown > 0}
              className="min-h-11 rounded-lg px-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus:outline-none focus:ring-3 focus:ring-emerald-700/20 disabled:cursor-not-allowed disabled:text-slate-400"
            >
              {pending === 'request'
                ? 'Sending…'
                : cooldown > 0
                  ? `Resend in ${cooldown}s`
                  : 'Resend code'}
            </button>
            <button
              type="button"
              onClick={() => {
                setStep('phone');
                setCode('');
                setError(null);
              }}
              disabled={pending !== null}
              className="min-h-11 rounded-lg px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100 focus:outline-none focus:ring-3 focus:ring-slate-400/20 disabled:opacity-60"
            >
              Change number
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function ErrorRegion({ message }: { message: string | null }) {
  return (
    <div id="form-error" role="alert" aria-live="assertive" aria-atomic="true" className="mt-3 min-h-5">
      {message ? <p className="text-sm font-medium leading-5 text-red-700">{message}</p> : null}
    </div>
  );
}
