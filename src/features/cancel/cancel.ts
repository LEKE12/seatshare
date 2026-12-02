import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Notifier } from '@/features/notify/notifier';
import { notify } from '@/features/notify/notify';
import { displayName } from '@/features/chat/chat';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import type { DriverTier } from './rules';

type Deps = { db: SupabaseClient; notifier?: Notifier; now?: () => Date };

export const NOT_CANCELLABLE = "This booking can't be cancelled.";
export const NOT_AVAILABLE = "This ride isn't available.";
const GENERIC = 'Something went wrong, please try again.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Thu 3 Dec 06:45" in Lagos time. */
function whenText(at: Date): string {
  const [y, m, d] = lagosDate(at).split('-').map(Number);
  const dow = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dow} ${d} ${MONTHS[m - 1]} ${lagosTime(at)}`;
}

const nowOf = (deps: Deps) => (deps.now ?? (() => new Date()))();

type InstanceResult = {
  refunded_kobo: number;
  tier: DriverTier;
  strike: boolean;
  paused: boolean;
  driver_id: string;
  departure_at: string;
  refunds: Array<{ booking_id: string; passenger_id: string; refund_kobo: number }>;
};

export async function cancelBookingAsPassenger(
  deps: Deps, passengerId: string, bookingId: string,
): Promise<{ ok: true; refundKobo: number } | { ok: false; message: string }> {
  if (!UUID.test(bookingId)) return { ok: false, message: NOT_CANCELLABLE };
  const { data, error } = await deps.db.rpc('cancel_booking_passenger', {
    p_booking: bookingId, p_passenger: passengerId, p_now: nowOf(deps).toISOString(),
  });
  if (error) {
    if (error.message.includes('NOT_CANCELLABLE')) return { ok: false, message: NOT_CANCELLABLE };
    console.error('cancel_booking_passenger failed:', error.message);
    return { ok: false, message: GENERIC };
  }
  return { ok: true, refundKobo: Number((data as { refund_kobo: number }).refund_kobo) };
}

export async function cancelRemainingAsPassenger(
  deps: Deps, passengerId: string, paymentId: string,
): Promise<{ ok: true; cancelled: number; refundKobo: number } | { ok: false; message: string }> {
  if (!UUID.test(paymentId)) return { ok: false, message: NOT_CANCELLABLE };
  const now = nowOf(deps);
  const { data, error } = await deps.db
    .from('bookings')
    .select('id, trip_instances!inner(departure_at, status)')
    .eq('payment_id', paymentId)
    .eq('passenger_id', passengerId)
    .in('status', ['requested', 'confirmed']);
  if (error) return { ok: false, message: GENERIC };
  const rows = ((data ?? []) as unknown as Array<{ id: string; trip_instances: { departure_at: string; status: string } }>)
    .filter((r) => r.trip_instances.status === 'scheduled' && new Date(r.trip_instances.departure_at) > now)
    .sort((a, b) => a.trip_instances.departure_at.localeCompare(b.trip_instances.departure_at));
  let cancelled = 0;
  let refundKobo = 0;
  for (const r of rows) {
    const res = await cancelBookingAsPassenger(deps, passengerId, r.id);
    if (res.ok) {
      cancelled += 1;
      refundKobo += res.refundKobo;
    } else if (res.message !== NOT_CANCELLABLE) {
      // A real failure: never report success for a half-done batch (the cancelled days stay refunded; retrying skips them).
      return { ok: false, message: res.message };
    }
  }
  if (cancelled === 0) return { ok: false, message: NOT_CANCELLABLE };
  return { ok: true, cancelled, refundKobo };
}

/** Best effort: a notification failure never undoes a cancellation. */
async function notifyDriverCancel(deps: Deps, r: InstanceResult): Promise<void> {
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
    if (r.paused) {
      await notify(nd, r.driver_id, {
        kind: 'account_paused', title: 'Account paused',
        body: 'Too many late cancellations. Your trips are hidden until an admin reviews your account.', url: '/profile',
      });
    }
  } catch (e) {
    console.error('cancel notification failed:', e);
  }
}

export async function cancelInstanceAsDriver(
  deps: Deps, driverId: string, instanceId: string,
): Promise<{ ok: true; refunded: number; tier: DriverTier } | { ok: false; message: string }> {
  if (!UUID.test(instanceId)) return { ok: false, message: NOT_AVAILABLE };
  const { data, error } = await deps.db.rpc('cancel_instance_driver', {
    p_instance: instanceId, p_driver: driverId, p_now: nowOf(deps).toISOString(),
  });
  if (error) {
    if (error.message.includes('NOT_AVAILABLE')) return { ok: false, message: NOT_AVAILABLE };
    console.error('cancel_instance_driver failed:', error.message);
    return { ok: false, message: GENERIC };
  }
  const r = data as unknown as InstanceResult;
  await notifyDriverCancel(deps, r);
  return { ok: true, refunded: Number(r.refunded_kobo), tier: r.tier };
}

export async function stopTripAsDriver(
  deps: Deps, driverId: string, tripId: string,
): Promise<{ ok: true; cancelledInstances: number } | { ok: false; message: string }> {
  if (!UUID.test(tripId)) return { ok: false, message: NOT_AVAILABLE };
  const { data: trip } = await deps.db.from('trips').select('id').eq('id', tripId).eq('driver_id', driverId).maybeSingle();
  if (!trip) return { ok: false, message: NOT_AVAILABLE };
  const { error: stopErr } = await deps.db.from('trips').update({ status: 'stopped' }).eq('id', tripId);
  if (stopErr) return { ok: false, message: GENERIC };
  // Retrying a half-finished stop picks up whatever is still scheduled.
  const { data: insts, error } = await deps.db
    .from('trip_instances').select('id').eq('trip_id', tripId).eq('status', 'scheduled')
    .gt('departure_at', nowOf(deps).toISOString()).order('departure_at');
  if (error) return { ok: false, message: GENERIC };
  let cancelledInstances = 0;
  for (const i of insts ?? []) {
    const res = await cancelInstanceAsDriver(deps, driverId, i.id as string);
    if (res.ok) cancelledInstances += 1;
    else if (res.message !== NOT_AVAILABLE) return { ok: false, message: res.message };
  }
  return { ok: true, cancelledInstances };
}
