import { env } from '@/lib/env';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { handleSmsHook } from '@/features/notify/sms-hook';

/** Supabase Auth "Send SMS" hook (auth.hook.send_sms in supabase/config.jsonc). Signed with SUPABASE_SMS_HOOK_SECRET. */
export async function POST(request: Request): Promise<Response> {
  const raw = await request.text();
  return handleSmsHook(
    {
      db: createAdminSupabase(),
      mode: env.NOTIFIER,
      secret: env.SUPABASE_SMS_HOOK_SECRET,
      termii: { apiKey: env.TERMII_API_KEY ?? '', senderId: env.TERMII_SENDER_ID ?? '' },
    },
    { raw, headers: request.headers },
  );
}
