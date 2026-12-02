import { describe, expect, it } from 'vitest';
import { codeForMessage, messageForCode } from '@/features/booking/messages';

describe('booking messages', () => {
  it('round-trips every fixed message and rejects tampered codes', () => {
    for (const m of [
      'Verify your identity to book.', "You can't book your own trip.", "This ride isn't available.",
      'There are no seats left in that period.', 'Prices or seats changed. Please review again.',
      'This ride just filled up.', 'You already have a seat on this ride.', 'This ride has already left.', 'Too close to departure to request this seat.',
    ]) expect(messageForCode(codeForMessage(m))).toBe(m);
    expect(messageForCode(codeForMessage('anything else'))).toBe('Something went wrong, please try again.');
    expect(messageForCode('e999')).toBeUndefined();
    expect(messageForCode('<script>')).toBeUndefined();
    expect(messageForCode(undefined)).toBeUndefined();
  });
});
