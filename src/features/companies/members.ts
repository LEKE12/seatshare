import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

export type StaffMember = {
  userId: string; name: string; role: 'staff' | 'admin'; joinedAt: Date; status: 'active' | 'removed';
};

/** Active members first (oldest first), then removed ones. */
export async function listStaff(db: SupabaseClient, companyId: string): Promise<StaffMember[]> {
  const { data, error } = await db
    .from('company_members')
    .select('user_id, role, status, joined_at, profiles(first_name, last_name)')
    .eq('company_id', companyId)
    .order('status', { ascending: true })
    .order('joined_at', { ascending: true })
    .order('user_id', { ascending: true })
    .limit(1000);
  if (error) throw new Error(`listStaff: ${error.message}`);
  return (data ?? []).map((r) => {
    const p = r.profiles as unknown as { first_name: string | null; last_name: string | null } | null;
    return {
      userId: r.user_id,
      name: [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Unnamed',
      role: r.role === 'admin' ? 'admin' : 'staff',
      joinedAt: new Date(r.joined_at),
      status: r.status === 'removed' ? 'removed' : 'active',
    };
  });
}

export type InviteRow = { email: string; createdAt: Date; expiresAt: Date; acceptedAt: Date | null };

export async function listInvites(db: SupabaseClient, companyId: string): Promise<InviteRow[]> {
  const { data, error } = await db
    .from('company_invites')
    .select('email, created_at, expires_at, accepted_at')
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(`listInvites: ${error.message}`);
  return (data ?? []).map((r) => ({
    email: r.email, createdAt: new Date(r.created_at), expiresAt: new Date(r.expires_at),
    acceptedAt: r.accepted_at ? new Date(r.accepted_at) : null,
  }));
}
