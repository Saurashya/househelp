'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function LogoutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function logout() {
    const origin = process.env.NEXT_PUBLIC_API_URL;
    if (!origin) {
      setError('Logout is unavailable because the API URL is not configured.');
      return;
    }

    setPending(true);
    setError(null);
    try {
      const response = await fetch(`${origin}/auth/logout`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        setError('Could not sign out. Please try again.');
        return;
      }
      router.replace('/login');
      router.refresh();
    } catch {
      setError('Unable to connect. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-8">
      <button
        type="button"
        onClick={() => void logout()}
        disabled={pending}
        className="min-h-12 rounded-xl border border-slate-300 bg-white px-5 font-semibold text-slate-800 transition hover:bg-slate-50 focus:outline-none focus:ring-3 focus:ring-emerald-700/20 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? 'Signing out…' : 'Sign out'}
      </button>
      <div role="alert" aria-live="assertive" className="mt-3 min-h-5">
        {error ? <p className="text-sm font-medium text-red-700">{error}</p> : null}
      </div>
    </div>
  );
}
