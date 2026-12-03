'use client';

import { useEffect, useState } from 'react';
import { Button, Card } from '@/components/ui';
import { SUBSCRIBE_FAILED } from '@/features/notify/push-messages';

type Permission = 'default' | 'granted' | 'denied';
type SubscriptionLike = {
  options: { applicationServerKey: ArrayBuffer | null };
  unsubscribe(): Promise<boolean>;
  toJSON(): unknown;
};

/** The browser APIs the card uses, injectable so the flows can be tested without a browser. */
export type BrowserPush = {
  permission(): Permission;
  requestPermission(): Promise<Permission>;
  register(): Promise<unknown>;
  existing(): Promise<SubscriptionLike | null>;
  subscribe(key: Uint8Array<ArrayBuffer>): Promise<SubscriptionLike>;
  /** POST /api/push/subscribe. error: the server's message for the card, when it sent one. */
  post(json: unknown): Promise<{ ok: boolean; error?: string }>;
};

/** The card shows only when it can do something: a key is configured, the browser can push, and alerts are not on or blocked. */
export function optInVisible(s: { hasKey: boolean; supported: boolean; permission: Permission; subscribed: boolean }): boolean {
  return s.hasKey && s.supported && s.permission !== 'denied' && !s.subscribed;
}

/** A VAPID public key (base64url) as the bytes pushManager.subscribe wants. */
export function vapidKeyBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** False when the subscription was made with a different VAPID key (after a key rotation its pushes would all fail). */
function madeWithKey(sub: SubscriptionLike, key: string): boolean {
  const have = sub.options.applicationServerKey;
  if (!have) return true; // the browser does not say; assume it is ours
  const want = vapidKeyBytes(key);
  const got = new Uint8Array(have);
  return got.length === want.length && got.every((b, i) => b === want[i]);
}

/**
 * On load: 'hidden' when notifications are blocked, or this browser's subscription (made with the current key) is
 * re-sent and the server keeps it, so a shared phone's alerts follow whoever is signed in. Otherwise 'offer'.
 */
export async function checkExisting(b: BrowserPush, key: string): Promise<'offer' | 'hidden'> {
  if (b.permission() === 'denied') return 'hidden';
  try {
    const sub = await b.existing();
    if (!sub || !madeWithKey(sub, key)) return 'offer';
    return (await b.post(sub.toJSON())).ok ? 'hidden' : 'offer';
  } catch {
    return 'offer';
  }
}

/** "Turn on": permission, service worker, subscription (replacing one made with an old key), then save it. */
export async function enableAlerts(b: BrowserPush, key: string): Promise<{ done: true } | { hide: true } | { error: string }> {
  try {
    const permission = await b.requestPermission();
    if (permission === 'denied') return { hide: true };
    if (permission !== 'granted') return { error: 'Allow notifications to get trip alerts.' };
    await b.register();
    let sub = await b.existing();
    if (sub && !madeWithKey(sub, key)) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await b.subscribe(vapidKeyBytes(key));
    const saved = await b.post(sub.toJSON());
    return saved.ok ? { done: true } : { error: saved.error || SUBSCRIBE_FAILED };
  } catch {
    return { error: SUBSCRIBE_FAILED };
  }
}

const supported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** The real browser. Only call when supported(). */
const realBrowser = (): BrowserPush => ({
  permission: () => Notification.permission,
  requestPermission: () => Notification.requestPermission(),
  register: () => navigator.serviceWorker.register('/sw.js', { scope: '/' }),
  existing: async () => {
    const reg = await navigator.serviceWorker.getRegistration('/');
    return (await reg?.pushManager.getSubscription()) ?? null;
  },
  subscribe: async (key) => {
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  },
  post: async (json) => {
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return { ok: false, error: typeof body?.error === 'string' ? body.error : undefined };
  },
});

export function PushOptInCard({ busy, error, onTurnOn }: { busy: boolean; error: string | null; onTurnOn: () => void }) {
  return (
    <Card className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="font-semibold">Get trip alerts on this phone</p>
        {error && <p role="alert" className="mt-1 text-sm text-muted">{error}</p>}
      </div>
      <Button onClick={onTurnOn} disabled={busy} className="shrink-0">Turn on</Button>
    </Card>
  );
}

/**
 * Offers Web Push on this browser. Renders nothing without NEXT_PUBLIC_VAPID_PUBLIC_KEY (dev/test), when the browser
 * cannot push, when the user blocked notifications, or when this browser is already subscribed and the server has it.
 * A failed save keeps the card up with a message instead of hiding it.
 */
export function PushOptIn({ vapidPublicKey }: { vapidPublicKey: string | undefined }) {
  const [state, setState] = useState<'checking' | 'offer' | 'hidden'>('checking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!vapidPublicKey || !supported()) return;
    let live = true;
    checkExisting(realBrowser(), vapidPublicKey).then((s) => {
      if (live) setState(s);
    });
    return () => {
      live = false;
    };
  }, [vapidPublicKey]);

  async function turnOn() {
    if (!vapidPublicKey) return;
    setBusy(true);
    setError(null);
    const r = await enableAlerts(realBrowser(), vapidPublicKey);
    setBusy(false);
    if ('error' in r) setError(r.error);
    else setState('hidden');
  }

  if (!vapidPublicKey || state !== 'offer') return null;
  return <PushOptInCard busy={busy} error={error} onTurnOn={turnOn} />;
}
