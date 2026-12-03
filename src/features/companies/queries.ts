import type { SupabaseClient } from '@supabase/supabase-js';
import type { Membership } from './types';

/** The user's active membership of an active company, or null. */
export async function getMembership(db: SupabaseClient, userId: string): Promise<Membership | null> {
  const { data, error } = await db
    .from('company_members')
    .select('company_id, role, companies!inner(name, status)')
    .eq('user_id', userId)
    .eq('status', 'active')
    .eq('companies.status', 'active')
    .maybeSingle();
  if (error) throw new Error(`getMembership: ${error.message}`);
  if (!data) return null;
  const company = data.companies as unknown as { name: string };
  return { companyId: data.company_id, companyName: company.name, role: data.role === 'admin' ? 'admin' : 'staff' };
}
