import { AuthUserView } from '@househelp/contracts';
import { LogoutButton } from './logout-button';
import { apiServer } from '@/src/lib/api-server';

export default async function HomePage() {
  const user = AuthUserView.parse(await apiServer<unknown>('/auth/me'));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl items-center px-4 py-10 sm:px-6">
      <section className="w-full rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-sm sm:p-10">
        <p className="text-sm font-semibold tracking-wide text-emerald-700">HOUSEHELP</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">
          Hello, {user.displayName}
        </h1>
        <p className="mt-3 max-w-xl text-base leading-7 text-slate-600">
          You are signed in. Your home services will appear here.
        </p>
        <LogoutButton />
      </section>
    </main>
  );
}
