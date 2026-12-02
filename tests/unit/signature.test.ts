import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhookSignature } from '@/features/booking/payments/signature';

const SECRET = 'test-secret-key-0123456789';
const BODY = '{"event":"charge.success","data":{"reference":"ss_1","amount":15000,"status":"success"}}';

describe('webhook signature', () => {
  it('is deterministic 128-char hex (HMAC-SHA512)', () => {
    const s = signWebhook(BODY, SECRET);
    expect(s).toMatch(/^[0-9a-f]{128}$/);
    expect(signWebhook(BODY, SECRET)).toBe(s);
  });
  it('accepts the right signature', () => {
    expect(verifyWebhookSignature(BODY, signWebhook(BODY, SECRET), SECRET)).toBe(true);
  });
  it('rejects tampered body, wrong secret, null and wrong-length signatures without throwing', () => {
    const s = signWebhook(BODY, SECRET);
    expect(verifyWebhookSignature(BODY + ' ', s, SECRET)).toBe(false);
    expect(verifyWebhookSignature(BODY, s, 'another-secret-key-0123456')).toBe(false);
    expect(verifyWebhookSignature(BODY, null, SECRET)).toBe(false);
    expect(verifyWebhookSignature(BODY, s.slice(0, 64), SECRET)).toBe(false);
    expect(verifyWebhookSignature(BODY, '', SECRET)).toBe(false);
    expect(verifyWebhookSignature(BODY, 'zz'.repeat(64), SECRET)).toBe(false);
  });
});
