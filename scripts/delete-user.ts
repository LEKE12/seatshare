import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { normalizeNigerianPhone } from '../src/lib/phone';
import { FakeNotifier } from '../src/features/notify/fake-notifier';
import { deleteUserAndData } from './delete-user-core';

function loadEnvLocal(): void {
  if (!existsSync('.env.local')) return;
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}

async function main(): Promise<void> {
  const inputs = process.argv.slice(2);
  if (inputs.length === 0) throw new Error('Usage: pnpm user:delete <phone> [<phone>…], e.g. pnpm user:delete 08000000001');
  const phones = inputs.map((i) => {
    const p = normalizeNigerianPhone(i);
    if (!p) throw new Error(`"${i}" is not a valid Nigerian mobile number.`);
    return p;
  });

  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).');
  console.log(`Target Supabase: ${url}`);

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from('profiles').select('id, phone').in('phone', phones);
  if (error) throw new Error(`Lookup failed: ${error.message}`);
  const found = new Map((data ?? []).map((p) => [p.phone, p.id]));
  for (const phone of phones) {
    const id = found.get(phone);
    if (!id) { console.log(`${phone}: no such user, skipped.`); continue; }
    const { files } = await deleteUserAndData(db, id, new FakeNotifier(db));
    console.log(`${phone}: deleted user and ${files} stored file(s).`);
  }
}

main().catch((e: unknown) => {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
