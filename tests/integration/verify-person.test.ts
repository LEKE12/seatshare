import { randomInt } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeIdentityProvider } from '@/features/identity/fake-provider';
import { hashNin } from '@/features/identity/nin';
import { recordConsent, verifyPerson } from '@/features/identity/verify-person';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const provider = new FakeIdentityProvider();
const SECRET = 'test-secret-test-secret-1234';
const selfie = new Uint8Array(20_000).fill(7);
selfie.set([0xff, 0xd8, 0xff, 0xe0]);
const created: string[] = [];

async function makeUser(): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  return data.user.id;
}

const run = (userId: string, nin: string, extra: { now?: () => Date; selfie?: Uint8Array } = {}) =>
  verifyPerson(
    { db, provider, ninSecret: SECRET, now: extra.now },
    { userId, nin, selfie: extra.selfie ?? selfie, selfieContentType: 'image/jpeg' },
  );

const attempts = async (userId: string, result?: string) => {
  let q = db.from('verification_attempts').select('*').eq('user_id', userId);
  if (result) q = q.eq('result', result as 'error');
  return (await q).data ?? [];
};

describe('verifyPerson', () => {
  let u1: string;
  beforeEach(async () => {
    u1 = await makeUser();
  });
  afterEach(async () => {
    for (const id of created.splice(0)) {
      await db.storage.from('avatars').remove([`${id}/profile.jpg`, `${id}/profile.png`]);
      await db.from('verification_attempts').delete().eq('user_id', id);
      await db.auth.admin.deleteUser(id);
    }
  });

  it('verifies Adaeze and stores names from NIN, not input', async () => {
    await recordConsent(db, u1);
    expect(await run(u1, '12345678901')).toEqual({ status: 'verified' });
    const { data: p } = await db.from('profiles').select('*').eq('id', u1).single();
    expect(p).toMatchObject({
      first_name: 'Adaeze', last_name: 'Okafor', gender: 'female', date_of_birth: '1994-03-12',
      nin_last4: '8901', verification_status: 'verified', consent_version: 'v1-2026-12',
    });
    expect(p!.nin_hash).toBeTruthy();
    expect(p!.nin_hash).not.toBe('12345678901');
    expect(p!.photo_path).toBe(`${u1}/profile.jpg`);
    expect(p!.verified_at).toBeTruthy();
    expect(await attempts(u1, 'passed')).toHaveLength(1);
  });

  it('requires consent first', async () => {
    expect(await run(u1, '12345678901')).toEqual({ status: 'retry', message: 'Please accept the privacy notice first.' });
    expect(await attempts(u1)).toHaveLength(0);
  });

  it('is idempotent when already verified', async () => {
    await recordConsent(db, u1);
    await run(u1, '12345678901');
    expect(await run(u1, '99999999999')).toEqual({ status: 'verified' });
    expect(await attempts(u1)).toHaveLength(1);
  });

  it('rejects duplicate NIN on second account', async () => {
    const u2 = await makeUser();
    await recordConsent(db, u1);
    await recordConsent(db, u2);
    await run(u1, '12345678901');
    expect(await run(u2, '12345678901')).toEqual({ status: 'rejected', message: 'This NIN is already linked to another account.' });
    const { data } = await db.from('profiles').select('verification_status').eq('id', u2).single();
    expect(data!.verification_status).toBe('unverified');
    expect((await attempts(u2, 'failed'))[0].reason).toBe('duplicate_nin');
  });

  it('does not reveal a NIN is taken unless the provider matched the face (provider is called first)', async () => {
    const u2 = await makeUser();
    await recordConsent(db, u1);
    await recordConsent(db, u2);
    await run(u1, '12345678901');
    let calls = 0;
    const wrongFace = { ...provider, name: 'fake', verifyDriversLicence: provider.verifyDriversLicence.bind(provider),
      verifyNinWithSelfie: async () => { calls += 1; return { ok: false, reason: 'selfie_mismatch' } as const; } };
    const out = await verifyPerson({ db, provider: wrongFace, ninSecret: SECRET }, { userId: u2, nin: '12345678901', selfie });
    expect(calls).toBe(1);
    expect(out).toEqual({ status: 'rejected', message: "Your selfie didn't match your NIN photo." });
    expect((await attempts(u2, 'failed'))[0].reason).toBe('selfie_mismatch');
  });

  it('provider error is retry and not counted', async () => {
    await recordConsent(db, u1);
    for (let i = 0; i < 6; i++) {
      expect(await run(u1, '99999999999')).toEqual({ status: 'retry', message: "We couldn't reach the ID service, please try again." });
    }
    expect(await attempts(u1, 'error')).toHaveLength(6);
    expect(await run(u1, '12345678901')).toEqual({ status: 'verified' });
  });

  it('caps failures at 5 per 24h', async () => {
    await recordConsent(db, u1);
    for (let i = 0; i < 5; i++) {
      expect(await run(u1, '00000000000')).toEqual({ status: 'rejected', message: "We couldn't find that NIN." });
    }
    expect(await run(u1, '12345678901')).toEqual({ status: 'rejected', message: 'Too many attempts. Try again in 24 hours.' });
    expect(await attempts(u1)).toHaveLength(5);
    expect(await run(u1, '12345678901', { now: () => new Date(Date.now() + 25 * 3600_000) })).toEqual({ status: 'verified' });
  });

  it('rejects under-18', async () => {
    await recordConsent(db, u1);
    expect(await run(u1, '12345678903')).toEqual({ status: 'rejected', message: 'You must be 18 or older to use SeatShare.' });
    expect((await attempts(u1, 'failed'))[0].reason).toBe('under_18');
  });

  it('rejects selfie mismatch', async () => {
    await recordConsent(db, u1);
    expect(await run(u1, '11111111111')).toEqual({ status: 'rejected', message: "Your selfie didn't match your NIN photo." });
  });

  it('rejects tiny selfie and bad NIN format', async () => {
    await recordConsent(db, u1);
    expect(await run(u1, '12345678901', { selfie: new Uint8Array(100) })).toEqual({ status: 'retry', message: 'Please take a clear selfie.' });
    expect(await run(u1, '123')).toEqual({ status: 'retry', message: 'NIN must be 11 digits.' });
    expect(await attempts(u1)).toHaveLength(0);
  });

  it('rejects selfie over 2 MiB before calling the provider', async () => {
    await recordConsent(db, u1);
    let calls = 0;
    const counting = { ...provider, name: 'fake', verifyDriversLicence: provider.verifyDriversLicence.bind(provider),
      verifyNinWithSelfie: async (i: { nin: string; selfie: Uint8Array }) => { calls += 1; return provider.verifyNinWithSelfie(i); } };
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff, 0xe0]);
    const out = await verifyPerson(
      { db, provider: counting, ninSecret: SECRET },
      { userId: u1, nin: '12345678901', selfie: big, selfieContentType: 'image/jpeg' },
    );
    expect(out).toEqual({ status: 'retry', message: 'Please take a clear selfie.' });
    expect(calls).toBe(0);
    expect(await attempts(u1)).toHaveLength(0);
  });

  it('ignores the declared content type: non-image bytes are rejected without provider call or upload', async () => {
    await recordConsent(db, u1);
    let called = false;
    const spy = { ...provider, name: 'fake', verifyDriversLicence: provider.verifyDriversLicence.bind(provider),
      verifyNinWithSelfie: async () => { called = true; return provider.verifyNinWithSelfie({ nin: '12345678901', selfie }); } };
    const out = await verifyPerson(
      { db, provider: spy, ninSecret: SECRET },
      { userId: u1, nin: '12345678901', selfie: new Uint8Array(20_000).fill(65), selfieContentType: 'image/jpeg' },
    );
    expect(out).toEqual({ status: 'retry', message: 'Please take a clear selfie.' });
    expect(called).toBe(false);
    expect(await attempts(u1)).toHaveLength(0);
    const { data: files } = await db.storage.from('avatars').list(u1);
    expect(files ?? []).toHaveLength(0);
  });

  it('removes the uploaded selfie when the save loses a duplicate-NIN race', async () => {
    const u2 = await makeUser();
    await recordConsent(db, u1);
    const racing = { ...provider, name: 'fake', verifyDriversLicence: provider.verifyDriversLicence.bind(provider),
      verifyNinWithSelfie: async (i: { nin: string; selfie: Uint8Array }) => {
        // another account claims this NIN after the provider match, before the save
        await db.from('profiles').update({ nin_hash: hashNin(i.nin, SECRET) }).eq('id', u2);
        return provider.verifyNinWithSelfie(i);
      } };
    const out = await verifyPerson({ db, provider: racing, ninSecret: SECRET }, { userId: u1, nin: '12345678901', selfie });
    expect(out).toEqual({ status: 'rejected', message: 'This NIN is already linked to another account.' });
    expect((await attempts(u1, 'failed'))[0].reason).toBe('duplicate_nin');
    const { data: files } = await db.storage.from('avatars').list(u1);
    expect(files ?? []).toHaveLength(0);
    const { data: p } = await db.from('profiles').select('verification_status').eq('id', u1).single();
    expect(p!.verification_status).toBe('unverified');
  });
});
