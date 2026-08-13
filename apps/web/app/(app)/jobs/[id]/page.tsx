import { JobView } from '@househelp/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError, apiServer } from '@/src/lib/api-server';
import { JobActions } from '@/src/components/job-actions';

const date = new Intl.DateTimeFormat('en-NP', {
  dateStyle: 'full',
  timeStyle: 'short',
  timeZone: 'Asia/Kathmandu',
});

function money(paisa: string) {
  return new Intl.NumberFormat('en-NP', { style: 'currency', currency: 'NPR' }).format(
    Number(paisa) / 100,
  );
}

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let raw: unknown;
  try {
    raw = await apiServer<unknown>(`/jobs/${id}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
  const job = JobView.parse(raw);
  const price = job.agreedPricePaisa ?? job.priceSnapshot.total;

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <Link href="/" className="text-sm font-semibold text-emerald-800 hover:text-emerald-950">
        ← All bookings
      </Link>
      <header className="mt-6 flex flex-col gap-3 border-b border-slate-200 pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-950">{job.category}</h1>
          <p className="mt-2 text-slate-600">{date.format(new Date(job.scheduledStart))}</p>
        </div>
        <span className="w-fit rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800">
          {job.status.replaceAll('_', ' ')}
        </span>
      </header>

      <dl className="grid gap-x-8 border-b border-slate-200 py-7 sm:grid-cols-2">
        <Detail label="Price" value={`${money(price)} · cash on completion`} />
        <Detail label="Address" value={`Ward ${job.ward}, ${job.landmark}`} />
        <Detail label="Booking type" value={job.lane === 'EXPRESS' ? 'Express — backed by HouseHelp' : 'Provider quote'} />
        <Detail
          label="Worker"
          value={job.assignedWorker ? `${job.assignedWorker.firstName} ${job.assignedWorker.lastInitial}.` : 'Assignment in progress'}
        />
      </dl>

      <section className="py-7" aria-labelledby="next-heading">
        <h2 id="next-heading" className="text-xl font-semibold text-slate-950">What happens next</h2>
        <p className="mt-2 max-w-2xl leading-7 text-slate-600">
          We will keep this page updated. Once assigned, your worker’s first name and photo appear here before arrival.
        </p>
        <JobActions jobId={job.id} status={job.status} />
      </section>
    </main>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="py-3">
      <dt className="text-sm font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 font-medium leading-6 text-slate-950">{value}</dd>
    </div>
  );
}
