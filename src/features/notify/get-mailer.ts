import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { FakeMailer } from "./fake-mailer";
import type { Mailer } from "./mailer";

export function getMailer(db: SupabaseClient): Mailer {
  switch (env.MAILER) {
    case "fake":
      return new FakeMailer(db);
  }
}
