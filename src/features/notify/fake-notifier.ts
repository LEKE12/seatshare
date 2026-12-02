import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "./notifier";

/** Dev/test notifier: records "sent" messages in fake_outbox. */
export class FakeNotifier implements Notifier {
  constructor(readonly db: SupabaseClient) {}

  async push(
    userId: string,
    title: string,
    body: string,
    url?: string,
  ): Promise<void> {
    const text = url ? `${title}: ${body} (${url})` : `${title}: ${body}`;
    const { error } = await this.db
      .from("fake_outbox")
      .insert({ channel: "push", to_user: userId, body: text });
    if (error) throw new Error(`fake push: ${error.message}`);
  }

  async sms(phone: string, text: string): Promise<void> {
    const { error } = await this.db
      .from("fake_outbox")
      .insert({ channel: "sms", to_phone: phone, body: text });
    if (error) throw new Error(`fake sms: ${error.message}`);
  }
}
