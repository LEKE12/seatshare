import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaystackPaymentProvider, placeholderEmail, type RecipientCache } from '@/features/booking/payments/paystack-provider';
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
      callbackUrl: 'http://localhost:3000/bookings/return',
    });
    expect(r).toEqual({ authorizationUrl: 'https://checkout.paystack.com/0peioxfhpn' });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('https://api.paystack.co/transaction/initialize');
    expectAuthed(calls[0]);
    expect(calls[0].headers['content-type']).toBe('application/json');
    expect(calls[0].body).toEqual({
      email: 'p7f3a9c12-4b5@pay.seatshare.invalid',
      amount: 150000,
      reference: 'ss_0123456789abcdef01234567',
      callback_url: 'http://localhost:3000/bookings/return',
      currency: 'NGN',
      channels: ['card', 'bank', 'ussd', 'bank_transfer'],
    });
  });

  it('the placeholder email is on the APP_URL host (pay.<host>); local hosts get pay.seatshare.invalid', () => {
    const id = '7f3a9c12-4b5e-4d6f-8a9b-0c1d2e3f4a5b';
    expect(placeholderEmail(id, 'https://seatshare.example.ng')).toBe('p7f3a9c12-4b5@pay.seatshare.example.ng');
    expect(placeholderEmail(id, 'https://App.SeatShare.example:8443/x')).toBe('p7f3a9c12-4b5@pay.app.seatshare.example');
    for (const local of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://dev.localhost', 'http://myhost']) {
      expect(placeholderEmail(id, local)).toBe('p7f3a9c12-4b5@pay.seatshare.invalid');
    }
    // the test env's APP_URL is http://localhost:3000
    expect(placeholderEmail(id)).toBe('p7f3a9c12-4b5@pay.seatshare.invalid');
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
      'ada@example.com', 'p7f3a9c12-4b5@pay.seatshare.invalid', 'p7f3a9c12-4b5@pay.seatshare.invalid',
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
  const REF = 'ss_0123456789abcdef01234567';
  const claimedAt = new Date('2026-12-02T10:00:00Z');
  const look = (amountKobo = 50000, at = claimedAt) =>
    provider().lookupRefund({ reference: REF, refundRef: 'rf_1', amountKobo, claimedAt: at });
  /** The transaction lookup, then one page of the refund list. */
  const listReply = (list: unknown = fixture('refund-list')) => reply(() => json(fixture('verify-success')), () => json(list));
  const page = (data: unknown[], meta?: Record<string, unknown>) => ({ status: true, message: 'Refunds retrieved', data, ...(meta ? { meta } : {}) });
  const entry = (id: number, patch: Record<string, unknown> = {}) => ({
    id, transaction: 4099260516, amount: 99, status: 'processed', createdAt: '2026-12-02T10:00:05.000Z', ...patch,
  });

  it('resolves the transaction, lists by reference 100 a page, and matches amount + created after the claim (minus 1 min)', async () => {
    listReply();
    expect(await look()).toEqual({ status: 'pending', providerRef: '3018284' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET https://api.paystack.co/transaction/verify/${REF}`,
      `GET https://api.paystack.co/refund?transaction=${REF}&perPage=100&page=1`,
    ]);
    calls.forEach(expectAuthed);
  });

  it.each([
    ['processed', 'success'],
    ['pending', 'pending'],
    ['processing', 'pending'],
    ['needs-attention', 'pending'],
    ['some-new-status', 'pending'],
    ['failed', 'failed'],
  ])('a matching %s refund maps to %s', async (status, expected) => {
    const list = fixture('refund-list') as { data: Array<Record<string, unknown>> };
    list.data[1].status = status;
    listReply(list);
    expect((await look()).status).toBe(expected);
  });

  it('a same-amount refund for another transaction never matches; a list holding other transactions is pending, not not_found', async () => {
    const other = (transaction: unknown) => page([{ id: 1, amount: 50000, status: 'processed', createdAt: '2026-12-02T10:00:05.000Z', transaction }]);
    // The filter was demonstrably ignored, so our refund may be further back: wait rather than re-send.
    listReply(other(5550001));
    expect(await look()).toEqual({ status: 'pending' });
    listReply(other({ id: 5550001, reference: 'ss_someone_else' }));
    expect(await look()).toEqual({ status: 'pending' });
    listReply(other(undefined));
    expect(await look()).toEqual({ status: 'pending' });
    // Tied by the transaction object's reference, or by transaction_reference, it does match.
    listReply(other({ reference: REF }));
    expect((await look()).status).toBe('success');
  });

  it('pages through (perPage=100) until the listing is complete, and finds a match on a later page', async () => {
    const full = Array.from({ length: 100 }, (_, i) => entry(i + 1));
    reply(
      () => json(fixture('verify-success')),
      () => json(page(full, { total: 101, perPage: 100, page: 1, pageCount: 2 })),
      () => json(page([entry(500, { amount: 50000, status: 'processing' })], { total: 101, perPage: 100, page: 2, pageCount: 2 })),
    );
    expect(await look()).toEqual({ status: 'pending', providerRef: '500' });
    expect(calls.map((c) => c.url).slice(1)).toEqual([
      `https://api.paystack.co/refund?transaction=${REF}&perPage=100&page=1`,
      `https://api.paystack.co/refund?transaction=${REF}&perPage=100&page=2`,
    ]);
  });

  it('without meta, a short page ends the listing; a complete listing of only our transaction with no match is not_found', async () => {
    reply(
      () => json(fixture('verify-success')),
      () => json(page(Array.from({ length: 100 }, (_, i) => entry(i + 1)))),
      () => json(page([entry(200)])),
    );
    expect(await look()).toEqual({ status: 'not_found' });
    expect(calls).toHaveLength(3);
  });

  it('stops after 5 pages; an incomplete listing with no match is pending, never not_found', async () => {
    reply(() => json(fixture('verify-success')));
    for (let i = 1; i <= 5; i++) {
      reply(() => json(page(Array.from({ length: 100 }, (_, j) => entry(i * 1000 + j)), { total: 900, perPage: 100, page: i, pageCount: 9 })));
    }
    expect(await look()).toEqual({ status: 'pending' });
    expect(calls).toHaveLength(6);
  });

  it('with our stored providerRef, asks GET /refund/:id for exactly that refund', async () => {
    const byId = (providerRef: string) => provider().lookupRefund({ reference: REF, refundRef: 'rf_1', amountKobo: 50000, claimedAt, providerRef });
    const one = (data: Record<string, unknown>) => () => json({ status: true, message: 'Refund retrieved', data });
    reply(() => json(fixture('verify-success')), one(entry(3018284, { amount: 50000, status: 'failed' })));
    expect(await byId('3018284')).toEqual({ status: 'failed', providerRef: '3018284' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET https://api.paystack.co/transaction/verify/${REF}`,
      'GET https://api.paystack.co/refund/3018284',
    ]);
    calls.forEach(expectAuthed);
    reply(() => json(fixture('verify-success')), one(entry(3019000, { amount: 50000, status: 'processed' })));
    expect(await byId('3019000')).toEqual({ status: 'success', providerRef: '3019000' });
    reply(() => json(fixture('verify-success')), one(entry(3019001, { amount: 50000, status: 'needs-attention' })));
    expect(await byId('3019001')).toEqual({ status: 'pending', providerRef: '3019001' });
    // We hold Paystack's own id, so "no such refund" or a refund on another transaction is not proof it never
    // happened: wait (it escalates to staff after 2 days) rather than re-send.
    reply(() => json(fixture('verify-success')), () => json({ status: false, message: 'Refund not found' }, 404));
    expect(await byId('9999999')).toEqual({ status: 'pending', providerRef: '9999999' });
    reply(() => json(fixture('verify-success')), one(entry(3018284, { transaction: 5550001 })));
    expect(await byId('3018284')).toEqual({ status: 'pending', providerRef: '3018284' });
  });

  it('a refund created 59 s before the claim still matches; one 2 min before does not', async () => {
    listReply();
    expect((await look(50000, new Date('2026-12-02T10:01:04Z'))).status).toBe('pending');
    listReply();
    expect((await look(50000, new Date('2026-12-02T10:02:06Z'))).status).toBe('not_found');
  });

  it('no match (other amount, or an empty list) on a complete, filtered listing maps to not_found', async () => {
    listReply();
    expect((await look(12345)).status).toBe('not_found');
    listReply(page([]));
    expect((await look()).status).toBe('not_found');
  });

  it('an unknown transaction (404 or 400 not found) has no refunds: not_found without listing', async () => {
    reply(() => json(fixture('verify-not-found'), 400), () => json(fixture('verify-not-found'), 404));
    expect(await look()).toEqual({ status: 'not_found' });
    expect(await look()).toEqual({ status: 'not_found' });
    expect(calls).toHaveLength(2);
  });

  it('a 500 or timeout throws a plain error (an outage: the job waits, never re-sends on an unknown answer)', async () => {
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
