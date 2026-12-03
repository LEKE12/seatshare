import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaystackPaymentProvider, type RecipientCache } from '@/features/booking/payments/paystack-provider';
import { PaystackBankResolver } from '@/features/driver/paystack-bank-resolver';
import { parseEnv, webhookSecret } from '@/lib/env';

const SECRET = 'sk_test_0123456789abcdef0123456789abcdef';
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(path.join(__dirname, '../fixtures/paystack', `${name}.json`), 'utf8'));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** A fixture with some of its data fields replaced. */
const withData = (name: string, patch: Record<string, unknown>) => {
  const f = fixture(name) as { data: Record<string, unknown> };
  return { ...f, data: { ...f.data, ...patch } };
};

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown; signal: unknown };
let calls: Call[];
let replies: Array<() => Response | Promise<Response>>;

beforeEach(() => {
  calls = [];
  replies = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    calls.push({
      method: init.method ?? 'GET',
      url: String(url),
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init.signal,
    });
    const next = replies.shift();
    if (!next) throw new Error('unexpected fetch');
    return next();
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const reply = (...r: Array<() => Response | Promise<Response>>) => replies.push(...r);

function memoryCache(): RecipientCache & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    async get(bankCode, accountNumber) {
      return map.get(`${bankCode}:${accountNumber}`) ?? null;
    },
    async set(bankCode, accountNumber, code) {
      map.set(`${bankCode}:${accountNumber}`, code);
    },
  };
}
const provider = (recipients: RecipientCache = memoryCache()) => new PaystackPaymentProvider({ secretKey: SECRET, recipients });

function expectAuthed(c: Call) {
  expect(c.headers.authorization).toBe(`Bearer ${SECRET}`);
  expect(c.signal).toBeInstanceOf(AbortSignal);
}

describe('initializeCharge', () => {
  it('posts the documented body with a placeholder email and returns authorization_url', async () => {
    reply(() => json(fixture('initialize')));
    const r = await provider().initializeCharge({
      reference: 'ss_0123456789abcdef01234567',
      amountKobo: 150000,
      passengerId: '7f3a9c12-4b5e-4d6f-8a9b-0c1d2e3f4a5b',
      callbackUrl: 'http://localhost:3000/bookings/return?reference=ss_0123456789abcdef01234567',
    });
    expect(r).toEqual({ authorizationUrl: 'https://checkout.paystack.com/0peioxfhpn' });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('https://api.paystack.co/transaction/initialize');
    expectAuthed(calls[0]);
    expect(calls[0].headers['content-type']).toBe('application/json');
    expect(calls[0].body).toEqual({
      email: 'p7f3a9c12-4b5@pay.seatshare.ng',
      amount: 150000,
      reference: 'ss_0123456789abcdef01234567',
      callback_url: 'http://localhost:3000/bookings/return?reference=ss_0123456789abcdef01234567',
      currency: 'NGN',
      channels: ['card', 'bank', 'ussd', 'bank_transfer'],
    });
  });

  it("uses the user's email when the lookup finds one, else the placeholder", async () => {
    const emails = new Map([['u-with-email', 'ada@example.com']]);
    const p = new PaystackPaymentProvider({ secretKey: SECRET, recipients: memoryCache(), emailFor: async (id) => emails.get(id) ?? null });
    reply(() => json(fixture('initialize')), () => json(fixture('initialize')), () => json(fixture('initialize')));
    await p.initializeCharge({ reference: 'ss_a', amountKobo: 100, passengerId: 'u-with-email', callbackUrl: 'http://x/y' });
    await p.initializeCharge({ reference: 'ss_b', amountKobo: 100, passengerId: '7f3a9c12-4b5e-4d6f-8a9b-0c1d2e3f4a5b', callbackUrl: 'http://x/y' });
    const failing = new PaystackPaymentProvider({ secretKey: SECRET, recipients: memoryCache(), emailFor: async () => { throw new Error('db down'); } });
    await failing.initializeCharge({ reference: 'ss_c', amountKobo: 100, passengerId: '7f3a9c12-4b5e-4d6f-8a9b-0c1d2e3f4a5b', callbackUrl: 'http://x/y' });
    expect(calls.map((c) => (c.body as { email: string }).email)).toEqual([
      'ada@example.com', 'p7f3a9c12-4b5@pay.seatshare.ng', 'p7f3a9c12-4b5@pay.seatshare.ng',
    ]);
  });

  it('every request has a 15 s timeout', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    reply(() => json(fixture('initialize')));
    await provider().initializeCharge({ reference: 'ss_x', amountKobo: 100, passengerId: 'abc', callbackUrl: 'http://x/y' });
    expect(timeout).toHaveBeenCalledWith(15000);
  });

  it('a rejected charge throws a plain error without the secret or vendor body (start-booking releases the hold)', async () => {
    reply(() => json({ status: false, message: 'Invalid key sk_live_leak' }, 401));
    const err = await provider()
      .initializeCharge({ reference: 'ss_x', amountKobo: 100, passengerId: 'abc', callbackUrl: 'http://x/y' })
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).not.toContain('sk_');
    expect(String(err)).not.toContain('Invalid key');
  });
});

describe('verifyCharge', () => {
  it.each([
    ['verify-success', { status: 'success', amountKobo: 150000 }],
    ['verify-failed', { status: 'failed', amountKobo: 150000 }],
    ['verify-abandoned', { status: 'pending', amountKobo: 150000 }],
  ])('%s maps to %o', async (name, expected) => {
    reply(() => json(fixture(name)));
    expect(await provider().verifyCharge('ss_0123456789abcdef01234567')).toEqual(expected);
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toBe('https://api.paystack.co/transaction/verify/ss_0123456789abcdef01234567');
    expectAuthed(calls[0]);
  });

  it('a 404, or a Paystack 400 "not found", maps to not_found; another 400 does not', async () => {
    reply(
      () => json(fixture('verify-not-found'), 404),
      () => json(fixture('verify-not-found'), 400),
      () => json({ status: false, message: 'Invalid key' }, 400),
    );
    expect(await provider().verifyCharge('ss_missing')).toEqual({ status: 'not_found' });
    expect(await provider().verifyCharge('ss_missing')).toEqual({ status: 'not_found' });
    expect(await provider().verifyCharge('ss_missing')).toEqual({ status: 'pending', amountKobo: 0 });
  });

  it('a 500, a timeout, a network error or a malformed body maps to pending without throwing', async () => {
    reply(
      () => json({ status: false, message: 'boom' }, 500),
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
      () => Promise.reject(new TypeError('fetch failed')),
      () => new Response('<html>bad gateway</html>', { status: 200 }),
      () => json(withData('verify-success', { amount: 'lots' })),
    );
    for (let i = 0; i < 5; i++) {
      expect(await provider().verifyCharge('ss_x')).toEqual({ status: 'pending', amountKobo: 0 });
    }
  });

  it('logs the status and endpoint, never the secret or the body', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    reply(() => json({ status: false, message: 'secret-ish vendor text' }, 500));
    await provider().verifyCharge('ss_x');
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('500');
    expect(logged).toContain('/transaction/verify');
    expect(logged).not.toContain(SECRET);
    expect(logged).not.toContain('secret-ish vendor text');
  });
});

describe('refund', () => {
  it('posts transaction + amount; a pending refund counts as success', async () => {
    reply(() => json(fixture('refund-pending')));
    const r = await provider().refund({ reference: 'ss_0123456789abcdef01234567', amountKobo: 50000, refundRef: 'rf_1' });
    expect(r).toEqual({ status: 'success', providerRef: '3018284' });
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('https://api.paystack.co/refund');
    expectAuthed(calls[0]);
    expect(calls[0].body).toEqual({ transaction: 'ss_0123456789abcdef01234567', amount: 50000 });
  });

  it.each([
    ['processing', 'success'],
    ['processed', 'success'],
    ['failed', 'failed'],
  ])('a %s refund maps to %s', async (status, expected) => {
    reply(() => json(withData('refund-pending', { status })));
    expect((await provider().refund({ reference: 'ss_x', amountKobo: 50000, refundRef: 'rf_1' })).status).toBe(expected);
  });

  it('a 400 rejection maps to failed', async () => {
    reply(() => json({ status: false, message: 'Transaction has been fully reversed' }, 400));
    expect(await provider().refund({ reference: 'ss_x', amountKobo: 50000, refundRef: 'rf_1' })).toEqual({ status: 'failed' });
  });

  it('a 500 or timeout maps to pending (outcome unknown: the claim stays for lookupRefund) without throwing', async () => {
    reply(
      () => json({ status: false }, 502),
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
    );
    expect(await provider().refund({ reference: 'ss_x', amountKobo: 50000, refundRef: 'rf_1' })).toEqual({ status: 'pending' });
    expect(await provider().refund({ reference: 'ss_x', amountKobo: 50000, refundRef: 'rf_1' })).toEqual({ status: 'pending' });
  });
});

describe('lookupRefund', () => {
  // refund-list.json: a processed ₦500 from yesterday, a pending ₦500 today at 10:00:05, a processed ₦200 today,
  // all on transaction 4099260516 (verify-success.json's id).
  const claimedAt = new Date('2026-12-02T10:00:00Z');
  const look = (amountKobo = 50000, at = claimedAt) =>
    provider().lookupRefund({ reference: 'ss_0123456789abcdef01234567', refundRef: 'rf_1', amountKobo, claimedAt: at });
  /** The transaction lookup, then the refund list. */
  const listReply = (list: unknown = fixture('refund-list')) => reply(() => json(fixture('verify-success')), () => json(list));

  it('resolves the transaction, lists by reference, and matches amount + created after the claim (minus 1 min)', async () => {
    listReply();
    expect(await look()).toEqual({ status: 'pending', providerRef: '3018284' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.paystack.co/transaction/verify/ss_0123456789abcdef01234567',
      'GET https://api.paystack.co/refund?transaction=ss_0123456789abcdef01234567',
    ]);
    calls.forEach(expectAuthed);
  });

  it.each([
    ['processed', 'success'],
    ['pending', 'pending'],
    ['processing', 'pending'],
    ['failed', 'failed'],
  ])('a matching %s refund maps to %s', async (status, expected) => {
    const list = fixture('refund-list') as { data: Array<Record<string, unknown>> };
    list.data[1].status = status;
    listReply(list);
    expect((await look()).status).toBe(expected);
  });

  it('a same-amount refund for another transaction never matches (even if the list ignores the filter)', async () => {
    const other = (transaction: unknown) => ({
      status: true,
      message: 'Refunds retrieved',
      data: [{ id: 1, amount: 50000, status: 'processed', createdAt: '2026-12-02T10:00:05.000Z', transaction }],
    });
    listReply(other(5550001));
    expect(await look()).toEqual({ status: 'not_found' });
    listReply(other({ id: 5550001, reference: 'ss_someone_else' }));
    expect(await look()).toEqual({ status: 'not_found' });
    listReply(other(undefined));
    expect(await look()).toEqual({ status: 'not_found' });
    // Tied by the transaction object's reference, or by transaction_reference, it does match.
    listReply(other({ reference: 'ss_0123456789abcdef01234567' }));
    expect((await look()).status).toBe('success');
  });

  it('with our stored providerRef, answers for exactly that refund, not a later same-amount one', async () => {
    const list = {
      status: true,
      message: 'Refunds retrieved',
      data: [
        { id: 3018284, transaction: 4099260516, amount: 50000, status: 'failed', createdAt: '2026-12-02T10:00:05.000Z' },
        { id: 3019000, transaction: 4099260516, amount: 50000, status: 'processing', createdAt: '2026-12-02T10:30:00.000Z' },
        { id: 3019001, transaction: 4099260516, amount: 50000, status: 'processed', createdAt: '2026-12-02T10:40:00.000Z' },
      ],
    };
    const byId = (providerRef?: string) =>
      provider().lookupRefund({ reference: 'ss_0123456789abcdef01234567', refundRef: 'rf_1', amountKobo: 50000, claimedAt, providerRef });
    listReply(list);
    expect(await byId('3018284')).toEqual({ status: 'failed', providerRef: '3018284' });
    listReply(list);
    expect(await byId('3019000')).toEqual({ status: 'pending', providerRef: '3019000' });
    listReply(list);
    expect(await byId('9999999')).toEqual({ status: 'not_found' });
    // Without a providerRef the amount/time match ranks the processed one first.
    listReply(list);
    expect(await byId()).toEqual({ status: 'success', providerRef: '3019001' });
    // An entry with our id on another transaction does not count.
    listReply({ ...list, data: [{ ...list.data[0], transaction: 5550001 }] });
    expect(await byId('3018284')).toEqual({ status: 'not_found' });
  });

  it('a refund created 59 s before the claim still matches; one 2 min before does not', async () => {
    listReply();
    expect((await look(50000, new Date('2026-12-02T10:01:04Z'))).status).toBe('pending');
    listReply();
    expect((await look(50000, new Date('2026-12-02T10:02:06Z'))).status).toBe('not_found');
  });

  it('no match (other amount, or an empty list) maps to not_found', async () => {
    listReply();
    expect((await look(12345)).status).toBe('not_found');
    listReply({ status: true, message: 'Refunds retrieved', data: [] });
    expect((await look()).status).toBe('not_found');
  });

  it('an unknown transaction (404 or 400 not found) has no refunds: not_found without listing', async () => {
    reply(() => json(fixture('verify-not-found'), 400), () => json(fixture('verify-not-found'), 404));
    expect(await look()).toEqual({ status: 'not_found' });
    expect(await look()).toEqual({ status: 'not_found' });
    expect(calls).toHaveLength(2);
  });

  it('a 500 or timeout throws a plain error so the job counts the attempt (never re-sends on an unknown answer)', async () => {
    reply(
      () => json({ status: false }, 500),
      () => json(fixture('verify-success')),
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
    );
    for (let i = 0; i < 2; i++) {
      const err = await look().catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect(String(err)).not.toContain(SECRET);
    }
  });
});

describe('transfer', () => {
  const input = {
    amountKobo: 150000,
    bankCode: '058',
    accountNumber: '0123456789',
    accountName: 'BISI LAWAL',
    transferRef: 'tr_7d2b1c3e-0000-4000-8000-000000000001',
  };

  it('creates the recipient once, caches its code, and reuses it on the next transfer', async () => {
    const cache = memoryCache();
    reply(() => json(fixture('recipient')), () => json(fixture('transfer-success')), () => json(fixture('transfer-success')));
    expect(await provider(cache).transfer(input)).toEqual({ status: 'success', providerRef: 'TRF_1ptvuv321ahaa7q' });
    expect(cache.map.get('058:0123456789')).toBe('RCP_m7ljkv8leesep7p');
    expect(await provider(cache).transfer({ ...input, transferRef: 'tr_2' })).toEqual({
      status: 'success',
      providerRef: 'TRF_1ptvuv321ahaa7q',
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://api.paystack.co/transferrecipient',
      'POST https://api.paystack.co/transfer',
      'POST https://api.paystack.co/transfer',
    ]);
    calls.forEach(expectAuthed);
    expect(calls[0].body).toEqual({
      type: 'nuban', name: 'BISI LAWAL', account_number: '0123456789', bank_code: '058', currency: 'NGN',
    });
    expect(calls[1].body).toEqual({
      source: 'balance', amount: 150000, recipient: 'RCP_m7ljkv8leesep7p',
      reference: 'tr_7d2b1c3e-0000-4000-8000-000000000001', reason: 'SeatShare payout',
    });
    expect((calls[2].body as { reference: string }).reference).toBe('tr_2');
  });

  it.each([
    ['success', 'success'],
    ['pending', 'success'],
    ['otp', 'success'],
    ['queued', 'success'],
    ['failed', 'failed'],
    ['reversed', 'failed'],
    ['something_new', 'pending'],
  ])('a %s transfer maps to %s', async (status, expected) => {
    const cache = memoryCache();
    await cache.set('058', '0123456789', 'RCP_cached');
    reply(() => json(withData('transfer-success', { status })));
    const r = await provider(cache).transfer(input);
    expect(r.status).toBe(expected);
    if (expected === 'failed') expect(r.reason).toMatch(new RegExp(status));
    expect((calls[0].body as { recipient: string }).recipient).toBe('RCP_cached');
  });

  it('a 400 transfer rejection maps to failed with a reason; a rejected recipient fails before any transfer', async () => {
    const cache = memoryCache();
    reply(
      () => json({ status: false, message: 'Invalid account number' }, 400),
      () => json(fixture('recipient')),
      () => json({ status: false, message: 'Your balance is not enough to fulfil this request' }, 400),
    );
    const a = await provider(cache).transfer(input);
    expect(a.status).toBe('failed');
    expect(a.reason).toBeTruthy();
    expect(calls).toHaveLength(1);
    const b = await provider(cache).transfer(input);
    expect(b.status).toBe('failed');
    expect(b.reason).toBeTruthy();
  });

  it('a 500 or timeout on the transfer maps to pending (the payout stays for lookupTransfer) without throwing', async () => {
    const cache = memoryCache();
    await cache.set('058', '0123456789', 'RCP_cached');
    reply(
      () => json({ status: false }, 500),
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
      () => new Response('not json', { status: 200 }),
    );
    for (let i = 0; i < 3; i++) expect(await provider(cache).transfer(input)).toEqual({ status: 'pending' });
  });

  it('a 500 creating the recipient maps to pending without a transfer call', async () => {
    reply(() => json({ status: false }, 503));
    expect(await provider().transfer(input)).toEqual({ status: 'pending' });
    expect(calls).toHaveLength(1);
  });
});

describe('lookupTransfer', () => {
  const ref = 'tr_7d2b1c3e-0000-4000-8000-000000000001';
  it('verifies by our reference', async () => {
    reply(() => json(fixture('transfer-verify')));
    expect(await provider().lookupTransfer(ref)).toEqual({ status: 'success', providerRef: 'TRF_1ptvuv321ahaa7q' });
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toBe(`https://api.paystack.co/transfer/verify/${ref}`);
    expectAuthed(calls[0]);
  });

  it.each([
    ['pending', 'pending'],
    ['otp', 'pending'],
    ['queued', 'pending'],
    ['failed', 'failed'],
    ['reversed', 'failed'],
  ])('%s maps to %s', async (status, expected) => {
    reply(() => json(withData('transfer-verify', { status })));
    expect((await provider().lookupTransfer(ref)).status).toBe(expected);
  });

  it('a 404 or a 400 "not found" maps to not_found; a 500 throws a plain error', async () => {
    reply(
      () => json({ status: false, message: 'Transfer not found' }, 404),
      () => json({ status: false, message: 'Transfer not found' }, 400),
      () => json({ status: false }, 500),
    );
    expect(await provider().lookupTransfer(ref)).toEqual({ status: 'not_found' });
    expect(await provider().lookupTransfer(ref)).toEqual({ status: 'not_found' });
    await expect(provider().lookupTransfer(ref)).rejects.toThrow(/Paystack/);
  });
});

describe('PaystackBankResolver', () => {
  const resolver = () => new PaystackBankResolver(SECRET);
  it('resolves an account name', async () => {
    reply(() => json(fixture('resolve')));
    expect(await resolver().resolve('058', '0123456789')).toEqual({ ok: true, accountName: 'OKAFOR ADAEZE CHIOMA' });
    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toBe('https://api.paystack.co/bank/resolve?account_number=0123456789&bank_code=058');
    expectAuthed(calls[0]);
  });

  it('a 422, or a 400 "could not resolve", maps to not_found', async () => {
    reply(() => json(fixture('resolve-422'), 422), () => json(fixture('resolve-422'), 400));
    expect(await resolver().resolve('058', '0123456789')).toEqual({ ok: false, reason: 'not_found' });
    expect(await resolver().resolve('058', '0123456789')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('a 500, a timeout or a malformed body maps to provider_error without throwing', async () => {
    reply(
      () => json({ status: false }, 500),
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
      () => json({ status: true, message: 'ok', data: {} }),
    );
    for (let i = 0; i < 3; i++) expect(await resolver().resolve('058', '0123456789')).toEqual({ ok: false, reason: 'provider_error' });
  });

  it('a malformed account number is not_found without a vendor call', async () => {
    expect(await resolver().resolve('058', '12ab')).toEqual({ ok: false, reason: 'not_found' });
    expect(calls).toHaveLength(0);
  });
});

describe('env', () => {
  const base = {
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    NIN_HASH_SECRET: 'x'.repeat(16),
    PAYMENT_SECRET_KEY: 'y'.repeat(16),
  };
  it('PAYSTACK_SECRET_KEY is required (sk_…) only when PAYMENT_PROVIDER or BANK_RESOLVER is paystack', () => {
    expect(() => parseEnv(base)).not.toThrow();
    expect(() => parseEnv({ ...base, PAYMENT_PROVIDER: 'paystack' })).toThrow(/PAYSTACK_SECRET_KEY/);
    expect(() => parseEnv({ ...base, BANK_RESOLVER: 'paystack' })).toThrow(/PAYSTACK_SECRET_KEY/);
    expect(() => parseEnv({ ...base, BANK_RESOLVER: 'paystack', PAYSTACK_SECRET_KEY: 'pk_test_abc' })).toThrow(/PAYSTACK_SECRET_KEY/);
    expect(parseEnv({ ...base, PAYMENT_PROVIDER: 'paystack', BANK_RESOLVER: 'paystack', PAYSTACK_SECRET_KEY: SECRET }).PAYMENT_PROVIDER)
      .toBe('paystack');
  });

  it('the webhook verifies with PAYSTACK_SECRET_KEY in paystack mode and PAYMENT_SECRET_KEY in fake mode', () => {
    expect(webhookSecret(parseEnv(base))).toBe('y'.repeat(16));
    expect(webhookSecret(parseEnv({ ...base, PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: SECRET }))).toBe(SECRET);
  });
});
