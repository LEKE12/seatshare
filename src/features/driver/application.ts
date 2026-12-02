import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { IdentityProvider, LicenceResult } from '@/features/identity/provider';
import { EXT_FOR_TYPE, sniffFileType } from '@/lib/files/sniff';
import { NIGERIAN_BANKS } from './banks';
import type { BankResolver, ResolveResult } from './bank-resolver';
import { namesMatch } from './names';
import { isLicenceCurrent, licenceSchema, vehicleSchema } from './validation';

type Db = SupabaseClient<Database>;
type Row = Database['public']['Tables']['driver_applications']['Row'];
type DocumentKind = Database['public']['Enums']['document_kind'];
type Profile = { first_name: string; last_name: string; date_of_birth: string };

export type StepResult = { ok: true } | { ok: false; message: string };
type Deps = { db: Db; provider: IdentityProvider; banks: BankResolver; now?: () => Date };

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_PDF_BYTES = 4 * 1024 * 1024;
const PDF_KINDS: ReadonlyArray<DocumentKind> = ['vehicle_papers', 'insurance'];
const DOCUMENT_KINDS: ReadonlyArray<DocumentKind> = ['vehicle_front', 'vehicle_back', 'vehicle_interior', 'vehicle_papers', 'insurance'];
const PROVIDER_TIMEOUT_MS = 10_000;

const MAX_FAILED_ATTEMPTS_24H = 5;
export const TOO_MANY_ATTEMPTS = 'Too many attempts. Try again in 24 hours.';

const fail = (message: string): StepResult => ({ ok: false, message });
const UNVERIFIED = 'Please verify your identity first.';
const UNAVAILABLE = 'Something went wrong, please try again.';

export type DriverApplicationView = {
  id: string;
  status: Row['status'];
  licenceNumber: string | null;
  licenceExpiry: string | null;
  licenceVerifiedAt: string | null;
  plate: string | null;
  make: string | null;
  model: string | null;
  colour: string | null;
  year: number | null;
  seats: number | null;
  bankCode: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  bankVerifiedAt: string | null;
  submittedAt: string | null;
  rejectionReason: string | null;
  documents: { kind: DocumentKind; storagePath: string }[];
};

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer!);
  }
}

type Editable = { profile: Profile; app: Row };

/** Checks the user is verified, creates the draft if missing, and enforces the editable states. */
async function openForEdit(deps: Deps, userId: string): Promise<Editable | StepResult> {
  const { db } = deps;
  const { data: profile } = await db
    .from('profiles').select('first_name, last_name, date_of_birth, verification_status').eq('id', userId).single();
  if (!profile || profile.verification_status !== 'verified' || !profile.first_name || !profile.last_name || !profile.date_of_birth) {
    return fail(UNVERIFIED);
  }

  let { data: app } = await db.from('driver_applications').select('*').eq('user_id', userId).maybeSingle();
  if (!app) {
    const ins = await db.from('driver_applications').insert({ user_id: userId, status: 'draft' }).select('*').single();
    if (ins.error) {
      // Lost a race with a concurrent request: use the row that won.
      if (ins.error.code !== '23505') throw new Error(`Could not create application: ${ins.error.message}`);
      app = (await db.from('driver_applications').select('*').eq('user_id', userId).single()).data;
    } else {
      app = ins.data;
    }
  }
  if (!app) throw new Error('Application not found');
  if (app.status === 'approved') return fail('Your application has already been approved.');
  if (app.status === 'submitted') return fail('Your application is under review.');
  return {
    profile: { first_name: profile.first_name, last_name: profile.last_name, date_of_birth: profile.date_of_birth },
    app,
  };
}

const isStepResult = (v: Editable | StepResult): v is StepResult => 'ok' in v;

async function update(deps: Deps, app: Row, patch: Database['public']['Tables']['driver_applications']['Update']) {
  const now = (deps.now ?? (() => new Date()))();
  const { error, data } = await deps.db
    .from('driver_applications')
    .update({ ...patch, status: 'draft', updated_at: now.toISOString() })
    .eq('id', app.id).in('status', ['draft', 'rejected'])
    .select('id');
  if (error) return error;
  if (!data || data.length === 0) return { code: 'locked', message: 'locked' };
  return null;
}

async function logAttempt(deps: Deps, userId: string, kind: 'drivers_licence' | 'bank_account', provider: string, result: 'passed' | 'failed' | 'error', reason?: string) {
  const now = (deps.now ?? (() => new Date()))();
  const { error } = await deps.db.from('verification_attempts').insert({
    user_id: userId, kind, provider, result, reason: reason ?? null, created_at: now.toISOString(),
  });
  if (error) throw new Error(`Could not log verification attempt: ${error.message}`);
}

/** Failed lookups of this kind in the rolling 24h before deps.now(); errors don't count. */
async function overAttemptCap(deps: Deps, userId: string, kind: 'drivers_licence' | 'bank_account'): Promise<boolean> {
  const now = (deps.now ?? (() => new Date()))();
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const { count, error } = await deps.db
    .from('verification_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('kind', kind).eq('result', 'failed')
    .gte('created_at', since).lte('created_at', now.toISOString());
  if (error) throw new Error(`Could not count verification attempts: ${error.message}`);
  return (count ?? 0) >= MAX_FAILED_ATTEMPTS_24H;
}

export async function saveLicence(deps: Deps, userId: string, input: { licenceNumber: string }): Promise<StepResult> {
  const opened = await openForEdit(deps, userId);
  if (isStepResult(opened)) return opened;
  const { profile, app } = opened;

  const parsed = licenceSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  const licenceNumber = parsed.data.licenceNumber;
  if (await overAttemptCap(deps, userId, 'drivers_licence')) return fail(TOO_MANY_ATTEMPTS);

  let result: LicenceResult;
  try {
    result = await withTimeout(
      deps.provider.verifyDriversLicence({ licenceNumber, dateOfBirth: profile.date_of_birth }),
      PROVIDER_TIMEOUT_MS,
    );
  } catch {
    result = { ok: false, reason: 'provider_error' };
  }
  const name = deps.provider.name;
  if (!result.ok) {
    if (result.reason === 'provider_error') {
      await logAttempt(deps, userId, 'drivers_licence', name, 'error', 'provider_error');
      return fail("We couldn't reach the ID service, please try again.");
    }
    await logAttempt(deps, userId, 'drivers_licence', name, 'failed', 'not_found');
    return fail("We couldn't verify that licence.");
  }
  if (!namesMatch({ firstName: profile.first_name, lastName: profile.last_name }, `${result.firstName} ${result.lastName}`)) {
    await logAttempt(deps, userId, 'drivers_licence', name, 'failed', 'name_mismatch');
    return fail('This licence is not in your name.');
  }
  const now = (deps.now ?? (() => new Date()))();
  if (!isLicenceCurrent(result.expiryDate, now)) {
    await logAttempt(deps, userId, 'drivers_licence', name, 'failed', 'expired');
    return fail('Your licence has expired.');
  }
  await logAttempt(deps, userId, 'drivers_licence', name, 'passed');

  const err = await update(deps, app, {
    licence_number: licenceNumber, licence_expiry: result.expiryDate, licence_verified_at: now.toISOString(),
  });
  if (err) return err.code === 'locked' ? fail('Your application is under review.') : fail(UNAVAILABLE);
  return { ok: true };
}

const DUPLICATE_PLATE = 'This vehicle is already registered.';

export async function saveVehicle(deps: Deps, userId: string, input: unknown): Promise<StepResult> {
  const opened = await openForEdit(deps, userId);
  if (isStepResult(opened)) return opened;
  const { app } = opened;

  const parsed = vehicleSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(issue.path[0] === 'plate' ? 'Enter a valid Nigerian plate number, e.g. ABC123DE.' : `Check the vehicle ${String(issue.path[0] ?? 'details')}.`);
  }
  const v = parsed.data;

  const { data: dup } = await deps.db.from('driver_applications').select('id').eq('plate', v.plate).neq('id', app.id).limit(1);
  if (dup && dup.length > 0) return fail(DUPLICATE_PLATE);

  const err = await update(deps, app, {
    plate: v.plate, make: v.make, model: v.model, colour: v.colour, year: v.year, seats: v.seats,
  });
  if (err) {
    if (err.code === '23505') return fail(DUPLICATE_PLATE);
    return err.code === 'locked' ? fail('Your application is under review.') : fail(UNAVAILABLE);
  }
  return { ok: true };
}

export async function saveDocument(
  deps: Deps,
  userId: string,
  kind: DocumentKind,
  file: { bytes: Uint8Array; contentType: string },
): Promise<StepResult> {
  const opened = await openForEdit(deps, userId);
  if (isStepResult(opened)) return opened;
  const { app } = opened;
  const { db } = deps;

  if (!DOCUMENT_KINDS.includes(kind)) return fail(UNAVAILABLE);
  // The declared contentType is client-controlled; decide from the bytes.
  const type = sniffFileType(file.bytes);
  if (!type) return fail('Please upload a JPG, PNG, WebP or PDF file.');
  if (type === 'application/pdf' && !PDF_KINDS.includes(kind)) return fail('Please upload a JPG, PNG or WebP photo.');
  if (type === 'application/pdf') {
    if (file.bytes.byteLength > MAX_PDF_BYTES) return fail('That file is too large (max 4 MB).');
  } else if (file.bytes.byteLength > MAX_IMAGE_BYTES) {
    return fail('That file is too large (max 8 MB).');
  }

  const path = `${userId}/${kind}-${randomUUID()}.${EXT_FOR_TYPE[type]}`;
  const { error: uploadErr } = await db.storage.from('driver-docs').upload(path, file.bytes, { contentType: type });
  if (uploadErr) return fail(UNAVAILABLE);

  const { data: previous } = await db
    .from('driver_documents').select('storage_path').eq('application_id', app.id).eq('kind', kind).maybeSingle();
  const { error: dbErr } = await db
    .from('driver_documents')
    .upsert({ application_id: app.id, kind, storage_path: path }, { onConflict: 'application_id,kind' });
  if (dbErr) {
    await db.storage.from('driver-docs').remove([path]);
    return fail(UNAVAILABLE);
  }

  // Atomic status-guarded touch; if a submit slipped in since openForEdit, undo the write.
  const err = await update(deps, app, {});
  if (err) {
    if (previous) {
      await db.from('driver_documents')
        .upsert({ application_id: app.id, kind, storage_path: previous.storage_path }, { onConflict: 'application_id,kind' });
    } else {
      await db.from('driver_documents').delete().eq('application_id', app.id).eq('kind', kind);
    }
    await db.storage.from('driver-docs').remove([path]);
    return err.code === 'locked' ? fail('Your application is under review.') : fail(UNAVAILABLE);
  }
  if (previous && previous.storage_path !== path) await db.storage.from('driver-docs').remove([previous.storage_path]);
  return { ok: true };
}

export async function saveBankAccount(
  deps: Deps,
  userId: string,
  input: { bankCode: string; accountNumber: string },
): Promise<StepResult> {
  const opened = await openForEdit(deps, userId);
  if (isStepResult(opened)) return opened;
  const { profile, app } = opened;

  const bankCode = String(input.bankCode ?? '').trim();
  const accountNumber = String(input.accountNumber ?? '').trim();
  if (!NIGERIAN_BANKS.some((b) => b.code === bankCode)) return fail('Please choose your bank.');
  if (!/^\d{10}$/.test(accountNumber)) return fail('Account number must be 10 digits.');

  if (await overAttemptCap(deps, userId, 'bank_account')) return fail(TOO_MANY_ATTEMPTS);

  let result: ResolveResult;
  try {
    result = await withTimeout(deps.banks.resolve(bankCode, accountNumber), PROVIDER_TIMEOUT_MS);
  } catch {
    result = { ok: false, reason: 'provider_error' };
  }
  const name = 'bank-resolver';
  if (!result.ok) {
    if (result.reason === 'provider_error') {
      await logAttempt(deps, userId, 'bank_account', name, 'error', 'provider_error');
      return fail("We couldn't reach the bank service, please try again.");
    }
    await logAttempt(deps, userId, 'bank_account', name, 'failed', 'not_found');
    return fail("We couldn't find that account.");
  }
  if (!namesMatch({ firstName: profile.first_name, lastName: profile.last_name }, result.accountName)) {
    await logAttempt(deps, userId, 'bank_account', name, 'failed', 'name_mismatch');
    return fail('The account must be in your own name.');
  }
  await logAttempt(deps, userId, 'bank_account', name, 'passed');

  const now = (deps.now ?? (() => new Date()))();
  const err = await update(deps, app, {
    bank_code: bankCode, bank_account_number: accountNumber, bank_account_name: result.accountName,
    bank_verified_at: now.toISOString(),
  });
  if (err) return err.code === 'locked' ? fail('Your application is under review.') : fail(UNAVAILABLE);
  return { ok: true };
}

export async function submitApplication(deps: Deps, userId: string): Promise<StepResult> {
  const opened = await openForEdit(deps, userId);
  if (isStepResult(opened)) return opened;
  const { app } = opened;

  const { data: docs } = await deps.db.from('driver_documents').select('kind').eq('application_id', app.id);
  const have = new Set((docs ?? []).map((d) => d.kind));
  const missing: string[] = [];
  if (!app.licence_verified_at) missing.push('licence');
  if (!app.plate) missing.push('vehicle');
  for (const k of DOCUMENT_KINDS) if (!have.has(k)) missing.push(k.replace('_', ' '));
  if (!app.bank_verified_at) missing.push('bank account');
  if (missing.length > 0) return fail(`Still needed: ${missing.join(', ')}`);

  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await deps.db
    .from('driver_applications')
    .update({ status: 'submitted', submitted_at: now.toISOString(), updated_at: now.toISOString(), rejection_reason: null })
    .eq('id', app.id).in('status', ['draft', 'rejected'])
    .select('id');
  if (error) return fail(UNAVAILABLE);
  if (!data || data.length === 0) return fail('Your application is under review.');
  return { ok: true };
}

export async function getApplication(db: Db, userId: string): Promise<DriverApplicationView | null> {
  const { data: a } = await db.from('driver_applications').select('*').eq('user_id', userId).maybeSingle();
  if (!a) return null;
  const { data: docs } = await db.from('driver_documents').select('kind, storage_path').eq('application_id', a.id);
  return {
    id: a.id, status: a.status,
    licenceNumber: a.licence_number, licenceExpiry: a.licence_expiry, licenceVerifiedAt: a.licence_verified_at,
    plate: a.plate, make: a.make, model: a.model, colour: a.colour, year: a.year, seats: a.seats,
    bankCode: a.bank_code, bankAccountNumber: a.bank_account_number, bankAccountName: a.bank_account_name,
    bankVerifiedAt: a.bank_verified_at, submittedAt: a.submitted_at, rejectionReason: a.rejection_reason,
    documents: (docs ?? []).map((d) => ({ kind: d.kind, storagePath: d.storage_path })),
  };
}
