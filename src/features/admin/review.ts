import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { StepResult } from '@/features/driver/application';

type Db = SupabaseClient<Database>;
type DocumentKind = Database['public']['Enums']['document_kind'];

export class NotAdminError extends Error {}

export const CHECKLIST = [
  { key: 'ownerNameMatches', label: 'Owner name on vehicle papers matches NIN name' },
  { key: 'insuranceValid', label: 'Insurance certificate is current' },
  { key: 'photosMatchPlate', label: 'Photos show the same car and plate' },
] as const;
export type Checks = { ownerNameMatches: boolean; insuranceValid: boolean; photosMatchPlate: boolean };

export const ALREADY_REVIEWED = 'Already reviewed.';
export const CHECKS_REQUIRED = 'Please confirm all three checks.';
export const OWN_APPLICATION = "You can't review your own application.";
export const REASON_INVALID = 'Please give a reason of 10 to 500 characters.';
const UNAVAILABLE = 'Something went wrong, please try again.';
const SIGNED_URL_SECONDS = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (message: string): StepResult => ({ ok: false, message });

export async function assertAdmin(db: Db, userId: string): Promise<void> {
  const { data, error } = await db.from('profiles').select('is_admin, status').eq('id', userId).maybeSingle();
  if (error) throw new Error(`Could not check admin status: ${error.message}`);
  // A paused or removed admin has no admin powers.
  if (!data?.is_admin || data.status !== 'active') throw new NotAdminError('Not an admin');
}

const fullName = (p: { first_name: string | null; last_name: string | null } | null) =>
  [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Unknown';

export type PendingApplicationRow = {
  id: string; fullName: string; plate: string | null; make: string | null; model: string | null;
  submittedAt: string | null; daysWaiting: number;
};

export async function listPendingApplications(db: Db, now: Date = new Date()): Promise<PendingApplicationRow[]> {
  const { data, error } = await db
    .from('driver_applications')
    .select('id, plate, make, model, submitted_at, profiles!driver_applications_user_id_fkey(first_name, last_name)')
    .eq('status', 'submitted')
    .order('submitted_at', { ascending: true });
  if (error) throw new Error(`Could not list applications: ${error.message}`);
  return (data ?? []).map((r) => {
    const profile = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
    const days = r.submitted_at ? Math.max(0, Math.floor((now.getTime() - new Date(r.submitted_at).getTime()) / 86_400_000)) : 0;
    return { id: r.id, fullName: fullName(profile ?? null), plate: r.plate, make: r.make, model: r.model, submittedAt: r.submitted_at, daysWaiting: days };
  });
}

export type ReviewView = {
  id: string; status: Database['public']['Enums']['application_status'];
  fullName: string; gender: string | null; dateOfBirth: string | null; avatarUrl: string | null;
  licenceNumber: string | null; licenceExpiry: string | null;
  bankCode: string | null; bankAccountNumber: string | null; bankAccountName: string | null;
  plate: string | null; make: string | null; model: string | null; colour: string | null; year: number | null; seats: number | null;
  submittedAt: string | null; rejectionReason: string | null;
  documents: { kind: DocumentKind; url: string | null; isPdf: boolean }[];
};

export async function getApplicationForReview(db: Db, id: string): Promise<ReviewView> {
  if (!UUID.test(id)) throw new Error('Application not found');
  const { data: a, error } = await db.from('driver_applications').select('*').eq('id', id).maybeSingle();
  if (error || !a) throw new Error('Application not found');
  const { data: p } = await db
    .from('profiles').select('first_name, last_name, gender, date_of_birth, photo_path').eq('id', a.user_id).maybeSingle();
  const { data: docs } = await db.from('driver_documents').select('kind, storage_path').eq('application_id', id);

  const avatarUrl = p?.photo_path
    ? (await db.storage.from('avatars').createSignedUrl(p.photo_path, SIGNED_URL_SECONDS)).data?.signedUrl ?? null
    : null;
  const documents = await Promise.all((docs ?? []).map(async (d) => ({
    kind: d.kind,
    url: (await db.storage.from('driver-docs').createSignedUrl(d.storage_path, SIGNED_URL_SECONDS)).data?.signedUrl ?? null,
    isPdf: d.storage_path.toLowerCase().endsWith('.pdf'),
  })));
  return {
    id: a.id, status: a.status, fullName: fullName(p ?? null), gender: p?.gender ?? null, dateOfBirth: p?.date_of_birth ?? null,
    avatarUrl, licenceNumber: a.licence_number, licenceExpiry: a.licence_expiry,
    bankCode: a.bank_code, bankAccountNumber: a.bank_account_number, bankAccountName: a.bank_account_name,
    plate: a.plate, make: a.make, model: a.model, colour: a.colour, year: a.year, seats: a.seats,
    submittedAt: a.submitted_at, rejectionReason: a.rejection_reason, documents,
  };
}

type Outcome = Database['public']['Tables']['driver_applications']['Update'];

/** Atomic: only a row still 'submitted' is updated; the audit row is written after. */
async function review(db: Db, adminId: string, id: string, patch: Outcome, action: string, details: Record<string, unknown>): Promise<StepResult> {
  if (!UUID.test(id)) return fail(ALREADY_REVIEWED);
  const { data: target } = await db.from('driver_applications').select('user_id').eq('id', id).maybeSingle();
  if (target?.user_id === adminId) return fail(OWN_APPLICATION);
  const now = new Date().toISOString();
  const { data, error } = await db
    .from('driver_applications')
    .update({ ...patch, reviewed_by: adminId, reviewed_at: now, updated_at: now })
    .eq('id', id).eq('status', 'submitted')
    .select('id');
  if (error) return fail(UNAVAILABLE);
  if (!data || data.length === 0) return fail(ALREADY_REVIEWED);
  const { error: auditErr } = await db.from('admin_audit_log').insert({ admin_id: adminId, action, target_id: id, details: details as never });
  if (auditErr) return fail(UNAVAILABLE);
  return { ok: true };
}

export async function approveApplication(db: Db, adminId: string, id: string, checks: Checks): Promise<StepResult> {
  if (!CHECKLIST.every((c) => checks?.[c.key] === true)) return fail(CHECKS_REQUIRED);
  return review(db, adminId, id, { status: 'approved', rejection_reason: null }, 'driver_approved', { checks });
}

export async function rejectApplication(db: Db, adminId: string, id: string, reason: string): Promise<StepResult> {
  const trimmed = String(reason ?? '').trim();
  if (trimmed.length < 10 || trimmed.length > 500) return fail(REASON_INVALID);
  return review(db, adminId, id, { status: 'rejected', rejection_reason: trimmed }, 'driver_rejected', { reason: trimmed });
}
