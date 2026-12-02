import { beforeEach, describe, expect, it, vi } from 'vitest';

let calls = 0;
let result: { data: { verification_status?: string; status?: string } | null; error: { message: string } | null };
vi.mock('next/navigation', () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  notFound: () => { throw new Error('NOTFOUND'); },
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1', phone: '2348000000000' } } }) } }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({ from: () => ({ select: () => ({ eq: () => ({ single: async () => (++calls === 1 ? { data: { verification_status: 'verified', consent_at: 'x' }, error: null } : result) }) }) }) }),
}));
vi.mock('@/features/admin/review', () => ({ NotAdminError: class extends Error {}, assertAdmin: async () => {} }));

import { requireActive } from '@/lib/auth/guards';

describe('requireActive', () => {
  beforeEach(() => { calls = 0; result = { data: { verification_status: 'verified', status: 'active' }, error: null }; });
  it('lets an active verified user through', async () => {
    expect(await requireActive()).toEqual({ userId: 'u1' });
  });
  it('redirects paused users to /profile with the fixed code', async () => {
    result = { data: { verification_status: 'verified', status: 'paused' }, error: null };
    await expect(requireActive()).rejects.toThrow('REDIRECT /profile?e=e0');
  });
  it('fails closed when the profile cannot be read', async () => {
    result = { data: null, error: { message: 'boom' } };
    await expect(requireActive()).rejects.toThrow('REDIRECT /login');
  });
});
