import { t } from '../i18n';
import { BookingInvoice } from '../components/BookingInvoice';
import { MediaImage } from '../components/MediaImage';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { bookingRepository } from '../lib/bookingRepository';
import type { BookingRecord } from '../lib/bookingTypes';
import {
  effectiveStatus,
  money,
  statusLabel,
  paymentLabel,
  receiptShareHref,
} from '../lib/bookingRules';
import { formatMY } from '../i18n/format';
import { ServiceLinkBrand } from '../components/ServiceLinkBrand';
import { usingLocal } from '../lib/config';
export function CustomerBookingPage() {
  const { id = '' } = useParams();
  const [token] = useState(() => window.location.hash.slice(1));
  const [b, setB] = useState<BookingRecord | null>(null);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  async function refresh() {
    try {
      const result = await bookingRepository.customerRead(id, token);
      setB(result);
      setError(result ? '' : t('This private booking link is invalid or unavailable.'));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Unable to load booking.'));
    } finally {
      setLoaded(true);
    }
  }
  useEffect(() => {
    let mounted = true;
    const update = () => {
      if (mounted) refresh();
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('storage', update);
    const timer = window.setInterval(update, 30000);
    return () => {
      mounted = false;
      window.removeEventListener('focus', update);
      window.removeEventListener('storage', update);
      window.clearInterval(timer);
    };
  }, [id, token]);
  async function action(value: 'claim' | 'cancel') {
    setBusy(true);
    setError('');
    try {
      setB(await bookingRepository.customerAction(id, token, value));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Unable to update booking.'));
    } finally {
      setBusy(false);
    }
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setError(t('Copy this page address from your browser to save the private booking link.'));
    }
  }
  const status = b ? effectiveStatus(b) : null;
  const canPay = status === 'accepted';
  const receipt = b ? receiptShareHref(b) : null;
  return (
    <main className="booking-public-page">
      <header className="public-header">
        <Link to="/marketplace">
          <ServiceLinkBrand />
        </Link>
        <button className="btn-secondary" onClick={refresh} disabled={busy}>
          {t('Refresh status')}
        </button>
      </header>
      {usingLocal && (
        <div className="demo-banner">
          <strong>{t('Local booking demo')}</strong>
          <span>
            {t('Fictional data only. This link works in this browser, not on another device.')}
          </span>
        </div>
      )}
      <section className="booking-public-card panel">
        <span className="eyebrow">{t('YOUR BOOKING')}</span>
        <h1>{b ? b.reference : t('Booking status')}</h1>
        {error && (
          <p role="alert" className="error-box">
            {t(error)}
          </p>
        )}
        {!loaded && <p>{t('Loading booking…')}</p>}
        {b && status && (
          <>
            {['requested', 'accepted'].includes(status) && (
              <div className="save-link-banner">
                <strong>
                  {t(
                    'This page is your only way to get booking updates — no email will be sent. Save or copy this link now.',
                  )}
                </strong>
                <div className="save-link-actions">
                  <button className="btn-primary" onClick={copyLink}>
                    {copied ? t('Private link copied') : t('Copy private booking link')}
                  </button>
                  {usingLocal ? (
                    <button disabled className="btn-secondary">
                      {t('Send link via WhatsApp · demo disabled')}
                    </button>
                  ) : (
                    <a
                      className="btn-secondary"
                      href={`https://wa.me/?text=${encodeURIComponent(window.location.href)}`}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {t('Send link via WhatsApp')}
                    </a>
                  )}
                </div>
              </div>
            )}
            <div className={`booking-status status-${status}`}>{t(statusLabel(status))}</div>
            <h2>{b.service.name}</h2>
            <p className="hint">
              {t('With')} {b.providerName}
            </p>
            <dl className="booking-summary">
              {b.mode === 'event' && !b.invoice ? (
                <div>
                  <dt>{t('Preferred date')}</dt>
                  <dd>
                    {b.requestedDate}
                    {b.event?.preferredTime && ` · ${b.event.preferredTime}`}
                  </dd>
                </div>
              ) : (
                <>
                  <div>
                    <dt>{t('From')}</dt>
                    <dd>{formatMY(b.start)}</dd>
                  </div>
                  <div>
                    <dt>{t('Until')}</dt>
                    <dd>{formatMY(b.end)}</dd>
                  </div>
                </>
              )}
              {b.event && (
                <div>
                  <dt>{t('Venue or area')}</dt>
                  <dd>{b.event.venue}</dd>
                </div>
              )}
              <div>
                <dt>{t('Payment')}</dt>
                <dd>
                  {t(
                    b.totalPriceCents != null && b.amountDueCents === 0
                      ? 'No deposit required'
                      : paymentLabel(b.paymentStatus),
                  )}
                </dd>
              </div>
              {b.totalPriceCents != null ? (
                <>
                  <div>
                    <dt>{t('Total price')}</dt>
                    <dd>{money(b.totalPriceCents)}</dd>
                  </div>
                  <div>
                    <dt>{t('Deposit')}</dt>
                    <dd>{money(b.amountDueCents)}</dd>
                  </div>
                  <div>
                    <dt>{t('Balance after deposit')}</dt>
                    <dd>{money(b.totalPriceCents - (b.amountDueCents ?? 0))}</dd>
                  </div>
                  {b.agreedScope && (
                    <div>
                      <dt>{t('Agreed scope')}</dt>
                      <dd>{b.agreedScope}</dd>
                    </div>
                  )}
                </>
              ) : (
                <div>
                  <dt>{status === 'requested' ? t('Estimated price') : t('Amount due')}</dt>
                  <dd>{t(money(b.amountDueCents))}</dd>
                </div>
              )}
            </dl>
            {status === 'requested' && (
              <p className="booking-notice">
                {t(
                  'Your request has been recorded. The provider must review and accept it. No payment is due, and the time is not reserved yet.',
                )}
              </p>
            )}
            {canPay && b.paymentDetails && (
              <section className="payment-instructions">
                <h2>{t('Pay the provider directly')}</h2>
                <p>
                  {t(
                    'Pay the provider directly, then tap "I have paid" below. They’ll confirm once they’ve checked their bank account — no email will be sent, so check back on this page for the result.',
                  )}
                </p>
                <p>
                  {t('Payment deadline:')} <strong>{formatMY(b.paymentDeadline!)}</strong>
                </p>
                {b.paymentDetails.qrPhoto && (
                  <MediaImage
                    className="customer-payment-qr"
                    src={b.paymentDetails.qrPhoto}
                    access={{ id, token }}
                    alt={t('Provider payment QR')}
                  />
                )}
                {b.paymentDetails.bankName && (
                  <dl>
                    <dt>{t('Bank')}</dt>
                    <dd>{b.paymentDetails.bankName}</dd>
                    <dt>{t('Account holder')}</dt>
                    <dd>{b.paymentDetails.accountName}</dd>
                    <dt>{t('Account number')}</dt>
                    <dd>{b.paymentDetails.accountNumber}</dd>
                  </dl>
                )}
                <p className="payment-copy">{b.paymentDetails.instructions}</p>
                <p className="tiny">
                  {t('Use')} {b.reference}{' '}
                  {t('as the payment reference. Check the recipient details in your banking app.')}
                </p>
                {usingLocal && (
                  <p className="booking-notice">
                    {t('Demonstration only. Do not send real money using these details.')}
                  </p>
                )}
                {b.paymentStatus !== 'claimed' && (
                  <button disabled={busy} className="btn-primary" onClick={() => action('claim')}>
                    {t('I have paid · notify provider')}
                  </button>
                )}
                {receipt ? (
                  usingLocal ? (
                    <button disabled className="btn-secondary">
                      {t('WhatsApp receipt sharing · demo disabled')}
                    </button>
                  ) : (
                    <a className="btn-secondary" href={receipt} rel="noreferrer" target="_blank">
                      {t('Open WhatsApp to share receipt')}
                    </a>
                  )
                ) : (
                  <p className="tiny">
                    {t(
                      'This provider hasn’t set up a WhatsApp number for receipts. You don’t need to send one — after you tap "I have paid," they’ll check their bank account and confirm it right here.',
                    )}
                  </p>
                )}
                <p className="tiny">
                  {t(
                    'WhatsApp opens a draft. You must attach the receipt and send it yourself. Reporting payment does not verify it.',
                  )}
                </p>
              </section>
            )}
            {b.paymentStatus === 'claimed' && (
              <p className="booking-notice">
                {t(
                  'Your payment report is unverified. The provider must check that money arrived. If the payment window expires, contact them before paying again.',
                )}
              </p>
            )}
            {status === 'expired' && (
              <p className="booking-notice">
                {t(
                  'The payment window expired and the slot was released. Do not pay using this booking. If you already paid, contact the provider for manual reconciliation.',
                )}
              </p>
            )}
            {b.refundFollowUp && (
              <p className="booking-notice">
                {t(
                  'Payment or a payment report remains on this cancelled booking. Contact the provider to resolve it manually; no refund has been issued by Service Link.',
                )}
              </p>
            )}
            <div className="booking-customer-actions">
              <BookingInvoice booking={b} access={{ id, token }} />
              {!['requested', 'accepted'].includes(status) && (
                <button className="btn-secondary" onClick={copyLink}>
                  {copied ? t('Private link copied') : t('Copy private booking link')}
                </button>
              )}
              {['requested', 'accepted'].includes(status) && b.paymentStatus !== 'claimed' && (
                <button
                  disabled={busy}
                  className="text-btn"
                  onClick={() => {
                    if (window.confirm(t('Cancel this booking request?'))) action('cancel');
                  }}
                >
                  {t('Cancel request')}
                </button>
              )}
            </div>
            <p className="tiny">
              {t(
                'Save this private link to check your booking. Anyone holding it can access this booking’s details.',
              )}
            </p>
          </>
        )}
      </section>
    </main>
  );
}
