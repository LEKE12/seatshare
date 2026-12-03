export type TripVisibility = 'public' | 'group' | 'both';
export type FeeContext = { memberOfTripCompany: boolean; visibility: TripVisibility };

/** A member booking a group or both trip of their own company pays no booking fee; everyone else pays the public fee. */
export function bookingFeeFor(publicFeeKobo: number, ctx: FeeContext): number {
  return ctx.memberOfTripCompany && ctx.visibility !== 'public' ? 0 : publicFeeKobo;
}
