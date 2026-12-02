import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function makeUser(): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  return data.user.id;
}

describe('deleteUserAndData', () => {
  it('removes storage objects, rows and the auth user; keeps audit rows with null admin', async () => {
    const uid = await makeUser();
    const reviewer = await makeUser();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff]);
    await db.storage.from('avatars').upload(`${uid}/profile.jpg`, jpeg, { contentType: 'image/jpeg' });
    const docPath = `${uid}/vehicle_front-x.jpg`;
    await db.storage.from('driver-docs').upload(docPath, jpeg, { contentType: 'image/jpeg' });
    const { data: app } = await db.from('driver_applications')
      .insert({ user_id: uid, status: 'submitted', reviewed_by: reviewer }).select('id').single();
    await db.from('driver_documents').insert({ application_id: app!.id, kind: 'vehicle_front', storage_path: docPath });
    await db.from('verification_attempts').insert({ user_id: uid, kind: 'nin_selfie', provider: 'fake', result: 'failed' });
    await db.from('admin_audit_log').insert({ admin_id: uid, action: 'test_keep', target_id: app!.id });

    await deleteUserAndData(db, uid, new FakeNotifier(db));

    expect((await db.storage.from('avatars').list(uid)).data ?? []).toHaveLength(0);
    expect((await db.storage.from('driver-docs').list(uid)).data ?? []).toHaveLength(0);
    expect((await db.from('profiles').select('id').eq('id', uid)).data).toHaveLength(0);
    expect((await db.from('driver_applications').select('id').eq('user_id', uid)).data).toHaveLength(0);
    expect((await db.from('driver_documents').select('id').eq('application_id', app!.id)).data).toHaveLength(0);
    expect((await db.from('verification_attempts').select('id').eq('user_id', uid)).data).toHaveLength(0);
    const { data: log } = await db.from('admin_audit_log').select('admin_id').eq('target_id', app!.id);
    expect(log).toEqual([{ admin_id: null }]);
    await db.from('admin_audit_log').delete().eq('target_id', app!.id);

    // reviewed_by is nulled, not blocking, when the reviewer is deleted
    const app2 = await db.from('driver_applications').insert({ user_id: reviewer, status: 'draft' }).select('id').single();
    const other = await makeUser();
    await db.from('driver_applications').insert({ user_id: other, status: 'approved', reviewed_by: reviewer });
    await deleteUserAndData(db, reviewer, new FakeNotifier(db));
    const { data: o } = await db.from('driver_applications').select('reviewed_by').eq('user_id', other).single();
    expect(o!.reviewed_by).toBeNull();
    expect(app2.error).toBeNull();
    await deleteUserAndData(db, other, new FakeNotifier(db));
  });
});
