'use client';

import dynamic from 'next/dynamic';

const AddressMap = dynamic(() => import('./address-map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-72 items-center justify-center rounded-2xl bg-slate-100 px-6 text-center text-sm text-slate-600">
      Loading map… You can enter coordinates below while it loads.
    </div>
  ),
});

export type AddressValues = {
  lat: string;
  lng: string;
  landmark: string;
  ward: string;
};

export type AddressErrors = Partial<Record<keyof AddressValues, string>>;

type AddressCaptureProps = {
  value: AddressValues;
  errors: AddressErrors;
  onChange: (value: AddressValues) => void;
};

const inputClass =
  'mt-2 min-h-12 w-full rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-950 outline-none transition focus:border-emerald-700 focus:ring-3 focus:ring-emerald-700/15';

export function AddressCapture({ value, errors, onChange }: AddressCaptureProps) {
  function setField(field: keyof AddressValues, next: string) {
    onChange({ ...value, [field]: next });
  }

  return (
    <div>
      <div aria-describedby="map-hint">
        <AddressMap
          lat={value.lat}
          lng={value.lng}
          onChange={(lat, lng) =>
            onChange({ ...value, lat: lat.toFixed(6), lng: lng.toFixed(6) })
          }
        />
      </div>
      <p id="map-hint" className="mt-2 text-sm leading-5 text-slate-500">
        The pin starts in central Kathmandu. Drag it or tap the map to choose your address. For
        keyboard access, enter latitude and longitude below.
      </p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="address-lat" className="block text-sm font-medium text-slate-800">
            Latitude
          </label>
          <input
            id="address-lat"
            name="lat"
            type="number"
            inputMode="decimal"
            step="any"
            value={value.lat}
            onChange={(event) => setField('lat', event.target.value)}
            aria-invalid={Boolean(errors.lat)}
            aria-describedby={errors.lat ? 'address-lat-error' : undefined}
            className={inputClass}
          />
          {errors.lat ? (
            <p id="address-lat-error" className="mt-2 text-sm font-medium text-red-700">
              {errors.lat}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="address-lng" className="block text-sm font-medium text-slate-800">
            Longitude
          </label>
          <input
            id="address-lng"
            name="lng"
            type="number"
            inputMode="decimal"
            step="any"
            value={value.lng}
            onChange={(event) => setField('lng', event.target.value)}
            aria-invalid={Boolean(errors.lng)}
            aria-describedby={errors.lng ? 'address-lng-error' : undefined}
            className={inputClass}
          />
          {errors.lng ? (
            <p id="address-lng-error" className="mt-2 text-sm font-medium text-red-700">
              {errors.lng}
            </p>
          ) : null}
        </div>
      </div>

      <label htmlFor="address-landmark" className="mt-5 block text-sm font-medium text-slate-800">
        Nearby landmark
      </label>
      <input
        id="address-landmark"
        name="landmark"
        type="text"
        autoComplete="street-address"
        value={value.landmark}
        onChange={(event) => setField('landmark', event.target.value)}
        aria-invalid={Boolean(errors.landmark)}
        aria-describedby={errors.landmark ? 'address-landmark-error' : 'address-landmark-hint'}
        className={inputClass}
        placeholder="For example, opposite Bhat-Bhateni"
      />
      {errors.landmark ? (
        <p id="address-landmark-error" className="mt-2 text-sm font-medium text-red-700">
          {errors.landmark}
        </p>
      ) : (
        <p id="address-landmark-hint" className="mt-2 text-sm leading-5 text-slate-500">
          Give the worker an easy-to-spot reference point.
        </p>
      )}

      <label htmlFor="address-ward" className="mt-5 block text-sm font-medium text-slate-800">
        Ward
      </label>
      <input
        id="address-ward"
        name="ward"
        type="text"
        inputMode="numeric"
        value={value.ward}
        onChange={(event) => setField('ward', event.target.value)}
        aria-invalid={Boolean(errors.ward)}
        aria-describedby={errors.ward ? 'address-ward-error' : undefined}
        className={inputClass}
        placeholder="For example, 10"
      />
      {errors.ward ? (
        <p id="address-ward-error" className="mt-2 text-sm font-medium text-red-700">
          {errors.ward}
        </p>
      ) : null}
    </div>
  );
}
