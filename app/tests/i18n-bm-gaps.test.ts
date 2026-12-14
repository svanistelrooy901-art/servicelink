// Tester gap test (step 7): the BM jargon guard also catches plurals and the two booking
// eyebrows when they leak into any BM value, not only the pinned approved keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Same single exception as i18n-bm.test.ts: the approved plan tagline (14 Dec 2026).
const approvedJargon = ['One plan. All MVP features. 45-day free trial for new providers.'];

const bm: Record<string, string> = JSON.parse(
  readFileSync(new URL('../src/i18n/bm.json', import.meta.url), 'utf8'),
);

test('no BM value keeps English jargon, plurals or booking eyebrows', () => {
  const jargon =
    /\b(MVPs?|gateways?|memberships?|headlines?)\b|CUSTOMER REQUESTS?|MANUAL ENTR(Y|IES)/i;
  const offenders = Object.entries(bm).filter(
    ([k, v]) => !approvedJargon.includes(k) && jargon.test(v),
  );
  assert.deepEqual(offenders, []);
});

test('booking eyebrows are translated, not copied from the EN key', () => {
  for (const k of ['CUSTOMER REQUEST', 'MANUAL ENTRY']) {
    assert.ok(bm[k], k);
    assert.notEqual(bm[k].toUpperCase(), k, k);
  }
});
