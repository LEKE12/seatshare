import 'server-only';
import { redirect } from 'next/navigation';
import { requireActive } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { codeForMessage, NOT_COMPANY_ADMIN_MESSAGE } from '@/lib/auth/account-status';
import { getMembership } from './queries';

/** Active account plus an active admin membership of an active company; anyone else goes to /profile with a fixed code. */
export async function requireCompanyAdmin(): Promise<{ userId: string; companyId: string }> {
  const { userId } = await requireActive();
  const m = await getMembership(createAdminSupabase(), userId);
  if (!m || m.role !== 'admin') redirect(`/profile?e=${codeForMessage(NOT_COMPANY_ADMIN_MESSAGE)}`);
  return { userId, companyId: m.companyId };
}
