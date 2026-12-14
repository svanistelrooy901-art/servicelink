import { t } from '../i18n';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { ProviderProfile } from '../lib/types';
import type {
  BookingAvailability,
  BookingInput,
  BookingMode,
  BookingRecord,
} from '../lib/bookingTypes';
import { bookingRepository } from '../lib/bookingRepository';
import {
  myDate,
  addDays,
  malaysiaInstant,
  scheduleError,
  overlaps,
  estimateCents,
  money,
  defaultBookingMode,
} from '../lib/bookingRules';
import { priceLabel } from '../i18n/format';
import { stateById } from '../lib/geography';
export function BookingForm({
  profile,
  initialServiceId,
  onSubmit,
  submitting = false,
  manual = false,
  submitLabel = t('Send booking request'),
}: {
  profile: ProviderProfile;
  initialServiceId?: string;
  onSubmit: (input: BookingInput, schedule?: { start: string; end: string }) => Promise<void>;
  manual?: boolean;
  submitting?: boolean;
  submitLabel?: string;
}) {
  const [availability, setAvailability] = useState<BookingAvailability | null>(null);
  const [error, setError] = useState('');
  const [serviceId, setServiceId] = useState(initialServiceId ?? profile.services[0]?.id ?? '');
  const [date, setDate] = useState(addDays(myDate(), 1));
  const [time, setTime] = useState('09:00');
  const [endDate, setEndDate] = useState(addDays(myDate(), 2));
  const [minutes, setMinutes] = useState(60);
  const [customerName, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [venue, setVenue] = useState('');
  const [eventTime, setEventTime] = useState('');
  const [eventDuration, setEventDuration] = useState(120);
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState(profile.coverage[0]?.stateId ?? '');
  const [district, setDistrict] = useState('');
  const [requestId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    let active = true;
    bookingRepository
      .availability(profile.slug)
      .then((a) => active && setAvailability(a))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [profile.slug]);
  const service = profile.services.find((s) => s.id === serviceId);
  const mode: BookingMode =
    availability?.settings.modes[serviceId] ?? defaultBookingMode(profile.category);
  const times = useMemo(() => {
    if (!availability || !service || mode !== 'appointment' || !date) return [];
    const hours = availability.settings.weekly.find(
      (d) => d.day === new Date(`${date}T12:00:00+08:00`).getUTCDay(),
    );
    if (!hours?.enabled) return [];
    const result: string[] = [];
    for (
      let t = Date.parse(malaysiaInstant(date, hours.start));
      t < Date.parse(malaysiaInstant(date, hours.end));
      t += 30 * 60000
    ) {
      const start = new Date(t).toISOString(),
        end = new Date(t + (service.durationMinutes ?? minutes) * 60000).toISOString();
      if (
        !scheduleError(
          {
            ...availability.settings,
            payment: {
              bankName: '',
              accountName: '',
              accountNumber: '',
              instructions: '',
              qrPhoto: '',
            },
          },
          start,
          end,
          'appointment',
        ) &&
        !availability.busy.some((b) =>
          overlaps(
            start,
            end,
            b.start,
            b.end,
            availability.settings.bufferMinutes,
            b.bufferMinutes ?? 0,
          ),
        )
      )
        result.push(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kuala_Lumpur',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }).format(new Date(t)),
        );
    }
    return result;
  }, [availability, service, mode, date, minutes]);
  useEffect(() => {
    if (mode === 'appointment' && times.length && !times.includes(time)) setTime(times[0]);
  }, [times, mode, time]);
  const divisions =
    stateById(state)?.subdivisions.filter((d) => {
      const c = profile.coverage.find((c) => c.stateId === state);
      return c?.wholeState || c?.subdivisionIds.includes(d.id);
    }) ?? [];
  let estimate: number | null = null;
  try {
    if (service && mode !== 'event') {
      const start = malaysiaInstant(date, mode === 'date-range' ? '00:00' : time),
        end =
          mode === 'date-range'
            ? malaysiaInstant(endDate, '00:00')
            : new Date(
                Date.parse(start) + (service.durationMinutes ?? minutes) * 60000,
              ).toISOString();
      estimate = estimateCents(service, start, end);
    }
  } catch {
    /* Invalid partial date stays in the form. */
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting || !service) return;
    setError('');
    try {
      const start = malaysiaInstant(date, mode === 'appointment' ? time : '00:00');
      const end =
        mode === 'event'
          ? malaysiaInstant(addDays(date, 1), '00:00')
          : mode === 'date-range'
            ? malaysiaInstant(endDate, '00:00')
            : new Date(
                Date.parse(start) + (service.durationMinutes ?? minutes) * 60000,
              ).toISOString();
      const fixedEventStart = manual && mode === 'event' ? malaysiaInstant(date, eventTime) : null;
      await onSubmit(
        {
          slug: profile.slug,
          serviceId,
          mode,
          start,
          end,
          stateId: state,
          subdivisionId: district,
          customerName,
          customerPhone: phone,
          customerEmail: email,
          note,
          consent,
          requestId,
          ...(mode === 'event' ? { event: { venue, preferredTime: eventTime } } : {}),
        },
        fixedEventStart
          ? {
              start: fixedEventStart,
              end: new Date(Date.parse(fixedEventStart) + eventDuration * 60000).toISOString(),
            }
          : undefined,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Unable to send this request.'));
    }
  }
  if (!availability)
    return <p role={error ? 'alert' : 'status'}>{t(error || 'Loading available times…')}</p>;
  // A provider past their membership grace period keeps their profile but takes no new
  // requests. Their own manual-booking form is refused by the server instead.
  if (!manual && availability.accepting === false)
    return (
      <div className="booking-notice">
        {t("This provider isn't accepting new bookings right now. Please check back later.")}
      </div>
    );
  if (!availability.settings.enabled)
    return (
      <div className="booking-notice">
        {t('This provider has not enabled booking requests yet.')}
      </div>
    );
  return (
    <form className="booking-form" onSubmit={submit}>
      <fieldset disabled={submitting}>
        <div className="booking-notice">
          {t(
            manual
              ? 'All times are Malaysia time (MYT). This saves as an accepted booking for your records.'
              : 'All times are Malaysia time (MYT). This is a request; the provider must accept before any payment is due.',
          )}
        </div>
        <label>
          {t('Choose a service')}
          <select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            {profile.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <div className="form-grid">
          <label>
            {mode === 'date-range' ? t('Requested start date') : t('Preferred date')}
            <input
              type="date"
              required
              min={myDate()}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                if (e.target.value && endDate <= e.target.value)
                  setEndDate(addDays(e.target.value, 1));
              }}
            />
          </label>
          {mode === 'date-range' ? (
            <label>
              {t('Departure / end date (not included)')}
              <input
                type="date"
                required
                min={addDays(date || myDate(), 1)}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </label>
          ) : mode === 'event' ? (
            <label>
              {t(manual ? 'Event start time (MYT)' : 'Preferred time (optional)')}
              <input
                type="time"
                required={manual}
                value={eventTime}
                onChange={(e) => setEventTime(e.target.value)}
              />
            </label>
          ) : (
            <label>
              {t('Preferred start time')}
              <select
                required
                value={times.includes(time) ? time : ''}
                onChange={(e) => setTime(e.target.value)}
              >
                <option value="">
                  {times.length ? t('Choose an available time') : t('No available times this day')}
                </option>
                {times.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {mode === 'event' && (
          <div className="form-grid">
            <label>
              {t('Venue or area')}
              <input
                required
                maxLength={200}
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
              />
            </label>
            {manual && (
              <label>
                {t('Event duration (minutes)')}
                <input
                  required
                  type="number"
                  min={1}
                  max={1440}
                  value={eventDuration}
                  onChange={(e) => setEventDuration(Number(e.target.value))}
                />
              </label>
            )}
          </div>
        )}
        {mode === 'appointment' && !service?.durationMinutes && (
          <label>
            {t('Requested duration (minutes)')}
            <input
              type="number"
              min={30}
              max={720}
              step={30}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </label>
        )}
        {mode === 'date-range' && (
          <p className="tiny">
            {t(
              'Dates are an enquiry for the full requested range. Acceptance reserves that continuous period; discuss live-in/day-care details with the provider first.',
            )}
          </p>
        )}
        <div className="form-grid">
          <label>
            {t('Service state / territory')}
            <select
              required
              value={state}
              onChange={(e) => {
                setState(e.target.value);
                setDistrict('');
              }}
            >
              {profile.coverage.map((c) => (
                <option key={c.stateId} value={c.stateId}>
                  {stateById(c.stateId)?.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Service district / zone')}
            <select required value={district} onChange={(e) => setDistrict(e.target.value)}>
              <option value="">{t('Choose your district')}</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          {t(manual ? 'Customer name' : 'Your name')}
          <input
            required
            maxLength={80}
            autoComplete="name"
            value={customerName}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="form-grid">
          <label>
            {t('Mobile number')}
            <input
              type="tel"
              required
              maxLength={40}
              autoComplete="tel"
              placeholder={t('e.g. +60 12 345 6789')}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
          <label>
            {t('Email (optional)')}
            <input
              type="email"
              maxLength={254}
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
        </div>
        <label>
          {t('A short note (optional)')}
          <textarea
            rows={3}
            maxLength={600}
            placeholder={t(
              'Share useful service details. Please leave out private addresses or sensitive information.',
            )}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <p className="booking-estimate">
          {t('Estimated service price')}{' '}
          <strong>{t(mode === 'event' && service ? priceLabel(service) : money(estimate))}</strong>
          <small>
            {t(
              manual
                ? "This is only an estimate based on the service's rate."
                : 'Provider confirms the final amount and any extras before you pay.',
            )}
          </small>
        </p>
        <label className="check-row">
          <input
            type="checkbox"
            required
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          {t(
            manual
              ? 'I confirm the customer agreed to this booking and these details.'
              : 'I agree to share these details with this provider to handle my booking.',
          )}
        </label>
        {error && (
          <p role="alert" className="error-box">
            {t(error)}
          </p>
        )}
        <button
          className="btn-primary"
          disabled={submitting || (mode === 'appointment' && !times.length)}
        >
          {submitting ? t('Sending…') : submitLabel}
        </button>
      </fieldset>
    </form>
  );
}
export function bookingAccessPath(b: BookingRecord) {
  return `/booking/${b.id}#${b.accessToken}`;
}
