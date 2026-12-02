import { describe, expect, it } from 'vitest';
import { formatNaira } from '@/lib/money';

describe('formatNaira', () => {
  it('formats whole naira', () => {
    expect(formatNaira(110000)).toBe('₦1,100');
    expect(formatNaira(5000)).toBe('₦50');
    expect(formatNaira(123456700)).toBe('₦1,234,567');
  });
  it('rounds non-whole naira', () => {
    expect(formatNaira(150)).toBe('₦2');
    expect(formatNaira(149)).toBe('₦1');
  });
});
