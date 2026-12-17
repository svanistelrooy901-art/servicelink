import { t } from '../i18n';
import { formatDateMY } from '../i18n/format';
import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { useMembership } from '../hooks/useMembership';
import { useAppStore } from '../hooks/useAppStore';
import { usingLocal } from '../lib/config';
import { loadMembershipQr, ringgit, type MembershipDates } from '../lib/membershipClient';
import { whatsappMessageHref, type PaymentOption } from '../lib/membershipRules';
import { optionsForChoice, type RenewalChoice } from '../lib/pricingDisplay';
import { PricingCard } from './PricingCard';

/** Status badge, approved wording. An unconfirmed account reads as expired. */
export function membershipBadge(status: MembershipDates['status']) {
  if (status === 'trial') return t('Free trial');
  if (status === 'active') return t('Active');
  if (status === 'grace') return t('Renew soon');
  return t('Expired');
}

function statusText(m: MembershipDates) {
  const date = (value: string | null) => (value ? formatDateMY(value) : '');
  if (m.status === 'trial') return t('Your free trial ends {date}.', { date: date(m.trialEndsAt) });
  if (m.status === 'active')
    return t('Your membership is active until {date}.', { date: date(m.accessUntil) });
  if (m.status === 'grace')
    return t(
      'Your membership ended on {date}. You still have full access for a few more days — renew now to avoid losing it.',
      { date: date(m.accessUntil) },
    );
  return t(
    "Your membership has expired. You can't accept new bookings or publish your profile until you renew. Your existing bookings are still here.",
  );
}

function optionLabel(option: PaymentOption, demo: boolean) {
  if (option.kind === 'first-year')
    return demo
      ? t('WhatsApp us — pay RM49 for 1 year · demo disabled')
      : t('WhatsApp us — pay RM49 for 1 year');
  if (option.kind === 'quarter')
    return demo
      ? t('WhatsApp us — pay RM29.70 for 3 months · demo disabled')
      : t('WhatsApp us — pay RM29.70 for 3 months');
  return demo
    ? t('WhatsApp us — pay RM99 for 1 year · demo disabled')
    : t('WhatsApp us — pay RM99 for 1 year');
}

/** Dashboard membership: status, and how to pay (bank/QR, then WhatsApp with the reference). */
export function MembershipPanel() {
  const { membership: m } = useMembership();
  const { profile } = useAppStore();
  const [qr, setQr] = useState<string | null>(null);
  const [choice, setChoice] = useState<RenewalChoice>('quarter');
  const reference = m?.reference;
  const hasQr = !!m?.payment.qr;
  useEffect(() => {
    if (!reference || !hasQr || usingLocal) return;
    let active = true;
    let url: string | null = null;
    loadMembershipQr()
      .then((value) => {
        url = value;
        if (active) setQr(value);
        else if (value) URL.revokeObjectURL(value);
      })
      .catch(() => active && setQr(null));
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [reference, hasQr]);
  if (!m) return null;
  const pay = m.payment;
  const name = profile?.name.trim() || '—';
  return (
    <section className="panel membership-panel" aria-labelledby="membership-status">
      <span className={`membership-badge status-${m.status}`}>{membershipBadge(m.status)}</span>
      <p id="membership-status" className="membership-status">
        {statusText(m)}
      </p>
      <h3>{t('Renew your membership')}</h3>
      <PricingCard
        variant={m.hasPaidBefore ? 'renewal' : 'first-year'}
        choice={choice}
        onChoiceChange={setChoice}
      />
      <p className="membership-instruction">
        {t(
          'Transfer to our bank account or scan the QR below, then message us on WhatsApp with your proof of payment and this reference: {reference}.',
          { reference: m.reference },
        )}
      </p>
      <dl className="membership-details">
        <div>
          <dt>{t('Your reference')}</dt>
          <dd className="membership-reference">{m.reference}</dd>
        </div>
        {pay.bankName && (
          <div>
            <dt>{t('Bank name')}</dt>
            <dd>{pay.bankName}</dd>
          </div>
        )}
        {pay.accountName && (
          <div>
            <dt>{t('Account holder')}</dt>
            <dd>{pay.accountName}</dd>
          </div>
        )}
        {pay.accountNumber && (
          <div>
            <dt>{t('Account number')}</dt>
            <dd>{pay.accountNumber}</dd>
          </div>
        )}
      </dl>
      {qr && (
        <figure className="membership-qr">
          <img src={qr} alt={t('Scan to pay')} />
          <figcaption>{t('Scan to pay')}</figcaption>
        </figure>
      )}
      <div className="membership-actions">
        {optionsForChoice(m.options, choice).map((option) => {
          const href = whatsappMessageHref(
            pay.whatsapp,
            t(
              "Hi, I'd like to pay for my Service Link membership. Name: {name}. Reference: {reference}. Amount: RM{amount}.",
              { name, reference: m.reference, amount: ringgit(option.cents) },
            ),
          );
          return usingLocal || !href ? (
            <button key={option.kind} className="btn-secondary membership-pay" disabled>
              <MessageCircle size={16} />
              {optionLabel(option, usingLocal)}
            </button>
          ) : (
            <a
              key={option.kind}
              className="btn-primary membership-pay"
              href={href}
              rel="noreferrer"
              target="_blank"
            >
              <MessageCircle size={16} />
              {optionLabel(option, false)}
            </a>
          );
        })}
      </div>
    </section>
  );
}
