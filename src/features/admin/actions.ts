'use server';

import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import type { StepResult } from '@/features/driver/application';
import { adminCodeForMessage } from './messages';
import { approveApplication, rejectApplication } from './review';

const text = (f: FormData, k: string) => String(f.get(k) ?? '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function finish(result: StepResult, id: string, done: 'approved' | 'rejected'): never {
  if (result.ok) redirect(`/admin/drivers?done=${done}`);
  redirect(`/admin/drivers/${id}?error=${adminCodeForMessage(result.message)}`);
}

export async function approveAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const id = text(formData, 'id');
  if (!UUID.test(id)) redirect('/admin/drivers');
  const checks = {
    ownerNameMatches: formData.get('ownerNameMatches') === 'on',
    insuranceValid: formData.get('insuranceValid') === 'on',
    photosMatchPlate: formData.get('photosMatchPlate') === 'on',
  };
  finish(await approveApplication(createAdminSupabase(), userId, id, checks), id, 'approved');
}

export async function rejectAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const id = text(formData, 'id');
  if (!UUID.test(id)) redirect('/admin/drivers');
  finish(await rejectApplication(createAdminSupabase(), userId, id, text(formData, 'reason')), id, 'rejected');
}
