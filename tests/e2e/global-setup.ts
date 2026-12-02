import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

// Reserved e2e phones (E.164 digits). Deleted before each run so every run starts fresh.
const E2E_PHONES = ['2348000000001', '2348000000002', '2348000000003', '2348000000004'];

function envFrom(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].replace(/^"|"$/g, '');
  }
  return out;
}

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', 'host.docker.internal'];

// This setup deletes users, so refuse to run against anything but the local stack.
export function assertLocalSupabase(url: string | undefined): string {
  let host: string;
  try {
    host = new URL(url ?? '').hostname;
  } catch {
    throw new Error(`e2e global setup: invalid Supabase URL "${url}"`);
  }
  if (!LOCAL_HOSTS.includes(host)) {
    throw new Error(`e2e global setup refuses to delete users on non-local Supabase host "${host}"`);
  }
  return url!;
}

export default async function globalSetup() {
  // .env.test wins over the shell so an exported production URL/key is never picked up.
  const e = { ...process.env, ...envFrom('.env.test') };
  const url = assertLocalSupabase(e.SUPABASE_URL ?? e.NEXT_PUBLIC_SUPABASE_URL);
  const db = createClient(url, e.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  for (const u of data.users.filter((x) => E2E_PHONES.includes((x.phone ?? '').replace(/^\+/, '')))) {
    // FK order: audit rows / reviewed_by -> documents + storage -> applications -> attempts -> avatars -> user.
    await db.from('admin_audit_log').delete().eq('admin_id', u.id);
    await db.from('driver_applications').update({ reviewed_by: null }).eq('reviewed_by', u.id);
    const { data: apps } = await db.from('driver_applications').select('id').eq('user_id', u.id);
    const appIds = (apps ?? []).map((a) => a.id);
    if (appIds.length) {
      const { data: docs } = await db.from('driver_documents').select('storage_path').in('application_id', appIds);
      const paths = (docs ?? []).map((d) => d.storage_path);
      if (paths.length) await db.storage.from('driver-docs').remove(paths);
      await db.from('driver_documents').delete().in('application_id', appIds);
      await db.from('driver_applications').delete().in('id', appIds);
    }
    const { data: stray } = await db.storage.from('driver-docs').list(u.id);
    if (stray?.length) await db.storage.from('driver-docs').remove(stray.map((f) => `${u.id}/${f.name}`));
    await db.from('verification_attempts').delete().eq('user_id', u.id);
    const { data: files } = await db.storage.from('avatars').list(u.id);
    if (files?.length) await db.storage.from('avatars').remove(files.map((f) => `${u.id}/${f.name}`));
    const { error: delErr } = await db.auth.admin.deleteUser(u.id);
    if (delErr) throw delErr;
  }
}
