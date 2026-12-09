import { describe, expect, it } from 'vitest';
import { shouldShowInstallHint } from '@/components/shell/install-hint';

const DAY = 86_400_000;
const now = 1_800_000_000_000;
const iphoneSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const base = { userAgent: iphoneSafari, maxTouchPoints: 5, standalone: false, dismissedAt: null, now };

describe('shouldShowInstallHint', () => {
  it('shows on iPhone Safari, not installed, never dismissed', () => {
    expect(shouldShowInstallHint(base)).toBe(true);
  });
  it('hides once installed', () => {
    expect(shouldShowInstallHint({ ...base, standalone: true })).toBe(false);
  });
  it('hides in iPhone Chrome', () => {
    expect(shouldShowInstallHint({ ...base, userAgent: iphoneSafari.replace('Version/17.4', 'CriOS/120.0') })).toBe(false);
  });
  it('hides on Android Chrome', () => {
    const ua = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
    expect(shouldShowInstallHint({ ...base, userAgent: ua })).toBe(false);
  });
  it('hides on desktop Mac Safari, shows on iPad in desktop mode', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
    expect(shouldShowInstallHint({ ...base, userAgent: mac, maxTouchPoints: 0 })).toBe(false);
    expect(shouldShowInstallHint({ ...base, userAgent: mac, maxTouchPoints: 5 })).toBe(true);
  });
  it('stays hidden for 30 days after "Not now"', () => {
    expect(shouldShowInstallHint({ ...base, dismissedAt: now - 29 * DAY })).toBe(false);
    expect(shouldShowInstallHint({ ...base, dismissedAt: now - 31 * DAY })).toBe(true);
  });
});
