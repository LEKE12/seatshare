'use client';

import { useState } from 'react';
import { searchPlacesPublicAction, type PlaceOption } from '@/features/search/actions';

export function PlacePicker({ label, name, initial }: { label: string; name: string; initial: PlaceOption | null }) {
  const [chosen, setChosen] = useState<PlaceOption | null>(initial);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceOption[]>([]);

  async function search() {
    setResults(query.trim() ? await searchPlacesPublicAction(query) : []);
  }
  return (
    <div>
      <span className="font-medium">{label}</span>
      <input type="hidden" name={name} value={chosen?.id ?? ''} />
      {chosen && (
        <p className="mt-1">
          {chosen.name}{' '}
          <button type="button" onClick={() => setChosen(null)} className="text-sm underline">Change</button>
        </p>
      )}
      {!chosen && (
        <>
          <div className="mt-1 flex gap-2">
            <input aria-label={`Search ${label}`} value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } }}
              placeholder="Search a place" className="w-full rounded border border-gray-300 p-2" />
            <button type="button" onClick={() => void search()} className="rounded border px-3">Search</button>
          </div>
          <ul className="mt-1">
            {results.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => { setChosen(p); setResults([]); }} className="w-full p-2 text-left hover:bg-gray-100">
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
