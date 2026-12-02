'use client';

import { useEffect, useState } from 'react';
import { formatNaira } from '@/lib/money';
import { createTripAction, previewSeatPriceAction, searchPlacesAction, type PlaceOption } from '@/features/trips/actions';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const input = 'mt-1 w-full rounded border border-gray-300 p-2';

export function NewTripForm({ maxSeats, isFemale, band }: {
  maxSeats: number; isFemale: boolean; band: { minKobo: number; maxKobo: number; suggestedKobo: number };
}) {
  const [kind, setKind] = useState<'repeating' | 'one_off'>('repeating');
  const [stops, setStops] = useState<PlaceOption[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceOption[]>([]);
  const [rate, setRate] = useState(String(band.suggestedKobo / 100));
  const [example, setExample] = useState<string | null>(null);

  async function search() {
    setResults(query.trim() ? await searchPlacesAction(query) : []);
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
    <form action={createTripAction} className="mt-4 space-y-5">
      <fieldset>
        <legend className="font-medium">Stops (pickup points in order, 2 to 6)</legend>
        <ol className="mt-2 space-y-1">
          {stops.map((s, i) => (
            <li key={s.id} className="flex items-center gap-2">
              <input type="hidden" name="placeId" value={s.id} />
              <span className="flex-1">{i + 1}. {s.name}</span>
              {i > 0 && <button type="button" onClick={() => move(i)} className="text-sm underline">Move up</button>}
              <button type="button" onClick={() => remove(i)} className="text-sm underline">Remove</button>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex gap-2">
          <input aria-label="Search places" value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }}
            placeholder="Search a place" className={input} />
          <button type="button" onClick={() => void search()} className="mt-1 rounded border px-3">Search</button>
        </div>
        <ul className="mt-1">
          {results.map((p) => (
            <li key={p.id}><button type="button" onClick={() => add(p)} className="w-full p-2 text-left hover:bg-gray-100">{p.name}</button></li>
          ))}
        </ul>
      </fieldset>

      <label className="block">Departure time (Lagos)
        <input name="departureTime" type="time" required defaultValue="06:45" className={input} />
      </label>

      <fieldset className="flex gap-4">
        <label><input type="radio" name="kind" value="repeating" checked={kind === 'repeating'} onChange={() => setKind('repeating')} /> Repeating</label>
        <label><input type="radio" name="kind" value="one_off" checked={kind === 'one_off'} onChange={() => setKind('one_off')} /> One-off</label>
      </fieldset>

      {kind === 'one_off' ? (
        <label className="block">Date
          <input name="oneOffDate" type="date" required className={input} />
        </label>
      ) : (
        <>
          <fieldset className="flex flex-wrap gap-3">
            <legend className="font-medium">Days</legend>
            {DAYS.map((d, i) => (
              <label key={d}><input type="checkbox" name="day" value={i + 1} defaultChecked={i < 5} /> {d}</label>
            ))}
          </fieldset>
          <label className="block">Start date
            <input name="startDate" type="date" required className={input} />
          </label>
          <label className="block">End date (optional)
            <input name="endDate" type="date" className={input} />
          </label>
        </>
      )}

      <label className="block">Seats offered (max {maxSeats})
        <input name="seatsOffered" type="number" min={1} max={maxSeats} defaultValue={Math.min(3, maxSeats)} required className={input} />
      </label>

      <label className="block">Price per km per seat (₦)
        <input name="ratePerKmNaira" type="number" step="0.5" required value={rate} onChange={(e) => setRate(e.target.value)} className={input} />
        <span className="text-sm text-gray-600">Allowed {formatNaira(band.minKobo)} to {formatNaira(band.maxKobo)} per km. Suggested {formatNaira(band.suggestedKobo)}.</span>
      </label>
      {example && stops.length >= 2 && <p className="text-sm text-gray-700">Example: {example}</p>}

      <fieldset className="space-y-1">
        {isFemale && <label className="block"><input type="checkbox" name="womenOnly" /> Women only</label>}
        <label className="block"><input type="checkbox" name="noSmoking" /> No smoking</label>
        <label className="block"><input type="checkbox" name="hasAc" /> Air conditioning</label>
        <label className="block"><input type="checkbox" name="quietRide" /> Quiet ride</label>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="font-medium">Booking</legend>
        <label className="block"><input type="radio" name="bookingMode" value="instant" defaultChecked /> Instant: passengers book straight away</label>
        <label className="block"><input type="radio" name="bookingMode" value="approve" /> I approve each request</label>
      </fieldset>

      <button type="submit" className="w-full rounded bg-black p-3 text-white">Post trip</button>
    </form>
  );
}
