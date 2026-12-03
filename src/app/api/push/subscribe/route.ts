import { createServerSupabase } from '@/lib/supabase/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { savePushSubscription } from '@/features/notify/push-subscriptions';

/** Saves the signed-in user's browser push subscription. Body: PushSubscriptionJSON. Writes use the service role. */
export async function POST(request: Request): Promise<Response> {
  const { data } = await (await createServerSupabase()).auth.getUser();
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const r = await savePushSubscription(createAdminSupabase(), data.user?.id ?? null, body);
  return Response.json(r.body, { status: r.status });
}
