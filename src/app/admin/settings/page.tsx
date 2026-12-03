import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { PageHeader } from '@/components/ui';
import { SETTINGS_FIELDS, type SettingsTable } from '@/features/admin/settings-fields';
import { SettingsForm, type FieldValue } from './settings-form';

export const dynamic = 'force-dynamic';

async function load(table: SettingsTable): Promise<FieldValue[]> {
  const { data } = await createAdminSupabase()
    .from(table === 'pricing' ? 'pricing_settings' : 'policy_settings').select('*').eq('id', 1).single();
  const row = (data ?? {}) as Record<string, number | string>;
  return SETTINGS_FIELDS[table].map((f) => {
    const n = Number(row[f.key] ?? 0);
    // Whole naira show without decimals; otherwise two decimals.
    const value = f.kind === 'naira' ? (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2)) : String(n);
    return { ...f, value };
  });
}

export default async function AdminSettingsPage() {
  await requireAdmin();
  const [pricing, policy] = await Promise.all([load('pricing'), load('policy')]);
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 p-4">
      <PageHeader title="Settings" />
      <SettingsForm table="pricing" title="Pricing" fields={pricing} />
      <SettingsForm table="policy" title="Policy" fields={policy} />
    </main>
  );
}
