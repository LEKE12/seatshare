'use client';

import { useEffect, useState } from 'react';
import { Button, Card, fieldClass, labelClass } from '@/components/ui';
import { formatNaira } from '@/lib/money';
import { createTripAction, previewSeatPriceAction, searchPlacesAction, type PlaceOption } from '@/features/trips/actions';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const check = 'flex items-center gap-2 text-[15px]';
const legend = 'mb-2 text-base font-bold';

export function NewTripForm({ maxSeats, isFemale, companyName, band }: {
  maxSeats: number; isFemale: boolean; companyName: string | null; band: { minKobo: number; maxKobo: number; suggestedKobo: number };
}) {
  const [kind, setKind] = useState<'repeating' | 'one_off'>('repeating');
  const [stops, setStops] = useState<PlaceOption[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceOption[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [rate, setRate] = useState(String(band.suggestedKobo / 100));
  const [example, setExample] = useState<string | null>(null);

  async function search() {
    const r = query.trim() ? await searchPlacesAction(query) : { places: [], message: undefined };
    setResults(r.places);
    setNotice(r.message ?? null);
  }
  function add(p: PlaceOption) {
    if (stops.length < 6 && !stops.some((s) => s.id === p.id)) setStops([...stops, p]);
    setResults([]);
    setQuery('');
  }
  const move = (i: number) => setStops((s) => { const c = [...s]; [c[i - 1], c[i]] = [c[i], c[i - 1]]; return c; });
  const remove = (i: number) => setStops((s) => s.filter((_, j) => j !== i));

  const ids = stops.map((s) => s.id).join(',');
  useEffect(() => {
    const kobo = Math.round(Number(rate) * 100);
    if (stops.length < 2 || !Number.isInteger(kobo) || kobo <= 0) return;
    let live = true;
    previewSeatPriceAction(stops.map((s) => s.id), kobo).then((r) => { if (live) setExample(r); }).catch(() => { if (live) setExample(null); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, rate]);

  return (
    <form action={createTripAction} className="space-y-4">
      <Card as="section">
        <fieldset>
          <legend className={legend}>Stops (pickup points in order, 2 to 6)</legend>
          <ol className="space-y-2">
            {stops.map((s, i) => (
              <li key={s.id} className="flex items-center gap-2 rounded-xl bg-page px-3 py-2">
                <input type="hidden" name="placeId" value={s.id} />
                <span className="min-w-0 flex-1 break-words text-sm font-semibold">{i + 1}. {s.name}</span>
                {i > 0 && <button type="button" onClick={() => move(i)} className="text-sm font-semibold text-brand">Move up</button>}
                <button type="button" onClick={() => remove(i)} className="text-sm font-semibold text-danger">Remove</button>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex gap-2">
            <input aria-label="Search places" value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }}
              placeholder="Search a place" className={fieldClass} />
            <Button variant="outline" onClick={() => void search()}>Search</Button>
          </div>
          {notice && <p role="status" className="mt-1 text-sm text-muted">{notice}</p>}
          <ul className="mt-1">
            {results.map((p) => (
              <li key={p.id}><button type="button" onClick={() => add(p)} className="w-full rounded-lg px-2 py-2.5 text-left text-sm hover:bg-brand-soft">{p.name}</button></li>
            ))}
          </ul>
        </fieldset>
      </Card>

      <Card as="section" className="space-y-4">
        <label className={labelClass}>Departure time (Lagos)
          <input name="departureTime" type="time" required defaultValue="06:45" className={`${fieldClass} mt-1`} />
        </label>

        <fieldset className="flex gap-5">
          <label className={check}><input type="radio" name="kind" value="repeating" checked={kind === 'repeating'} onChange={() => setKind('repeating')} className="accent-brand" /> Repeating</label>
          <label className={check}><input type="radio" name="kind" value="one_off" checked={kind === 'one_off'} onChange={() => setKind('one_off')} className="accent-brand" /> One-off</label>
        </fieldset>

        {kind === 'one_off' ? (
          <label className={labelClass}>Date
            <input name="oneOffDate" type="date" required className={`${fieldClass} mt-1`} />
          </label>
        ) : (
          <>
            <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
              <legend className={labelClass}>Days</legend>
              {DAYS.map((d, i) => (
                <label key={d} className={check}><input type="checkbox" name="day" value={i + 1} defaultChecked={i < 5} className="accent-brand" /> {d}</label>
              ))}
            </fieldset>
            <label className={labelClass}>Start date
              <input name="startDate" type="date" required className={`${fieldClass} mt-1`} />
            </label>
            <label className={labelClass}>End date (optional)
              <input name="endDate" type="date" className={`${fieldClass} mt-1`} />
            </label>
          </>
        )}
      </Card>

      <Card as="section" className="space-y-4">
        <label className={labelClass}>Seats offered (max {maxSeats})
          <input name="seatsOffered" type="number" min={1} max={maxSeats} defaultValue={Math.min(3, maxSeats)} required className={`${fieldClass} mt-1`} />
        </label>

        <label className={labelClass}>Price per km per seat (₦)
          <input name="ratePerKmNaira" type="number" step="0.5" required value={rate} onChange={(e) => setRate(e.target.value)} className={`${fieldClass} mt-1`} />
          <span className="mt-1 block text-sm font-normal text-muted">Allowed {formatNaira(band.minKobo)} to {formatNaira(band.maxKobo)} per km. Suggested {formatNaira(band.suggestedKobo)}.</span>
        </label>
        {example && stops.length >= 2 && <p className="rounded-xl bg-brand-soft px-3 py-2 text-sm text-brand">Example: {example}</p>}
      </Card>

      <Card as="section">
        <p className={legend}>Preferences</p>
        <fieldset className="space-y-2">
          {isFemale && <label className={check}><input type="checkbox" name="womenOnly" className="accent-brand" /> Women only</label>}
          <label className={check}><input type="checkbox" name="noSmoking" className="accent-brand" /> No smoking</label>
          <label className={check}><input type="checkbox" name="hasAc" className="accent-brand" /> Air conditioning</label>
          <label className={check}><input type="checkbox" name="quietRide" className="accent-brand" /> Quiet ride</label>
        </fieldset>

        <div className="mt-4 border-t border-line pt-4">
        <fieldset className="space-y-2">
          <legend className={legend}>Booking</legend>
          <label className={check}><input type="radio" name="bookingMode" value="instant" defaultChecked className="accent-brand" /> Instant: passengers book straight away</label>
          <label className={check}><input type="radio" name="bookingMode" value="approve" className="accent-brand" /> I approve each request</label>
        </fieldset>
        </div>

        {companyName && (
          <div className="mt-4 border-t border-line pt-4">
            <fieldset className="space-y-2">
              <legend className={legend}>Who can book</legend>
              <label className={check}><input type="radio" name="visibility" value="public" defaultChecked className="accent-brand" /> Everyone</label>
              <label className={check}><input type="radio" name="visibility" value="group" className="accent-brand" /> {companyName} staff only</label>
              <label className={check}><input type="radio" name="visibility" value="both" className="accent-brand" /> Both</label>
              <p className="text-sm text-muted">Staff of {companyName} book company trips with no booking fee. &quot;Both&quot; also shows the trip to everyone else.</p>
            </fieldset>
          </div>
        )}
      </Card>

      <Button type="submit" full>Post trip</Button>
    </form>
  );
}
