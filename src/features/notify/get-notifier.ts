import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { FakeNotifier } from "./fake-notifier";
import { LiveNotifier } from "./live-notifier";
import type { Notifier } from "./notifier";

export function getNotifier(db: SupabaseClient): Notifier {
  switch (env.NOTIFIER) {
    case "fake":
      return new FakeNotifier(db);
    case "live":
      // env.ts requires all of these when NOTIFIER=live.
      return new LiveNotifier(db, {
        termii: { apiKey: env.TERMII_API_KEY!, senderId: env.TERMII_SENDER_ID! },
        vapid: { publicKey: env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, privateKey: env.VAPID_PRIVATE_KEY!, subject: env.VAPID_SUBJECT! },
      });
  }
}
