import { describe, expect, it } from 'vitest';
import { allocateSubsidy, subsidyFor } from '@/features/companies/subsidy';
import type { SubsidyRule } from '@/features/companies/types';

const rule = (r: Partial<SubsidyRule>): SubsidyRule => ({
  kind: 'none', amountKobo: null, percent: null, monthlyCapKobo: null, allowedDays: null, allowedPlaceIds: null, ...r,
});
const weekday = { isoWeekday: 3, pickupPlaceId: 'gbagada-2', dropoffPlaceId: 'marina' };

describe('subsidyFor', () => {
  it('applies each kind to the seat price', () => {
    expect(subsidyFor(rule({ kind: 'fixed', amountKobo: 30000 }), 65000, weekday)).toBe(30000);
    expect(subsidyFor(rule({ kind: 'fixed', amountKobo: 80000 }), 65000, weekday)).toBe(65000);
    expect(subsidyFor(rule({ kind: 'percent', percent: 50 }), 65000, weekday)).toBe(32500);
    expect(subsidyFor(rule({ kind: 'percent', percent: 33 }), 65050, weekday)).toBe(21466); // floor
    expect(subsidyFor(rule({ kind: 'full' }), 65000, weekday)).toBe(65000);
    expect(subsidyFor(rule({ kind: 'none' }), 65000, weekday)).toBe(0);
  });

  it('gives nothing outside the allowed days', () => {
    const r = rule({ kind: 'full', allowedDays: [1, 2, 3, 4, 5] });
    expect(subsidyFor(r, 65000, { ...weekday, isoWeekday: 6 })).toBe(0);
    expect(subsidyFor(r, 65000, { ...weekday, isoWeekday: 5 })).toBe(65000);
  });

  it('needs both pickup and drop-off in the allowed places', () => {
    const r = rule({ kind: 'full', allowedPlaceIds: ['gbagada-2', 'yaba'] });
    expect(subsidyFor(r, 65000, weekday)).toBe(0);
    expect(subsidyFor(r, 65000, { ...weekday, dropoffPlaceId: 'yaba' })).toBe(65000);
  });
});

describe('allocateSubsidy', () => {
  const line = (month: string, wantKobo: number, i = 0) => ({ instanceId: `i${i}`, month, wantKobo });

  it('stops at the monthly cap', () => {
    expect(allocateSubsidy([line('2026-12', 30000, 1), line('2026-12', 30000, 2)], { '2026-12': 80000 }, 100000, null))
      .toEqual([20000, 0]);
  });

  it('uses a prepaid balance day by day in order', () => {
    expect(allocateSubsidy([line('2026-12', 30000, 1), line('2026-12', 30000, 2), line('2026-12', 30000, 3)], {}, null, 50000))
      .toEqual([30000, 20000, 0]);
  });

  it('counts each line against the cap of its own month', () => {
    const lines = [line('2026-12', 30000, 1), line('2026-12', 30000, 2), line('2027-01', 30000, 3)];
    expect(allocateSubsidy(lines, { '2026-12': 50000 }, 60000, null)).toEqual([10000, 0, 30000]);
  });

  it('applies the cap and the prepaid balance together, and invoice mode has no balance limit', () => {
    const lines = [line('2026-12', 30000, 1), line('2026-12', 30000, 2)];
    expect(allocateSubsidy(lines, {}, 50000, 100000)).toEqual([30000, 20000]);
    expect(allocateSubsidy(lines, {}, null, null)).toEqual([30000, 30000]);
    expect(allocateSubsidy(lines, {}, null, 0)).toEqual([0, 0]);
  });
});
