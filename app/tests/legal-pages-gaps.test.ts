// Gap guards for the legal pages (added by tester after mutation check): the <article> holds
// ONLY the approved text (no extra text hidden in tags with attributes), every <li> sits inside a
// <ul>, and the signup consent line can never become a checkbox in any quoting style.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const read = (p: string) => readFileSync(join(src, p), 'utf8');

function article(source: string): string {
  const start = source.indexOf('<article');
  const end = source.indexOf('</article>');
  assert.ok(start >= 0 && end > start, 'article present');
  return source.slice(start, end);
}

// All visible article text, tags stripped, whitespace collapsed.
const articleText = (a: string) =>
  a
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

for (const [file, first, last] of [
  ['PrivacyPage', 'DASAR PRIVASI SERVICE LINK', 'Emel: svanistelrooy901@gmail.com'],
  ['TermsPage', 'TERMA PENGGUNAAN SERVICE LINK', 'Emel: svanistelrooy901@gmail.com'],
] as const) {
  const a = article(read(`pages/${file}.tsx`));

  test(`${file}: no element inside <article> carries attributes (nothing hides from the block check)`, () => {
    const inner = a.slice(a.indexOf('>') + 1);
    assert.deepEqual(inner.match(/<[a-zA-Z][\w.]*\s[^>]*>/g), null);
    assert.doesNotMatch(inner, /\{/, 'no JSX expressions inside the article');
  });

  test(`${file}: article text starts and ends exactly with the approved text`, () => {
    const text = articleText(a);
    assert.ok(text.startsWith(first), 'starts with h1');
    assert.ok(text.endsWith(last), 'ends with the contact line');
  });

  test(`${file}: every <li> sits inside a <ul>`, () => {
    const outsideLists = a.replace(/<ul>[\s\S]*?<\/ul>/g, '');
    assert.doesNotMatch(outsideLists, /<li[\s>]/);
    assert.equal((a.match(/<ul>/g) ?? []).length, (a.match(/<\/ul>/g) ?? []).length);
  });
}

test('signup: no checkbox or extra required control for consent, in any quoting style', () => {
  const page = read('pages/SignupPage.tsx');
  assert.doesNotMatch(page, /checkbox/i);
  const line = page.match(/<p className="tiny">\s*Dengan mendaftar[\s\S]*?<\/p>/)?.[0] ?? '';
  assert.ok(line, 'consent line present');
  assert.doesNotMatch(line, /<input|required|onClick|disabled/);
});
