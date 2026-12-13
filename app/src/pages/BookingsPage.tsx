import { t } from '../i18n';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, RefreshCw, Plus, ExternalLink } from 'lucide-react';
import { useBookings } from '../hooks/useBookings';
import { useAppStore } from '../hooks/useAppStore';
import { bookingRepository } from '../lib/bookingRepository';
import { BookingForm, bookingAccessPath } from '../components/BookingForm';
import {
  BookingTermsFields,
  bookingTerms,
  type BookingTermsDraft,
} from '../components/BookingTermsFields';
import { BookingInvoice } from '../components/BookingInvoice';
import type { BookingRecord, AcceptBooking, BookingWorkspace } from '../lib/bookingTypes';
import {
  myDate,
  statusLabel,
  paymentLabel,
  money,
  localInput,
  malaysiaInstant,
  addDays,
  effectiveStatus,
} from '../lib/bookingRules';
import { formatMY } from '../i18n/format';
import { bookingsEnabled, usingLocal } from '../lib/config';
import { formatMalaysiaPhone } from '../lib/whatsappNumber';
export function BookingsPage() {
  const { data, busy, error, feedback, refresh, run } = useBookings();
  const { workspace } = useAppStore();
  const [filter, setFilter] = useState('requested');
  const [date, setDate] = useState(myDate());
  const [manualOpen, setManualOpen] = useState(false);
  const [manualTerms, setManualTerms] = useState<BookingTermsDraft>({
    total: '',
    deposit: '',
    scope: '',
    deadline: `${addDays(myDate(), 1)}T08:00`,
  });
  if (!bookingsEnabled)
    return (
      <section className="panel">
        <h1>{t('Bookings')}</h1>
        <p>{t('Bookings are not enabled in this environment yet.')}</p>
      </section>
    );
  const loaded = data !== null;
  const bookings = data?.bookings ?? [];
  const requested = bookings.filter((b) => effectiveStatus(b) === 'requested');
  const confirmed = bookings.filter((b) => effectiveStatus(b) === 'confirmed');
  const awaiting = bookings.filter((b) => effectiveStatus(b) === 'accepted');
  const agenda = [
    ...bookings
      .filter(
        (b) =>
          ['accepted', 'confirmed'].includes(effectiveStatus(b)) &&
          myDate(Date.parse(b.start)) <= date &&
          myDate(Date.parse(b.end) - 1) >= date,
      )
      .map((b) => ({
        id: b.id,
        start: b.start,
        end: b.end,
        label: b.service.name,
        detail: b.customerName,
      })),
    ...(data?.blocks
      .filter((b) => myDate(Date.parse(b.start)) <= date && myDate(Date.parse(b.end) - 1) >= date)
      .map((b) => ({ ...b, label: t('Blocked time'), detail: b.note || t('Unavailable') })) ?? []),
  ].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const visible = bookings
    .filter((b) => filter === 'all' || effectiveStatus(b) === filter)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return (
    <>
      <div className="page-heading">
        <div>
          <span className="eyebrow">{t('A LITTLE MORE ORGANISED')}</span>
          <h1>{t('Good work, on the calendar.')}</h1>
          <p>{t('Review requests, protect your time and keep payment records clear.')}</p>
        </div>
        <button className="btn-secondary" onClick={refresh} disabled={busy}>
          <RefreshCw size={15} />
          {t('Refresh bookings')}
        </button>
      </div>
      {error && (
        <p role="alert" className="error-box">
          {t(error)}
        </p>
      )}
      {feedback && (
        <p role="status" className="success-box">
          {t(feedback)}
        </p>
      )}
      <div className="booking-stats">
        <div>
          <span>{t('Awaiting your reply')}</span>
          <strong>{loaded ? requested.length : '–'}</strong>
        </div>
        <div>
          <span>{t('Awaiting payment')}</span>
          <strong>{loaded ? awaiting.length : '–'}</strong>
        </div>
        <div>
          <span>{t('Confirmed bookings')}</span>
          <strong>{loaded ? confirmed.length : '–'}</strong>
        </div>
      </div>
      <section className="panel booking-calendar">
        <div className="section-label">
          <div>
            <h2>
              <CalendarDays size={19} />
              {t('Your daily agenda')}
            </h2>
            <p className="hint">{t('Shared across every service · Malaysia time.')}</p>
          </div>
          <label>
            {t('View date')}
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <div className="agenda-list">
          {agenda.length ? (
            agenda.map((a) => (
              <div className="agenda-entry" key={a.id}>
                <span>
                  {formatMY(a.start)}
                  <small>
                    {t('to')} {formatMY(a.end)}
                  </small>
                </span>
                <div>
                  <strong>{a.label}</strong>
                  <p>{a.detail}</p>
                </div>
              </div>
            ))
          ) : (
            <p className="hint">{t('No accepted bookings or blocked time for this date.')}</p>
          )}
        </div>
        <Link className="editor-next" to="/dashboard/availability">
          {t('Edit working hours & blocked time →')}
        </Link>
      </section>
      <div className="booking-inbox-toolbar">
        <h2>{t('Booking inbox')}</h2>
        <button className="btn-secondary" onClick={() => setManualOpen((v) => !v)}>
          <Plus size={15} />
          {manualOpen ? t('Close manual entry') : t('Add phone / WhatsApp booking')}
        </button>
      </div>
      {manualOpen && (
        <section className="panel manual-booking">
          <h2>{t('Add a booking received elsewhere')}</h2>
          <p className="hint">
            {t(
              'Record an agreed booking to keep availability accurate. Customer details remain private.',
            )}
          </p>
          {!workspace?.published ? (
            <p>{t('Publish your profile first to choose a service.')}</p>
          ) : (
            <>
              <BookingTermsFields draft={manualTerms} onChange={setManualTerms} />
              <BookingForm
                profile={workspace.published}
                manual
                submitLabel={t('Add accepted manual booking')}
                submitting={busy}
                onSubmit={async (input, schedule) => {
                  if (!data) return;
                  const terms = bookingTerms(manualTerms);
                  const result = await run(
                    () => bookingRepository.manual(input, { ...terms, ...schedule }, data.revision),
                    t('Manual booking added; slot reserved.'),
                  );
                  if (result) {
                    setManualOpen(false);
                    setManualTerms((previous) => ({
                      ...previous,
                      total: '',
                      deposit: '',
                      scope: '',
                    }));
                  }
                }}
              />
            </>
          )}
        </section>
      )}
      <div className="booking-filters" aria-label={t('Booking filters')}>
        {[
          ['requested', t('Requests')],
          ['accepted', t('Awaiting payment')],
          ['confirmed', t('Confirmed')],
          ['all', t('All bookings')],
        ].map(([value, label]) => (
          <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {t(label)}
          </button>
        ))}
      </div>
      <div className="booking-cards">
        {data &&
          visible.map((b) => (
            <OwnerBookingCard
              key={`${b.id}:${data.revision}`}
              booking={b}
              busy={busy}
              onAction={(action, a) =>
                run(
                  () => bookingRepository.ownerAction(b.id, action, data.revision, a),
                  action === 'verify'
                    ? t('Payment recorded as manually verified by provider.')
                    : `Booking ${action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : action === 'cancel' ? 'cancelled' : 'completed'}.`,
                )
              }
            />
          ))}
        {data && !visible.length && (
          <section className="panel empty-booking">
            <CalendarDays size={27} />
            <h2>{t('Your next connection is on its way.')}</h2>
            <p>
              {!data.settings.enabled || !workspace?.published
                ? t(
                    'No bookings in this view yet. Enable booking requests in Availability and publish your profile.',
                  )
                : filter === 'requested'
                  ? t('No new requests right now. New customer requests will appear here.')
                  : t('No bookings in this view yet.')}
            </p>
          </section>
        )}
      </div>
    </>
  );
}
function customerStatusWhatsAppHref(b: BookingRecord): string | null {
  if (!b.customerPhone) return null;
  const message = t(
    'Hi {name}, your booking {reference} status is now: {status}. Please check the private link we gave you when you booked for details.',
    { name: b.customerName, reference: b.reference, status: t(statusLabel(effectiveStatus(b))) },
  );
  return `https://wa.me/${b.customerPhone}?text=${encodeURIComponent(message)}`;
}
function OwnerBookingCard({
  booking: b,
  busy,
  onAction,
}: {
  booking: BookingRecord;
  busy: boolean;
  onAction: (
    action: 'accept' | 'decline' | 'verify' | 'cancel' | 'complete',
    a?: AcceptBooking,
  ) => Promise<BookingWorkspace | undefined>;
}) {
  const requestedStart = b.requestedDate
    ? malaysiaInstant(b.requestedDate, b.event?.preferredTime || '09:00')
    : b.start;
  const [terms, setTerms] = useState<BookingTermsDraft>({
    total: b.amountDueCents == null ? '' : String(b.amountDueCents / 100),
    deposit: '',
    scope: '',
    deadline: localInput(
      new Date(
        Math.min(Date.now() + 24 * 3600000, Date.parse(requestedStart) - 60000),
      ).toISOString(),
    ),
  });
  const [start, setStart] = useState(
    `${b.requestedDate ?? ''}T${b.event?.preferredTime || '09:00'}`,
  );
  const [end, setEnd] = useState(`${b.requestedDate ?? ''}T17:00`);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const status = effectiveStatus(b);
  const customerWhatsApp = customerStatusWhatsAppHref(b);
  async function accept() {
    setError('');
    try {
      const acceptance = bookingTerms(terms);
      if (b.mode === 'event') {
        const [startDate, startTime] = start.split('T');
        const [endDate, endTime] = end.split('T');
        acceptance.start = malaysiaInstant(startDate, startTime);
        acceptance.end = malaysiaInstant(endDate, endTime);
      }
      await onAction('accept', acceptance);
    } catch (e) {
      setError(e instanceof Error ? t(e.message) : t('Unable to accept booking.'));
    }
  }
  return (
    <article className="panel owner-booking">
      <div className="section-label">
        <div>
          <span className="eyebrow">
            {b.reference} · {b.source === 'provider' ? t('MANUAL ENTRY') : t('CUSTOMER REQUEST')}
          </span>
          <h2>{b.service.name}</h2>
        </div>
        <span className={`booking-status status-${status}`}>{t(statusLabel(status))}</span>
      </div>
      <div className="owner-booking-grid">
        <section>
          <h3>{b.customerName}</h3>
          <p>{formatMalaysiaPhone(b.customerPhone)}</p>
          {b.customerEmail && <p>{b.customerEmail}</p>}
          {b.mode === 'event' && b.event && (
            <p className="tiny">
              {t('Venue or area')}
              {' · '}
              {b.event.venue}
            </p>
          )}
          {b.mode === 'event' && !b.invoice ? (
            <p className="booking-time">
              {b.requestedDate}
              {b.event?.preferredTime && ` · ${b.event.preferredTime}`}
            </p>
          ) : (
            <p className="booking-time">
              {formatMY(b.start)}
              <br />
              {t('to')} {formatMY(b.end)}
            </p>
          )}
          <p className="tiny">
            {t(
              b.mode === 'event'
                ? 'Event or job request'
                : b.mode === 'date-range'
                  ? 'Full date-range request'
                  : 'Appointment request',
            )}
          </p>
          {b.note && <p className="customer-note">{b.note}</p>}
          {b.accessToken && (
            <Link className="private-booking-link" to={bookingAccessPath(b)} target="_blank">
              {t('View private customer page')}
              <ExternalLink size={13} />
            </Link>
          )}
          {customerWhatsApp &&
            (usingLocal ? (
              <button disabled className="btn-secondary whatsapp-customer-btn">
                {t('WhatsApp customer · demo disabled')}
              </button>
            ) : (
              <a
                className="btn-secondary whatsapp-customer-btn"
                href={customerWhatsApp}
                rel="noreferrer"
                target="_blank"
              >
                {t('WhatsApp customer')}
              </a>
            ))}
        </section>
        <section>
          <p className="payment-state">{t(paymentLabel(b.paymentStatus))}</p>
          {b.totalPriceCents == null ? (
            <strong className="booking-amount">{t(money(b.amountDueCents))}</strong>
          ) : (
            <>
              <p>
                {t('Total price')} · {money(b.totalPriceCents)}
              </p>
              <p>
                {t('Deposit')} · {money(b.amountDueCents)}
              </p>
              <p>
                {t('Balance after deposit')} · {money(b.totalPriceCents - (b.amountDueCents ?? 0))}
              </p>
              {b.agreedScope && <p className="customer-note">{b.agreedScope}</p>}
            </>
          )}
          <BookingInvoice booking={b} />
          {b.paymentDeadline && status !== 'confirmed' && status !== 'completed' && (
            <p className="tiny">
              {t('Deadline:')} {formatMY(b.paymentDeadline)}
            </p>
          )}
          {b.verifiedAt && (
            <p className="tiny">
              {t('Provider verified on')} {formatMY(b.verifiedAt)}
            </p>
          )}
          {status === 'requested' && (
            <fieldset disabled={busy} className="accept-booking">
              {b.mode === 'event' && (
                <div className="form-grid">
                  <label>
                    {t('Final event start (MYT)')}
                    <input
                      type="datetime-local"
                      value={start}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  </label>
                  <label>
                    {t('Final event end (MYT)')}
                    <input
                      type="datetime-local"
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                  </label>
                </div>
              )}
              <BookingTermsFields draft={terms} onChange={setTerms} />
              <div className="booking-action-row">
                <button className="btn-primary" onClick={accept}>
                  {t('Accept & reserve slot')}
                </button>
                <button className="text-btn" onClick={() => onAction('decline')}>
                  {t('Decline request')}
                </button>
              </div>
            </fieldset>
          )}
          {status === 'accepted' && (
            <fieldset disabled={busy}>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />
                {t('I checked my bank / wallet and the full amount due has arrived.')}
              </label>
              <button
                disabled={!checked}
                className="btn-primary"
                onClick={() => onAction('verify')}
              >
                {t('Verify money received')}
              </button>
              <p className="tiny">
                {t('A receipt or customer payment report alone is not bank verification.')}
              </p>
            </fieldset>
          )}
          {status === 'confirmed' && (
            <button
              disabled={busy || Date.parse(b.end) > Date.now()}
              className="btn-secondary"
              onClick={() => onAction('complete')}
            >
              {t('Mark completed')}
            </button>
          )}
          {['requested', 'accepted', 'confirmed'].includes(status) && (
            <button
              disabled={busy}
              className="text-btn danger-btn"
              onClick={() => {
                if (
                  window.confirm(
                    t('Cancel this booking? Any payment/refund must be handled manually.'),
                  )
                )
                  onAction('cancel');
              }}
            >
              {t('Cancel booking')}
            </button>
          )}
          {(b.refundFollowUp || (status === 'expired' && b.paymentStatus === 'claimed')) && (
            <p className="booking-notice">
              {t(
                'Payment follow-up needed. Reconcile with the customer manually; Service Link has not issued a refund or restored a reservation.',
              )}
            </p>
          )}
          {error && (
            <p role="alert" className="error-text">
              {t(error)}
            </p>
          )}
        </section>
      </div>
      <details className="booking-audit">
        <summary>{t('Booking history')}</summary>
        <ol>
          {b.events.map((e, i) => (
            <li key={i}>
              <span>{formatMY(e.at)}</span>
              {t(e.action)}
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}
