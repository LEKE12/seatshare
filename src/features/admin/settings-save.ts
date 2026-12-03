import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { nairaToKobo } from '@/lib/money';
import { SETTINGS_FIELDS, type SettingField, type SettingsTable } from './settings-fields';

export type SettingsResult = { ok: true } | { ok: false; error: string };

const fail = (reason: string): SettingsResult => ({ ok: false, error: `Check the values: ${reason}` });
const BAND_RULE = 'Max band must be at least Min band.';

function fieldSchema(f: SettingField) {
  const base = f.kind === 'naira'
    ? z.string().trim().transform((s, ctx) => {
        const kobo = nairaToKobo(s);
        if (kobo === null) { ctx.addIssue({ code: 'custom', message: `${f.label} must be an amount in naira with at most 2 decimals.` }); return z.NEVER; }
        return kobo;
      })
    : z.string().trim().regex(/^\d{1,9}$/, `${f.label} must be a whole number of zero or more.`).transform(Number);
  return base.refine((v) => v >= (f.min ?? 0), `${f.label} must be at least ${f.min ?? 0}.`)
    .refine((v) => f.max === undefined || v <= f.max, `${f.label} must be at most ${f.max}.`);
}

/** Validates the submitted form text for one settings table, returning column -> integer. */
export function parseSettings(table: SettingsTable, raw: Record<string, string>): { ok: true; values: Record<string, number> } | { ok: false; error: string } {
  const fields = SETTINGS_FIELDS[table];
  const schema = z.object(Object.fromEntries(fields.map((f) => [f.key, fieldSchema(f)]))).strict()
    .refine((v) => table !== 'pricing' || (v.band_max_pct as number) >= (v.band_min_pct as number), { message: BAND_RULE });
  const unknown = Object.keys(raw).filter((k) => !fields.some((f) => f.key === k));
  if (unknown.length) return { ok: false, error: 'Check the values: Unknown setting.' };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: `Check the values: ${parsed.error.issues[0]?.message ?? 'Invalid value.'}` };
  return { ok: true, values: parsed.data as Record<string, number> };
}

/** A database check-constraint message in plain words (the SQL checks are the final guard). */
export function plainReasonForDbError(message: string, table: SettingsTable): string {
  if (/band_max_pct/.test(message) && /check/i.test(message)) return BAND_RULE;
  const key = SETTINGS_FIELDS[table].find((f) => message.includes(f.key));
  return key ? `${key.label} is out of range.` : 'A value is out of range.';
}

/** Validates, then writes through the service-role RPC (which audits). No auth here: callers guard first. */
export async function saveSettings(
  db: SupabaseClient, adminId: string, table: SettingsTable, raw: Record<string, string>, now: Date,
): Promise<SettingsResult> {
  const parsed = parseSettings(table, raw);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { error } = await db.rpc('admin_update_settings', {
    p_admin: adminId, p_table: table, p_values: parsed.values, p_now: now.toISOString(),
  });
  if (!error) return { ok: true };
  if (/violates check constraint/.test(error.message)) return fail(plainReasonForDbError(error.message, table));
  if (/UNKNOWN_SETTING|UNKNOWN_TABLE/.test(error.message)) return fail('Unknown setting.');
  if (/NOT_ADMIN/.test(error.message)) return { ok: false, error: 'Only staff can change settings.' };
  return { ok: false, error: 'Something went wrong, please try again.' };
}
