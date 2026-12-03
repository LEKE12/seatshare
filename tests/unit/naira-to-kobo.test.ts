import { describe, expect, it } from 'vitest';
import { nairaToKobo } from '@/lib/money';

describe('nairaToKobo', () => {
  it('parses whole and fractional naira', () => {
    expect(nairaToKobo('50000')).toBe(5_000_000);
    expect(nairaToKobo('₦5,000.5')).toBe(500_050);
    expect(nairaToKobo('0')).toBe(0);
  });
  it('rejects junk and negatives', () => {
    for (const bad of ['', '-1', 'abc', '1.234', '1e3']) expect(nairaToKobo(bad)).toBeNull();
  });
});
