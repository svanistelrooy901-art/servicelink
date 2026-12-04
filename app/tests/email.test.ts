// Brevo mailer and sign-in email templates. A fake fetcher stands in for Brevo; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brevoConfigured, brevoMailer, BREVO_URL, MailerError } from '../worker/email.ts';
import { authEmail, emailLanguage } from '../worker/authEmail.ts';
import type { Env } from '../worker/index.ts';

const KEY = 'xkeysib-test-only-not-real';
const env = { BREVO_API_KEY: KEY, BREVO_SENDER_EMAIL: 'sender@example.invalid', BREVO_SENDER_NAME: 'Fixture Sender' } as Env;
const message = { to: 'owner@example.invalid', subject: 'Subject', html: '<p>Hi</p>', text: 'Hi' };

test('brevoMailer posts the documented JSON to Brevo with the api-key header', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  await brevoMailer(env, async (url, init) => {
    calls.push({ url: String(url), init: init! });
    return new Response('{"messageId":"x"}', { status: 201 });
  })(message);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, BREVO_URL);
  assert.equal(BREVO_URL, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(calls[0].init.method, 'POST');
  const headers = new Headers(calls[0].init.headers);
  assert.equal(headers.get('api-key'), KEY);
  assert.equal(headers.get('content-type'), 'application/json');
  assert.ok(calls[0].init.signal, 'has a timeout signal');
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    sender: { email: 'sender@example.invalid', name: 'Fixture Sender' },
    to: [{ email: 'owner@example.invalid' }],
    subject: 'Subject',
    htmlContent: '<p>Hi</p>',
    textContent: 'Hi',
  });
});

test('non-2xx and network failures throw a MailerError with the status only; nothing is logged', async () => {
  const logged: unknown[] = [];
  const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  console.log = console.warn = console.error = console.info = (...a: unknown[]) => logged.push(a);
  try {
    for (const status of [400, 401, 500]) {
      const failure = await brevoMailer(env, async () => new Response(`bad ${KEY} owner@example.invalid`, { status }))(message).then(
        () => null,
        (e) => e,
      );
      assert.ok(failure instanceof MailerError);
      assert.equal(failure.status, status);
      assert.equal(failure.message.includes(KEY) || failure.message.includes('owner@example.invalid'), false);
    }
    const offline = await brevoMailer(env, async () => {
      throw new Error(`socket ${KEY}`);
    })(message).then(
      () => null,
      (e) => e,
    );
    assert.equal(offline.status, 0);
    assert.equal(offline.message.includes(KEY), false);
  } finally {
    Object.assign(console, saved);
  }
  assert.equal(logged.length, 0);
});

test('brevoConfigured needs the key, sender email and sender name', () => {
  assert.equal(brevoConfigured(env), true);
  for (const k of ['BREVO_API_KEY', 'BREVO_SENDER_EMAIL', 'BREVO_SENDER_NAME'] as const)
    assert.equal(brevoConfigured({ ...env, [k]: '' } as Env), false);
});

test('templates use the approved wording verbatim, escape the link in HTML and put it on its own text line', () => {
  const link = 'https://sl.example.invalid/auth/callback?type=signup&token_hash=abc"<x>';
  const bm = authEmail('confirm', 'bm', link);
  assert.equal(bm.subject, 'Sahkan akaun Service Link anda');
  const bmBody =
    'Hai, tekan butang di bawah untuk mengesahkan e-mel anda dan log masuk ke Service Link. Pautan ini tamat dalam 24 jam. Jika anda tidak mendaftar, abaikan e-mel ini.';
  assert.equal(bm.text, `${bmBody}\n\n${link}`);
  assert.ok(bm.html.includes(bmBody));
  assert.ok(bm.html.includes('>Sahkan e-mel</a>'));
  assert.ok(bm.html.includes('href="https://sl.example.invalid/auth/callback?type=signup&amp;token_hash=abc&quot;&lt;x&gt;"'));
  assert.equal(bm.html.includes('<x>'), false);

  const en = authEmail('confirm', 'en', 'https://x.invalid/a');
  assert.equal(en.subject, 'Confirm your Service Link account');
  assert.equal(
    en.text,
    'Hi, tap the button below to confirm your email and sign in to Service Link. This link expires in 24 hours. If you did not sign up, you can ignore this email.\n\nhttps://x.invalid/a',
  );
  assert.ok(en.html.includes('>Confirm email</a>'));

  const rbm = authEmail('reset', 'bm', 'https://x.invalid/r');
  assert.equal(rbm.subject, 'Tetapkan semula kata laluan Service Link');
  assert.equal(
    rbm.text,
    'Kami terima permintaan untuk menetapkan semula kata laluan anda. Tekan butang di bawah untuk memilih kata laluan baharu. Pautan ini tamat dalam 1 jam. Jika bukan anda yang meminta, abaikan e-mel ini; kata laluan anda tidak berubah.\n\nhttps://x.invalid/r',
  );
  assert.ok(rbm.html.includes('>Tetapkan semula</a>'));

  const ren = authEmail('reset', 'en', 'https://x.invalid/r');
  assert.equal(ren.subject, 'Reset your Service Link password');
  assert.equal(
    ren.text,
    'We received a request to reset your password. Tap the button below to choose a new one. This link expires in 1 hour. If you did not ask for this, ignore this email; your password stays the same.\n\nhttps://x.invalid/r',
  );
  assert.ok(ren.html.includes('>Reset password</a>'));

  // No other visible words: strip tags and check only body + button remain.
  const visible = ren.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.equal(visible, `${ren.text.split('\n\n')[0]} Reset password`);

  assert.equal(emailLanguage('en'), 'en');
  for (const v of ['bm', undefined, 'ms', 'EN', 3]) assert.equal(emailLanguage(v), 'bm');
});
