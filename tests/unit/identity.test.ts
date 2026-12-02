import { describe, expect, it } from 'vitest';
import { isValidNin, hashNin } from '@/features/identity/nin';
import { FakeIdentityProvider } from '@/features/identity/fake-provider';
import { getIdentityProvider } from '@/features/identity/get-provider';

const selfie = new Uint8Array([1, 2, 3]);
const p = new FakeIdentityProvider();

describe('nin helpers', () => {
  it('validates 11 digits only', () => {
    expect(isValidNin('12345678901')).toBe(true);
    expect(isValidNin('1234567890')).toBe(false);
    expect(isValidNin('1234567890a')).toBe(false);
    expect(isValidNin('123456789012')).toBe(false);
  });
  it('hashNin is deterministic, secret-dependent, and hides the NIN', () => {
    const a = hashNin('12345678901', 's1');
    expect(hashNin('12345678901', 's1')).toBe(a);
    expect(hashNin('12345678901', 's2')).not.toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toContain('12345678901');
  });
});

describe('fake provider NIN', () => {
  it('returns fixtures', async () => {
    expect(await p.verifyNinWithSelfie({ nin: '12345678901', selfie })).toEqual({ ok: true, firstName: 'Adaeze', lastName: 'Okafor', dateOfBirth: '1994-03-12', gender: 'female', photoMatchScore: 92 });
    expect(await p.verifyNinWithSelfie({ nin: '12345678902', selfie })).toEqual({ ok: true, firstName: 'Tunde', lastName: 'Bakare', dateOfBirth: '1988-07-30', gender: 'male', photoMatchScore: 88 });
    expect(await p.verifyNinWithSelfie({ nin: '12345678903', selfie })).toEqual({ ok: true, firstName: 'Kemi', lastName: 'Adeyemi', dateOfBirth: '2010-01-05', gender: 'female', photoMatchScore: 90 });
    expect(await p.verifyNinWithSelfie({ nin: '00000000000', selfie })).toEqual({ ok: false, reason: 'not_found' });
    expect(await p.verifyNinWithSelfie({ nin: '11111111111', selfie })).toEqual({ ok: false, reason: 'selfie_mismatch' });
    expect(await p.verifyNinWithSelfie({ nin: '99999999999', selfie })).toEqual({ ok: false, reason: 'provider_error' });
    expect(await p.verifyNinWithSelfie({ nin: '55555555555', selfie })).toEqual({ ok: false, reason: 'not_found' });
  });
});

describe('fake provider licence', () => {
  it('returns fixtures when DOB matches', async () => {
    expect(await p.verifyDriversLicence({ licenceNumber: 'ABC12345678', dateOfBirth: '1988-07-30' })).toEqual({ ok: true, firstName: 'Tunde', lastName: 'Bakare', dateOfBirth: '1988-07-30', expiryDate: '2028-06-30' });
    expect(await p.verifyDriversLicence({ licenceNumber: 'EXP12345678', dateOfBirth: '1988-07-30' })).toEqual({ ok: true, firstName: 'Tunde', lastName: 'Bakare', dateOfBirth: '1988-07-30', expiryDate: '2024-01-31' });
    expect(await p.verifyDriversLicence({ licenceNumber: 'NAM12345678', dateOfBirth: '1994-03-12' })).toEqual({ ok: true, firstName: 'Chidi', lastName: 'Eze', dateOfBirth: '1994-03-12', expiryDate: '2028-06-30' });
  });
  it('not_found on DOB mismatch or unknown; provider_error on ERR', async () => {
    expect(await p.verifyDriversLicence({ licenceNumber: 'ABC12345678', dateOfBirth: '1990-01-01' })).toEqual({ ok: false, reason: 'not_found' });
    expect(await p.verifyDriversLicence({ licenceNumber: 'ZZZ00000000', dateOfBirth: '1988-07-30' })).toEqual({ ok: false, reason: 'not_found' });
    expect(await p.verifyDriversLicence({ licenceNumber: 'ERR12345678', dateOfBirth: '1990-01-01' })).toEqual({ ok: false, reason: 'provider_error' });
  });
});

describe('getIdentityProvider', () => {
  it('returns the fake provider', () => {
    expect(getIdentityProvider().name).toBe('fake');
  });
});
