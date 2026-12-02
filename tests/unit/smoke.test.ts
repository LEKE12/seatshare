import { describe, expect, it } from 'vitest';
import { env } from '@/lib/env';

describe('env', () => {
  it('uses the fake identity provider under test', () => {
    expect(env.IDENTITY_PROVIDER).toBe('fake');
    expect(env.BANK_RESOLVER).toBe('fake');
  });
});
