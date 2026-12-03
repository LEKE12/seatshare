import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendTermiiSms, termiiNumber, type TermiiConfig } from './termii';

/** Supabase signs hook requests with Standard Webhooks; we accept a timestamp at most this far from our clock. */
const TOLERANCE_S = 5 * 60;
const SECRET_PREFIX = 'v1,whsec_';

/**
 * Standard Webhooks verification: HMAC-SHA256 over `${id}.${timestamp}.${body}`, keyed with the base64-decoded part of
 * the secret after 'v1,whsec_'. The signature header holds space-separated 'v1,<base64>' entries; any one matching
 * (constant-time compare) is enough. Rejects a timestamp more than 5 minutes old or ahead.
 */
export function verifyStandardWebhook(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  now: Date,
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !secret.startsWith(SECRET_PREFIX)) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp)) > TOLERANCE_S) return false;
  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');
  if (key.length === 0) return false;
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest();
  for (const entry of signature.split(' ')) {
    const [version, sig] = entry.split(',', 2);
    if (version !== 'v1' || !sig) continue;
    const given = Buffer.from(sig, 'base64');
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

const hookError = (status: number, message: string) =>
  Response.json({ error: { http_code: status, message } }, { status });

export const loginCodeText = (otp: string) => `Your SeatShare code is ${otp}. It expires in 10 minutes.`;

/**
 * Supabase Auth "Send SMS" hook: Supabase generates the login code and asks us to deliver it. Answers {} on success or
 * { error: { http_code, message } }, which Supabase turns into a failed signInWithOtp. With NOTIFIER=fake the code goes to
 * fake_outbox instead of Termii. Never logs the phone number or the code.
 */
export async function handleSmsHook(
  deps: { db: SupabaseClient; mode: 'fake' | 'live'; secret: string | undefined; termii?: TermiiConfig; now?: () => Date },
  req: { raw: string; headers: Headers },
): Promise<Response> {
  if (!deps.secret) {
    console.error('sms hook: SUPABASE_SMS_HOOK_SECRET is not set');
    return hookError(500, 'Hook not configured');
  }
  const now = (deps.now ?? (() => new Date()))();
  const ok = verifyStandardWebhook(
    deps.secret,
    {
      id: req.headers.get('webhook-id'),
      timestamp: req.headers.get('webhook-timestamp'),
      signature: req.headers.get('webhook-signature'),
    },
    req.raw,
    now,
  );
  if (!ok) return hookError(401, 'Invalid signature');

  let payload: { user?: { phone?: unknown }; sms?: { otp?: unknown } } | null = null;
  try {
    payload = JSON.parse(req.raw);
  } catch {
    payload = null;
  }
  const phone = payload?.user?.phone;
  const otp = payload?.sms?.otp;
  if (typeof phone !== 'string' || !/^\+?\d{8,15}$/.test(phone) || typeof otp !== 'string' || !/^\d{4,10}$/.test(otp)) {
    return hookError(400, 'Invalid payload');
  }
  const text = loginCodeText(otp);

  if (deps.mode === 'fake') {
    const { error } = await deps.db.from('fake_outbox').insert({ channel: 'sms', to_phone: `+${termiiNumber(phone)}`, body: text });
    if (error) {
      console.error('sms hook: fake outbox insert failed:', error.message);
      return hookError(500, 'Could not send the code');
    }
    return Response.json({});
  }
  const sent = await sendTermiiSms(phone, text, deps.termii);
  if (!sent.ok) {
    console.error('sms hook: login code not sent (see the termii warning above)');
    return hookError(500, 'Could not send the code');
  }
  return Response.json({});
}
