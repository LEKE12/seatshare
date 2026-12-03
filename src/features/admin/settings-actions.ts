'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { SETTINGS_FIELDS, type SettingsTable } from './settings-fields';
import { saveSettings } from './settings-save';

export type SettingsFormState = { message: string; ok: boolean } | null;

export async function saveSettingsAction(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const { userId } = await requireAdmin();
  const table = String(formData.get('table') ?? '');
  if (table !== 'pricing' && table !== 'policy') return { ok: false, message: 'Check the values: Unknown setting.' };
  const raw: Record<string, string> = {};
  for (const f of SETTINGS_FIELDS[table as SettingsTable]) raw[f.key] = String(formData.get(f.key) ?? '');
  const res = await saveSettings(createAdminSupabase(), userId, table, raw, new Date());
  if (res.ok) revalidatePath('/admin/settings');
  return res.ok ? { ok: true, message: 'Saved.' } : { ok: false, message: res.error };
}
