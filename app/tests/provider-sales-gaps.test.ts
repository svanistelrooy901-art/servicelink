// Gap guards for the provider sales page found by mutation testing: the marketplace header
// link sends signed-out visitors to /for-providers, the sales page makes no network/backend
// calls, and the step and tick lists keep their approved order and are rendered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const page = readFileSync(join(src, 'pages/ForProvidersPage.tsx'), 'utf8');
const marketplace = readFileSync(join(src, 'pages/MarketplacePage.tsx'), 'utf8');

test('marketplace header link: /dashboard when signed in or in the local demo, /for-providers when signed out', () => {
  assert.match(marketplace, /to=\{usingLocal \|\| user \? '\/dashboard' : '\/for-providers'\}/);
});

test('sales page makes no network or backend calls', () => {
  assert.doesNotMatch(
    page,
    /\bfetch\(|axios|XMLHttpRequest|sendBeacon|WebSocket|supabase|d1Auth|\/api\/|\.rpc\(|repository|authClient/i,
  );
  const imports = [...page.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  const allowed = [
    '../i18n',
    'react-router-dom',
    'lucide-react',
    '../assets/marketplace-hero.jpg',
    '../components/ServiceLinkBrand',
    '../hooks/useAuth',
    '../components/PricingCard',
  ];
  for (const i of imports) assert.ok(allowed.includes(i), `unexpected import ${i}`);
});

test('steps and ticks keep the approved order and are both rendered', () => {
  const order = (keys: string[]) => keys.map((k) => page.indexOf(`t('${k}')`));
  const ascending = (xs: number[]) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]));
  assert.ok(
    ascending(
      order([
        'Sign up and complete your profile',
        'Customers find you on Service Link',
        'Get booking requests in your dashboard',
        'You handle the booking and payment directly with your customer',
      ]),
    ),
    'step order',
  );
  assert.ok(
    ascending(
      order([
        'One simple profile — no hassle',
        'Visible to customers across Malaysia',
        'No commission cut — you keep 100% of what you charge',
        'Start free for 45 days',
      ]),
    ),
    'tick order',
  );
  assert.match(page, /\{steps\.map\(/);
  assert.match(page, /\{ticks\.map\(/);
});
