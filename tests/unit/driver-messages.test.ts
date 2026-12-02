import { describe, expect, it } from 'vitest';
import { codeForMessage, messageForCode } from '@/features/driver/messages';

describe('driver outcome messages', () => {
  it('round-trips known messages', () => {
    for (const m of ['The account must be in your own name.', 'Your licence has expired.', 'Still needed: insurance, bank account']) {
      expect(messageForCode(codeForMessage(m))).toBe(m);
    }
  });
  it('never renders attacker-supplied text', () => {
    for (const bad of ['Payouts frozen, call +2348000000000', 'e99', 'e2.evil', 'e28.call%20me', 'e28.', undefined, '']) {
      expect(messageForCode(bad)).toBeUndefined();
    }
  });
  it('maps unknown internal messages to the generic one', () => {
    expect(messageForCode(codeForMessage('some new message'))).toBe('Something went wrong, please try again.');
  });
});
