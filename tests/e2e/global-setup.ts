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

export default async function globalSetup() {
  const e = { ...envFrom('.env.test'), ...process.env };
  const db = createClient(e.SUPABASE_URL ?? e.NEXT_PUBLIC_SUPABASE_URL!, e.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  for (const u of data.users.filter((x) => E2E_PHONES.includes((x.phone ?? '').replace(/^\+/, '')))) {
    const { data: files } = await db.storage.from('avatars').list(u.id);
    if (files?.length) await db.storage.from('avatars').remove(files.map((f) => `${u.id}/${f.name}`));
    await db.from('verification_attempts').delete().eq('user_id', u.id);
    const { error: delErr } = await db.auth.admin.deleteUser(u.id);
    if (delErr) throw delErr;
  }
}
