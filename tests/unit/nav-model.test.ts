import { describe, expect, it } from 'vitest';
import { activeTab, navMode, TABS } from '@/components/shell/nav-model';

describe('navMode', () => {
  it('is minimal on auth/onboarding/share/dev pages', () => {
    for (const p of ['/login', '/onboarding/consent', '/onboarding', '/share/abc', '/dev/sms'])
      expect(navMode(p, true)).toBe('minimal');
  });
  it('is minimal when signed out, full otherwise', () => {
    expect(navMode('/', false)).toBe('minimal');
    expect(navMode('/', true)).toBe('full');
    expect(navMode('/search', true)).toBe('full');
    expect(navMode('/share/abc', true)).toBe('minimal');
  });
  it('does not match lookalike prefixes', () => {
    expect(navMode('/sharedfoo', true)).toBe('full');
  });
});

describe('activeTab', () => {
  it('maps paths to tabs', () => {
    expect(activeTab('/search')).toBe('find');
    expect(activeTab('/trips/x')).toBe('find');
    expect(activeTab('/drive')).toBe('offer');
    expect(activeTab('/drive/trips/x/run')).toBe('offer');
    expect(activeTab('/driver/apply')).toBe('offer');
    for (const p of ['/bookings', '/rides/1', '/checkout', '/rate/1']) expect(activeTab(p)).toBe('trips');
    expect(activeTab('/messages/1')).toBe('messages');
    expect(activeTab('/profile')).toBe('profile');
    expect(activeTab('/notifications')).toBe('profile');
    for (const p of ['/company', '/company/staff', '/company/invites', '/join', '/join/abc']) expect(activeTab(p)).toBe('profile');
    expect(activeTab('/companyx')).toBeNull();
    expect(activeTab('/joined')).toBeNull();
    expect(activeTab('/admin/users')).toBeNull();
    expect(activeTab('/')).toBeNull();
  });
  it('has five tabs', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Find', 'Offer', 'My trips', 'Messages', 'Profile']);
    expect(TABS.map((t) => t.href)).toEqual(['/search', '/drive', '/bookings', '/messages', '/profile']);
  });
});
