export type PricingSettings = {
  ratePerKmKobo: number;
  bandMinPct: number;
  bandMaxPct: number;
  roundingKobo: number;
  minSeatPriceKobo: number;
  bookingFeeKobo: number;
  searchRadiusM: number;
  holdMinutes: number;
  busFarePerKmKobo: number;
};

export function rateBand(s: PricingSettings): { minKobo: number; maxKobo: number } {
  return {
    minKobo: Math.floor((s.ratePerKmKobo * s.bandMinPct) / 100),
    maxKobo: Math.floor((s.ratePerKmKobo * s.bandMaxPct) / 100),
  };
}

export function isRateAllowed(rateKobo: number, s: PricingSettings): boolean {
  if (!Number.isInteger(rateKobo)) return false;
  const { minKobo, maxKobo } = rateBand(s);
  return rateKobo >= minKobo && rateKobo <= maxKobo;
}

/** Integer arithmetic only: round half up of segmentM/1000 * rate / rounding. */
export function seatPriceKobo(segmentM: number, rateKobo: number, s: PricingSettings): number {
  if (!Number.isFinite(segmentM) || segmentM < 0) throw new Error('invalid segment length');
  const numerator = segmentM * rateKobo;
  const unit = 1000 * s.roundingKobo;
  const steps = Math.floor((2 * numerator + unit) / (2 * unit));
  return Math.max(s.minSeatPriceKobo, steps * s.roundingKobo);
}

/** Saving versus a bus fare at busFarePerKmKobo; null when under the 10000 kobo display threshold. */
export function busSavingKobo(
  segmentM: number,
  seatPriceKobo_: number,
  bookingFeeKobo: number,
  s: PricingSettings,
): number | null {
  const saving = seatPriceKobo(segmentM, s.busFarePerKmKobo, s) - (seatPriceKobo_ + bookingFeeKobo);
  return saving >= 10000 ? saving : null;
}
