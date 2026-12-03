import type { SupabaseClient } from '@supabase/supabase-js';

import { notifyRemovedDriverPassengers } from '../src/features/cancel/notify-removed';
import type { Notifier } from '../src/features/notify/notifier';

type AnyDb = SupabaseClient<any, any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** GoTrue ignores a null/empty phone and insists on E.164 digits, so detach with a unique unassigned-prefix number (999). */
function placeholderPhone(uid: string): string {
  return `999${(BigInt(`0x${uid.replace(/-/g, '').slice(0, 12)}`) % BigInt(1_000_000_000_000)).toString().padStart(12, '0')}`;
}

async function removeFolder(db: AnyDb, bucket: 'avatars' | 'driver-docs', uid: string): Promise<number> {
  let removed = 0;
  for (;;) {
    const { data, error } = await db.storage.from(bucket).list(uid, { limit: 1000 });
    if (error) throw new Error(`Could not list ${bucket}/${uid}: ${error.message}`);
    if (!data || data.length === 0) return removed;
    const { error: rmErr } = await db.storage.from(bucket).remove(data.map((f) => `${uid}/${f.name}`));
    if (rmErr) throw new Error(`Could not remove from ${bucket}: ${rmErr.message}`);
    removed += data.length;
  }
}

async function hasMoneyRows(db: AnyDb, uid: string): Promise<boolean> {
  const exists = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
    const { count, error } = await q;
    if (error) throw new Error(`Could not check money rows for ${uid}: ${error.message}`);
    return (count ?? 0) > 0;
  };
  const head = { count: 'exact', head: true } as const;
  if (await exists(db.from('payments').select('id', head).eq('passenger_id', uid))) return true;
  if (await exists(db.from('bookings').select('id', head).eq('passenger_id', uid))) return true;
  if (await exists(db.from('ledger_entries').select('id', head).eq('driver_id', uid))) return true;
  if (await exists(db.from('driver_strikes').select('id', head).eq('driver_id', uid))) return true;
  // Company membership and invites reference the profile with ON DELETE RESTRICT: keep (anonymise) such users.
  if (await exists(db.from('company_members').select('user_id', head).eq('user_id', uid))) return true;
  if (await exists(db.from('company_invites').select('token_hash', head).or(`invited_by.eq.${uid},accepted_by.eq.${uid}`))) return true;
  const { data: trips, error } = await db.from('trips').select('id').eq('driver_id', uid);
  if (error) throw new Error(`Could not list trips for ${uid}: ${error.message}`);
  const tripIds = (trips ?? []).map((t: { id: string }) => t.id);
  if (tripIds.length === 0) return false;
  const { data: insts, error: iErr } = await db.from('trip_instances').select('id').in('trip_id', tripIds);
  if (iErr) throw new Error(`Could not list instances for ${uid}: ${iErr.message}`);
  const instIds = (insts ?? []).map((i: { id: string }) => i.id);
  return instIds.length > 0 && (await exists(db.from('bookings').select('id', head).in('trip_instance_id', instIds)));
}

/**
 * Removes the user's stored files. A user with no money rows is deleted (foreign keys cascade the rest).
 * A user with payments, ledger rows or bookings on their trips, or who has ever been in a company or sent or accepted a
 * company invite, is anonymised instead, so the ledger and the company's records survive:
 * the auth user is kept, detached from its phone and banned. Throws on any failure.
 */
export async function deleteUserAndData(db: AnyDb, uid: string, notifier: Notifier, now: () => Date = () => new Date()): Promise<{ files: number; mode: 'deleted' | 'anonymised' }> {
  const files = (await removeFolder(db, 'avatars', uid)) + (await removeFolder(db, 'driver-docs', uid));
  if (await hasMoneyRows(db, uid)) {
    const at = now();
    const { error } = await db.rpc('anonymise_user', { p_user: uid, p_now: at.toISOString() });
    if (error) throw new Error(`Could not anonymise user ${uid}: ${error.message}`);
    await notifyRemovedDriverPassengers(db, notifier, uid, at);
    const { error: authErr } = await db.auth.admin.updateUserById(uid, {
      phone: placeholderPhone(uid),
      ban_duration: '876000h', // ~100 years
    });
    if (authErr) throw new Error(`Could not detach auth user ${uid}: ${authErr.message}`);
    return { files, mode: 'anonymised' };
  }
  const { error } = await db.auth.admin.deleteUser(uid);
  if (error) throw new Error(`Could not delete user ${uid}: ${error.message}`);
  return { files, mode: 'deleted' };
}
