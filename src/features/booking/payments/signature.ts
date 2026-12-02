import { createHmac, timingSafeEqual } from 'node:crypto';

/** Paystack scheme: hex HMAC-SHA512 of the raw request body, keyed with the secret key. */
export function signWebhook(rawBody: string, secret: string): string {
  return createHmac('sha512', secret).update(rawBody).digest('hex');
}

export function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = Buffer.from(signWebhook(rawBody, secret), 'hex');
  const given = Buffer.from(signature, 'hex');
  // Non-hex or wrong-length input decodes to a different length; reject before the constant-time compare.
  if (given.length !== expected.length || signature.length !== expected.length * 2) return false;
  return timingSafeEqual(given, expected);
}
