// Transactional email for D1 sign-in through Brevo's SMTP API.
// Sender name/address and the API key come only from Worker config (never committed).
import type { Env, Fetcher } from './index.ts';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}
export type Mailer = (message: EmailMessage) => Promise<void>;

/** Thrown on a failed send. Carries only the HTTP status: never the address or key. */
export class MailerError extends Error {
  status: number;
  constructor(status: number) {
    super(`Email provider responded ${status}`);
    this.status = status;
  }
}

export const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

export function brevoConfigured(env: Env) {
  return !!env.BREVO_API_KEY && !!env.BREVO_SENDER_EMAIL && !!env.BREVO_SENDER_NAME;
}

export function brevoMailer(env: Env, fetcher: Fetcher): Mailer {
  return async ({ to, subject, html, text }) => {
    let response: Response;
    try {
      response = await fetcher(BREVO_URL, {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY!,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { email: env.BREVO_SENDER_EMAIL, name: env.BREVO_SENDER_NAME },
          to: [{ email: to }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new MailerError(0);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new MailerError(response.status);
    }
  };
}
