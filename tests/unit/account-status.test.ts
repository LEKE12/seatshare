import { describe, expect, it } from 'vitest';
import { mayAnswerRideCheck, accountBlockMessage, codeForMessage, messageForCode, PAUSED_MESSAGE } from '@/lib/auth/account-status';

describe('accountBlockMessage', () => {
  it('blocks paused and removed accounts only', () => {
    expect(accountBlockMessage('active')).toBeNull();
    expect(accountBlockMessage('paused')).toBe('Your account is paused. Contact support.');
    expect(accountBlockMessage('removed')).toBe('Your account is paused. Contact support.');
    expect(accountBlockMessage(null)).toBe(PAUSED_MESSAGE); // fails closed
    expect(accountBlockMessage(undefined)).toBe(PAUSED_MESSAGE);
  });
  it('round-trips through a fixed code and never renders arbitrary text', () => {
    expect(messageForCode(codeForMessage(PAUSED_MESSAGE))).toBe(PAUSED_MESSAGE);
    for (const bad of ['evil', 'e99', undefined, '']) expect(messageForCode(bad)).toBeUndefined();
  });
});

describe('mayAnswerRideCheck', () => {
  it('lets active and paused users answer, never removed, unknown or missing (fail closed)', () => {
    expect(mayAnswerRideCheck('active')).toBe(true);
    expect(mayAnswerRideCheck('paused')).toBe(true);
    expect(mayAnswerRideCheck('removed')).toBe(false);
    expect(mayAnswerRideCheck(null)).toBe(false);
    expect(mayAnswerRideCheck(undefined)).toBe(false);
    expect(mayAnswerRideCheck('banned' as never)).toBe(false);
  });
});
