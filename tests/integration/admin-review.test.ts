import { randomInt } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import {
  NotAdminError, approveApplication, assertAdmin, getApplicationForReview, listPendingApplications, rejectApplication,
} from '@/features/admin/review';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const allChecks = { ownerNameMatches: true, insuranceValid: true, photosMatchPlate: true };

async function makeUser(admin = false): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  created.push(data.user.id);
  const { error: e } = await db.from('profiles').update({
    first_name: 'Tunde', last_name: 'Bakare', date_of_birth: '1988-07-30', gender: 'male',
    verification_status: 'verified', is_admin: admin,
  }).eq('id', data.user.id);
  if (e) throw e;
  return data.user.id;
}

async function makeApp(status: 'draft' | 'submitted', submittedAt: string): Promise<{ userId: string; id: string }> {
  const userId = await makeUser();
  const { data, error } = await db.from('driver_applications').insert({
    user_id: userId, status, plate: `T${randomInt(100000, 999999)}XY`, make: 'Toyota', model: 'Corolla',
    submitted_at: status === 'submitted' ? submittedAt : null,
  }).select('id').single();
  if (error) throw error;
  return { userId, id: data.id };
}

afterEach(async () => {
  for (const id of created.splice(0)) {
    await db.from('driver_applications').delete().eq('user_id', id);
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) throw new Error(`cleanup failed for ${id}: ${error.message}`);
  }
});

describe('admin review', () => {
  it('assertAdmin throws NotAdminError for non-admins and passes admins', async () => {
    const u = await makeUser();
    const a = await makeUser(true);
    await expect(assertAdmin(db, u)).rejects.toBeInstanceOf(NotAdminError);
    await expect(assertAdmin(db, '00000000-0000-0000-0000-000000000000')).rejects.toBeInstanceOf(NotAdminError);
    await expect(assertAdmin(db, a)).resolves.toBeUndefined();
  });

  it('lists only submitted, oldest first, with days waiting', async () => {
    const newer = await makeApp('submitted', '2026-11-30T10:00:00Z');
    const older = await makeApp('submitted', '2026-11-20T10:00:00Z');
    const draft = await makeApp('draft', '2026-11-01T10:00:00Z');
    const rows = await listPendingApplications(db, new Date('2026-12-02T12:00:00Z'));
    const ids = rows.map((r) => r.id);
    expect(ids).not.toContain(draft.id);
    expect(ids.indexOf(older.id)).toBeLessThan(ids.indexOf(newer.id));
    const row = rows.find((r) => r.id === older.id)!;
    expect(row.daysWaiting).toBe(12);
    expect(row.fullName).toBe('Tunde Bakare');
    expect(row.make).toBe('Toyota');
    expect(rows.find((r) => r.id === newer.id)!.daysWaiting).toBe(2);
  });

  it('getApplicationForReview returns details and signed urls', async () => {
    const app = await makeApp('submitted', '2026-11-30T10:00:00Z');
    const path = `${app.userId}/vehicle_front-x.jpg`;
    await db.storage.from('driver-docs').upload(path, new Uint8Array([0xff, 0xd8, 0xff]), { contentType: 'image/jpeg' });
    await db.from('driver_documents').insert({ application_id: app.id, kind: 'vehicle_front', storage_path: path });
    const view = await getApplicationForReview(db, app.id);
    expect(view.fullName).toBe('Tunde Bakare');
    expect(view.documents[0].kind).toBe('vehicle_front');
    expect(view.documents[0].url).toMatch(/token=/);
    await db.storage.from('driver-docs').remove([path]);
  });

  it('approve with a false check errors and leaves status unchanged', async () => {
    const admin = await makeUser(true);
    const app = await makeApp('submitted', '2026-11-30T10:00:00Z');
    const res = await approveApplication(db, admin, app.id, { ...allChecks, insuranceValid: false });
    expect(res).toEqual({ ok: false, message: 'Please confirm all three checks.' });
    const { data } = await db.from('driver_applications').select('status').eq('id', app.id).single();
    expect(data?.status).toBe('submitted');
  });

  it('approve sets approved, reviewer and audit row; second approve is Already reviewed', async () => {
    const admin = await makeUser(true);
    const app = await makeApp('submitted', '2026-11-30T10:00:00Z');
    expect(await approveApplication(db, admin, app.id, allChecks)).toEqual({ ok: true });
    const { data } = await db.from('driver_applications').select('status, reviewed_by, reviewed_at').eq('id', app.id).single();
    expect(data?.status).toBe('approved');
    expect(data?.reviewed_by).toBe(admin);
    expect(data?.reviewed_at).not.toBeNull();
    const { data: log } = await db.from('admin_audit_log').select('*').eq('target_id', app.id);
    expect(log).toHaveLength(1);
    expect(log![0].action).toBe('driver_approved');
    expect(log![0].admin_id).toBe(admin);
    expect(await approveApplication(db, admin, app.id, allChecks)).toEqual({ ok: false, message: 'Already reviewed.' });
    expect(await rejectApplication(db, admin, app.id, 'a long enough reason')).toEqual({ ok: false, message: 'Already reviewed.' });
  });

  it('concurrent approvals: exactly one wins', async () => {
    const admin = await makeUser(true);
    const app = await makeApp('submitted', '2026-11-30T10:00:00Z');
    const rs = await Promise.all([approveApplication(db, admin, app.id, allChecks), approveApplication(db, admin, app.id, allChecks)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    const { data: log } = await db.from('admin_audit_log').select('id').eq('target_id', app.id);
    expect(log).toHaveLength(1);
  });

  it('reject needs a 10-500 char reason, then stores it', async () => {
    const admin = await makeUser(true);
    const app = await makeApp('submitted', '2026-11-30T10:00:00Z');
    const msg = { ok: false, message: 'Please give a reason of 10 to 500 characters.' };
    expect(await rejectApplication(db, admin, app.id, 'short')).toEqual(msg);
    expect(await rejectApplication(db, admin, app.id, '   too short ')).toEqual(msg);
    expect(await rejectApplication(db, admin, app.id, 'x'.repeat(501))).toEqual(msg);
    expect((await db.from('driver_applications').select('status').eq('id', app.id).single()).data?.status).toBe('submitted');
    expect(await rejectApplication(db, admin, app.id, '  Insurance certificate is expired.  ')).toEqual({ ok: true });
    const { data } = await db.from('driver_applications').select('status, rejection_reason, reviewed_by').eq('id', app.id).single();
    expect(data).toMatchObject({ status: 'rejected', rejection_reason: 'Insurance certificate is expired.', reviewed_by: admin });
    const { data: log } = await db.from('admin_audit_log').select('action, details').eq('target_id', app.id);
    expect(log![0].action).toBe('driver_rejected');
    expect(log![0].details).toMatchObject({ reason: 'Insurance certificate is expired.' });
  });

  it("an admin can't review their own application", async () => {
    const admin = await makeUser(true);
    const { data, error } = await db.from('driver_applications').insert({
      user_id: admin, status: 'submitted', plate: `S${randomInt(100000, 999999)}XY`, submitted_at: '2026-11-30T10:00:00Z',
    }).select('id').single();
    if (error) throw error;
    const msg = { ok: false, message: "You can't review your own application." };
    expect(await approveApplication(db, admin, data.id, allChecks)).toEqual(msg);
    expect(await rejectApplication(db, admin, data.id, 'a long enough reason')).toEqual(msg);
    const { data: row } = await db.from('driver_applications').select('status').eq('id', data.id).single();
    expect(row?.status).toBe('submitted');
  });

  it('rejects a non-uuid id', async () => {
    const admin = await makeUser(true);
    expect(await approveApplication(db, admin, 'nope', allChecks)).toEqual({ ok: false, message: 'Already reviewed.' });
  });
});
