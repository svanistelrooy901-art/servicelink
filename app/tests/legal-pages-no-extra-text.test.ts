// Gap guard: legal-pages.test.ts only compares h1/h2/p/li, so wording added in any other
// tag (or loose in the article) would slip past it. Nothing but list wrappers may be left.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const file of ['PrivacyPage', 'TermsPage']) {
  test(`${file} has no article content outside h1/h2/p/li`, () => {
    const page = readFileSync(new URL(`../src/pages/${file}.tsx`, import.meta.url), 'utf8');
    const article = page.match(/<article[^>]*>([\s\S]*?)<\/article>/)?.[1];
    assert.ok(article, 'article found');
    const rest = article
      .replace(/<(h1|h2|p|li)>[\s\S]*?<\/\1>/g, '')
      .replace(/<\/?ul>/g, '')
      .trim();
    assert.equal(rest, '');
  });
}
