import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import type { IdentityProvider, NinResult } from './provider';
import { hashNin, isValidNin } from './nin';

export const CONSENT_VERSION = 'v1-2026-12';
export const MAX_FAILED_ATTEMPTS_24H = 5;
export const MIN_SELFIE_BYTES = 10_000;
export const MAX_SELFIE_BYTES = 5_000_000;
const MIN_MATCH_SCORE = 80;
const MIN_AGE = 18;
const PROVIDER_TIMEOUT_MS = 10_000;

export type VerifyPersonOutcome =
  | { status: 'verified' }
  | { status: 'rejected'; message: string }
  | { status: 'retry'; message: string };

type Db = SupabaseClient<Database>;

type Sniffed = { contentType: string; ext: string };

// The declared content type comes from the client, so decide from the actual bytes.
function sniffImage(b: Uint8Array): Sniffed | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { contentType: 'image/png', ext: 'png' };
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { contentType: 'image/webp', ext: 'webp' };
  return null;
}

export async function recordConsent(db: Db, userId: string): Promise<void> {
  const { error } = await db
    .from('profiles')
    .update({ consent_at: new Date().toISOString(), consent_version: CONSENT_VERSION })
    .eq('id', userId);
  if (error) throw new Error(`Could not record consent: ${error.message}`);
}

function ageOn(dob: string, now: Date): number {
  const [y, m, d] = dob.split('-').map(Number);
  let age = now.getUTCFullYear() - y;
  const before = now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d);
  if (before) age -= 1;
  return age;
}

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

export async function verifyPerson(
  deps: { db: Db; provider: IdentityProvider; ninSecret: string; now?: () => Date },
  input: { userId: string; nin: string; selfie: Uint8Array; selfieContentType?: string },
): Promise<VerifyPersonOutcome> {
  const { db, provider, ninSecret } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const { userId, nin, selfie } = input; // declared selfieContentType is ignored (untrusted)

  const log = async (result: 'passed' | 'failed' | 'error', reason?: string) => {
    const { error } = await db.from('verification_attempts').insert({
      user_id: userId, kind: 'nin_selfie', provider: provider.name, result, reason: reason ?? null,
      created_at: now.toISOString(),
    });
    // Never lose an attempt silently: the 24h cap depends on these rows.
    if (error) throw new Error(`Could not log verification attempt: ${error.message}`);
  };

  const { data: profile, error: profileErr } = await db
    .from('profiles').select('consent_at, verification_status').eq('id', userId).single();
  if (profileErr || !profile) throw new Error('Profile not found');

  if (!profile.consent_at) return { status: 'retry', message: 'Please accept the privacy notice first.' };
  if (profile.verification_status === 'verified') return { status: 'verified' };

  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const { count } = await db
    .from('verification_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('kind', 'nin_selfie').eq('result', 'failed')
    .gte('created_at', since).lte('created_at', now.toISOString());
  if ((count ?? 0) >= MAX_FAILED_ATTEMPTS_24H) {
    return { status: 'rejected', message: 'Too many attempts. Try again in 24 hours.' };
  }

  if (!isValidNin(nin)) return { status: 'retry', message: 'NIN must be 11 digits.' };

  const sniffed = sniffImage(selfie);
  if (!sniffed || selfie.byteLength < MIN_SELFIE_BYTES || selfie.byteLength > MAX_SELFIE_BYTES) {
    return { status: 'retry', message: 'Please take a clear selfie.' };
  }

  const ninHash = hashNin(nin, ninSecret);
  const duplicate = { status: 'rejected', message: 'This NIN is already linked to another account.' } as const;
  const { data: dup } = await db.from('profiles').select('id').eq('nin_hash', ninHash).neq('id', userId).limit(1);
  if (dup && dup.length > 0) {
    await log('failed', 'duplicate_nin');
    return duplicate;
  }

  let result: NinResult;
  try {
    result = await withTimeout(provider.verifyNinWithSelfie({ nin, selfie }), PROVIDER_TIMEOUT_MS);
  } catch {
    result = { ok: false, reason: 'provider_error' };
  }
  if (!result.ok) {
    if (result.reason === 'provider_error') {
      await log('error', 'provider_error');
      return { status: 'retry', message: "We couldn't reach the ID service, please try again." };
    }
    await log('failed', result.reason);
    return result.reason === 'not_found'
      ? { status: 'rejected', message: "We couldn't find that NIN." }
      : { status: 'rejected', message: "Your selfie didn't match your NIN photo." };
  }
  if (result.photoMatchScore < MIN_MATCH_SCORE) {
    await log('failed', 'selfie_mismatch');
    return { status: 'rejected', message: "Your selfie didn't match your NIN photo." };
  }

  if (ageOn(result.dateOfBirth, now) < MIN_AGE) {
    await log('failed', 'under_18');
    return { status: 'rejected', message: 'You must be 18 or older to use SeatShare.' };
  }

  const photoPath = `${userId}/profile.${sniffed.ext}`;
  const { error: uploadErr } = await db.storage
    .from('avatars').upload(photoPath, selfie, { contentType: sniffed.contentType, upsert: true });
  if (uploadErr) {
    await log('error', 'upload_failed');
    return { status: 'retry', message: 'Something went wrong, please try again.' };
  }

  const { error: updateErr } = await db.from('profiles').update({
    first_name: result.firstName,
    last_name: result.lastName,
    date_of_birth: result.dateOfBirth,
    gender: result.gender,
    photo_path: photoPath,
    nin_hash: ninHash,
    nin_last4: nin.slice(-4),
    verification_status: 'verified',
    verified_at: now.toISOString(),
  }).eq('id', userId);
  if (updateErr) {
    // Don't retain biometric data for a user who didn't get verified.
    await db.storage.from('avatars').remove([photoPath]);
    if (updateErr.code === '23505') {
      await log('failed', 'duplicate_nin');
      return duplicate;
    }
    await log('error', 'save_failed');
    return { status: 'retry', message: 'Something went wrong, please try again.' };
  }

  await log('passed');
  return { status: 'verified' };
}
