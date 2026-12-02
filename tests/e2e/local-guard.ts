import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { FakeNotifier } from '../../src/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

// Reserved e2e phones (E.164 digits). Deleted before and after each run.
export const E2E_PHONES = ['2348000000001', '2348000000002', '2348000000003', '2348000000004', '2348000000005', '2348000000006'];

function envFrom(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].replace(/^"|"$/g, '');
  }
  return out;
}

const LOCAL_HOSTS = ['127.0.0.1', 'localhost', 'host.docker.internal'];

// These helpers delete users, so refuse to run against anything but the local stack.
export function assertLocalSupabase(url: string | undefined): string {
  let host: string;
  try {
    host = new URL(url ?? '').hostname;
  } catch {
    throw new Error(`e2e: invalid Supabase URL "${url}"`);
  }
  if (!LOCAL_HOSTS.includes(host)) {
    throw new Error(`e2e refuses to touch non-local Supabase host "${host}"`);
  }
  return url!;
}

/** Service-role client for the local stack only. .env.test wins over the shell so a production URL/key is never picked up. */
export function localServiceClient() {
  const e = { ...process.env, ...envFrom('.env.test') };
  const url = assertLocalSupabase(e.SUPABASE_URL ?? e.NEXT_PUBLIC_SUPABASE_URL);
  return createClient(url, e.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Deletes the reserved e2e users; users with money rows are anonymised (phone freed), the rest are deleted with their rows. */
export async function deleteE2eUsers(): Promise<void> {
  const db = localServiceClient();
  const { data, error } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  for (const u of data.users.filter((x) => E2E_PHONES.includes((x.phone ?? '').replace(/^\+/, '')))) {
    await deleteUserAndData(db, u.id, new FakeNotifier(db));
  }
}
