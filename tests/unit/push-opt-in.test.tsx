import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PushOptIn, PushOptInCard, optInVisible, vapidKeyBytes } from '@/components/shell/push-opt-in';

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
    const html = renderToStaticMarkup(<PushOptInCard busy error="Could not turn on alerts. Please try again." onTurnOn={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('disabled');
  });
});
