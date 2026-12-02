export type Gender = 'male' | 'female';

export type NinResult =
  | {
      ok: true;
      firstName: string;
      lastName: string;
      dateOfBirth: string; // YYYY-MM-DD
      gender: Gender;
      photoMatchScore: number; // 0-100
    }
  | { ok: false; reason: 'not_found' | 'selfie_mismatch' | 'provider_error' };

export type LicenceResult =
  | { ok: true; firstName: string; lastName: string; dateOfBirth: string; expiryDate: string }
  | { ok: false; reason: 'not_found' | 'provider_error' };

export interface IdentityProvider {
  readonly name: string;
  verifyNinWithSelfie(input: { nin: string; selfie: Uint8Array }): Promise<NinResult>;
  verifyDriversLicence(input: { licenceNumber: string; dateOfBirth: string }): Promise<LicenceResult>;
}
