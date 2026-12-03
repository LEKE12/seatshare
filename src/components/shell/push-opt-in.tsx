'use client';

import { useEffect, useState } from 'react';
import { Button, Card } from '@/components/ui';

type Permission = 'default' | 'granted' | 'denied';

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

const supported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function saveSubscription(sub: PushSubscription): Promise<boolean> {
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub.toJSON()),
  });
  return res.ok;
}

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
 * cannot push, when the user blocked notifications, or when this browser is already subscribed. An existing
 * subscription is re-sent quietly, so a shared phone's alerts follow whoever is signed in.
 */
export function PushOptIn({ vapidPublicKey }: { vapidPublicKey: string | undefined }) {
  const [state, setState] = useState<'checking' | 'offer' | 'hidden'>('checking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!vapidPublicKey || !supported()) return;
    let live = true;
    (async () => {
      let subscribed = false;
      try {
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          subscribed = true;
          await saveSubscription(sub).catch(() => false);
        }
      } catch {
        subscribed = false;
      }
      const show = optInVisible({ hasKey: true, supported: true, permission: Notification.permission, subscribed });
      if (live) setState(show ? 'offer' : 'hidden');
    })();
    return () => {
      live = false;
    };
  }, [vapidPublicKey]);

  async function turnOn() {
    if (!vapidPublicKey) return;
    setBusy(true);
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        if (permission === 'denied') setState('hidden');
        else setError('Allow notifications to get trip alerts.');
        return;
      }
      await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyBytes(vapidPublicKey) }));
      if (!(await saveSubscription(sub))) throw new Error('save failed');
      setState('hidden');
    } catch {
      setError('Could not turn on alerts. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (!vapidPublicKey || state !== 'offer') return null;
  return <PushOptInCard busy={busy} error={error} onTurnOn={turnOn} />;
}
