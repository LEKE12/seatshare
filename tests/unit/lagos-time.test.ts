import { describe, expect, it } from 'vitest';
import { addDays, isoWeekday, lagosDate, lagosLocalToUtc, lagosTime } from '@/lib/time/lagos';

describe('lagos time', () => {
  it('converts local to UTC', () => {
    expect(lagosLocalToUtc('2026-12-07', '06:45').toISOString()).toBe('2026-12-07T05:45:00.000Z');
    expect(lagosLocalToUtc('2026-12-01', '00:30').toISOString()).toBe('2026-11-30T23:30:00.000Z');
  });
  it('derives Lagos date and time', () => {
    expect(lagosDate(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
    expect(lagosTime(new Date('2026-11-30T23:30:00Z'))).toBe('00:30');
  });
  it('isoWeekday', () => {
    expect(isoWeekday('2026-12-07')).toBe(1);
    expect(isoWeekday('2026-12-13')).toBe(7);
  });
  it('addDays', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
