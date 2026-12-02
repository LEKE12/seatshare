import type { SupabaseClient } from '@supabase/supabase-js';
import type { Notifier } from '@/features/notify/notifier';
import { notify } from '@/features/notify/notify';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import type { DriverTier } from './rules';
import { notifyDriverGonePassengers } from './notify-removed';

// Not imported from chat.ts: that module is server-only and jobs also run from scripts.
function displayName(p: { first_name: string | null; last_name: string | null } | undefined): string {
  const first = (p?.first_name ?? '').trim();
  const initial = (p?.last_name ?? '').trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Thu 3 Dec 06:45" in Lagos time. */
function whenText(at: Date): string {
  const [y, m, d] = lagosDate(at).split('-').map(Number);
  const dow = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dow} ${d} ${MONTHS[m - 1]} ${lagosTime(at)}`;
}

export type InstanceResult = {
  refunded_kobo: number;
  tier: DriverTier;
  strike: boolean;
  paused: boolean;
  driver_id: string;
  departure_at: string;
  refunds: Array<{ booking_id: string; passenger_id: string; refund_kobo: number }>;
  /** When this cancel paused the driver: their other booked instances, cancelled without penalties. */
  paused_cancels?: InstanceResult[];
};

export type NotifyDeps = { db: SupabaseClient; notifier?: Notifier };

/** Best effort: a notification failure never undoes a cancellation. */
export async function notifyDriverCancel(deps: NotifyDeps, r: InstanceResult): Promise<void> {
  const { notifier } = deps;
  if (!notifier) return;
  const nd = { db: deps.db, notifier };
  try {
    const { data: drv } = await deps.db.from('profiles').select('first_name, last_name').eq('id', r.driver_id).maybeSingle();
    const name = displayName(drv ?? undefined);
    const when = whenText(new Date(r.departure_at));
    for (const p of r.refunds) {
      try {
        await notify(nd, p.passenger_id, {
          kind: 'trip_cancelled', title: 'Ride cancelled',
          body: `${name} cancelled your ride on ${when}. You'll get ${formatNaira(p.refund_kobo)} back.`,
          url: '/bookings',
        }, { sms: true });
      } catch (e) {
        console.error('cancel notification failed:', e);
      }
    }
    if (r.strike) {
      try {
        await notify(nd, r.driver_id, {
          kind: 'strike', title: 'Strike recorded',
          body: `Cancelling the ${when} ride at short notice counts as a strike.`, url: '/drive',
        });
      } catch (e) {
        console.error('strike notification failed:', e);
      }
    }
    const others = r.paused_cancels ?? [];
    if (others.length > 0) {
      await notifyDriverGonePassengers(deps.db, notifier, others.flatMap((c) => c.refunds));
    }
    if (r.paused) {
      await notify(nd, r.driver_id, {
        kind: 'account_paused', title: 'Account paused',
        body: others.length > 0
          ? 'Too many late cancellations. Your booked rides were cancelled and refunded, and your trips are hidden until an admin reviews your account.'
          : 'Too many late cancellations. Your trips are hidden until an admin reviews your account.',
        url: '/profile',
      });
    }
  } catch (e) {
    console.error('cancel notification failed:', e);
  }
}

