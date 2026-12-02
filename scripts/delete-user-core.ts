import type { SupabaseClient } from '@supabase/supabase-js';

type AnyDb = SupabaseClient<any, any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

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

/** Removes the user's stored files, then the auth user; foreign keys cascade the rows. Throws on any failure. */
export async function deleteUserAndData(db: AnyDb, uid: string): Promise<{ files: number }> {
  const files = (await removeFolder(db, 'avatars', uid)) + (await removeFolder(db, 'driver-docs', uid));
  const { error } = await db.auth.admin.deleteUser(uid);
  if (error) throw new Error(`Could not delete user ${uid}: ${error.message}`);
  return { files };
}
