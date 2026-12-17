// Pricing card microcopy (EN keys and BM values), 17 Dec 2026.
// DRAFT wording — not yet approved by Mamu, pending PR review.
// This test only pins the draft so it cannot drift silently; it does not make it final.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const bm: Record<string, string> = JSON.parse(
  readFileSync(new URL('../src/i18n/bm.json', import.meta.url), 'utf8'),
);

// DRAFT wording — not yet approved by Mamu, pending PR review
const draft: Record<string, string> = {
  'New providers': 'Penyedia baharu',
  'After your first year': 'Selepas tahun pertama',
  'Renewal period': 'Tempoh pembaharuan',
  'Every 3 months': 'Setiap 3 bulan',
  Yearly: 'Setahun',
  'Save 2 months': 'Jimat 2 bulan',
  '/month': '/bulan',
  '/year': '/tahun',
  'Pay RM29.70 every 3 months': 'Bayar RM29.70 setiap 3 bulan',
  'Pay RM99 once a year': 'Bayar RM99 sekali setahun',
  "Save RM19.80 — 2 months' value — compared with paying every 3 months for a year.":
    'Jimat RM19.80 — nilai 2 bulan — berbanding bayar setiap 3 bulan selama setahun.',
  'One-time payment for 12 months': 'Bayaran sekali untuk 12 bulan',
};

test('pricing card draft keys map to the draft BM text', () => {
  assert.equal(Object.keys(draft).length, 12);
  for (const [en, value] of Object.entries(draft)) assert.equal(bm[en], value, en);
});
