import { ServiceView } from '@househelp/contracts';
import { BookingFlow } from '@/src/components/booking-flow';
import { apiServer } from '@/src/lib/api-server';

export default async function BookPage() {
  const services = ServiceView.array().parse(await apiServer<unknown>('/services'));

  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
          Book home help
        </h1>
        <p className="mt-3 max-w-2xl text-base leading-7 text-slate-600">
          Choose a service, time, and address. You will see the complete price before you
          confirm.
        </p>
      </header>
      <BookingFlow services={services} />
    </main>
  );
}
