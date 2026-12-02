import type { PolicySettings } from '@/features/policy/settings';

export type PassengerTier = 'full' | 'half' | 'none';
export type DriverTier = 'free' | 'strike' | 'strike_and_fee';

/** hoursBefore = hours from now until departure. A boundary (>=) falls in the more generous tier. */
export function passengerTier(hoursBefore: number, p: PolicySettings): PassengerTier {
  if (hoursBefore >= p.passengerFullRefundHours) return 'full';
  if (hoursBefore >= p.passengerHalfRefundHours) return 'half';
  return 'none';
}

/** Refund of the seat price only; the booking fee is never part of it (except requests and driver cancels). */
export function passengerRefundKobo(seatKobo: number, tier: PassengerTier, p: PolicySettings): number {
  if (tier === 'full') return seatKobo;
  if (tier === 'half') return Math.floor((seatKobo * p.passengerHalfRefundPct) / 100);
  return 0;
}

export function driverTier(hoursBefore: number, p: PolicySettings): DriverTier {
  if (hoursBefore >= p.driverStrikeHours) return 'free';
  if (hoursBefore >= p.driverFeeHours) return 'strike';
  return 'strike_and_fee';
}
