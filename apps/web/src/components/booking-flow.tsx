'use client';

import {
  Address,
  CreateExpressJob,
  JobView,
  PriceQuoteRequest,
  PriceSnapshot,
  ServiceView,
  type PriceSnapshot as PriceSnapshotData,
  type ServiceView as Service,
} from '@househelp/contracts';
import { useRouter } from 'next/navigation';
import { FormEvent, type ReactNode, useState } from 'react';
import {
  AddressCapture,
  type AddressErrors,
  type AddressValues,
} from './address-capture';

type Step = 'service' | 'schedule' | 'address' | 'price';

const STEP_NUMBER: Record<Step, number> = {
  service: 1,
  schedule: 2,
  address: 3,
  price: 4,
};

const INITIAL_ADDRESS: AddressValues = {
  lat: '',
  lng: '',
  landmark: '',
  ward: '',
};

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
    const messages = body.errors.flatMap((item) =>
      isRecord(item) && typeof item.message === 'string' ? [item.message] : [],
    );
    if (messages.length) return messages.join(' ');
  }
  return typeof body.message === 'string' ? body.message : fallback;
}

function formatPaisa(paisa: string): string {
  const value = BigInt(paisa);
  const zero = BigInt(0);
  const hundred = BigInt(100);
  const absolute = value < zero ? -value : value;
  const rupees = absolute / hundred;
  const fraction = (absolute % hundred).toString().padStart(2, '0');
  return `NPR ${value < zero ? '-' : ''}${rupees.toLocaleString('en-NP')}.${fraction}`;
}

function kathmanduLocalToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const instant = new Date(`${value}:00+05:45`);
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
}

function coordinate(value: string): number {
  return value.trim() ? Number(value) : Number.NaN;
}

function addressErrors(result: ReturnType<typeof Address.safeParse>): AddressErrors {
  if (result.success) return {};
  const errors: AddressErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (
      (field === 'lat' || field === 'lng' || field === 'landmark' || field === 'ward') &&
      !errors[field]
    ) {
      errors[field] = issue.message;
    }
  }
  return errors;
}

export function BookingFlow({ services }: { services: Service[] }) {
  const router = useRouter();
  const expressServices = services.filter(
    (service) => service.lane === 'EXPRESS' || service.lane === 'BOTH',
  );
  const [step, setStep] = useState<Step>('service');
  const [serviceId, setServiceId] = useState('');
  const [localStart, setLocalStart] = useState('');
  const [scheduledStart, setScheduledStart] = useState('');
  const [address, setAddress] = useState<AddressValues>(INITIAL_ADDRESS);
  const [requiresFemaleWorker, setRequiresFemaleWorker] = useState(false);
  const [quote, setQuote] = useState<PriceSnapshotData | null>(null);
  const [fieldErrors, setFieldErrors] = useState<AddressErrors>({});
  const [pending, setPending] = useState<'quote' | 'job' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedService = services.find((service) => service.id === serviceId);

  function chooseService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = ServiceView.safeParse(selectedService);
    if (!parsed.success) {
      setError('Choose an Express service to continue.');
      return;
    }
    setError(null);
    setStep('schedule');
  }

  function chooseSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const iso = kathmanduLocalToIso(localStart);
    const parsed = PriceQuoteRequest.safeParse({ serviceId, scheduledStart: iso ?? '' });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Choose a valid date and time.');
      return;
    }
    setScheduledStart(parsed.data.scheduledStart);
    setQuote(null);
    setError(null);
    setStep('address');
  }

  async function chooseAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedAddress = Address.safeParse({
      lat: coordinate(address.lat),
      lng: coordinate(address.lng),
      landmark: address.landmark,
      ward: address.ward,
    });
    if (!parsedAddress.success) {
      setFieldErrors(addressErrors(parsedAddress));
      setError(parsedAddress.error.issues[0]?.message ?? 'Check the address details.');
      return;
    }

    const request = PriceQuoteRequest.safeParse({ serviceId, scheduledStart });
    if (!request.success) {
      setError(request.error.issues[0]?.message ?? 'Check the service date and time.');
      return;
    }

    setPending('quote');
    setFieldErrors({});
    setError(null);
    try {
      const response = await fetch(endpoint('/quotes/price'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request.data),
      });
      if (!response.ok) {
        setError(await apiError(response));
        return;
      }
      const parsedQuote = PriceSnapshot.safeParse(await response.json());
      if (!parsedQuote.success) {
        setError('The server returned an unexpected price. Please try again.');
        return;
      }
      setQuote(parsedQuote.data);
      setStep('price');
    } catch {
      setError('Unable to connect. Check your connection and try again.');
    } finally {
      setPending(null);
    }
  }

  async function confirmBooking() {
    const parsedQuote = PriceSnapshot.safeParse(quote);
    const parsedJob = CreateExpressJob.safeParse({
      serviceId,
      scheduledStart,
      address: {
        lat: coordinate(address.lat),
        lng: coordinate(address.lng),
        landmark: address.landmark,
        ward: address.ward,
      },
      requiresFemaleWorker,
    });
    if (!parsedQuote.success || !parsedJob.success) {
      setError('Your booking details changed. Please review them again.');
      return;
    }

    setPending('job');
    setError(null);
    try {
      const response = await fetch(endpoint('/jobs/express'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsedJob.data),
      });
      if (!response.ok) {
        setError(await apiError(response));
        return;
      }
      const job = JobView.safeParse(await response.json());
      if (!job.success) {
        setError('The server returned an unexpected booking. Please try again.');
        return;
      }
      router.push(`/jobs/${job.data.id}`);
    } catch {
      setError('Unable to connect. Check your connection and try again.');
    } finally {
      setPending(null);
    }
  }

  function back(target: Step) {
    setStep(target);
    setError(null);
  }

  return (
    <section className="rounded-3xl bg-white p-5 shadow-sm sm:p-8" aria-labelledby="booking-step">
      <div className="mb-7 border-b border-slate-200 pb-5">
        <p className="text-sm font-medium text-emerald-800">
          Step {STEP_NUMBER[step]} of 4
        </p>
        <h2 id="booking-step" className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
          {step === 'service' && 'Choose a service'}
          {step === 'schedule' && 'Choose a date and time'}
          {step === 'address' && 'Where should the worker come?'}
          {step === 'price' && 'Review the price'}
        </h2>
        <div
          className="mt-4 h-2 overflow-hidden rounded-full bg-emerald-100"
          role="progressbar"
          aria-label="Booking progress"
          aria-valuemin={1}
          aria-valuemax={4}
          aria-valuenow={STEP_NUMBER[step]}
        >
          <div
            className="h-full rounded-full bg-emerald-700 transition-[width]"
            style={{ width: `${STEP_NUMBER[step] * 25}%` }}
          />
        </div>
      </div>

      {step === 'service' ? (
        <form onSubmit={chooseService} noValidate>
          {expressServices.length ? (
            <fieldset className="space-y-3">
              <legend className="sr-only">Available Express services</legend>
              {expressServices.map((service) => (
                <label
                  key={service.id}
                  className="flex min-h-16 cursor-pointer items-center justify-between gap-4 rounded-2xl border border-slate-200 px-4 py-3 transition hover:bg-emerald-50 has-[:checked]:border-emerald-700 has-[:checked]:bg-emerald-50"
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="service"
                      value={service.id}
                      checked={serviceId === service.id}
                      onChange={(event) => {
                        setServiceId(event.target.value);
                        setError(null);
                      }}
                      className="size-5 accent-emerald-700"
                    />
                    <span className="font-medium text-slate-900">{service.name}</span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-emerald-800">
                    {formatPaisa(service.basePricePaisa)}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="rounded-2xl bg-slate-100 p-4 text-sm leading-6 text-slate-700">
              No Express services are available right now. Please try again later.
            </p>
          )}
          <ErrorRegion message={error} />
          <PrimaryButton disabled={!expressServices.length}>Continue</PrimaryButton>
        </form>
      ) : null}

      {step === 'schedule' ? (
        <form onSubmit={chooseSchedule} noValidate>
          <label htmlFor="scheduled-start" className="block text-sm font-medium text-slate-800">
            Service date and time
          </label>
          <input
            id="scheduled-start"
            name="scheduledStart"
            type="datetime-local"
            value={localStart}
            onChange={(event) => {
              setLocalStart(event.target.value);
              setError(null);
            }}
            aria-describedby="scheduled-start-hint form-error"
            aria-invalid={Boolean(error)}
            className="mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-950 outline-none transition focus:border-emerald-700 focus:ring-3 focus:ring-emerald-700/15"
          />
          <p id="scheduled-start-hint" className="mt-2 text-sm leading-5 text-slate-500">
            Times are in Nepal Time (Asia/Kathmandu, UTC+05:45).
          </p>
          <ErrorRegion message={error} />
          <FormActions onBack={() => back('service')} />
        </form>
      ) : null}

      {step === 'address' ? (
        <form onSubmit={(event) => void chooseAddress(event)} noValidate aria-busy={pending === 'quote'}>
          <AddressCapture
            value={address}
            errors={fieldErrors}
            onChange={(next) => {
              setAddress(next);
              setFieldErrors({});
              setError(null);
            }}
          />
          <label className="mt-5 flex min-h-11 items-center gap-3 rounded-xl px-1 text-sm font-medium text-slate-800">
            <input
              type="checkbox"
              checked={requiresFemaleWorker}
              onChange={(event) => setRequiresFemaleWorker(event.target.checked)}
              className="size-5 accent-emerald-700"
            />
            I require a female worker
          </label>
          <ErrorRegion message={error} />
          <FormActions
            onBack={() => back('schedule')}
            disabled={pending !== null}
            label={pending === 'quote' ? 'Getting price…' : 'See price'}
          />
        </form>
      ) : null}

      {step === 'price' && quote && selectedService ? (
        <div aria-busy={pending === 'job'}>
          <dl className="divide-y divide-slate-200 rounded-2xl bg-slate-50 px-4 sm:px-5">
            <PriceRow label="Service" value={selectedService.name} />
            <PriceRow label="Base price" value={formatPaisa(quote.base)} />
            <PriceRow label="Price multiplier" value={`× ${quote.multiplier}`} />
            <PriceRow label="Pricing note" value={quote.ruleLabel ?? 'Standard rate'} />
            <PriceRow label="Total" value={formatPaisa(quote.total)} strong />
          </dl>
          <p className="mt-4 text-sm leading-6 text-slate-600">
            Scheduled for{' '}
            <span className="font-medium text-slate-900">
              {localStart.replace('T', ' ')} Nepal Time
            </span>
            .
          </p>
          <ErrorRegion message={error} />
          <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            <BackButton onClick={() => back('address')} disabled={pending !== null} />
            <button
              type="button"
              onClick={() => void confirmBooking()}
              disabled={pending !== null}
              className="min-h-12 rounded-xl bg-emerald-700 px-6 font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus:ring-3 focus:ring-emerald-700/30 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending === 'job' ? 'Confirming…' : `Confirm · ${formatPaisa(quote.total)}`}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ErrorRegion({ message }: { message: string | null }) {
  return (
    <div id="form-error" role="alert" aria-live="assertive" aria-atomic="true" className="mt-3 min-h-5">
      {message ? <p className="text-sm font-medium leading-5 text-red-700">{message}</p> : null}
    </div>
  );
}

function PrimaryButton({ children, disabled = false }: { children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="mt-5 min-h-12 w-full rounded-xl bg-emerald-700 px-5 font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus:ring-3 focus:ring-emerald-700/30 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
    >
      {children}
    </button>
  );
}

function BackButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="min-h-12 rounded-xl px-5 font-semibold text-slate-700 transition hover:bg-slate-100 focus:outline-none focus:ring-3 focus:ring-slate-400/20 disabled:cursor-not-allowed disabled:opacity-60"
    >
      Back
    </button>
  );
}

function FormActions({
  onBack,
  disabled = false,
  label = 'Continue',
}: {
  onBack: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
      <BackButton onClick={onBack} disabled={disabled} />
      <button
        type="submit"
        disabled={disabled}
        className="min-h-12 rounded-xl bg-emerald-700 px-6 font-semibold text-white transition hover:bg-emerald-800 focus:outline-none focus:ring-3 focus:ring-emerald-700/30 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {label}
      </button>
    </div>
  );
}

function PriceRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-4">
      <dt className={strong ? 'font-semibold text-slate-950' : 'text-sm text-slate-600'}>{label}</dt>
      <dd className={`text-right ${strong ? 'text-lg font-semibold text-slate-950' : 'text-sm font-medium text-slate-900'}`}>
        {value}
      </dd>
    </div>
  );
}
