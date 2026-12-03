'use client';

import { useState } from 'react';
import { Button, fieldClass, labelClass } from '@/components/ui';
import { searchPlacesPublicAction, type PlaceOption } from '@/features/search/actions';

export function PlacePicker({ label, name, initial }: { label: string; name: string; initial: PlaceOption | null }) {
  const [chosen, setChosen] = useState<PlaceOption | null>(initial);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceOption[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  async function search() {
    const r = query.trim() ? await searchPlacesPublicAction(query) : { places: [], message: undefined };
    setResults(r.places);
    setNotice(r.message ?? null);
  }
  return (
    <div>
      <span className={labelClass}>{label}</span>
      <input type="hidden" name={name} value={chosen?.id ?? ''} />
      {chosen && (
        <p className="mt-1 break-words">
          {chosen.name}{' '}
          <button type="button" onClick={() => setChosen(null)} className="text-sm font-semibold text-brand underline">Change</button>
        </p>
      )}
      {!chosen && (
        <>
          <div className="mt-1 flex gap-2">
            <input aria-label={`Search ${label}`} value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }}
              placeholder="Search a place" className={fieldClass} />
            <Button variant="outline" onClick={() => void search()}>Search</Button>
          </div>
          {notice && <p role="status" className="mt-1 text-sm text-muted">{notice}</p>}
          <ul className="mt-1">
            {results.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => { setChosen(p); setResults([]); }} className="w-full rounded-lg p-2 text-left text-sm hover:bg-brand-soft">
                  {p.name}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
