import { t } from '../i18n';
import { useState } from 'react';
import { ringgit } from '../lib/membershipClient';
import { FIRST_YEAR_CENTS, YEAR_CENTS } from '../lib/membershipRules';
import { MONTHLY_EQUIVALENT_CENTS, type RenewalChoice } from '../lib/pricingDisplay';

export interface PricingCardProps {
  /**
   * 'intro': marketing pages (RM49 first-year promo + renewal preview with toggle).
   * 'first-year': dashboard, never paid (RM49 only, no toggle, no monthly figure).
   * 'renewal': dashboard, paid before (toggle, no RM49 promo).
   */
  variant: 'intro' | 'first-year' | 'renewal';
  /** Controlled when given (MembershipPanel); otherwise the card keeps its own state. */
  choice?: RenewalChoice;
  onChoiceChange?: (choice: RenewalChoice) => void;
}

const rm = (cents: number) => 'RM' + ringgit(cents);

/** Membership price card. Presentational only: every figure comes from membershipRules. */
export function PricingCard({ variant, choice, onChoiceChange }: PricingCardProps) {
  const [ownChoice, setOwnChoice] = useState<RenewalChoice>('quarter');
  const current = choice ?? ownChoice;
  const pick = (next: RenewalChoice) => {
    if (choice === undefined) setOwnChoice(next);
    onChoiceChange?.(next);
  };

  if (variant === 'first-year')
    return (
      <div className="pricing-card">
        <div className="pricing-headline" aria-live="polite">
          <p className="pricing-price">
            <strong className="pricing-amount">{rm(FIRST_YEAR_CENTS)}</strong>
          </p>
          <p className="pricing-payline">{t('RM49 for your first year')}</p>
          <p className="pricing-fineprint">{t('One-time payment for 12 months')}</p>
        </div>
      </div>
    );

  const yearly = current === 'year';
  return (
    <div className="pricing-card">
      {variant === 'intro' && (
        <p className="pricing-promo">
          <span>{t('New providers')}</span>
          <strong>{t('RM49 for your first year')}</strong>
        </p>
      )}
      <p className="pricing-after">{t('After your first year')}</p>
      <div className="segmented pricing-toggle" role="group" aria-label={t('Renewal period')}>
        <button type="button" aria-pressed={!yearly} onClick={() => pick('quarter')}>
          {t('Every 3 months')}
        </button>
        <button type="button" aria-pressed={yearly} onClick={() => pick('year')}>
          {t('Yearly')}
          <span className="pricing-save-badge">{t('Save 2 months')}</span>
        </button>
      </div>
      <div className="pricing-headline" aria-live="polite">
        <p className="pricing-price">
          <strong className="pricing-amount">
            {rm(yearly ? YEAR_CENTS : MONTHLY_EQUIVALENT_CENTS)}
          </strong>
          <span className="pricing-unit">{yearly ? t('/year') : t('/month')}</span>
        </p>
        <p className="pricing-payline">
          {yearly ? t('Pay RM99 once a year') : t('Pay RM29.70 every 3 months')}
        </p>
        {yearly && (
          <p className="pricing-saving">
            {t("Save RM19.80 — 2 months' value — compared with paying every 3 months for a year.")}
          </p>
        )}
      </div>
      {variant === 'intro' && (
        <p className="pricing-fineprint">
          {t('Pay us directly by bank transfer or QR — no card needed to start your trial.')}
        </p>
      )}
    </div>
  );
}
