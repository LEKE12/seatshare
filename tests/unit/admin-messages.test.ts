import { describe, expect, it } from 'vitest';
import { adminCodeForMessage, adminMessageForCode } from '@/features/admin/messages';

describe('admin messages', () => {
  it('round-trips known messages and rejects tampered codes', () => {
    expect(adminMessageForCode(adminCodeForMessage('Already reviewed.'))).toBe('Already reviewed.');
    expect(adminMessageForCode(adminCodeForMessage("You can't review your own application."))).toBe("You can't review your own application.");
    expect(adminMessageForCode(adminCodeForMessage('weird'))).toBe('Something went wrong, please try again.');
    expect(adminMessageForCode('a99')).toBeUndefined();
    expect(adminMessageForCode('<script>')).toBeUndefined();
  });
});
