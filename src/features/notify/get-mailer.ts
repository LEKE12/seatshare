import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { FakeMailer } from "./fake-mailer";
import type { Mailer } from "./mailer";
import { ResendMailer } from "./resend-mailer";

export function getMailer(db: SupabaseClient): Mailer {
  switch (env.MAILER) {
    case "fake":
      return new FakeMailer(db);
    case "resend":
      // env.ts requires both when MAILER=resend.
      return new ResendMailer({ apiKey: env.RESEND_API_KEY!, from: env.MAIL_FROM! });
  }
}
