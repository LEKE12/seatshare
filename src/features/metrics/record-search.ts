import type { SupabaseClient } from '@supabase/supabase-js';
import { areaFor } from './areas';

type Point = { lat: number; lng: number };
export type SearchEvent = {
  viewerKey: string;
  from: Point;
  to: Point;
  date: string;
  time?: string;
  outcome: 'found' | 'full' | 'none';
  companyOnly: boolean;
};

const REPEAT_WINDOW_MS = 10 * 60_000;
const MAX_REPEATS = 10_000;
/** In-memory only: repeat key -> last recorded time. The viewerKey is never written anywhere. */
const repeats = new Map<string, number>();

export function resetSearchRepeatsForTests(): void {
  repeats.clear();
}

/** Records one anonymous search-demand row. Never throws; a repeat of the same search within 10 minutes is skipped. */
export async function recordSearch(deps: { db: SupabaseClient; now?: () => Date }, e: SearchEvent): Promise<void> {
  try {
    const now = (deps.now ?? (() => new Date()))();
    const t = now.getTime();
    for (const [k, at] of repeats) if (t - at >= REPEAT_WINDOW_MS) repeats.delete(k);
    const fromArea = areaFor(e.from.lat, e.from.lng);
    const toArea = areaFor(e.to.lat, e.to.lng);
    const hour = e.time ? Number.parseInt(e.time.slice(0, 2), 10) : NaN;
    const wantedHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
    const key = `${e.viewerKey}|${fromArea}|${toArea}|${e.date}|${wantedHour}`;
    if (repeats.has(key)) return;
    if (repeats.size >= MAX_REPEATS) repeats.delete(repeats.keys().next().value as string);
    repeats.set(key, t);
    const { error } = await deps.db.from('search_events').insert({
      searched_at: now.toISOString(), from_area: fromArea, to_area: toArea, wanted_hour: wantedHour,
      outcome: e.outcome, company_only: e.companyOnly,
    });
    if (error) console.error('recordSearch failed:', error.message);
  } catch (err) {
    console.error('recordSearch failed:', err);
  }
}
