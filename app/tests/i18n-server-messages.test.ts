// Server error messages reach the browser as plain strings (t(error) at display time, not a
// literal t('...') call), so the static check in i18n-bm.test.ts can't see them. This test reads
// the actual message literals the Worker can return and asserts each has a bm.json entry, so a
// BM user never sees raw English on a booking/profile error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workerSrc = readFileSync(
  new URL('../worker/index.ts', import.meta.url),
  'utf8',
);
const bm: Record<string, string> = JSON.parse(
  readFileSync(new URL('../src/i18n/bm.json', import.meta.url), 'utf8'),
);

function literalsOf(arrayName: string): string[] {
  const m = workerSrc.match(new RegExp(`const ${arrayName} = \\[([\\s\\S]*?)\\n\\];`));
  assert.ok(m, `expected to find ${arrayName} in worker/index.ts`);
  const strRe = /'((?:\\.|[^'\\])*)'/g;
  const out: string[] = [];
  let mm: RegExpExecArray | null;
  while ((mm = strRe.exec(m![1]))) out.push(mm[1].replace(/\\'/g, "'"));
  return out;
}

// The three messages databaseError() maps conflicts/races to directly (not drawn from an array).
const databaseErrorMapped = [
  'Bookings changed or this request was already used. Refresh before trying again.',
  'This time is already reserved. Choose another time.',
  'Unable to complete this request. Refresh and try again.',
];

test('every Worker-returned safe/profile/database error message has a bm.json entry', () => {
  const safeMessages = literalsOf('safeMessages');
  const profileConflicts = literalsOf('profileConflicts');
  const membershipMessages = literalsOf('membershipMessages');
  assert.ok(membershipMessages.length >= 1, 'expected the membership message');
  assert.ok(safeMessages.length > 20, `expected a full safeMessages list, got ${safeMessages.length}`);
  assert.ok(profileConflicts.length >= 2, `expected profileConflicts, got ${profileConflicts.length}`);

  const all = [...safeMessages, ...profileConflicts, ...membershipMessages, ...databaseErrorMapped];
  const missing = all.filter((msg) => !(msg in bm));
  assert.deepEqual(missing, [], `missing bm.json entries for: ${missing.join(' | ')}`);
});
