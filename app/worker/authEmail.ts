// Sign-in email content. Wording approved by Mamu on 4 Dec 2026 09:40 MYT; do not
// change any text here without his approval of the exact new wording.
export type EmailLanguage = 'bm' | 'en';
type Kind = 'confirm' | 'reset';

const copy: Record<Kind, Record<EmailLanguage, { subject: string; body: string; button: string }>> = {
  confirm: {
    bm: {
      subject: 'Sahkan akaun Service Link anda',
      body: 'Hai, tekan butang di bawah untuk mengesahkan e-mel anda dan log masuk ke Service Link. Pautan ini tamat dalam 24 jam. Jika anda tidak mendaftar, abaikan e-mel ini.',
      button: 'Sahkan e-mel',
    },
    en: {
      subject: 'Confirm your Service Link account',
      body: 'Hi, tap the button below to confirm your email and sign in to Service Link. This link expires in 24 hours. If you did not sign up, you can ignore this email.',
      button: 'Confirm email',
    },
  },
  reset: {
    bm: {
      subject: 'Tetapkan semula kata laluan Service Link',
      body: 'Kami terima permintaan untuk menetapkan semula kata laluan anda. Tekan butang di bawah untuk memilih kata laluan baharu. Pautan ini tamat dalam 1 jam. Jika bukan anda yang meminta, abaikan e-mel ini; kata laluan anda tidak berubah.',
      button: 'Tetapkan semula',
    },
    en: {
      subject: 'Reset your Service Link password',
      body: 'We received a request to reset your password. Tap the button below to choose a new one. This link expires in 1 hour. If you did not ask for this, ignore this email; your password stays the same.',
      button: 'Reset password',
    },
  },
};

export const emailLanguage = (value: unknown): EmailLanguage => (value === 'en' ? 'en' : 'bm');

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function authEmail(kind: Kind, language: EmailLanguage, link: string) {
  const { subject, body, button } = copy[kind][language];
  const href = escapeHtml(link);
  const html = `<!doctype html><html lang="${language === 'bm' ? 'ms' : 'en'}"><body style="margin:0;padding:24px;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917"><div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px"><p style="font-size:16px;line-height:1.5;margin:0 0 24px">${escapeHtml(body)}</p><p style="margin:0"><a href="${href}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">${escapeHtml(button)}</a></p></div></body></html>`;
  return { subject, html, text: `${body}\n\n${link}` };
}
