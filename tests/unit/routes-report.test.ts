import { describe, expect, it } from 'vitest';
import {
  ROUTES_CSV_HEADER, aggregateRoutes, buildRoutesReport, inBand, parseFilters, routesCsv, routesFilename, type RouteRow,
} from '@/features/metrics/routes-report';

const NOW = new Date('2026-12-09T10:00:00Z');
const DAY = 86_400_000;

describe('parseFilters', () => {
  it('defaults to last 7 days, all day', () => {
    const f = parseFilters({}, NOW);
    expect(f.period).toEqual({ kind: 'last7' });
    expect(f.band).toBe('all');
    expect(f.to).toEqual(NOW);
    expect(f.from).toEqual(new Date(NOW.getTime() - 7 * DAY));
  });
  it('supports last30 and a valid since date at Lagos midnight', () => {
    expect(parseFilters({ period: 'last30' }, NOW).from).toEqual(new Date(NOW.getTime() - 30 * DAY));
    const f = parseFilters({ period: 'since', since: '2026-12-01' }, NOW);
    expect(f.period).toEqual({ kind: 'since', date: '2026-12-01' });
    expect(f.from).toEqual(new Date('2026-11-30T23:00:00Z'));
  });
  it('falls back to last7 for a future or impossible since date', () => {
    expect(parseFilters({ period: 'since', since: '2099-01-01' }, NOW).period).toEqual({ kind: 'last7' });
    expect(parseFilters({ period: 'since', since: '2026-02-30' }, NOW).period).toEqual({ kind: 'last7' });
    expect(parseFilters({ period: 'since' }, NOW).period).toEqual({ kind: 'last7' });
  });
  it('falls back for a bogus band', () => {
    expect(parseFilters({ band: 'bogus' }, NOW).band).toBe('all');
    expect(parseFilters({ band: 'evening' }, NOW).band).toBe('evening');
  });
});

describe('inBand', () => {
  it('uses 5-10 and 15-20', () => {
    expect(inBand(5, 'morning')).toBe(true);
    expect(inBand(10, 'morning')).toBe(false);
    expect(inBand(15, 'evening')).toBe(true);
    expect(inBand(20, 'evening')).toBe(false);
    expect(inBand(null, 'morning')).toBe(false);
    expect(inBand(null, 'all')).toBe(true);
    expect(inBand(3, 'all')).toBe(true);
  });
});

const supply = (over: Partial<Parameters<typeof aggregateRoutes>[0][number]> = {}) => ({
  instance_id: 'i', departure_at: '2026-12-10T07:00:00Z', seats_offered: 3, seats_booked: 2,
  first_lat: 6.5568, first_lng: 3.3903, last_lat: 6.4484, last_lng: 3.3947, ...over,
});
const search = (over: Partial<Parameters<typeof aggregateRoutes>[1][number]> = {}) => ({
  from_area: 'Gbagada', to_area: 'Marina', wanted_hour: 8, outcome: 'found', ...over,
});

describe('aggregateRoutes', () => {
  it('merges supply and searches on one route', () => {
    const rows = aggregateRoutes([supply()], [search(), search({ outcome: 'none' }), search({ outcome: 'full' })], 'all');
    expect(rows).toEqual([{
      route: 'Gbagada → Marina', fromArea: 'Gbagada', toArea: 'Marina', trips: 1, seatsOffered: 3, seatsBooked: 2,
      fullPct: 67, searches: 3, noCar: 2, full: 1, none: 1,
    }]);
  });
  it('gives null fullPct for 0 offered', () => {
    const rows = aggregateRoutes([], [search()], 'all');
    expect(rows[0].fullPct).toBeNull();
    expect(rows[0].trips).toBe(0);
  });
  it('sorts by noCar, searches, route with Other last', () => {
    const rows = aggregateRoutes([], [
      search({ from_area: 'Other', outcome: 'none' }), search({ from_area: 'Other', outcome: 'none' }), search({ from_area: 'Other', outcome: 'none' }),
      search({ from_area: 'Yaba', to_area: 'Ikeja', outcome: 'none' }),
      search({ from_area: 'Ajah', to_area: 'Ikeja', outcome: 'none' }),
      search({ from_area: 'Ajah', to_area: 'Ikeja', outcome: 'found' }),
      search({ from_area: 'Lekki Phase 1', to_area: 'VI', outcome: 'found' }),
      search({ from_area: 'Lekki Phase 1', to_area: 'VI', outcome: 'found' }),
      search({ from_area: 'Ikeja', to_area: 'Other', outcome: 'full' }),
    ], 'all');
    expect(rows.map((r) => r.route)).toEqual([
      'Ajah → Ikeja', 'Yaba → Ikeja', 'Lekki Phase 1 → VI', 'Other → Marina', 'Ikeja → Other',
    ]);
  });
  it('filters by band using Lagos departure hour and wanted hour', () => {
    const rows = aggregateRoutes(
      [supply({ departure_at: '2026-12-10T07:00:00Z' }), supply({ instance_id: 'j', departure_at: '2026-12-10T10:00:00Z' })],
      [search({ wanted_hour: 8 }), search({ wanted_hour: 14 }), search({ wanted_hour: null })],
      'morning',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ trips: 1, searches: 1 });
  });
});

describe('routesCsv', () => {
  const row = (o: Partial<RouteRow>): RouteRow => ({
    route: 'A → B', fromArea: 'A', toArea: 'B', trips: 1, seatsOffered: 3, seatsBooked: 2, fullPct: 67, searches: 2, noCar: 1, full: 1, none: 0, ...o,
  });
  it('writes header, escapes commas, empty full_pct for null', () => {
    const csv = routesCsv([row({ route: 'A, X → B' }), row({ fullPct: null })]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(ROUTES_CSV_HEADER);
    expect(lines[1]).toBe('"A, X → B",1,3,2,67,2,1,1,0');
    expect(lines[2]).toBe('A → B,1,3,2,,2,1,1,0');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
  it('names the file by Lagos dates', () => {
    expect(routesFilename(parseFilters({}, NOW), NOW)).toBe('seatshare-routes-2026-12-02-to-2026-12-09.csv');
  });
});

describe('buildRoutesReport pagination', () => {
  // A stub db that, like PostgREST with max-rows 1000, never returns more than 1000 rows per range.
  const supply = Array.from({ length: 2300 }, (_, i) => ({
    instance_id: String(i), departure_at: '2026-12-09T07:00:00Z', seats_offered: 1, seats_booked: 1,
    first_lat: 6.5, first_lng: 3.4, last_lat: 6.5, last_lng: 3.4,
  }));
  const events = Array.from({ length: 1500 }, () => ({ from_area: 'A', to_area: 'B', wanted_hour: 8, outcome: 'none' }));
  const slice = (rows: unknown[]) => ({
    range: async (a: number, b: number) => ({ data: rows.slice(a, Math.min(b, a + 999) + 1), error: null }),
  });
  const chain = (rows: unknown[]) => {
    const c: Record<string, unknown> = { ...slice(rows) };
    for (const k of ['select', 'gte', 'lt', 'order']) c[k] = () => c;
    return c;
  };
  const db = { rpc: () => slice(supply), from: () => chain(events) } as never;

  it('reads every page of supply and search events', async () => {
    const f = parseFilters({}, NOW);
    const rows = await buildRoutesReport(db, f);
    expect(rows.reduce((n, r) => n + r.trips, 0)).toBe(2300);
    expect(rows.reduce((n, r) => n + r.searches, 0)).toBe(1500);
  });
});
