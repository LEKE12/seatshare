export type SearchParamValue = string | string[] | undefined;

/** The first value of a query param: Next.js gives a repeated key (`?a=1&a=2`) as an array. */
export function firstParam(v: SearchParamValue): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * The payment reference a checkout returned with. Paystack appends `trxref` and `reference` to the callback URL;
 * our fake checkout sends `reference` alone.
 */
export function returnReference(sp: { reference?: SearchParamValue; trxref?: SearchParamValue }): string | undefined {
  return firstParam(sp.reference) || firstParam(sp.trxref) || undefined;
}
