export type TabKey = 'find' | 'offer' | 'trips' | 'messages' | 'profile';

export const TABS: ReadonlyArray<{ key: TabKey; label: string; href: string }> = [
  { key: 'find', label: 'Find', href: '/search' },
  { key: 'offer', label: 'Offer', href: '/drive' },
  { key: 'trips', label: 'My trips', href: '/bookings' },
  { key: 'messages', label: 'Messages', href: '/messages' },
  { key: 'profile', label: 'Profile', href: '/profile' },
];

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function navMode(pathname: string, signedIn: boolean): 'full' | 'minimal' {
  if (!signedIn) return 'minimal';
  return ['/login', '/onboarding', '/share', '/dev'].some((p) => under(pathname, p)) ? 'minimal' : 'full';
}

const PREFIXES: ReadonlyArray<[TabKey, string[]]> = [
  ['find', ['/search', '/trips']],
  ['offer', ['/drive', '/driver']],
  ['trips', ['/bookings', '/rides', '/checkout', '/rate']],
  ['messages', ['/messages']],
  ['profile', ['/profile', '/notifications', '/company', '/join']],
];

export function activeTab(pathname: string): TabKey | null {
  for (const [key, prefixes] of PREFIXES) if (prefixes.some((p) => under(pathname, p))) return key;
  return null;
}
