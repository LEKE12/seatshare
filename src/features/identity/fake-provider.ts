import 'server-only';
import type { IdentityProvider, LicenceResult, NinResult } from './provider';

const NINS: Record<string, NinResult> = {
  '12345678901': { ok: true, firstName: 'Adaeze', lastName: 'Okafor', dateOfBirth: '1994-03-12', gender: 'female', photoMatchScore: 92 },
  '12345678902': { ok: true, firstName: 'Tunde', lastName: 'Bakare', dateOfBirth: '1988-07-30', gender: 'male', photoMatchScore: 88 },
  '12345678903': { ok: true, firstName: 'Kemi', lastName: 'Adeyemi', dateOfBirth: '2010-01-05', gender: 'female', photoMatchScore: 90 },
  '00000000000': { ok: false, reason: 'not_found' },
  '11111111111': { ok: false, reason: 'selfie_mismatch' },
  '99999999999': { ok: false, reason: 'provider_error' },
};

const LICENCES: Record<string, Extract<LicenceResult, { ok: true }>> = {
  ABC12345678: { ok: true, firstName: 'Tunde', lastName: 'Bakare', dateOfBirth: '1988-07-30', expiryDate: '2028-06-30' },
  EXP12345678: { ok: true, firstName: 'Tunde', lastName: 'Bakare', dateOfBirth: '1988-07-30', expiryDate: '2024-01-31' },
  NAM12345678: { ok: true, firstName: 'Chidi', lastName: 'Eze', dateOfBirth: '1994-03-12', expiryDate: '2028-06-30' },
};

export class FakeIdentityProvider implements IdentityProvider {
  readonly name = 'fake';

  async verifyNinWithSelfie(input: { nin: string; selfie: Uint8Array }): Promise<NinResult> {
    return NINS[input.nin] ?? { ok: false, reason: 'not_found' };
  }

  async verifyDriversLicence(input: { licenceNumber: string; dateOfBirth: string }): Promise<LicenceResult> {
    if (input.licenceNumber.startsWith('ERR')) return { ok: false, reason: 'provider_error' };
    const hit = LICENCES[input.licenceNumber];
    if (hit && hit.dateOfBirth === input.dateOfBirth) return hit;
    return { ok: false, reason: 'not_found' };
  }
}
