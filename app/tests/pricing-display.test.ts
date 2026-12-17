// Pricing card display figures: derived from the approved membership constants, never
// retyped. The explicit values catch an accidental change to membershipRules.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIRST_YEAR_CENTS,
  QUARTER_CENTS,
  YEAR_CENTS,
  paymentOptions,
} from '../src/lib/membershipRules.ts';
import {
  MONTHLY_EQUIVALENT_CENTS,
  YEARLY_SAVING_CENTS,
  YEARLY_SAVING_MONTHS,
  optionsForChoice,
} from '../src/lib/pricingDisplay.ts';

test('display figures: RM9.90 a month, RM19.80 saving, 2 months', () => {
  assert.equal(MONTHLY_EQUIVALENT_CENTS, 990);
  assert.equal(YEARLY_SAVING_CENTS, 1980);
  assert.equal(YEARLY_SAVING_MONTHS, 2);
});

test('display figures derive from the approved constants', () => {
  assert.equal(MONTHLY_EQUIVALENT_CENTS * 3, QUARTER_CENTS);
  assert.equal(YEARLY_SAVING_CENTS, QUARTER_CENTS * 4 - YEAR_CENTS);
  assert.equal(YEARLY_SAVING_MONTHS * MONTHLY_EQUIVALENT_CENTS, YEARLY_SAVING_CENTS);
  assert.ok(Number.isInteger(MONTHLY_EQUIVALENT_CENTS));
  assert.ok(Number.isInteger(YEARLY_SAVING_MONTHS));
});

test('never paid: the toggle choice does not hide the first-year option', () => {
  for (const choice of ['quarter', 'year'] as const)
    assert.deepEqual(optionsForChoice(paymentOptions(false), choice), [
      { kind: 'first-year', months: 12, cents: FIRST_YEAR_CENTS },
    ]);
  assert.deepEqual(optionsForChoice([], 'year'), []);
});

test('paid before: the toggle keeps exactly the chosen renewal option', () => {
  assert.deepEqual(optionsForChoice(paymentOptions(true), 'quarter'), [
    { kind: 'quarter', months: 3, cents: QUARTER_CENTS },
  ]);
  assert.deepEqual(optionsForChoice(paymentOptions(true), 'year'), [
    { kind: 'year', months: 12, cents: YEAR_CENTS },
  ]);
});
