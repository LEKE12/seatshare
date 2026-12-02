import { describe, expect, it } from 'vitest';
import { GENERATE_DAYS_AHEAD, departuresFor } from '@/features/trips/schedule';

const iso = (ds: Date[]) => ds.map((d) => d.toISOString());
const weekdays = [1, 2, 3, 4, 5];

describe('departuresFor', () => {
  it('generates ahead for 35 days', () => expect(GENERATE_DAYS_AHEAD).toBe(35));

  it('repeating Mon-Fri 06:45 from a Friday for 7 days', () => {
    const r = departuresFor({ kind: 'repeating', departureTime: '06:45', daysOfWeek: weekdays, startDate: '2026-01-01' }, '2026-11-27', 7);
    expect(iso(r)).toEqual([
      '2026-11-27T05:45:00.000Z', '2026-11-30T05:45:00.000Z', '2026-12-01T05:45:00.000Z',
      '2026-12-02T05:45:00.000Z', '2026-12-03T05:45:00.000Z',
    ]);
  });

  it('stops at endDate inclusive', () => {
    const r = departuresFor({ kind: 'repeating', departureTime: '06:45', daysOfWeek: weekdays, startDate: '2026-01-01', endDate: '2026-12-01' }, '2026-11-27', 7);
    expect(iso(r)).toHaveLength(3);
    expect(iso(r).at(-1)).toBe('2026-12-01T05:45:00.000Z');
  });

  it('respects a startDate after fromDate', () => {
    const r = departuresFor({ kind: 'repeating', departureTime: '06:45', daysOfWeek: weekdays, startDate: '2026-12-01' }, '2026-11-27', 7);
    expect(iso(r)[0]).toBe('2026-12-01T05:45:00.000Z');
    expect(r).toHaveLength(3);
  });

  it('one-off inside and outside the window', () => {
    const t = { kind: 'one_off' as const, departureTime: '18:30', oneOffDate: '2026-12-05' };
    expect(iso(departuresFor(t, '2026-12-01', 7))).toEqual(['2026-12-05T17:30:00.000Z']);
    expect(departuresFor(t, '2026-12-06', 7)).toEqual([]);
    expect(departuresFor(t, '2026-11-01', 7)).toEqual([]);
  });

  it('00:15 Lagos is the previous UTC day', () => {
    const r = departuresFor({ kind: 'one_off', departureTime: '00:15', oneOffDate: '2026-12-01' }, '2026-12-01', 1);
    expect(iso(r)).toEqual(['2026-11-30T23:15:00.000Z']);
  });
});
