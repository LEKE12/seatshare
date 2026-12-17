import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, lagosDate, lagosLocalToUtc, lagosTime } from '@/lib/time/lagos';
import { csvText } from '@/features/companies/reports';
import { OTHER_AREA, areaFor } from './areas';

export type Period = { kind: 'last7' } | { kind: 'last30' } | { kind: 'since'; date: string };
export type Band = 'all' | 'morning' | 'evening';
export type RouteRow = {
  route: string; fromArea: string; toArea: string; trips: number; seatsOffered: number; seatsBooked: number;
  fullPct: number | null; searches: number; noCar: number; full: number; none: number;
};
export type SupplyRow = {
  instance_id?: string; departure_at: string; seats_offered: number; seats_booked: number;
  first_lat: number; first_lng: number; last_lat: number; last_lng: number;
};
export type SearchEventRow = { from_area: string; to_area: string; wanted_hour: number | null; outcome: string };
export type Filters = { period: Period; band: Band; from: Date; to: Date };

const DAY_MS = 86_400_000;

export function parseFilters(sp: { period?: string; since?: string; band?: string }, now: Date): Filters {
  const band: Band = sp.band === 'morning' || sp.band === 'evening' ? sp.band : 'all';
  if (sp.period === 'last30') return { period: { kind: 'last30' }, band, from: new Date(now.getTime() - 30 * DAY_MS), to: now };
  if (sp.period === 'since' && sp.since && /^\d{4}-\d{2}-\d{2}$/.test(sp.since)) {
    // A real calendar date (2026-02-30 does not round-trip) that is not in the future.
    if (addDays(sp.since, 0) === sp.since && sp.since <= lagosDate(now)) {
      return { period: { kind: 'since', date: sp.since }, band, from: lagosLocalToUtc(sp.since, '00:00'), to: now };
    }
  }
  return { period: { kind: 'last7' }, band, from: new Date(now.getTime() - 7 * DAY_MS), to: now };
}

/** Morning rush is 05:00-10:00 and evening rush 15:00-20:00 (Lagos hours); no hour counts only under 'all'. */
export function inBand(hour: number | null, band: Band): boolean {
  if (band === 'all') return true;
  if (hour === null) return false;
  return band === 'morning' ? hour >= 5 && hour < 10 : hour >= 15 && hour < 20;
}

export function aggregateRoutes(supply: SupplyRow[], searches: SearchEventRow[], band: Band): RouteRow[] {
  const map = new Map<string, RouteRow>();
  const get = (fromArea: string, toArea: string): RouteRow => {
    const route = `${fromArea} → ${toArea}`;
    let r = map.get(route);
    if (!r) {
      r = { route, fromArea, toArea, trips: 0, seatsOffered: 0, seatsBooked: 0, fullPct: null, searches: 0, noCar: 0, full: 0, none: 0 };
      map.set(route, r);
    }
    return r;
  };
  for (const s of supply) {
    const hour = Number.parseInt(lagosTime(new Date(s.departure_at)).slice(0, 2), 10);
    if (!inBand(hour, band)) continue;
    const r = get(areaFor(s.first_lat, s.first_lng), areaFor(s.last_lat, s.last_lng));
    r.trips += 1;
    r.seatsOffered += s.seats_offered;
    r.seatsBooked += s.seats_booked;
  }
  for (const e of searches) {
    if (!inBand(e.wanted_hour, band)) continue;
    const r = get(e.from_area, e.to_area);
    r.searches += 1;
    if (e.outcome === 'full') r.full += 1;
    else if (e.outcome === 'none') r.none += 1;
  }
  const rows = [...map.values()];
  for (const r of rows) {
    r.noCar = r.full + r.none;
    r.fullPct = r.seatsOffered > 0 ? Math.round((100 * r.seatsBooked) / r.seatsOffered) : null;
  }
  const isOther = (r: RouteRow) => r.fromArea === OTHER_AREA || r.toArea === OTHER_AREA;
  return rows.sort((a, b) =>
    Number(isOther(a)) - Number(isOther(b)) || b.noCar - a.noCar || b.searches - a.searches || a.route.localeCompare(b.route));
}

const PAGE = 1000;

/** Reads every page until an empty one: the server's max-rows may be below PAGE, so a short page is not the end. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await page(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    out.push(...(data as T[]));
  }
  return out;
}

export async function buildRoutesReport(db: SupabaseClient, f: Filters): Promise<RouteRow[]> {
  const from = f.from.toISOString();
  const to = f.to.toISOString();
  const supply = await readAll<SupplyRow>((a, b) => db.rpc('route_supply', { p_from: from, p_to: to }).range(a, b));
  const events = await readAll<SearchEventRow>((a, b) =>
    db.from('search_events')
      .select('from_area, to_area, wanted_hour, outcome')
      .gte('searched_at', from).lt('searched_at', to)
      .order('id').range(a, b));
  return aggregateRoutes(supply, events, f.band);
}

export const ROUTES_CSV_HEADER = 'route,trips,seats_offered,seats_booked,full_pct,searches,no_car,no_car_full,no_car_none';

export function routesCsv(rows: RouteRow[]): string {
  const lines = rows.map((r) => [
    csvText(r.route), r.trips, r.seatsOffered, r.seatsBooked, r.fullPct ?? '', r.searches, r.noCar, r.full, r.none,
  ].join(','));
  return [ROUTES_CSV_HEADER, ...lines].join('\r\n') + '\r\n';
}

export function routesFilename(f: Filters, now: Date): string {
  return `seatshare-routes-${lagosDate(f.from)}-to-${lagosDate(now)}.csv`;
}
