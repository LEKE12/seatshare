import { describe, expect, it } from 'vitest';
import { codeForMessage, messageForCode } from '@/features/trips/messages';

describe('trip outcome messages', () => {
  it('round-trips known messages', () => {
    for (const m of [
      'Only approved drivers can post trips.', 'Choose 2 to 6 different stops.', 'Enter a departure time like 06:45.',
      'Choose a date within the next 60 days.', 'Choose at least one day.', 'End date must be after the start date.',
      'Price must be between ₦28 and ₦48 per km.', 'Only women drivers can offer women-only rides.', 'You can offer at most 3 seats.', 'Choose a departure time later today.', 'Only company members can post company trips.',
    ]) {
      expect(messageForCode(codeForMessage(m))).toBe(m);
    }
  });
  it('never renders attacker-supplied text', () => {
    for (const bad of ['evil', 'e99', 'e100.9', 'e100.3x', 'e1.2', undefined, '']) expect(messageForCode(bad)).toBeUndefined();
  });
  it('maps unknown messages to the generic one', () => {
    expect(messageForCode(codeForMessage('boom'))).toBe('Something went wrong, please try again.');
  });
});
