import { describe, expect, it } from 'vitest';
import { busSavingKobo, isRateAllowed, rateBand, seatPriceKobo, type PricingSettings } from '@/features/pricing/pricing';

const S: PricingSettings = {
  ratePerKmKobo: 4000,
  bandMinPct: 70,
  bandMaxPct: 120,
  roundingKobo: 5000,
  minSeatPriceKobo: 5000,
  bookingFeeKobo: 10000,
  searchRadiusM: 2000,
  holdMinutes: 15,
  busFarePerKmKobo: 6000,
};

describe('pricing', () => {
  it('rateBand', () => expect(rateBand(S)).toEqual({ minKobo: 2800, maxKobo: 4800 }));
  it('isRateAllowed', () => {
    expect(isRateAllowed(4800, S)).toBe(true);
    expect(isRateAllowed(2800, S)).toBe(true);
    expect(isRateAllowed(4801, S)).toBe(false);
    expect(isRateAllowed(2799, S)).toBe(false);
    expect(isRateAllowed(4000.5, S)).toBe(false);
    expect(isRateAllowed(Number.NaN, S)).toBe(false);
  });
  it('seatPriceKobo', () => {
    expect(seatPriceKobo(20000, 4000, S)).toBe(80000);
    expect(seatPriceKobo(9000, 4000, S)).toBe(35000);
    expect(seatPriceKobo(9375, 4000, S)).toBe(40000);
    expect(seatPriceKobo(500, 4000, S)).toBe(5000);
    expect(seatPriceKobo(20000, 4800, S)).toBe(95000);
  });
  it('rejects invalid segment', () => {
    expect(() => seatPriceKobo(-1, 4000, S)).toThrow();
    expect(() => seatPriceKobo(Number.NaN, 4000, S)).toThrow();
    expect(() => seatPriceKobo(Infinity, 4000, S)).toThrow();
  });
  it('busSavingKobo', () => {
    expect(busSavingKobo(20000, 80000, 10000, S)).toBe(30000);
    expect(busSavingKobo(3000, 15000, 10000, S)).toBeNull();
    expect(busSavingKobo(20000, 100000, 10000, S)).toBe(10000);
    expect(busSavingKobo(20000, 100500, 10000, S)).toBeNull();
  });
});
