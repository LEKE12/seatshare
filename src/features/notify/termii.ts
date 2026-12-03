import 'server-only';
import { env } from '@/lib/env';

/** Termii's Send Message endpoint (Nigeria base URL). */
export const TERMII_SEND_URL = 'https://api.ng.termii.com/api/sms/send';
export const TERMII_TIMEOUT_MS = 15_000;

export type TermiiConfig = { apiKey: string; senderId: string };

const envConfig = (): TermiiConfig => ({ apiKey: env.TERMII_API_KEY ?? '', senderId: env.TERMII_SENDER_ID ?? '' });

/** Termii wants international format without the +: '+2348012345678' and '08012345678' both become '2348012345678'. */
export function termiiNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.startsWith('0') && digits.length === 11 ? `234${digits.slice(1)}` : digits;
}

/**
 * Sends one plain SMS on the DND channel (delivers to DND-registered Nigerian numbers; transactional route).
 * Never throws: a network error, timeout, non-2xx or non-JSON reply is { ok: false }. Logs only the endpoint and
 * status, never the key, the number or the text.
 */
export async function sendTermiiSms(phone: string, text: string, config: TermiiConfig = envConfig()): Promise<{ ok: boolean }> {
  if (!config.apiKey || !config.senderId) {
    console.warn('termii POST /api/sms/send: not configured');
    return { ok: false };
  }
  let res: Response;
  try {
    res = await fetch(TERMII_SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: config.apiKey,
        to: termiiNumber(phone),
        from: config.senderId,
        sms: text,
        type: 'plain',
        channel: 'dnd',
      }),
      signal: AbortSignal.timeout(TERMII_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (e) {
    console.warn(`termii POST /api/sms/send: ${e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network error'}`);
    return { ok: false };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const wellFormed = body !== null && typeof body === 'object' && !Array.isArray(body);
  if (!res.ok || !wellFormed) {
    console.warn(`termii POST /api/sms/send: HTTP ${res.status}${wellFormed ? '' : ' (malformed body)'}`);
    return { ok: false };
  }
  return { ok: true };
}
