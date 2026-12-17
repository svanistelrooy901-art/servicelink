// Display-only pricing helpers for the pricing card. Pure: no React, no i18n, no network.
// Every figure is derived from the approved constants in membershipRules.ts (handover
// section 3); nothing here is a new price. RM9.90 is only ever the quarterly price ÷ 3 and
// must always be shown next to the "every 3 months" line.
import { QUARTER_CENTS, YEAR_CENTS, type PaymentOption } from './membershipRules.ts';

export type RenewalChoice = 'quarter' | 'year';

/** RM29.70 ÷ 3 = RM9.90, shown as a monthly equivalent of the quarterly plan only. */
export const MONTHLY_EQUIVALENT_CENTS = QUARTER_CENTS / 3;
/** Four quarters minus one year: RM118.80 − RM99 = RM19.80. */
export const YEARLY_SAVING_CENTS = QUARTER_CENTS * 4 - YEAR_CENTS;
/** The yearly saving expressed in months of the monthly equivalent (2). */
export const YEARLY_SAVING_MONTHS = YEARLY_SAVING_CENTS / MONTHLY_EQUIVALENT_CENTS;

/**
 * Narrow the payment options to the renewal period picked on the toggle. The first-year
 * case (zero or one option) is returned unchanged; quarter + year keeps only the choice.
 */
export function optionsForChoice(options: PaymentOption[], choice: RenewalChoice): PaymentOption[] {
  if (options.length <= 1) return options;
  return options.filter((option) => option.kind === choice);
}
