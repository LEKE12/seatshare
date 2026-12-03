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

  it('anonymises a company member who never rode and the admin who invited them, and drops their email codes (final review I-3)', async () => {
    const admin = await makeUser();
    const staff = await makeUser();
    const { data: co } = await db.from('companies').insert({ name: 'Delete Co', billing_mode: 'invoice', monthly_fee_kobo: 0 })
      .select('id').single().throwOnError();
    await db.from('company_members').insert([
      { company_id: co!.id, user_id: admin, role: 'admin', joined_via: 'admin' },
      { company_id: co!.id, user_id: staff, role: 'staff', joined_via: 'invite' },
    ]).throwOnError();
    const now = new Date('2026-12-03T09:00:00Z');
    await db.from('company_invites').insert({
      token_hash: `del_${randomInt(1e9)}`, company_id: co!.id, email: 'staff@delete.test', invited_by: admin,
      expires_at: '2026-12-10T09:00:00Z', accepted_by: staff, accepted_at: now.toISOString(),
    }).throwOnError();
    await db.from('company_email_codes').insert({
      user_id: staff, company_id: co!.id, email: 'staff@delete.test', code_hash: 'h', expires_at: '2026-12-03T09:10:00Z',
    }).throwOnError();

    expect((await deleteUserAndData(db, staff, new FakeNotifier(db), () => now)).mode).toBe('anonymised');
    const { data: p } = await db.from('profiles').select('status, first_name').eq('id', staff).single();
    expect(p).toEqual({ status: 'removed', first_name: 'Removed' });
    const { data: m } = await db.from('company_members').select('status').eq('user_id', staff).single();
    expect(m!.status).toBe('removed');
    expect((await db.from('company_email_codes').select('id').eq('user_id', staff)).data).toHaveLength(0);
    const { data: inv } = await db.from('company_invites').select('email').eq('accepted_by', staff).single();
    expect(inv!.email).not.toContain('delete.test'); // the work address is not kept on the accepted invite

    expect((await deleteUserAndData(db, admin, new FakeNotifier(db), () => now)).mode).toBe('anonymised');
    expect((await db.from('profiles').select('status').eq('id', admin).single()).data!.status).toBe('removed');
    await db.from('companies').update({ status: 'suspended' }).eq('id', co!.id).throwOnError();
  });
});
