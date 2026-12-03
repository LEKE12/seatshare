import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PremblyIdentityProvider } from '@/features/identity/prembly-provider';
import { parseEnv } from '@/lib/env';

const fx = (n: string) => JSON.parse(readFileSync(`tests/fixtures/prembly/${n}.json`, 'utf8'));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Call = { method: string; url: string; headers: Record<string, string>; body: Record<string, unknown> | undefined; signal: unknown };
let calls: Call[];
let handler: () => Response | Promise<Response>;
const selfie = new Uint8Array([1, 2, 3, 250, 251]);
const p = () => new PremblyIdentityProvider({ apiKey: 'k-secret', appId: 'app-secret', baseUrl: 'https://api.prembly.com' });
const nin = () => p().verifyNinWithSelfie({ nin: '12345678901', selfie });
const lic = () => p().verifyDriversLicence({ licenceNumber: 'ABC00000000', dateOfBirth: '1990-07-02' });

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    calls.push({
      method: init.method ?? 'GET', url: String(url),
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined, signal: init.signal,
    });
    return handler();
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('PremblyIdentityProvider.verifyNinWithSelfie', () => {
  it('posts number and base64 image with auth headers, maps the result', async () => {
    handler = () => json(fx('nin-face-success'));
    expect(await nin()).toEqual({
      ok: true, firstName: 'Adaeze', lastName: 'Okafor', dateOfBirth: '1994-03-14', gender: 'female', photoMatchScore: 92.5,
    });
    expect(calls).toHaveLength(1);
    const c = calls[0];
    expect(c.method).toBe('POST');
    expect(c.url).toBe('https://api.prembly.com/identitypass/verification/nin_w_face');
    expect(c.headers['x-api-key']).toBe('k-secret');
    expect(c.headers['app-id']).toBe('app-secret');
    expect(c.headers['content-type']).toBe('application/json');
    expect(c.body).toEqual({ number: '12345678901', image: Buffer.from(selfie).toString('base64') });
    expect(c.signal).toBeInstanceOf(AbortSignal);
  });

  it('maps male gender and ISO dates with numeric confidence', async () => {
    handler = () => json(fx('nin-face-male'));
    expect(await nin()).toMatchObject({ ok: true, gender: 'male', dateOfBirth: '1990-07-02', photoMatchScore: 87 });
  });

  it('maps a status-false not-found reply to not_found (also on HTTP 400/404)', async () => {
    for (const status of [200, 400, 404]) {
      handler = () => json(fx('nin-not-found'), status);
      expect(await nin()).toEqual({ ok: false, reason: 'not_found' });
    }
  });

  it('gives provider_error for a bare/non-JSON 4xx or an unknown detail, not_found only on a positive signal', async () => {
    handler = () => new Response('', { status: 404 });
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => new Response('<html>bad</html>', { status: 400 });
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({ status: false, detail: 'Something odd happened' }, 400);
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({ detail: 'validation error' }, 400);
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({ status: false, detail: 'No record found' }, 400);
    expect(await nin()).toEqual({ ok: false, reason: 'not_found' });
  });

  it('scales a 0-1 confidence fraction, keeps 0-100, rejects out of range', async () => {
    const withConf = (c: unknown) => ({ ...fx('nin-face-success'), face_data: { status: true, confidence: c } });
    handler = () => json(withConf(0.92));
    expect(await nin()).toMatchObject({ ok: true, photoMatchScore: 92 });
    handler = () => json(withConf('92'));
    expect(await nin()).toMatchObject({ ok: true, photoMatchScore: 92 });
    for (const bad of [150, -1, 'high', undefined]) {
      handler = () => json(withConf(bad));
      expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    }
  });

  it('maps a mismatch to selfie_mismatch even as status:false or without nin_data', async () => {
    handler = () => json({ status: false, detail: 'Face not match' }, 400);
    expect(await nin()).toEqual({ ok: false, reason: 'selfie_mismatch' });
    handler = () => json({ status: true, face_data: { status: false, message: 'Face Not Match' } });
    expect(await nin()).toEqual({ ok: false, reason: 'selfie_mismatch' });
  });

  it('maps a face mismatch to selfie_mismatch', async () => {
    handler = () => json(fx('nin-face-mismatch'));
    expect(await nin()).toEqual({ ok: false, reason: 'selfie_mismatch' });
  });

  it('maps account problems (funds, auth) to provider_error, not not_found', async () => {
    handler = () => json(fx('nin-insufficient-funds'), 400);
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({ detail: 'Unauthorized' }, 401);
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
  });

  it('maps 5xx, network errors, timeouts and malformed bodies to provider_error', async () => {
    handler = () => json({ detail: 'boom' }, 500);
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => { throw new Error('ECONNRESET'); };
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => { throw new DOMException('timed out', 'TimeoutError'); };
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => new Response('<html>', { status: 200 });
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({ status: true, nin_data: { firstname: 'A' } });
    expect(await nin()).toEqual({ ok: false, reason: 'provider_error' });
  });

  it('never logs the NIN, selfie, names, keys or body', async () => {
    const spies = (['log', 'warn', 'error', 'info'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    handler = () => json(fx('nin-face-success'), 500);
    await nin();
    handler = () => json(fx('nin-face-success'));
    await nin();
    const out = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of ['12345678901', 'k-secret', 'app-secret', 'Adaeze', 'Okafor', '1994', Buffer.from(selfie).toString('base64')]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('nin_w_face');
    expect(out).toContain('500');
  });
});

describe('PremblyIdentityProvider.verifyDriversLicence', () => {
  it('posts number and dob, maps names, dates and expiry', async () => {
    handler = () => json(fx('licence-success'));
    expect(await lic()).toEqual({ ok: true, firstName: 'Tunde', lastName: 'Bello', dateOfBirth: '1990-07-02', expiryDate: '2029-01-31' });
    const c = calls[0];
    expect(c.method).toBe('POST');
    expect(c.url).toBe('https://api.prembly.com/identitypass/verification/drivers_license');
    expect(c.headers['x-api-key']).toBe('k-secret');
    expect(c.headers['app-id']).toBe('app-secret');
    expect(c.body).toEqual({ number: 'ABC00000000', dob: '1990-07-02' });
    expect(c.signal).toBeInstanceOf(AbortSignal);
  });

  it('accepts DD-MM-YYYY dates', async () => {
    handler = () => json({ status: true, data: { firstName: 'T', lastName: 'B', birthDate: '02-07-1990', expiryDate: '31/01/2029' } });
    expect(await lic()).toMatchObject({ ok: true, dateOfBirth: '1990-07-02', expiryDate: '2029-01-31' });
  });

  it('maps not-found, errors and malformed bodies', async () => {
    handler = () => json(fx('licence-not-found'), 400);
    expect(await lic()).toEqual({ ok: false, reason: 'not_found' });
    handler = () => new Response('', { status: 404 });
    expect(await lic()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({ detail: 'slow down' }, 429);
    expect(await lic()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({}, 503);
    expect(await lic()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => { throw new Error('down'); };
    expect(await lic()).toEqual({ ok: false, reason: 'provider_error' });
    handler = () => json({ status: true, data: { firstName: 'T', lastName: 'B', birthDate: '1990-07-02', expiryDate: 'soon' } });
    expect(await lic()).toEqual({ ok: false, reason: 'provider_error' });
  });
});

describe('env for Prembly', () => {
  const base = {
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's',
    NIN_HASH_SECRET: 'x'.repeat(16), PAYMENT_SECRET_KEY: 'y'.repeat(16),
  };
  it('requires key and app id only when selected, and defaults the base url', () => {
    expect(parseEnv({ ...base }).IDENTITY_PROVIDER).toBe('fake');
    expect(() => parseEnv({ ...base, IDENTITY_PROVIDER: 'prembly' })).toThrow(/PREMBLY_API_KEY, PREMBLY_APP_ID/);
    const e = parseEnv({ ...base, IDENTITY_PROVIDER: 'prembly', PREMBLY_API_KEY: 'k', PREMBLY_APP_ID: 'a' });
    expect(e.PREMBLY_BASE_URL).toBe('https://api.prembly.com');
  });
});
