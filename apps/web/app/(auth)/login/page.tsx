import type { Metadata } from 'next';
import { LoginForm } from './login-form';

export const metadata: Metadata = {
  title: 'Sign in | HouseHelp',
};

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-emerald-950/10 bg-white p-6 shadow-sm sm:p-8">
        <p className="text-sm font-semibold tracking-wide text-emerald-700">HOUSEHELP</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">Welcome back</h1>
        <p className="mt-2 text-base leading-7 text-slate-600">
          Sign in with your mobile number. No password needed.
        </p>
        <LoginForm />
      </section>
    </main>
  );
}
