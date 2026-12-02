import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeIdentityProvider } from '@/features/identity/fake-provider';
import { getBankResolver } from '@/features/driver/bank-resolver';
import {
  getApplication, saveBankAccount, saveDocument, saveLicence, saveVehicle, submitApplication,
} from '@/features/driver/application';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const deps = { db, provider: new FakeIdentityProvider(), banks: getBankResolver(), now: () => new Date('2026-12-02T10:00:00Z') };
const created: string[] = [];

const jpeg = new Uint8Array(2000).fill(1);
jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
const pdf = new Uint8Array(2000).fill(2);
pdf.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
const img = { bytes: jpeg, contentType: 'image/jpeg' };

const TUNDE = { first: 'Tunde', last: 'Bakare', dob: '1988-07-30', gender: 'male' as const };
const ADAEZE = { first: 'Adaeze', last: 'Okafor', dob: '1994-03-12', gender: 'female' as const };

async function makeUser(p?: typeof TUNDE | typeof ADAEZE): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  if (p) {
    const { error: e } = await db.from('profiles').update({
      first_name: p.first, last_name: p.last, date_of_birth: p.dob, gender: p.gender, verification_status: 'verified',
    }).eq('id', data.user.id);
    if (e) throw e;
  }
  return data.user.id;
}

const vehicle = (plate = 'ABC123DE') => ({ plate, make: 'Toyota', model: 'Corolla', colour: 'Silver', year: 2018, seats: 4 });
const KINDS = ['vehicle_front', 'vehicle_back', 'vehicle_interior', 'vehicle_papers', 'insurance'] as const;

afterEach(async () => {
  for (const id of created.splice(0)) {
    const { data: files } = await db.storage.from('driver-docs').list(id);
    if (files?.length) await db.storage.from('driver-docs').remove(files.map((f) => `${id}/${f.name}`));
    await db.from('verification_attempts').delete().eq('user_id', id);
    await db.from('driver_applications').delete().eq('user_id', id); // cascades documents
    await db.auth.admin.deleteUser(id);
  }
});

async function completeAll(u: string, skip?: (typeof KINDS)[number]) {
  expect(await saveLicence(deps, u, { licenceNumber: 'ABC12345678' })).toEqual({ ok: true });
  expect(await saveVehicle(deps, u, vehicle())).toEqual({ ok: true });
  for (const k of KINDS) if (k !== skip) expect(await saveDocument(deps, u, k, img)).toEqual({ ok: true });
  expect(await saveBankAccount(deps, u, { bankCode: '058', accountNumber: '0234567890' })).toEqual({ ok: true });
}

describe('driver application', () => {
  it('requires a verified identity', async () => {
    const u = await makeUser();
    const msg = { ok: false, message: 'Please verify your identity first.' };
    expect(await saveLicence(deps, u, { licenceNumber: 'ABC12345678' })).toEqual(msg);
    expect(await saveVehicle(deps, u, vehicle())).toEqual(msg);
    expect(await submitApplication(deps, u)).toEqual(msg);
    expect(await getApplication(db, u)).toBeNull();
  });

  it('happy path ends submitted', async () => {
    const u = await makeUser(TUNDE);
    await completeAll(u);
    expect(await submitApplication(deps, u)).toEqual({ ok: true });
    const app = await getApplication(db, u);
    expect(app).toMatchObject({ status: 'submitted', plate: 'ABC123DE', bankAccountName: 'BAKARE TUNDE' });
    expect(app!.submittedAt).toBeTruthy();
    expect(app!.documents).toHaveLength(5);
    const { data } = await db.from('verification_attempts').select('kind, result').eq('user_id', u);
    expect(data).toEqual(expect.arrayContaining([
      { kind: 'drivers_licence', result: 'passed' }, { kind: 'bank_account', result: 'passed' },
    ]));
  });

  it('rejects an expired licence', async () => {
    const u = await makeUser(TUNDE);
    expect(await saveLicence(deps, u, { licenceNumber: 'EXP12345678' })).toEqual({ ok: false, message: 'Your licence has expired.' });
  });

  it('rejects a licence in someone else name', async () => {
    const u = await makeUser(ADAEZE);
    expect(await saveLicence(deps, u, { licenceNumber: 'NAM12345678' })).toEqual({ ok: false, message: 'This licence is not in your name.' });
  });

  it('rejects a licence whose DOB does not match', async () => {
    const u = await makeUser(ADAEZE);
    expect(await saveLicence(deps, u, { licenceNumber: 'ABC12345678' })).toEqual({ ok: false, message: "We couldn't verify that licence." });
    const { data } = await db.from('verification_attempts').select('result').eq('user_id', u);
    expect(data).toEqual([{ result: 'failed' }]);
  });

  it('reports provider errors and logs them', async () => {
    const u = await makeUser(TUNDE);
    expect(await saveLicence(deps, u, { licenceNumber: 'ERR12345678' })).toEqual({
      ok: false, message: "We couldn't reach the ID service, please try again.",
    });
    const { data } = await db.from('verification_attempts').select('result').eq('user_id', u);
    expect(data).toEqual([{ result: 'error' }]);
  });

  it('rejects a bank account in another name', async () => {
    const u = await makeUser(TUNDE);
    expect(await saveBankAccount(deps, u, { bankCode: '058', accountNumber: '0345678901' })).toEqual({
      ok: false, message: 'The account must be in your own name.',
    });
    expect(await saveBankAccount(deps, u, { bankCode: '000', accountNumber: '0234567890' })).toMatchObject({ ok: false });
    expect(await saveBankAccount(deps, u, { bankCode: '058', accountNumber: '0000000000' })).toEqual({
      ok: false, message: "We couldn't find that account.",
    });
  });

  it('rejects a duplicate plate on another driver', async () => {
    const a = await makeUser(TUNDE);
    const b = await makeUser(ADAEZE);
    expect(await saveVehicle(deps, a, vehicle())).toEqual({ ok: true });
    expect(await saveVehicle(deps, b, vehicle('abc 123 de'))).toEqual({ ok: false, message: 'This vehicle is already registered.' });
    expect(await saveVehicle(deps, a, vehicle())).toEqual({ ok: true }); // own plate again is fine
  });

  it('lists missing items on submit', async () => {
    const u = await makeUser(TUNDE);
    await completeAll(u, 'insurance');
    expect(await submitApplication(deps, u)).toEqual({ ok: false, message: 'Still needed: insurance' });
    const u2 = await makeUser(ADAEZE);
    expect((await submitApplication(deps, u2)).ok).toBe(false);
    expect(await submitApplication(deps, u2)).toMatchObject({ message: expect.stringContaining('licence, vehicle') });
  });

  it('locks editing after submit and reopens a rejected application', async () => {
    const u = await makeUser(TUNDE);
    await completeAll(u);
    await submitApplication(deps, u);
    const msg = { ok: false, message: 'Your application is under review.' };
    expect(await saveVehicle(deps, u, vehicle('XYZ987AB'))).toEqual(msg);
    expect(await saveDocument(deps, u, 'insurance', img)).toEqual(msg);
    expect(await submitApplication(deps, u)).toEqual(msg);

    await db.from('driver_applications').update({ status: 'rejected', rejection_reason: 'Blurry' }).eq('user_id', u);
    expect(await saveVehicle(deps, u, vehicle('XYZ987AB'))).toEqual({ ok: true });
    expect(await getApplication(db, u)).toMatchObject({ status: 'draft', plate: 'XYZ987AB' });

    await db.from('driver_applications').update({ status: 'approved' }).eq('user_id', u);
    expect(await saveVehicle(deps, u, vehicle())).toEqual({ ok: false, message: 'Your application has already been approved.' });
  });

  it('validates documents by sniffed type and size', async () => {
    const u = await makeUser(TUNDE);
    expect((await saveDocument(deps, u, 'vehicle_front', { bytes: pdf, contentType: 'image/jpeg' })).ok).toBe(false);
    expect(await saveDocument(deps, u, 'vehicle_front', { bytes: pdf, contentType: 'application/pdf' })).toEqual({
      ok: false, message: 'Please upload a JPG, PNG or WebP photo.',
    });
    expect(await saveDocument(deps, u, 'insurance', { bytes: pdf, contentType: 'image/png' })).toEqual({ ok: true });
    const junk = new Uint8Array(500).fill(9);
    expect((await saveDocument(deps, u, 'insurance', { bytes: junk, contentType: 'image/jpeg' })).ok).toBe(false);
    const big = new Uint8Array(8 * 1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect(await saveDocument(deps, u, 'vehicle_back', { bytes: big, contentType: 'image/jpeg' })).toEqual({
      ok: false, message: 'That file is too large (max 8 MB).',
    });
  });

  it('caps PDFs at 4 MB', async () => {
    const u = await makeUser(TUNDE);
    const bigPdf = new Uint8Array(4 * 1024 * 1024 + 1);
    bigPdf.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    expect(await saveDocument(deps, u, 'insurance', { bytes: bigPdf, contentType: 'application/pdf' })).toEqual({
      ok: false, message: 'That file is too large (max 4 MB).',
    });
  });

  it('replaces a document and removes the old object', async () => {
    const u = await makeUser(TUNDE);
    await saveDocument(deps, u, 'vehicle_front', img);
    const first = (await getApplication(db, u))!.documents[0].storagePath;
    expect(first).toMatch(new RegExp(`^${u}/vehicle_front-[0-9a-f-]{36}\\.jpg$`));
    await saveDocument(deps, u, 'vehicle_front', img);
    const app = (await getApplication(db, u))!;
    expect(app.documents).toHaveLength(1);
    expect(app.documents[0].storagePath).not.toBe(first);
    const { data: files } = await db.storage.from('driver-docs').list(u);
    expect(files).toHaveLength(1);
  });

  it('caps failed licence lookups at 5 per rolling 24h', async () => {
    const u = await makeUser(TUNDE);
    for (let i = 0; i < 5; i++) {
      expect(await saveLicence(deps, u, { licenceNumber: 'NAM12345678' })).toEqual({ ok: false, message: "We couldn't verify that licence." });
    }
    expect(await saveLicence(deps, u, { licenceNumber: 'ABC12345678' })).toEqual({ ok: false, message: 'Too many attempts. Try again in 24 hours.' });
    const { data } = await db.from('verification_attempts').select('id').eq('user_id', u);
    expect(data).toHaveLength(5); // capped call did not reach the provider
    const later = { ...deps, now: () => new Date('2026-12-03T11:00:00Z') };
    expect(await saveLicence(later, u, { licenceNumber: 'ABC12345678' })).toEqual({ ok: true });
  });

  it('does not count provider errors towards the cap', async () => {
    const u = await makeUser(TUNDE);
    for (let i = 0; i < 6; i++) await saveLicence(deps, u, { licenceNumber: 'ERR12345678' });
    expect(await saveLicence(deps, u, { licenceNumber: 'ABC12345678' })).toEqual({ ok: true });
  });

  it('caps failed bank lookups at 5 per rolling 24h', async () => {
    const u = await makeUser(TUNDE);
    for (let i = 0; i < 5; i++) {
      expect(await saveBankAccount(deps, u, { bankCode: '058', accountNumber: '0345678901' })).toEqual({
        ok: false, message: 'The account must be in your own name.',
      });
    }
    expect(await saveBankAccount(deps, u, { bankCode: '058', accountNumber: '0234567890' })).toEqual({
      ok: false, message: 'Too many attempts. Try again in 24 hours.',
    });
    const later = { ...deps, now: () => new Date('2026-12-03T11:00:00Z') };
    expect(await saveBankAccount(later, u, { bankCode: '058', accountNumber: '0234567890' })).toEqual({ ok: true });
  });
});
