import 'server-only';

/** Shared Paystack HTTP client. Server-side only: it carries the secret key. */
export const PAYSTACK_BASE_URL = 'https://api.paystack.co';
export const PAYSTACK_TIMEOUT_MS = 15_000;

/** Paystack's documented response envelope. */
export type Envelope = { status: boolean; message?: string; data?: unknown };

/**
 * The outcome of one request. `http` is null when no response arrived (network error or timeout);
 * `body` is null when the body is not a Paystack envelope.
 */
export type PaystackReply = { http: number | null; body: Envelope | null };

/**
 * Sends one request with a 15 s timeout. Never throws. On a failure it logs the vendor status and the endpoint label
 * (for example 'GET /transaction/verify'), never the secret, the query string or the body.
 */
export async function paystackRequest(
  secretKey: string,
  method: 'GET' | 'POST',
  path: string,
  label: string,
  body?: Record<string, unknown>,
): Promise<PaystackReply> {
  let res: Response;
  try {
    res = await fetch(`${PAYSTACK_BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (e) {
    const kind = e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network error';
    console.warn(`paystack ${label}: ${kind}`);
    return { http: null, body: null };
  }
  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }
  const envelope =
    parsed !== null && typeof parsed === 'object' && typeof (parsed as Envelope).status === 'boolean' ? (parsed as Envelope) : null;
  if (!res.ok || !envelope) console.warn(`paystack ${label}: HTTP ${res.status}${envelope ? '' : ' (malformed body)'}`);
  return { http: res.status, body: envelope };
}

/** True for a 2xx reply whose envelope says status: true. */
export function succeeded(r: PaystackReply): r is { http: number; body: Envelope & { status: true } } {
  return r.http !== null && r.http >= 200 && r.http < 300 && r.body?.status === true;
}

/** True for a definite rejection (4xx). A 5xx, a timeout or a malformed body is an unknown outcome instead. */
export function rejected(r: PaystackReply): boolean {
  return r.http !== null && r.http >= 400 && r.http < 500;
}

/** Paystack's "no such thing" answer: a 404, or a 400 whose message matches (verify endpoints answer 400 "... not found"). */
export function notFound(r: PaystackReply, message: RegExp = /not found/i): boolean {
  return r.http === 404 || (r.http === 400 && message.test(r.body?.message ?? ''));
}

export const asRecord = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** A non-negative integer kobo amount, or null. Paystack sends numbers; some webhook fields arrive as strings. */
export function kobo(v: unknown): number | null {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
}
