import { describe, expect, it } from 'vitest';
import {
  addDays, isoWeekday, lagosDate, lagosDateLabel, lagosLocalToUtc, lagosMonth, lagosMonthStart, lagosTime, monthLabel, previousMonth,
} from '@/lib/time/lagos';

describe('lagos time', () => {
  it('converts local to UTC', () => {
    expect(lagosLocalToUtc('2026-12-07', '06:45').toISOString()).toBe('2026-12-07T05:45:00.000Z');
    expect(lagosLocalToUtc('2026-12-01', '00:30').toISOString()).toBe('2026-11-30T23:30:00.000Z');
  });
  it('derives Lagos date and time', () => {
    expect(lagosDate(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12-01');
    expect(lagosTime(new Date('2026-11-30T23:30:00Z'))).toBe('00:30');
  });
  it('friendly Lagos date label', () => {
    expect(lagosDateLabel(new Date('2026-12-03T05:00:00Z'))).toBe('Thu 3 Dec');
    expect(lagosDateLabel(new Date('2026-11-30T23:30:00Z'))).toBe('Tue 1 Dec');
  });
  it('isoWeekday', () => {
    expect(isoWeekday('2026-12-07')).toBe(1);
    expect(isoWeekday('2026-12-13')).toBe(7);
  });
  it('addDays', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('Lagos months', () => {
    expect(lagosMonth(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12');
    expect(lagosMonth(new Date('2026-11-30T22:59:00Z'))).toBe('2026-11');
    expect(previousMonth('2026-12')).toBe('2026-11');
    expect(previousMonth('2027-01')).toBe('2026-12');
    expect(monthLabel('2026-11')).toBe('November 2026');
    expect(lagosMonthStart('2026-12').toISOString()).toBe('2026-11-30T23:00:00.000Z');
  });
});
