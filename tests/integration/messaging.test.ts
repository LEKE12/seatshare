import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';

const sendNotification = vi.hoisted(() => vi.fn());
vi.mock('web-push', () => ({ sendNotification }));

import { LiveNotifier } from '@/features/notify/live-notifier';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { notify } from '@/features/notify/notify';
import { handleSmsHook } from '@/features/notify/sms-hook';
import { savePushSubscription } from '@/features/notify/push-subscriptions';
import { raiseEmergency } from '@/features/safety/emergency';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const TERMII = { apiKey: 'TLtermiiTestKey0123456789', senderId: 'SeatShare' };
const VAPID = { publicKey: 'BPublicKeyForTests', privateKey: 'privateKeyForTests', subject: 'mailto:ops@seatshare.ng' };
const HOOK_KEY = Buffer.from('seatshare-hook-key-0123456789abcdef');
const HOOK_SECRET = `v1,whsec_${HOOK_KEY.toString('base64')}`;
const NOW = new Date('2026-12-05T09:00:00Z');
const created: string[] = [];
const live = () => new LiveNotifier(db, { termii: TERMII, vapid: VAPID });

// ---------- fetch stub: local Supabase passes through; Termii answers from `termii`; anything else fails ----------
const realFetch = globalThis.fetch;
const LOCAL_SUPABASE = new URL(process.env.SUPABASE_URL!).origin;
let termiiCalls: Array<{ url: string; body: Record<string, unknown> }>;
let termii: () => Response;

beforeEach(() => {
  termiiCalls = [];
  termii = () => new Response(JSON.stringify({ code: 'ok', message_id: '1', message: 'Successfully Sent' }), { status: 200 });
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({ statusCode: 201, body: '', headers: {} });
  vi.stubGlobal('fetch', vi.fn(async (u: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(u instanceof Request ? u.url : String(u));
    if (url.origin === LOCAL_SUPABASE) return realFetch(u, init);
    expect(url.origin).toBe('https://api.ng.termii.com');
    termiiCalls.push({ url: url.href, body: JSON.parse(String(init.body)) });
    return termii();
  }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const id of created.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
});

async function makeUser(opts: { admin?: boolean } = {}): Promise<{ id: string; phone: string }> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  const { error: e } = await db
    .from('profiles')
    .update({ first_name: 'Ada', last_name: 'Okafor', is_admin: !!opts.admin })
    .eq('id', data.user.id);
  if (e) throw e;
  return { id: data.user.id, phone: `+${phone}` };
}

const subscription = (endpoint = `https://fcm.googleapis.com/fcm/send/${randomUUID()}`) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' },
});

// ---------- SMS hook ----------
function hookRequest(body: unknown, opts: { at?: Date; key?: Buffer; id?: string } = {}) {
  const raw = JSON.stringify(body);
  const id = opts.id ?? `msg_${randomUUID()}`;
  const ts = String(Math.floor((opts.at ?? NOW).getTime() / 1000));
  const sig = createHmac('sha256', opts.key ?? HOOK_KEY).update(`${id}.${ts}.${raw}`).digest('base64');
  return {
    raw,
    headers: new Headers({ 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': `v1,${sig}` }),
  };
}
const hookBody = (phone = '2348012345678', otp = '482913') => ({ user: { id: randomUUID(), phone }, sms: { otp } });
const hookDeps = (mode: 'fake' | 'live' = 'live') => ({ db, mode, secret: HOOK_SECRET, termii: TERMII, now: () => NOW });

describe('POST /api/auth/sms-hook (handleSmsHook)', () => {
  it('a valid signature sends the code through Termii and answers {} with 200', async () => {
    const res = await handleSmsHook(hookDeps(), hookRequest(hookBody()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({});
    expect(termiiCalls).toHaveLength(1);
    expect(termiiCalls[0].url).toBe('https://api.ng.termii.com/api/sms/send');
    expect(termiiCalls[0].body).toMatchObject({
      to: '2348012345678', from: 'SeatShare', sms: 'Your SeatShare code is 482913. It expires in 10 minutes.',
      type: 'plain', channel: 'dnd',
    });
  });

  it('a bad signature is 401 and nothing is sent', async () => {
    const res = await handleSmsHook(hookDeps(), hookRequest(hookBody(), { key: Buffer.from('wrong-key-wrong-key-wrong-key-00') }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { http_code: 401, message: 'Invalid signature' } });
    expect(termiiCalls).toHaveLength(0);
  });

  it('a timestamp older than 5 minutes is 401', async () => {
    const res = await handleSmsHook(hookDeps(), hookRequest(hookBody(), { at: new Date(NOW.getTime() - 6 * 60_000) }));
    expect(res.status).toBe(401);
    expect(termiiCalls).toHaveLength(0);
  });

  it('a Termii failure answers 500 in the hook error shape, without vendor details', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    termii = () => new Response(JSON.stringify({ message: 'Insufficient balance' }), { status: 400 });
    const res = await handleSmsHook(hookDeps(), hookRequest(hookBody()));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { http_code: 500, message: 'Could not send the code' } });
  });

  it('a malformed payload is 400; no hook secret configured is 500', async () => {
    const bad = await handleSmsHook(hookDeps(), hookRequest({ user: {}, sms: { otp: '1' } }));
    expect(bad.status).toBe(400);
    const unset = await handleSmsHook({ ...hookDeps(), secret: undefined }, hookRequest(hookBody()));
    expect(unset.status).toBe(500);
    expect(termiiCalls).toHaveLength(0);
  });

  it('NOTIFIER=fake writes the code to fake_outbox instead of calling Termii', async () => {
    const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
    const res = await handleSmsHook(hookDeps('fake'), hookRequest(hookBody(phone, '000111')));
    expect(res.status).toBe(200);
    expect(termiiCalls).toHaveLength(0);
    const { data } = await db.from('fake_outbox').select('channel, body').eq('to_phone', `+${phone}`);
    expect(data).toEqual([{ channel: 'sms', body: 'Your SeatShare code is 000111. It expires in 10 minutes.' }]);
    await db.from('fake_outbox').delete().eq('to_phone', `+${phone}`);
  });
});

// ---------- push subscriptions ----------
describe('POST /api/push/subscribe (savePushSubscription)', () => {
  it('stores the subscription; a second identical subscribe is an upsert', async () => {
    const u = await makeUser();
    const sub = subscription();
    expect(await savePushSubscription(db, u.id, sub)).toEqual({ status: 200, body: { ok: true } });
    expect(await savePushSubscription(db, u.id, sub)).toEqual({ status: 200, body: { ok: true } });
    const { data } = await db.from('push_subscriptions').select('user_id, endpoint, p256dh, auth').eq('endpoint', sub.endpoint);
    expect(data).toEqual([{ user_id: u.id, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth }]);
  });

  it('the same browser signed in as someone else moves the subscription to them', async () => {
    const a = await makeUser();
    const b = await makeUser();
    const sub = subscription();
    await savePushSubscription(db, a.id, sub);
    await savePushSubscription(db, b.id, sub);
    const { data } = await db.from('push_subscriptions').select('user_id').eq('endpoint', sub.endpoint);
    expect(data).toEqual([{ user_id: b.id }]);
  });

  it('accepts the real push services, Chrome jmt17.google.com included', async () => {
    const u = await makeUser();
    for (const host of ['fcm.googleapis.com', 'jmt17.google.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'wns2-par02p.notify.windows.com']) {
      const r = await savePushSubscription(db, u.id, subscription(`https://${host}/send/${randomUUID()}`));
      expect([host, r]).toEqual([host, { status: 200, body: { ok: true } }]);
    }
    expect((await savePushSubscription(db, u.id, subscription(`https://fcm.googleapis.com:443/x/${randomUUID()}`))).status).toBe(200);
    const { data } = await db.from('push_subscriptions').select('id').eq('user_id', u.id);
    expect(data).toHaveLength(6);
  });

  it('rejects signed-out callers, malformed bodies and endpoints that could reach internal hosts, with a message the card shows', async () => {
    const u = await makeUser();
    expect(await savePushSubscription(db, null, subscription())).toEqual({ status: 401, body: { error: 'Sign in again to turn on alerts.' } });
    expect(await savePushSubscription(db, u.id, { endpoint: 'https://fcm.googleapis.com/x' })).toEqual({
      status: 400, body: { error: "Couldn't turn on alerts. Try again." },
    });
    expect((await savePushSubscription(db, u.id, 'nope')).status).toBe(400);
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://10.0.0.5/x',
      'https://localhost/x',
      'https://metadata.internal/x',
      'https://printer.local/x',
      'https://app.localhost/x',
      'https://intranet/x',
      'https://user:pass@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8080/x',
      'https://2130706433/x',
      `https://fcm.googleapis.com/${'a'.repeat(1024)}`,
    ]) {
      expect([endpoint.slice(0, 40), (await savePushSubscription(db, u.id, subscription(endpoint))).status]).toEqual([endpoint.slice(0, 40), 400]);
    }
    const { data } = await db.from('push_subscriptions').select('id').eq('user_id', u.id);
    expect(data).toEqual([]);
  });
});

// ---------- LiveNotifier ----------
describe('LiveNotifier', () => {
  it('pushes to every subscription of the user, with title, body and url', async () => {
    const u = await makeUser();
    const s1 = subscription();
    const s2 = subscription(`https://updates.push.services.mozilla.com/wpush/v2/${randomUUID()}`);
    await savePushSubscription(db, u.id, s1);
    await savePushSubscription(db, u.id, s2);
    await live().push(u.id, 'Ride confirmed', 'See you at 7', '/bookings/1');
    expect(sendNotification).toHaveBeenCalledTimes(2);
    expect(sendNotification.mock.calls.map((c) => c[0].endpoint).sort()).toEqual([s1.endpoint, s2.endpoint].sort());
    expect(JSON.parse(sendNotification.mock.calls[0][1])).toEqual({ title: 'Ride confirmed', body: 'See you at 7', url: '/bookings/1' });
  });

  it('a 410 from the push service deletes that subscription and keeps the others', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const u = await makeUser();
    const gone = subscription();
    const kept = subscription();
    await savePushSubscription(db, u.id, gone);
    await savePushSubscription(db, u.id, kept);
    sendNotification.mockImplementation(async (s: { endpoint: string }) => {
      if (s.endpoint === gone.endpoint) throw Object.assign(new Error('gone'), { statusCode: 410 });
      return { statusCode: 201, body: '', headers: {} };
    });
    await expect(live().push(u.id, 't', 'b')).resolves.toBeUndefined();
    const { data } = await db.from('push_subscriptions').select('endpoint').eq('user_id', u.id);
    expect(data).toEqual([{ endpoint: kept.endpoint }]);
  });

  it('a 500 from the push service keeps the subscription and does not throw', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const u = await makeUser();
    const sub = subscription();
    await savePushSubscription(db, u.id, sub);
    sendNotification.mockRejectedValue(Object.assign(new Error('server'), { statusCode: 500 }));
    await expect(live().push(u.id, 't', 'b')).resolves.toBeUndefined();
    const { data } = await db.from('push_subscriptions').select('endpoint').eq('user_id', u.id);
    expect(data).toHaveLength(1);
  });

  it('sms goes through Termii; a failure is logged, swallowed and reported as not sent', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await live().sms('+2348012345678', 'Hello')).toBe(true);
    expect(termiiCalls[0].body).toMatchObject({ to: '2348012345678', sms: 'Hello' });
    termii = () => { throw new TypeError('fetch failed'); };
    await expect(live().sms('+2348012345678', 'Hello')).resolves.toBe(false);
    expect(error.mock.calls.map((c) => c.join(' ')).join('\n')).toMatch(/sms not sent/);
  });

  it('through notify() the in-app row is written once, exactly as with the fake notifier', async () => {
    const u = await makeUser();
    await notify({ db, notifier: live() }, u.id, { kind: 'reminder', title: 'Trip soon', body: 'Leave in 30 min', url: '/trips' });
    const { data } = await db.from('notifications').select('kind, title, body, url').eq('user_id', u.id);
    expect(data).toEqual([{ kind: 'reminder', title: 'Trip soon', body: 'Leave in 30 min', url: '/trips' }]);
    const { data: out } = await db.from('fake_outbox').select('id').eq('to_user', u.id);
    expect(out).toEqual([]);
  });

  it('anonymising a user removes their push subscriptions', async () => {
    const u = await makeUser();
    await savePushSubscription(db, u.id, subscription());
    const { error } = await db.rpc('anonymise_user', { p_user: u.id, p_now: NOW.toISOString() });
    expect(error).toBeNull();
    const { data } = await db.from('push_subscriptions').select('id').eq('user_id', u.id);
    expect(data).toEqual([]);
  });
});

// ---------- Review Focus 3: Termii down while an emergency fires ----------
describe('emergency with SMS down', () => {
  it('still records the alert, pushes and writes the in-app alert to admins, and logs the SMS failures', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    termii = () => new Response(JSON.stringify({ message: 'down' }), { status: 503 });
    const user = await makeUser();
    const admin = await makeUser({ admin: true });
    await db.from('emergency_contacts').insert([
      { user_id: user.id, name: 'Mum', phone: '+2348031110001' },
      { user_id: user.id, name: 'Dad', phone: '+2348031110002' },
    ]);
    const adminSub = subscription();
    await savePushSubscription(db, admin.id, adminSub);

    const r = await raiseEmergency({ db, notifier: live(), appUrl: 'http://localhost:3000', now: () => NOW }, user.id, {});

    expect(r).toEqual({ ok: true, contactsAlerted: 0 });
    const { data: alerts } = await db.from('emergency_alerts').select('status').eq('user_id', user.id);
    expect(alerts).toEqual([{ status: 'open' }]);
    const { data: n } = await db.from('notifications').select('kind').eq('user_id', admin.id);
    expect(n).toEqual([{ kind: 'emergency' }]);
    const pushedTo = sendNotification.mock.calls.map((c) => c[0].endpoint);
    expect(pushedTo).toContain(adminSub.endpoint);
    // Two contact SMS and the admin SMS were all attempted, failed, and were logged.
    expect(termiiCalls.map((c) => c.body.to)).toEqual(expect.arrayContaining(['2348031110001', '2348031110002', admin.phone.slice(1)]));
    expect(error.mock.calls.filter((c) => /sms not sent/.test(c.join(' '))).length).toBeGreaterThanOrEqual(3);
  });
});
