import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

import { SUBSCRIBE_FAILED, SUBSCRIBE_SIGNED_OUT } from './push-messages';

const MAX_ENDPOINT = 1024;
const INTERNAL_SUFFIXES = ['.local', '.internal', '.localhost'];

/**
 * Push services change hosts (Chrome also uses jmt17.google.com), so endpoints are checked by shape, not by a host list.
 * The server only POSTs an encrypted payload there and never shows the reply, so the aim is just to keep it off
 * internal addresses: https on the default port, a public-looking DNS name (no IP literal, no single label, no
 * localhost/.local/.internal/.localhost), no credentials. The URL parser has already normalised the host (for example
 * 'https://2130706433/' becomes 127.0.0.1), so the IP checks see the canonical form.
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  if (endpoint.length > MAX_ENDPOINT) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  if (url.port && url.port !== '443') return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  if (host === 'localhost' || INTERNAL_SUFFIXES.some((s) => host.endsWith(s))) return false;
  return host.includes('.');
}

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export type SubscribeResult = { status: number; body: { ok: true } | { error: string } };

function parse(body: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  if (body === null || typeof body !== 'object') return null;
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null };
  const { endpoint } = b;
  const p256dh = b.keys?.p256dh;
  const auth = b.keys?.auth;
  if (typeof endpoint !== 'string' || !isAllowedPushEndpoint(endpoint)) return null;
  if (typeof p256dh !== 'string' || p256dh.length > 200 || !B64URL.test(p256dh)) return null;
  if (typeof auth !== 'string' || auth.length > 100 || !B64URL.test(auth)) return null;
  return { endpoint, p256dh, auth };
}

/**
 * Stores the signed-in user's browser push subscription (a PushSubscriptionJSON). The endpoint is unique: subscribing
 * again updates the row, and a browser now signed in as someone else moves the subscription to them.
 */
export async function savePushSubscription(db: SupabaseClient, userId: string | null, body: unknown): Promise<SubscribeResult> {
  if (!userId) return { status: 401, body: { error: SUBSCRIBE_SIGNED_OUT } };
  const sub = parse(body);
  if (!sub) return { status: 400, body: { error: SUBSCRIBE_FAILED } };
  const { error } = await db
    .from('push_subscriptions')
    .upsert({ user_id: userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, { onConflict: 'endpoint' });
  if (error) {
    console.error('push subscription save failed:', error.message);
    return { status: 500, body: { error: SUBSCRIBE_FAILED } };
  }
  return { status: 200, body: { ok: true } };
}
