import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  PushOptIn, PushOptInCard, checkExisting, enableAlerts, optInVisible, vapidKeyBytes, type BrowserPush,
} from '@/components/shell/push-opt-in';

describe('optInVisible', () => {
  const ok = { hasKey: true, supported: true, permission: 'default' as const, subscribed: false };
  it('offers the card only with a key, support, no denial and no subscription', () => {
    expect(optInVisible(ok)).toBe(true);
    expect(optInVisible({ ...ok, permission: 'granted' })).toBe(true);
    expect(optInVisible({ ...ok, hasKey: false })).toBe(false);
    expect(optInVisible({ ...ok, supported: false })).toBe(false);
    expect(optInVisible({ ...ok, permission: 'denied' })).toBe(false);
    expect(optInVisible({ ...ok, subscribed: true })).toBe(false);
  });
});

describe('vapidKeyBytes', () => {
  it('decodes the base64url public key', () => {
    expect(Array.from(vapidKeyBytes('AQID_-8'))).toEqual([1, 2, 3, 255, 239]);
  });
});

describe('PushOptIn', () => {
  it('renders nothing without a VAPID key', () => {
    expect(renderToStaticMarkup(<PushOptIn vapidPublicKey={undefined} />)).toBe('');
  });
  it('renders nothing until the browser check has run (no flash when hidden)', () => {
    expect(renderToStaticMarkup(<PushOptIn vapidPublicKey="BPub" />)).toBe('');
  });
  it('the card has the copy and a Turn on button', () => {
    const html = renderToStaticMarkup(<PushOptInCard busy={false} error={null} onTurnOn={() => {}} />);
    expect(html).toContain('Get trip alerts on this phone');
    expect(html).toContain('>Turn on</button>');
  });
  it('shows an error and disables the button while busy', () => {
    const html = renderToStaticMarkup(<PushOptInCard busy error="Couldn't turn on alerts. Try again." onTurnOn={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('disabled');
  });
});

// ---------- the browser flows, with a fake browser ----------

const KEY = 'AQID_-8';
const OLD_KEY = 'BAUG';
type FakeSub = { endpoint: string; options: { applicationServerKey: ArrayBuffer | null }; unsubscribe: () => Promise<boolean>; toJSON: () => unknown };
function fakeSub(key: string | null, endpoint = 'https://fcm.googleapis.com/fcm/send/abc'): FakeSub & { unsubscribed: boolean } {
  const s = {
    endpoint,
    unsubscribed: false,
    options: { applicationServerKey: key ? vapidKeyBytes(key).buffer : null },
    async unsubscribe() { s.unsubscribed = true; return true; },
    toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
  };
  return s;
}
function browser(opts: {
  permission?: NotificationPermission;
  ask?: NotificationPermission;
  existing?: FakeSub | null;
  post?: { ok: boolean; error?: string } | Error;
} = {}) {
  const log: string[] = [];
  const posted: unknown[] = [];
  let existing = opts.existing ?? null;
  const b: BrowserPush = {
    permission: () => opts.permission ?? 'default',
    requestPermission: async () => { log.push('ask'); return opts.ask ?? 'granted'; },
    register: async () => { log.push('register'); },
    existing: async () => existing,
    subscribe: async (key) => { log.push(`subscribe:${Array.from(key).join(',')}`); existing = fakeSub(KEY, 'https://fcm.googleapis.com/fcm/send/new'); return existing; },
    post: async (json) => {
      posted.push(json);
      if (opts.post instanceof Error) throw opts.post;
      return opts.post ?? { ok: true };
    },
  };
  return { b, log, posted };
}

describe('enableAlerts (Turn on)', () => {
  it('asks, registers, subscribes with the key, saves, and is done', async () => {
    const { b, log, posted } = browser();
    expect(await enableAlerts(b, KEY)).toEqual({ done: true });
    expect(log).toEqual(['ask', 'register', 'subscribe:1,2,3,255,239']);
    expect(posted).toEqual([{ endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: 'p', auth: 'a' } }]);
  });
  it('a denied prompt hides the card; a dismissed prompt asks again', async () => {
    expect(await enableAlerts(browser({ ask: 'denied' }).b, KEY)).toEqual({ hide: true });
    expect(await enableAlerts(browser({ ask: 'default' }).b, KEY)).toEqual({ error: 'Allow notifications to get trip alerts.' });
  });
  it('a non-2xx save shows the server message, or the default one', async () => {
    expect(await enableAlerts(browser({ post: { ok: false, error: 'Sign in again to turn on alerts.' } }).b, KEY))
      .toEqual({ error: 'Sign in again to turn on alerts.' });
    expect(await enableAlerts(browser({ post: { ok: false } }).b, KEY)).toEqual({ error: "Couldn't turn on alerts. Try again." });
    expect(await enableAlerts(browser({ post: new Error('offline') }).b, KEY)).toEqual({ error: "Couldn't turn on alerts. Try again." });
  });
  it('reuses a subscription made with this key, and replaces one made with an old key', async () => {
    const same = fakeSub(KEY);
    const r1 = browser({ existing: same });
    expect(await enableAlerts(r1.b, KEY)).toEqual({ done: true });
    expect(r1.log).not.toContain('subscribe:1,2,3,255,239');
    expect(r1.posted).toEqual([same.toJSON()]);
    const old = fakeSub(OLD_KEY);
    const r2 = browser({ existing: old });
    expect(await enableAlerts(r2.b, KEY)).toEqual({ done: true });
    expect(old.unsubscribed).toBe(true);
    expect(r2.log).toContain('subscribe:1,2,3,255,239');
  });
});

describe('checkExisting (on load)', () => {
  it('offers the card when there is no subscription, hides it when denied', async () => {
    expect(await checkExisting(browser().b, KEY)).toBe('offer');
    expect(await checkExisting(browser({ permission: 'denied', existing: fakeSub(KEY) }).b, KEY)).toBe('hidden');
  });
  it('re-sends an existing subscription and hides the card when the server keeps it', async () => {
    const { b, posted } = browser({ permission: 'granted', existing: fakeSub(KEY) });
    expect(await checkExisting(b, KEY)).toBe('hidden');
    expect(posted).toHaveLength(1);
  });
  it('shows the card again when the server refuses the existing subscription or it was made with an old key', async () => {
    expect(await checkExisting(browser({ permission: 'granted', existing: fakeSub(KEY), post: { ok: false } }).b, KEY)).toBe('offer');
    expect(await checkExisting(browser({ permission: 'granted', existing: fakeSub(KEY), post: new Error('x') }).b, KEY)).toBe('offer');
    const old = browser({ permission: 'granted', existing: fakeSub(OLD_KEY) });
    expect(await checkExisting(old.b, KEY)).toBe('offer');
    expect(old.posted).toHaveLength(0);
  });
});
