import type { SupabaseClient } from "@supabase/supabase-js";
import type { Mailer } from "./mailer";

/** Dev/test mailer: records "sent" email in fake_outbox. */
export class FakeMailer implements Mailer {
  constructor(readonly db: SupabaseClient) {}

  async send(to: string, subject: string, text: string): Promise<void> {
    const { error } = await this.db
      .from("fake_outbox")
      .insert({ channel: "email", to_email: to, body: `${subject}\n\n${text}` });
    if (error) throw new Error(`fake email: ${error.message}`);
  }
}
