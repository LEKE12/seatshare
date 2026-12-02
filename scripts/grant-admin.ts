import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { normalizeNigerianPhone } from '../src/lib/phone';

function loadEnvLocal(): void {
  if (!existsSync('.env.local')) return;
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
  }
}

async function main(): Promise<void> {
  const input = process.argv.slice(2).join(' ');
  const phone = normalizeNigerianPhone(input);
  if (!phone) throw new Error(`"${input}" is not a valid Nigerian mobile number. Usage: pnpm admin:grant 0800 000 0003`);

  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (see .env.local).');
  console.log(`Target Supabase: ${url}`);

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from('profiles').update({ is_admin: true }).eq('phone', phone).select('id');
  if (error) throw new Error(`Update failed: ${error.message}`);
  if (!data || data.length === 0) throw new Error(`No profile found for ${phone}. The user must sign in once first.`);
  console.log(`${phone} is now an admin.`);
}

main().catch((e: unknown) => {
  console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
