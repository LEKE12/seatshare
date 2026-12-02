import { describe, expect, it } from 'vitest';
import { normalizeNigerianPhone } from '@/lib/phone';

describe('normalizeNigerianPhone', () => {
  it.each([
    ['08031234567', '+2348031234567'],
    ['0803 123 4567', '+2348031234567'],
    ['+234 803 123 4567', '+2348031234567'],
    ['2348031234567', '+2348031234567'],
    ['8031234567', '+2348031234567'],
    ['0703-123-4567', '+2347031234567'],
    ['09131234567', '+2349131234567'],
    ['08000000001', '+2348000000001'],
  ])('%s -> %s', (raw, out) => expect(normalizeNigerianPhone(raw)).toBe(out));
  it.each(['0803123456', '05031234567', '+14165551234', 'abc', ''])(
    'rejects %s', (raw) => expect(normalizeNigerianPhone(raw)).toBeNull());
});
