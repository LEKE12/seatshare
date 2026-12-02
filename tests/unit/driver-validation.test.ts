import { describe, expect, it } from 'vitest';
import { isLicenceCurrent, licenceSchema, normalizePlate, vehicleSchema } from '@/features/driver/validation';
import { namesMatch } from '@/features/driver/names';
import { NIGERIAN_BANKS } from '@/features/driver/banks';
import { getBankResolver } from '@/features/driver/bank-resolver';

const valid = { plate: 'kja-123 ab', make: ' Toyota ', model: 'Corolla', colour: 'Silver', year: 2015, seats: 4 };

describe('normalizePlate', () => {
  it('normalizes', () => {
    expect(normalizePlate('kja-123 ab')).toBe('KJA123AB');
    expect(normalizePlate('LSD 456 XY')).toBe('LSD456XY');
    expect(normalizePlate('KJA12AB')).toBeNull();
    expect(normalizePlate('123-KJA-AB')).toBeNull();
  });
});

describe('namesMatch', () => {
  it('matches tokens', () => {
    expect(namesMatch({ firstName: 'Adaeze', lastName: 'Okafor' }, 'OKAFOR ADAEZE CHIOMA')).toBe(true);
    expect(namesMatch({ firstName: 'Tunde', lastName: 'Bakare' }, 'Bakare, Tunde')).toBe(true);
    expect(namesMatch({ firstName: 'Adaeze', lastName: 'Okafor' }, 'JOHN DOE')).toBe(false);
    expect(namesMatch({ firstName: 'Ada', lastName: 'Okafor' }, 'OKAFOR ADAEZE')).toBe(false);
  });
  it('empty names never match', () => {
    expect(namesMatch({ firstName: '', lastName: 'Okafor' }, 'OKAFOR ADAEZE')).toBe(false);
    expect(namesMatch({ firstName: 'Adaeze', lastName: ' ' }, 'OKAFOR ADAEZE')).toBe(false);
  });
});

describe('isLicenceCurrent', () => {
  it('compares calendar dates', () => {
    expect(isLicenceCurrent('2028-06-30', new Date('2026-12-02'))).toBe(true);
    expect(isLicenceCurrent('2024-01-31', new Date('2026-12-02'))).toBe(false);
    expect(isLicenceCurrent('2026-12-02', new Date('2026-12-02T23:59:00Z'))).toBe(true);
    expect(isLicenceCurrent('2026-12-01', new Date('2026-12-02T00:00:00Z'))).toBe(false);
  });
});

describe('vehicleSchema', () => {
  it('accepts valid and normalizes', () => {
    const r = vehicleSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.plate).toBe('KJA123AB');
      expect(r.data.make).toBe('Toyota');
    }
  });
  it('rejects bad values', () => {
    expect(vehicleSchema.safeParse({ ...valid, seats: 3 }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...valid, seats: 9 }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...valid, plate: 'BAD' }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...valid, year: 1994 }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...valid, year: new Date().getFullYear() + 1 }).success).toBe(true);
    expect(vehicleSchema.safeParse({ ...valid, year: new Date().getFullYear() + 2 }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...valid, make: '  ' }).success).toBe(false);
    expect(vehicleSchema.safeParse({ ...valid, model: 'x'.repeat(41) }).success).toBe(false);
  });
});

describe('licenceSchema', () => {
  it('uppercases and validates', () => {
    expect(licenceSchema.parse({ licenceNumber: ' abc12345678 ' }).licenceNumber).toBe('ABC12345678');
    expect(licenceSchema.safeParse({ licenceNumber: 'ABC1234567' }).success).toBe(false);
    expect(licenceSchema.safeParse({ licenceNumber: 'ABC1234567890' }).success).toBe(false);
    expect(licenceSchema.safeParse({ licenceNumber: 'ABC-1234567' }).success).toBe(false);
  });
});

describe('banks', () => {
  it('has the list', () => {
    expect(NIGERIAN_BANKS).toHaveLength(16);
    expect(NIGERIAN_BANKS.find((b) => b.name === 'GTBank')?.code).toBe('058');
    expect(NIGERIAN_BANKS.find((b) => b.name === 'OPay')?.code).toBe('999992');
  });
});

describe('fake bank resolver', () => {
  const r = getBankResolver();
  it('resolves fixtures', async () => {
    expect(await r.resolve('058', '0123456789')).toEqual({ ok: true, accountName: 'OKAFOR ADAEZE CHIOMA' });
    expect(await r.resolve('058', '0234567890')).toEqual({ ok: true, accountName: 'BAKARE TUNDE' });
    expect(await r.resolve('058', '0345678901')).toEqual({ ok: true, accountName: 'JOHN DOE' });
    expect(await r.resolve('058', '0999999999')).toEqual({ ok: false, reason: 'provider_error' });
    expect(await r.resolve('058', '1111111111')).toEqual({ ok: false, reason: 'not_found' });
  });
  it('rejects non-NUBAN and prototype keys', async () => {
    expect(await r.resolve('058', '012345678')).toEqual({ ok: false, reason: 'not_found' });
    expect(await r.resolve('058', '01234567890')).toEqual({ ok: false, reason: 'not_found' });
    expect(await r.resolve('058', '__proto__')).toEqual({ ok: false, reason: 'not_found' });
    expect(await r.resolve('058', 'constructor')).toEqual({ ok: false, reason: 'not_found' });
  });
});
