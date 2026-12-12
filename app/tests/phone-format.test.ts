import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMalaysiaPhone, getWhatsappHref } from '../src/lib/whatsappNumber.ts';

test('formatMalaysiaPhone: 9-digit mobile numbers', () => {
  assert.equal(formatMalaysiaPhone('60120000000'), '+60 12-000 0000');
  assert.equal(formatMalaysiaPhone('60123456789'), '+60 12-345 6789');
});

test('formatMalaysiaPhone: 10-digit (011) mobile numbers', () => {
  assert.equal(formatMalaysiaPhone('601100000000'), '+60 11-0000 0000');
  assert.equal(formatMalaysiaPhone('601123456789'), '+60 11-2345 6789');
});

test('formatMalaysiaPhone: anything else is shown as stored', () => {
  for (const value of [
    '',
    '0123456789',
    '+60123456789',
    '6012345678',
    '6012345678901',
    '65123456789',
    'call me',
    '60 12 345 6789',
  ])
    assert.equal(formatMalaysiaPhone(value), value);
});

test('WhatsApp links keep the bare number', () => {
  assert.equal(getWhatsappHref('60123456789'), 'https://wa.me/60123456789');
});
