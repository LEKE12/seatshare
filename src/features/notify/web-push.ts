import 'server-only';
import { sendNotification } from 'web-push';

export const PUSH_TIMEOUT_MS = 15_000;
/** Trip alerts are stale after a day; the push service drops them after that if the phone stays offline. */
const PUSH_TTL_S = 24 * 60 * 60;

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };
export type StoredSubscription = { endpoint: string; p256dh: string; auth: string };
export type PushPayload = { title: string; body: string; url?: string };
/** gone: the push service says this subscription no longer exists (404/410), so it should be deleted. */
export type PushResult = { ok: true } | { ok: false; gone: boolean; status: number | null };

const hostOf = (endpoint: string) => {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'invalid endpoint';
  }
};

/**
 * Sends one encrypted Web Push message with our VAPID keys. Never throws. web-push uses node https, not fetch, so the
 * 15 s limit is its socket timeout plus an overall timer. Logs the status and the push service host only: the rest of
 * the endpoint URL identifies the device.
 */
export async function sendWebPush(sub: StoredSubscription, payload: PushPayload, vapid: VapidConfig): Promise<PushResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const send = sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify({ title: payload.title, body: payload.body, ...(payload.url ? { url: payload.url } : {}) }),
      { vapidDetails: vapid, TTL: PUSH_TTL_S, timeout: PUSH_TIMEOUT_MS },
    );
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), PUSH_TIMEOUT_MS);
    });
    await Promise.race([send, deadline]);
    return { ok: true };
  } catch (e) {
    const code = (e as { statusCode?: unknown } | null)?.statusCode;
    const status = typeof code === 'number' ? code : null;
    const gone = status === 404 || status === 410;
    console.warn(`web push ${hostOf(sub.endpoint)}: ${status === null ? 'network error or timeout' : `HTTP ${status}`}`);
    return { ok: false, gone, status };
  } finally {
    clearTimeout(timer);
  }
}
