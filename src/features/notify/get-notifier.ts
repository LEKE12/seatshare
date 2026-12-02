import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { FakeNotifier } from "./fake-notifier";
import type { Notifier } from "./notifier";

export function getNotifier(db: SupabaseClient): Notifier {
  switch (env.NOTIFIER) {
    case "fake":
      return new FakeNotifier(db);
  }
}
