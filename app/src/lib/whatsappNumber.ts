/** Malaysia mobile numbers only; never turn arbitrary text into a contact URL. */
export function normalizeMalaysiaWhatsapp(value: string): string | null {
  const input = value.trim();
  if (!input || input.length > 40 || !/^\+?[0-9 ()-]+$/.test(input)) return null;
  let digits = input.replace(/[ ()-]/g, '');
  if (digits.startsWith('+')) {
    if (!digits.startsWith('+60')) return null;
    digits = digits.slice(3);
  } else if (digits.startsWith('60')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  // Structural validation, not a check that the number is allocated or on WhatsApp.
  return /^1[0-9]{8,9}$/.test(digits) ? `60${digits}` : null;
}

export function malaysiaWhatsappLocal(value: string): string | null {
  return normalizeMalaysiaWhatsapp(value)?.slice(2) ?? null;
}

export function getWhatsappHref(value: string): string | null {
  const number = normalizeMalaysiaWhatsapp(value);
  return number ? `https://wa.me/${number}` : null;
}

/**
 * Display only (never for links): "60120000000" → "+60 12-000 0000",
 * "601100000000" → "+60 11-0000 0000". Anything else is shown as stored.
 */
export function formatMalaysiaPhone(value: string): string {
  const short = /^60(\d{2})(\d{3})(\d{4})$/.exec(value);
  if (short) return `+60 ${short[1]}-${short[2]} ${short[3]}`;
  const long = /^60(\d{2})(\d{4})(\d{4})$/.exec(value);
  if (long) return `+60 ${long[1]}-${long[2]} ${long[3]}`;
  return value;
}
