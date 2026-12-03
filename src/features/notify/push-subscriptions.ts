import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Hosts of the browser push services (Chrome/Edge/Samsung/Opera on FCM, Firefox on Mozilla autopush, Safari on Apple,
 * legacy Edge on WNS). The server POSTs to whatever endpoint is stored, so only these are accepted: anything else would
 * let a signed-in user make our server call an arbitrary URL.
 */
const PUSH_HOST_SUFFIXES = ['.googleapis.com', '.mozilla.com', '.push.apple.com', '.notify.windows.com'];

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export type SubscribeResult = { status: number; body: { ok: true } | { error: string } };

function parse(body: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  if (body === null || typeof body !== 'object') return null;
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null };
  const { endpoint } = b;
  const p256dh = b.keys?.p256dh;
  const auth = b.keys?.auth;
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return null;
  if (typeof p256dh !== 'string' || p256dh.length > 200 || !B64URL.test(p256dh)) return null;
  if (typeof auth !== 'string' || auth.length > 100 || !B64URL.test(auth)) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!PUSH_HOST_SUFFIXES.some((s) => `.${url.hostname}`.endsWith(s))) return null;
  return { endpoint, p256dh, auth };
}

/**
 * Stores the signed-in user's browser push subscription (a PushSubscriptionJSON). The endpoint is unique: subscribing
 * again updates the row, and a browser now signed in as someone else moves the subscription to them.
 */
export async function savePushSubscription(db: SupabaseClient, userId: string | null, body: unknown): Promise<SubscribeResult> {
  if (!userId) return { status: 401, body: { error: 'Sign in first' } };
  const sub = parse(body);
  if (!sub) return { status: 400, body: { error: 'Invalid subscription' } };
  const { error } = await db
    .from('push_subscriptions')
    .upsert({ user_id: userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, { onConflict: 'endpoint' });
  if (error) {
    console.error('push subscription save failed:', error.message);
    return { status: 500, body: { error: 'Could not save' } };
  }
  return { status: 200, body: { ok: true } };
}
