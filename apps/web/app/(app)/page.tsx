import { AuthUserView, JobView } from '@househelp/contracts';
import Link from 'next/link';
import { LogoutButton } from './logout-button';
import { apiServer } from '@/src/lib/api-server';

const date = new Intl.DateTimeFormat('en-NP', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kathmandu',
});

export default async function HomePage() {
  const user = AuthUserView.parse(await apiServer<unknown>('/auth/me'));
  const isCustomer = user.role === 'CUSTOMER';
  const jobs = isCustomer ? JobView.array().parse(await apiServer<unknown>('/jobs')) : [];

  return (
    <main className="mx-auto min-h-screen w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-col gap-6 border-b border-emerald-950/10 pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
            Welcome, {user.displayName}
          </h1>
          <p className="mt-2 max-w-2xl leading-7 text-slate-600">
            {isCustomer
              ? 'Book trusted home services and keep track of every visit.'
              : 'Your account is ready. Use the API-backed workspace for your assigned role.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {isCustomer ? (
            <Link
              href="/book"
              className="inline-flex min-h-12 items-center rounded-xl bg-emerald-700 px-5 font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus:ring-3 focus:ring-emerald-700/30"
            >
              Book a service
            </Link>
          ) : null}
          <LogoutButton />
        </div>
      </header>

      {isCustomer ? (
        <section className="py-8" aria-labelledby="bookings-heading">
          <h2 id="bookings-heading" className="text-2xl font-semibold tracking-tight text-slate-950">
            Your bookings
          </h2>
          {jobs.length ? (
            <ul className="mt-5 divide-y divide-slate-200 border-y border-slate-200">
              {jobs.map((job) => (
                <li key={job.id}>
                  <Link
                    href={`/jobs/${job.id}`}
                    className="group grid gap-2 py-5 outline-none focus-visible:ring-3 focus-visible:ring-emerald-700/25 sm:grid-cols-[1fr_auto] sm:items-center"
                  >
                    <span>
                      <span className="block text-lg font-semibold text-slate-950 group-hover:text-emerald-800">
                        {job.category}
                      </span>
                      <span className="mt-1 block text-sm text-slate-600">
                        {date.format(new Date(job.scheduledStart))} · Ward {job.ward}
                      </span>
                    </span>
                    <span className="w-fit rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-800">
                      {job.status.replaceAll('_', ' ')}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-5 rounded-2xl bg-white p-6 shadow-sm">
              <p className="font-medium text-slate-900">No bookings yet</p>
              <p className="mt-1 text-sm leading-6 text-slate-600">
                Choose a service and see the full cash price before confirming.
              </p>
            </div>
          )}
        </section>
      ) : (
        <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
          <h2 className="text-xl font-semibold text-slate-950">{user.role.replaceAll('_', ' ')}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Role-specific provider and operations APIs are enabled for this account.
          </p>
        </section>
      )}
    </main>
  );
}
