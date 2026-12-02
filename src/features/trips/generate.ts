import type { SupabaseClient } from '@supabase/supabase-js';
import { lagosDate } from '../../lib/time/lagos';
import { GENERATE_DAYS_AHEAD, departuresFor } from './schedule';

/** Creates missing instances for every active trip over the next 35 Lagos days. Idempotent; returns rows inserted. */
export async function generateInstances(db: SupabaseClient, now: Date = new Date(), options: { tripId?: string } = {}): Promise<number> {
  let q = db
    .from('trips')
    .select('id, kind, departure_time, one_off_date, days_of_week, start_date, end_date, seats_offered')
    .eq('status', 'active');
  if (options.tripId) q = q.eq('id', options.tripId);
  const { data: trips, error } = await q;
  if (error) throw new Error(`generate instances: ${error.message}`);

  const today = lagosDate(now);
  let inserted = 0;
  for (const t of trips ?? []) {
    const rows = departuresFor(
      {
        kind: t.kind,
        departureTime: String(t.departure_time).slice(0, 5),
        oneOffDate: t.one_off_date,
        daysOfWeek: t.days_of_week,
        startDate: t.start_date,
        endDate: t.end_date,
      },
      today,
      GENERATE_DAYS_AHEAD,
    )
      .filter((d) => d.getTime() > now.getTime())
      .map((d) => ({ trip_id: t.id, departure_at: d.toISOString(), seats_offered: t.seats_offered }));
    if (rows.length === 0) continue;
    const { data, error: e } = await db
      .from('trip_instances')
      .upsert(rows, { onConflict: 'trip_id,departure_at', ignoreDuplicates: true })
      .select('id');
    if (e) throw new Error(`generate instances: ${e.message}`);
    inserted += data?.length ?? 0;
  }
  return inserted;
}
