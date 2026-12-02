import { describe, expect, it } from 'vitest';
import { safeNextPath } from '@/lib/safe-next';

describe('safeNextPath', () => {
  it('keeps safe relative paths', () => {
    expect(safeNextPath('/profile')).toBe('/profile');
    expect(safeNextPath('/driver/apply?x=1')).toBe('/driver/apply?x=1');
  });
  it.each([null, undefined, '', 'https://evil.com', '//evil.com', '/\\evil.com', '/\t/evil.com', '/\n/evil.com', 'javascript:alert(1)'])(
    'falls back for %j', (raw) => expect(safeNextPath(raw)).toBe('/profile'));
});
