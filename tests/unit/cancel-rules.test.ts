import { describe, expect, it } from 'vitest';
import { driverTier, passengerRefundKobo, passengerTier } from '@/features/cancel/rules';
import type { PolicySettings } from '@/features/policy/settings';

const S = {
  passengerFullRefundHours: 12,
  passengerHalfRefundHours: 1,
  passengerHalfRefundPct: 50,
  driverStrikeHours: 12,
  driverFeeHours: 1,
} as PolicySettings;

describe('passengerTier', () => {
  it('uses >= as the more generous tier at each boundary', () => {
    expect(passengerTier(12, S)).toBe('full');
    expect(passengerTier(48, S)).toBe('full');
    expect(passengerTier(11.99, S)).toBe('half');
    expect(passengerTier(1, S)).toBe('half');
    expect(passengerTier(0.99, S)).toBe('none');
    expect(passengerTier(-3, S)).toBe('none');
  });
});

describe('passengerRefundKobo', () => {
  it('full is the seat, half is floored, none is zero', () => {
    expect(passengerRefundKobo(65000, 'full', S)).toBe(65000);
    expect(passengerRefundKobo(65000, 'half', S)).toBe(32500);
    expect(passengerRefundKobo(65005, 'half', S)).toBe(32502);
    expect(passengerRefundKobo(65000, 'none', S)).toBe(0);
  });
});

describe('driverTier', () => {
  it('free from 12h, strike from 1h, strike and fee below', () => {
    expect(driverTier(12, S)).toBe('free');
    expect(driverTier(5, S)).toBe('strike');
    expect(driverTier(1, S)).toBe('strike');
    expect(driverTier(0.5, S)).toBe('strike_and_fee');
  });
});
