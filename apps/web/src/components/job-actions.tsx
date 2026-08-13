'use client';

import type { JobView } from '@househelp/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

const cancellable: JobView['status'][] = [
  'REQUESTED',
  'ASSIGNING',
  'ASSIGNED',
  'POSTED',
  'BIDDING',
  'AWARDED',
];

export function JobActions({ jobId, status }: { jobId: string; status: JobView['status'] }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  if (!cancellable.includes(status)) return null;

  async function cancel() {
    if (!window.confirm('Cancel this booking?')) return;
    setPending(true);
    setError('');
    try {
      const response = await fetch(`/api/jobs/${jobId}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled by customer' }),
      });
      if (!response.ok) throw new Error();
      router.refresh();
    } catch {
      setError('We could not cancel this booking. Please try again or contact support.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-6">
      <button
        type="button"
        onClick={() => void cancel()}
        disabled={pending}
        className="min-h-11 rounded-xl px-4 font-semibold text-red-700 transition hover:bg-red-50 focus:outline-none focus:ring-3 focus:ring-red-600/20 disabled:opacity-60"
      >
        {pending ? 'Cancelling…' : 'Cancel booking'}
      </button>
      {error ? <p role="alert" className="mt-2 text-sm font-medium text-red-700">{error}</p> : null}
    </div>
  );
}
