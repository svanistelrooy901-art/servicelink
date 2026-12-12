import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoProfile } from '../src/data/demo.ts';
import { publicSnapshot, samePublicProfile } from '../src/lib/profile.ts';
import type { ProviderProfile } from '../src/lib/types.ts';

function reorder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reorder);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .reverse()
        .map((k) => [k, reorder((value as Record<string, unknown>)[k])]),
    );
  return value;
}

const draft = (): ProviderProfile => ({
  ...demoProfile(),
  whatsapp: '012-345 6789',
  showWhatsapp: true,
});

test('samePublicProfile: freshly published draft is the same', () => {
  const d = draft();
  assert.equal(samePublicProfile(d, publicSnapshot(d)), true);
});

test('samePublicProfile: trailing spaces in trimmed fields are the same', () => {
  const d = draft();
  const published = publicSnapshot(d);
  const spaced = { ...d, name: `${d.name}  `, headline: ` ${d.headline} `, bio: `${d.bio}\n` };
  assert.equal(samePublicProfile(spaced, published), true);
});

test('samePublicProfile: local 012 WhatsApp equals published 60 form', () => {
  const d = draft();
  const published = publicSnapshot(d);
  assert.equal(published.whatsapp, '60123456789');
  assert.equal(d.whatsapp, '012-345 6789');
  assert.equal(samePublicProfile(d, published), true);
});

test('samePublicProfile: different key order is the same', () => {
  const d = draft();
  const published = reorder(publicSnapshot(d)) as ProviderProfile;
  assert.notEqual(JSON.stringify(published), JSON.stringify(publicSnapshot(d)));
  assert.equal(samePublicProfile(d, published), true);
});

test('samePublicProfile: private draft-only fields do not count', () => {
  const d = draft();
  const published = publicSnapshot(d);
  const withExtra = { ...d, privateNote: 'x' } as unknown as ProviderProfile;
  assert.equal(samePublicProfile(withExtra, published), true);
});

test('samePublicProfile: a real edit is different', () => {
  const d = draft();
  const published = publicSnapshot(d);
  assert.equal(samePublicProfile({ ...d, headline: `${d.headline} new` }, published), false);
  assert.equal(samePublicProfile({ ...d, whatsapp: '0129999999' }, published), false);
  assert.equal(samePublicProfile({ ...d, bannerPosition: 10 }, published), false);
  const svc = structuredClone(d);
  svc.services[0].price = (svc.services[0].price ?? 0) + 1;
  assert.equal(samePublicProfile(svc, published), false);
});

test('samePublicProfile: no publication means not the same', () => {
  assert.equal(samePublicProfile(draft(), null), false);
  assert.equal(samePublicProfile(draft(), undefined), false);
});
