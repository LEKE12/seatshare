import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendNotification = vi.hoisted(() => vi.fn());
vi.mock('web-push', () => ({ sendNotification }));

import { sendTermiiSms, termiiNumber } from '@/features/notify/termii';
import { ResendMailer } from '@/features/notify/resend-mailer';
import { sendWebPush } from '@/features/notify/web-push';
import { verifyStandardWebhook } from '@/features/notify/sms-hook';
import { parseEnv } from '@/lib/env';

const TERMII = { apiKey: 'TLtermiiTestKey0123456789', senderId: 'SeatShare' };
const RESEND = { apiKey: 're_test_0123456789abcdef', from: 'SeatShare <hello@seatshare.ng>' };
const VAPID = { publicKey: 'BPublicKeyForTests', privateKey: 'privateKeyForTests', subject: 'mailto:ops@seatshare.ng' };

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown; signal: unknown };
let calls: Call[];
let replies: Array<() => Response | Promise<Response>>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const reply = (...r: Array<() => Response | Promise<Response>>) => replies.push(...r);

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
  sendNotification.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sendTermiiSms', () => {
  it('posts the documented body, with + stripped from the number', async () => {
    reply(() => json({ code: 'ok', message_id: '9122821270554876574', message: 'Successfully Sent', balance: 9, user: 'Ada' }));
    expect(await sendTermiiSms('+2348012345678', 'Hello', TERMII)).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('https://api.ng.termii.com/api/sms/send');
    expect(calls[0].headers['content-type']).toBe('application/json');
    expect(calls[0].signal).toBeInstanceOf(AbortSignal);
    expect(calls[0].body).toEqual({
      api_key: TERMII.apiKey, to: '2348012345678', from: 'SeatShare', sms: 'Hello', type: 'plain', channel: 'dnd',
    });
  });

  it('normalises local and international numbers to 234…', () => {
    expect(termiiNumber('+2348012345678')).toBe('2348012345678');
    expect(termiiNumber('2348012345678')).toBe('2348012345678');
    expect(termiiNumber('08012345678')).toBe('2348012345678');
    expect(termiiNumber('+234 801 234 5678')).toBe('2348012345678');
  });

  it('maps a 5xx, a 4xx, a malformed body and a network error to ok: false, logging status and endpoint only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    reply(
      () => json({ message: 'down' }, 503),
      () => json({ message: 'Invalid sender id' }, 400),
      () => new Response('<html>oops</html>', { status: 200 }),
      () => { throw new TypeError('fetch failed'); },
    );
    for (let i = 0; i < 4; i++) expect(await sendTermiiSms('+2348012345678', 'Hi', TERMII)).toEqual({ ok: false });
    const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('HTTP 503');
    expect(logged).toContain('HTTP 400');
    expect(logged).toContain('/api/sms/send');
    expect(logged).not.toContain(TERMII.apiKey);
    expect(logged).not.toContain('2348012345678');
  });

  it('without config it sends nothing and reports failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await sendTermiiSms('+2348012345678', 'Hi', { apiKey: '', senderId: '' })).toEqual({ ok: false });
    expect(calls).toHaveLength(0);
  });
});

describe('ResendMailer', () => {
  it('posts from/to/subject/text with the bearer key', async () => {
    reply(() => json({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }));
    await new ResendMailer(RESEND).send('ada@acme.ng', 'Your code', 'Your code is 123456.');
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect(calls[0].headers.authorization).toBe(`Bearer ${RESEND.apiKey}`);
    expect(calls[0].headers['content-type']).toBe('application/json');
    expect(calls[0].signal).toBeInstanceOf(AbortSignal);
    expect(calls[0].body).toEqual({ from: RESEND.from, to: 'ada@acme.ng', subject: 'Your code', text: 'Your code is 123456.' });
  });

  it('a failure throws a plain error (callers map it to their generic message) without vendor details', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    reply(
      () => json({ statusCode: 422, message: 'Invalid `to` field', name: 'validation_error' }, 422),
      () => json({ message: 'down' }, 500),
      () => { throw new TypeError('fetch failed'); },
      () => new Response('not json', { status: 200 }),
    );
    for (let i = 0; i < 4; i++) {
      const err = await new ResendMailer(RESEND).send('ada@acme.ng', 's', 't').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toBe('email not sent');
    }
    const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('HTTP 422');
    expect(logged).toContain('/emails');
    expect(logged).not.toContain(RESEND.apiKey);
    expect(logged).not.toContain('Invalid `to` field');
  });
});

describe('sendWebPush', () => {
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', p256dh: 'p256', auth: 'authsecret' };

  it('sends the title, body and url with our VAPID details and a 15 s timeout', async () => {
    sendNotification.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    expect(await sendWebPush(sub, { title: 'Ride confirmed', body: 'See you at 7', url: '/bookings/1' }, VAPID)).toEqual({ ok: true });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    const [s, payload, opts] = sendNotification.mock.calls[0];
    expect(s).toEqual({ endpoint: sub.endpoint, keys: { p256dh: 'p256', auth: 'authsecret' } });
    expect(JSON.parse(payload)).toEqual({ title: 'Ride confirmed', body: 'See you at 7', url: '/bookings/1' });
    expect(opts).toMatchObject({ vapidDetails: VAPID, timeout: 15000 });
  });

  it('410 and 404 mean the subscription is gone; other errors are a plain failure; nothing throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const webPushError = (statusCode: number) => Object.assign(new Error('Received unexpected response code'), { statusCode, body: 'secret-ish' });
    sendNotification
      .mockRejectedValueOnce(webPushError(410))
      .mockRejectedValueOnce(webPushError(404))
      .mockRejectedValueOnce(webPushError(500))
      .mockRejectedValueOnce(new Error('socket hang up'));
    expect(await sendWebPush(sub, { title: 't', body: 'b' }, VAPID)).toEqual({ ok: false, gone: true, status: 410 });
    expect(await sendWebPush(sub, { title: 't', body: 'b' }, VAPID)).toEqual({ ok: false, gone: true, status: 404 });
    expect(await sendWebPush(sub, { title: 't', body: 'b' }, VAPID)).toEqual({ ok: false, gone: false, status: 500 });
    expect(await sendWebPush(sub, { title: 't', body: 'b' }, VAPID)).toEqual({ ok: false, gone: false, status: null });
    const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('HTTP 500');
    expect(logged).toContain('fcm.googleapis.com');
    expect(logged).not.toContain('abc123');
  });
});

describe('verifyStandardWebhook', () => {
  const key = Buffer.from('0123456789abcdef0123456789abcdef');
  const secret = `v1,whsec_${key.toString('base64')}`;
  const body = '{"user":{"phone":"2348012345678"},"sms":{"otp":"123456"}}';
  const now = new Date('2026-12-05T09:00:00Z');
  const ts = String(Math.floor(now.getTime() / 1000));
  const sign = (id: string, t: string, b: string, k = key) => createHmac('sha256', k).update(`${id}.${t}.${b}`).digest('base64');

  it('accepts a valid signature, also among several space-separated entries', () => {
    const sig = sign('msg_1', ts, body);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: ts, signature: `v1,${sig}` }, body, now)).toBe(true);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: ts, signature: `v1,AAAA v1,${sig}` }, body, now)).toBe(true);
  });

  it('rejects a wrong key, a changed body, a changed id, missing headers and a wrong version', () => {
    const sig = sign('msg_1', ts, body);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: ts, signature: `v1,${sign('msg_1', ts, body, Buffer.from('x'.repeat(32)))}` }, body, now)).toBe(false);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: ts, signature: `v1,${sig}` }, body.replace('123456', '654321'), now)).toBe(false);
    expect(verifyStandardWebhook(secret, { id: 'msg_2', timestamp: ts, signature: `v1,${sig}` }, body, now)).toBe(false);
    expect(verifyStandardWebhook(secret, { id: null, timestamp: ts, signature: `v1,${sig}` }, body, now)).toBe(false);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: ts, signature: null }, body, now)).toBe(false);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: ts, signature: `v2,${sig}` }, body, now)).toBe(false);
    expect(verifyStandardWebhook('not-a-secret', { id: 'msg_1', timestamp: ts, signature: `v1,${sig}` }, body, now)).toBe(false);
  });

  it('rejects a timestamp more than 5 minutes away, either side', () => {
    for (const offset of [-301, 301]) {
      const t = String(Number(ts) + offset);
      expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: t, signature: `v1,${sign('msg_1', t, body)}` }, body, now)).toBe(false);
    }
    const t = String(Number(ts) - 299);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: t, signature: `v1,${sign('msg_1', t, body)}` }, body, now)).toBe(true);
    expect(verifyStandardWebhook(secret, { id: 'msg_1', timestamp: 'abc', signature: `v1,${sign('msg_1', 'abc', body)}` }, body, now)).toBe(false);
  });
});

describe('env: messaging providers', () => {
  const base = {
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    NIN_HASH_SECRET: 'x'.repeat(16),
    PAYMENT_SECRET_KEY: 'y'.repeat(16),
  };
  const hook = `v1,whsec_${Buffer.from('k'.repeat(32)).toString('base64')}`;
  const live = {
    NOTIFIER: 'live', TERMII_API_KEY: 'TLkey', TERMII_SENDER_ID: 'SeatShare',
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: 'BPub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:ops@seatshare.ng',
    SUPABASE_SMS_HOOK_SECRET: hook,
  };

  it('defaults stay fake and need no messaging keys', () => {
    const e = parseEnv(base);
    expect(e.NOTIFIER).toBe('fake');
    expect(e.MAILER).toBe('fake');
  });

  it('NOTIFIER=live requires each Termii, VAPID and hook variable, naming it', () => {
    expect(parseEnv({ ...base, ...live }).NOTIFIER).toBe('live');
    for (const k of ['TERMII_API_KEY', 'TERMII_SENDER_ID', 'NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'SUPABASE_SMS_HOOK_SECRET']) {
      expect(() => parseEnv({ ...base, ...live, [k]: undefined })).toThrow(new RegExp(k));
    }
    expect(() => parseEnv({ ...base, ...live, VAPID_SUBJECT: 'ops@seatshare.ng' })).toThrow(/VAPID_SUBJECT/);
    expect(() => parseEnv({ ...base, ...live, SUPABASE_SMS_HOOK_SECRET: 'whsec_abc' })).toThrow(/SUPABASE_SMS_HOOK_SECRET/);
  });

  it('MAILER=resend requires RESEND_API_KEY and MAIL_FROM, naming each', () => {
    const resend = { MAILER: 'resend', RESEND_API_KEY: 're_key', MAIL_FROM: 'SeatShare <hello@seatshare.ng>' };
    expect(parseEnv({ ...base, ...resend }).MAILER).toBe('resend');
    expect(() => parseEnv({ ...base, ...resend, RESEND_API_KEY: undefined })).toThrow(/RESEND_API_KEY/);
    expect(() => parseEnv({ ...base, ...resend, MAIL_FROM: undefined })).toThrow(/MAIL_FROM/);
  });

  it('production accepts live and resend', () => {
    const prod = {
      ...base, ...live, MAILER: 'resend', RESEND_API_KEY: 're_key', MAIL_FROM: 'hello@seatshare.ng',
      APP_ENV: 'production', CRON_SECRET: 'c'.repeat(32), IDENTITY_PROVIDER: 'fake',
    };
    const err = (() => { try { parseEnv(prod); } catch (e) { return (e as Error).message; } return ''; })();
    expect(err).toMatch(/fake providers/);
    expect(err).not.toMatch(/NOTIFIER|MAILER/);
  });
});
