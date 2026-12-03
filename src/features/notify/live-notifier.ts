import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Notifier } from './notifier';
import { sendTermiiSms, type TermiiConfig } from './termii';
import { sendWebPush, type VapidConfig } from './web-push';

/**
 * Production notifier: SMS through Termii, push through Web Push to every browser the user turned alerts on in.
 * The in-app notification row is not written here: notify() writes it for every notifier before calling push, so the
 * live and fake notifiers share that one code path. Failures are logged and never thrown, so an SMS or push outage
 * cannot stop the caller (an emergency still records its alert and still pushes).
 */
export class LiveNotifier implements Notifier {
  constructor(
    readonly db: SupabaseClient,
    private readonly config: { termii: TermiiConfig; vapid: VapidConfig },
  ) {}

  async push(userId: string, title: string, body: string, url?: string): Promise<void> {
    try {
      const { data, error } = await this.db
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('user_id', userId);
      if (error) throw new Error(error.message);
      const subs = (data ?? []) as Array<{ id: string; endpoint: string; p256dh: string; auth: string }>;
      const results = await Promise.all(subs.map((s) => sendWebPush(s, { title, body, url }, this.config.vapid)));
      const gone = subs.filter((_, i) => { const r = results[i]; return !r.ok && r.gone; }).map((s) => s.id);
      if (gone.length) {
        const { error: de } = await this.db.from('push_subscriptions').delete().in('id', gone);
        if (de) console.error('push subscription cleanup failed:', de.message);
      }
    } catch (e) {
      console.error('push not sent:', e instanceof Error ? e.message : 'unknown error');
    }
  }

  async sms(phone: string, text: string): Promise<boolean> {
    try {
      if ((await sendTermiiSms(phone, text, this.config.termii)).ok) return true;
    } catch {
      // sendTermiiSms does not throw; this is belt and braces.
    }
    console.error('sms not sent (see the termii warning above)');
    return false;
  }
}
