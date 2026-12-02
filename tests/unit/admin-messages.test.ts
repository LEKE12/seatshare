import { describe, expect, it } from 'vitest';
import { adminCodeForMessage, adminMessageForCode } from '@/features/admin/messages';

describe('admin messages', () => {
  it('round-trips known messages and rejects tampered codes', () => {
    expect(adminMessageForCode(adminCodeForMessage('Already reviewed.'))).toBe('Already reviewed.');
    expect(adminCodeForMessage('weird')).toBe('a3');
    expect(adminMessageForCode('a9')).toBeUndefined();
    expect(adminMessageForCode('<script>')).toBeUndefined();
  });
});
